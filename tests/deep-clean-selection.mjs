import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred } from './helpers/async.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { installFakeHost, makeSettings } from './helpers/host.mjs';
import { fakeFetch, worldBook } from './helpers/deep-clean.mjs';
import { initAppContext } from '../src/host/appContext.js';
import { getTextDiffOperations } from '../src/diff/compare.js';
import { resolveDeepCleanReviewedText, selectDeepCleanReviewBlock, setDeepCleanReviewBlockText } from '../src/deepClean/review.js';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import {
    cancelDeepCleanInitialSelection, getDeepCleanInitialSelection,
    requestDeepCleanStop, runDeepCleanScan, setDeepCleanFinalSelection, setDeepCleanLocalOption,
    runDeepCleanApply, runDeepCleanProgramProcessing, startDeepCleanRun,
} from '../src/deepClean/lifecycle.js';

function selectionHost(t, settings = makeSettings({ presets: { fixture: { rules: [] } } }), context = {}) {
    t.after(installGlobals({ Luker: undefined, CultivationRuleRouter: undefined, TavernHelper: undefined, fetch: undefined }));
    installFakeHost({
        t,
        context: { characters: [{ avatar: 'fixture.png' }], getWorldInfoNames: () => [], loadWorldInfo() {}, ...context },
        settings,
    });
    const paths = [];
    globalThis.fetch = async path => {
        paths.push(path);
        return { ok: true, json: async () => path === '/api/characters/get' ? { data: {} } : [] };
    };
    t.after(() => {
        cancelDeepCleanInitialSelection();
        deepCleanRuntimeState.deepCleanPhase = null;
        deepCleanRuntimeState.deepCleanSelection = null;
    });
    return paths;
}

test('Deep Clean freezes the validated selection before reading the first resource', async (t) => {
    const paths = selectionHost(t);
    const selection = await startDeepCleanRun();
    assert.deepEqual(selection.characterKeys, []);
    assert.equal('quickSelection' in selection, false);
    assert.equal('specifiedCharacterKeys' in selection, false);
    setDeepCleanFinalSelection('character', ['fixture.png', 'missing', 'fixture.png']);
    assert.deepEqual(selection.characterKeys, ['fixture.png']);
    setDeepCleanLocalOption('programApplyPolicy', 'review');
    const pending = runDeepCleanScan();
    assert.equal(getDeepCleanInitialSelection(), null);
    assert.equal(setDeepCleanFinalSelection('character', []), null);
    assert.equal(setDeepCleanLocalOption('programApplyPolicy', 'direct'), null);
    selection.characterKeys.length = 0;
    selection.programApplyPolicy = 'direct';
    const { input } = await pending;
    assert.deepEqual(input.characterKeys, ['fixture.png']);
    assert.equal(input.programApplyPolicy, 'review');
    assert.equal(input.presetName, 'fixture');
    assert.ok(Object.isFrozen(input.preset.rules));
    assert.equal(paths.filter(path => path === '/api/characters/get').length, 1);
});

test('Luker scans a frozen ruleset, flushes review edits and patches only the accepted world entry once', async t => {
    const rules = [{ enabled: true, subRules: [{ mode: 'text', targets: ['old'], replacements: ['new'] }] }];
    selectionHost(t, makeSettings({ presets: { fixture: { rules } } }), {
        characters: [], getWorldInfoNames: () => ['book'], loadWorldInfo: async () => structuredClone(worldBook),
    });
    globalThis.Luker = { getContext() {} };
    t.after(installGlobals({ Worker: class {
        postMessage({ pairs }) {
            const result = pairs.map(pair => getTextDiffOperations(pair.oldText, pair.newText));
            this.onmessage({ data: { result } });
        }
        terminate() {}
    } }));
    const cache = t.mock.fn();
    initAppContext({ setWorldInfoCache: cache });
    await startDeepCleanRun();
    setDeepCleanFinalSelection('world-book', ['book']);
    setDeepCleanLocalOption('programApplyPolicy', 'review');
    const verified = structuredClone(worldBook);
    verified.entries.a.content = 'reviewed a';
    const fetch = fakeFetch([worldBook, worldBook, { ok: true, applied: 2 }, verified]);
    globalThis.fetch = fetch;
    const { scanResult } = await runDeepCleanScan();
    assert.deepEqual(scanResult.affectedItemIndexes, [0, 1]);
    rules[0].subRules[0].replacements = ['late change'];
    const session = await runDeepCleanProgramProcessing();
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'new a');
    assert.equal(resolveDeepCleanReviewedText(session, 1), 'new b');
    selectDeepCleanReviewBlock(session, 1, 0, 'old');
    const editing = setDeepCleanReviewBlockText(session, 0, 0, 'reviewed');
    assert.equal(fetch.calls.length, 0);
    const result = await runDeepCleanApply();
    await editing;
    assert.equal(result.complete, true);
    assert.equal(result.summary.hasFailures, false);
    assert.equal(result.summary.appliedItemCount, 1);
    assert.equal(result.summary.retainedOriginalItemCount, 1);
    assert.equal(await runDeepCleanApply(), null);
    assert.deepEqual(fetch.calls.map(call => call.path), [
        '/api/worldinfo/get', '/api/worldinfo/get', '/api/worldinfo/patch', '/api/worldinfo/get',
    ]);
    assert.deepEqual(fetch.calls[2].body.operations, [
        { op: 'test', path: '/entries/a', value: worldBook.entries.a },
        { op: 'replace', path: '/entries/a/content', value: 'reviewed a' },
    ]);
    assert.deepEqual(cache.mock.calls.map(call => call.arguments.slice(0, 2)), [['book', verified]]);
});

test('a new run resets the batch mode and freezes only the manual choice for this run', async t => {
    const settings = makeSettings({ presets: { a: { rules: [] }, b: { rules: [] } } });
    Object.assign(settings.aiRewrite, { providerId: 'custom', maxItemsPerRequest: 7, apiKey: 'private-key' });
    selectionHost(t, settings);
    globalThis.Luker = { getContext() {} };
    await startDeepCleanRun();
    setDeepCleanLocalOption('aiBatchMode', 'balanced');
    cancelDeepCleanInitialSelection();
    const selection = await startDeepCleanRun();
    setDeepCleanLocalOption('processingMode', 'program-ai');
    assert.equal(selection.aiBatchMode, 'stable');
    assert.doesNotMatch(JSON.stringify(selection), /private-key/);
    setDeepCleanLocalOption('aiBatchMode', 'preset');
    setDeepCleanLocalOption('presetName', 'b');
    assert.equal(selection.aiBatchMode, 'preset');
    setDeepCleanLocalOption('aiBatchMode', 'conservative');
    setDeepCleanLocalOption('aiBatchMode', '__proto__');
    const { input } = await runDeepCleanScan();
    assert.equal(input.aiBatchMode, 'conservative');
    assert.equal(settings.aiRewrite.maxItemsPerRequest, 7);
    assert.equal(Object.hasOwn(settings.aiRewrite, 'aiBatchMode'), false);
});

test('protected personas cannot be selected from the resource list', async t => {
    const settings = makeSettings({ protectPersonaDescription: true, presets: { fixture: { rules: [] } } });
    const paths = selectionHost(t, settings, {
        characterId: 0,
        powerUserSettings: { persona_descriptions: { p1: { connections: [{ type: 'character', id: 'fixture.png' }] } } },
    });
    const fetchNext = globalThis.fetch;
    globalThis.fetch = async path => {
        if (path !== '/api/avatars/get') return fetchNext(path);
        paths.push(path);
        return { ok: true, json: async () => ['p1'] };
    };
    const selection = await startDeepCleanRun();
    assert.equal(selection.protectPersonaDescription, true);
    assert.deepEqual(selection.inventory.personas, []);
    setDeepCleanFinalSelection('character', ['fixture.png']);
    assert.deepEqual(selection.characterKeys, ['fixture.png']);
    assert.deepEqual(setDeepCleanFinalSelection('persona', ['p1']).personaKeys, []);
    assert.deepEqual(paths, ['/api/characters/chats']);
});

for (const [protect, skip] of [[true, true], [false, true], [true, false], [false, false]]) {
    test(`scan freezes protection independently (protect personas=${protect}, skip user messages=${skip})`, async t => {
        const settings = makeSettings({ presets: { fixture: { rules: [] } } });
        selectionHost(t, settings, {
            powerUserSettings: { persona_descriptions: { p1: { description: 'example' } } },
        });
        const replies = {
            '/api/avatars/get': ['p1'],
            '/api/characters/chats': [{ file_id: 'branch', chat_metadata: { persona: 'p1' } }],
            '/api/chats/get': [
                { chat_metadata: {} }, { is_user: true, mes: 'one' }, { is_user: false, mes: 'two' },
            ],
        };
        globalThis.fetch = async path => ({ ok: true, json: async () => replies[path] });
        const selection = await startDeepCleanRun();
        setDeepCleanFinalSelection('chat', [selection.inventory.chats[0].key]);
        assert.deepEqual(selection.personaKeys, []);
        setDeepCleanFinalSelection('persona', ['p1']);
        assert.deepEqual(selection.personaKeys, ['p1']);
        settings.protectPersonaDescription = protect;
        settings.skipUserMessages = skip;
        const pending = runDeepCleanScan();
        settings.protectPersonaDescription = !protect;
        settings.skipUserMessages = !skip;
        const { input, contentItems, scanResult } = await pending;
        assert.deepEqual(input.personaKeys, protect ? [] : ['p1']);
        const expected = ['assistant-swipe'];
        if (!skip) expected.unshift('user-message');
        if (!protect) expected.push('persona-description');
        assert.deepEqual(contentItems.map(item => item.kind), expected);
        assert.equal(contentItems.find(item => item.kind === 'assistant-swipe').locator.messageIndex, 2);
        assert.equal(scanResult.scannedItemCount, expected.length);
    });
}

test('Deep Clean validates the Gemini model before reading and freezes the corrected AI connection', async t => {
    const settings = makeSettings({ presets: { fixture: { rules: [] } } });
    Object.assign(settings.aiRewrite, { providerId: 'gemini', apiKey: 'fixture', model: '../invalid' });
    const paths = selectionHost(t, settings);
    globalThis.Luker = { getContext() {} };
    const selection = await startDeepCleanRun();
    selection.processingMode = 'program-ai';
    selection.characterKeys = ['fixture.png'];
    await assert.rejects(runDeepCleanScan(), /Google AI Studio.*模型 ID/u);
    assert.equal(getDeepCleanInitialSelection(), selection);
    assert.equal(paths.includes('/api/characters/get'), false);
    settings.aiRewrite.model = 'models/gemini-2.5-flash';
    const { input } = await runDeepCleanScan();
    assert.equal(input.processingMode, 'program-ai');
    assert.equal(input.aiConnection.providerId, 'gemini');
    assert.equal(input.aiConnection.model, 'gemini-2.5-flash');
    assert.ok(Object.isFrozen(input.aiConnection));
});

test('Deep Clean capability failure keeps the same selection without reading content', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const paths = selectionHost(t);
    const selection = await startDeepCleanRun();
    selection.processingMode = 'program-ai';
    selection.characterKeys = ['fixture.png'];
    const pending = runDeepCleanScan();
    t.mock.timers.tick(2000);
    await assert.rejects(pending, /stopGenerationById/);
    assert.equal(getDeepCleanInitialSelection(), selection);
    assert.deepEqual(paths, ['/api/avatars/get', '/api/characters/chats']);
    selection.processingMode = 'program';
    assert.ok((await runDeepCleanScan()).scanResult);
    assert.equal(paths.at(-1), '/api/characters/get');
});

for (const action of ['cancel', 'stop']) {
    test(`Deep Clean ${action} during helper discovery cannot freeze or read for an obsolete selection`, async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
        const paths = selectionHost(t);
        const selection = await startDeepCleanRun();
        selection.processingMode = 'program-ai';
        selection.characterKeys = ['fixture.png'];
        const pending = runDeepCleanScan();
        if (action === 'cancel') cancelDeepCleanInitialSelection();
        else requestDeepCleanStop();
        const next = await startDeepCleanRun();
        globalThis.TavernHelper = { generateRaw() {}, stopGenerationById() {} };
        t.mock.timers.tick(50);
        assert.equal(await pending, null);
        assert.equal(getDeepCleanInitialSelection(), next);
        assert.equal(paths.includes('/api/characters/get'), false);
    });
}

test('late inventory results cannot replace a reopened Deep Clean workspace', async (t) => {
    const paths = selectionHost(t);
    const fetchNext = globalThis.fetch;
    const inventory = deferred();
    const delayed = t.mock.fn(path => path === '/api/avatars/get' ? inventory.promise : fetchNext(path));
    globalThis.fetch = delayed;
    const pending = startDeepCleanRun();
    assert.equal(delayed.mock.calls[0].arguments[0], '/api/avatars/get');
    cancelDeepCleanInitialSelection();
    globalThis.fetch = fetchNext;
    const next = await startDeepCleanRun();
    inventory.resolve({ ok: true, json: async () => [] });
    assert.equal(await pending, null);
    assert.equal(getDeepCleanInitialSelection(), next);
    assert.deepEqual(paths, ['/api/avatars/get', '/api/characters/chats']);
});

test('a superseded content read cannot publish scan progress or a result for a new selection', async (t) => {
    selectionHost(t);
    const selection = await startDeepCleanRun();
    selection.characterKeys = ['fixture.png'];
    const fetchNext = globalThis.fetch;
    const read = deferred();
    const delayed = t.mock.fn(() => read.promise);
    globalThis.fetch = delayed;
    const stages = [];
    const pending = runDeepCleanScan({ onProgress: progress => stages.push(progress.stage) });
    assert.equal(delayed.mock.calls[0].arguments[0], '/api/characters/get');
    globalThis.fetch = fetchNext;
    const next = await startDeepCleanRun();
    stages.length = 0;
    read.resolve({ ok: true, json: async () => ({ data: {} }) });
    assert.equal(await pending, null);
    assert.deepEqual(stages, []);
    assert.equal(getDeepCleanInitialSelection(), next);
});
