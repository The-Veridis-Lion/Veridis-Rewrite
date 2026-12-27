import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import { loadDeepCleanResourceInventory } from '../src/deepClean/inventory.js';
import { executeDeepCleanAiRequests } from '../src/deepClean/aiProcessing.js';
import { summarizeDeepCleanAiBatch } from '../src/deepClean/summary.js';
import { createDeepCleanSafeDiagnostic, getDeepCleanDiagnosticSlots, projectDeepCleanSafeDiagnostic, recordDeepCleanFailure } from '../src/deepClean/diagnostics.js';
import { builtinPlanningRun, planningRun } from './helpers/deep-clean-planning.mjs';
import { planDeepCleanAiRequests } from '../src/deepClean/aiPlanning.js';
import { installFakeHost, installTavernHelper } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';

test('Deep Clean records native and compatible protocols without copying arbitrary fields', t => {
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const mode = providerId => createDeepCleanSafeDiagnostic({
        input: { processingMode: 'program-ai', aiConnection: { providerId, model: 'private' } },
    }).mode;
    assert.equal(mode('gemini').protocol, 'generateContent');
    assert.equal(mode('vertexai').protocol, 'chat-completions');
    const express = createDeepCleanSafeDiagnostic({ input: { processingMode: 'program-ai',
        aiConnection: { providerId: 'vertexai', vertexAuth: 'express', vertexProject: 'private-project' } } });
    assert.equal(express.mode.protocol, 'generateContent');
    assert.doesNotMatch(JSON.stringify(express), /private-project/);
    assert.equal(mode('anthropic').protocol, 'messages');
    delete globalThis.Luker;
    assert.equal(mode('gemini').protocol, 'chat-completions');
    assert.equal(mode('anthropic').protocol, 'chat-completions');
});

test('Deep Clean diagnostics only retain a recognized template ID for AI runs', () => {
    const mode = (providerId, processingMode = 'program-ai') => createDeepCleanSafeDiagnostic({
        input: { processingMode, aiConnection: { providerId, apiKey: 'private', baseUrl: 'https://fixture.invalid' } },
    }).mode;
    assert.equal(mode('deepseek').providerId, 'deepseek');
    assert.equal(mode('private').providerId, undefined);
    assert.equal(mode('openai', 'program').providerId, undefined);
    assert.doesNotMatch(JSON.stringify(mode('deepseek')), /private|fixture/);
});

test('DeepSeek diagnostics only describe known protocol and generation modes without inferring old values', () => {
    const aiConnection = { providerId: 'deepseek', thinkingMode: 'max', jsonMode: 'prompt' };
    const record = createDeepCleanSafeDiagnostic({ input: { processingMode: 'program-ai', aiConnection, aiBatchMode: 'stable' } });
    assert.equal(record.mode.aiBatchMode, 'stable');
    assert.equal(record.mode.protocol, 'chat-completions');
    assert.equal(record.mode.thinkingMode, 'max');
    assert.equal(record.mode.jsonMode, 'prompt');
    record.mode.protocol = 'private';
    record.mode.thinkingMode = 'private';
    delete record.mode.jsonMode;
    const legacy = projectDeepCleanSafeDiagnostic(record);
    for (const key of ['protocol', 'thinkingMode', 'jsonMode']) assert.equal(Object.hasOwn(legacy.mode, key), false);
});

test('Luker chat listing distinguishes a failed index from an empty catalog', async (t) => {
    t.after(installGlobals({ Luker: undefined }));
    const load = response => loadDeepCleanResourceInventory({
        context: { characters: [{ avatar: 'fixture.png' }], getWorldInfoNames: () => [] },
        fetchImpl: async path => ({ ok: true, json: async () => path === '/api/avatars/get' ? [] : response }),
    });
    globalThis.Luker = { getContext() {} };
    await assert.rejects(load({ error: true }), /fixture\.png/);
    assert.deepEqual((await load([])).chats, []);
    assert.equal((await load([{ file_id: 'chat' }])).chats[0].chatId, 'chat');
    delete globalThis.Luker;
    assert.deepEqual((await load({ error: true })).chats, []);
    await assert.rejects(load({ unexpected: true }), /fixture\.png/);
});

function lifecycleFixture(overrides = {}) {
    return {
        stopRequested: false,
        reviewController: null,
        currentReviewSession: null,
        lookahead: null,
        diagnosticStartedAt: null,
        applyResults: [],
        aiBatchSummaries: [],
        ...overrides,
    };
}

test('phase writes belong to the current Deep Clean run', async () => {
    const module = await import('../src/deepClean/lifecycle.js');
    const current = lifecycleFixture();
    const stale = lifecycleFixture();
    deepCleanRuntimeState.deepCleanSelection = current;
    deepCleanRuntimeState.deepCleanPhase = 'review';
    try {
        assert.equal(module.setDeepCleanPhase(current, 'apply'), true);
        assert.equal(deepCleanRuntimeState.deepCleanPhase, 'apply');
        module.markDeepCleanStopped(stale);
        assert.equal(deepCleanRuntimeState.deepCleanPhase, 'apply');
        module.markDeepCleanStopped(current);
        assert.equal(deepCleanRuntimeState.deepCleanPhase, 'stopped');
    } finally {
        deepCleanRuntimeState.deepCleanSelection = null;
    }
});

test('initial-selection cancellation discards only unfrozen UI state', async () => {
    const module = await import('../src/deepClean/lifecycle.js');
    try {
        for (const phase of ['frozen', 'scan-result', 'batch-processing', 'review', 'apply', 'stopping']) {
            const selection = lifecycleFixture();
            deepCleanRuntimeState.deepCleanSelection = selection;
            deepCleanRuntimeState.deepCleanPhase = phase;
            assert.equal(module.cancelDeepCleanInitialSelection(), false);
            assert.equal(deepCleanRuntimeState.deepCleanSelection, selection);
            assert.equal(deepCleanRuntimeState.deepCleanPhase, phase);
        }
        deepCleanRuntimeState.deepCleanSelection = lifecycleFixture();
        deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
        assert.equal(module.cancelDeepCleanInitialSelection(), true);
        assert.equal(deepCleanRuntimeState.deepCleanSelection, null);
        assert.equal(deepCleanRuntimeState.deepCleanPhase, null);
    } finally {
        deepCleanRuntimeState.deepCleanSelection = null;
        deepCleanRuntimeState.deepCleanPhase = null;
    }
});

test('skipped AI batches retain counts without keeping candidate text or request bodies', async t => {
    const { runDeepCleanProgramProcessing } = await import('../src/deepClean/lifecycle.js');
    installFakeHost({ t });
    const lifecycle = lifecycleFixture({
        nextAffectedItemCursor: 0,
        run: {
            input: { characterKeys: [], chats: [], processingMode: 'program-ai', preset: { rules: [], aiRewrite: {} } },
            contentItems: [{ originalText: 'unchanged' }],
            scanResult: { affectedItemIndexes: [0], affectedItemCount: 1, scannedItemCount: 1 },
        },
    });
    deepCleanRuntimeState.deepCleanSelection = lifecycle;
    deepCleanRuntimeState.deepCleanPhase = 'scan-result';
    t.after(() => {
        deepCleanRuntimeState.deepCleanSelection = null;
        deepCleanRuntimeState.deepCleanPhase = null;
    });
    const { summary } = await runDeepCleanProgramProcessing();
    assert.equal(summary.retainedOriginalItemCount, 1);
    assert.equal(summary.totalAiRequestCount, 0);
    assert.deepEqual(lifecycle.aiBatchSummaries, [{
        requestCount: 0, partialRequestCount: 0, failedRequestCount: 0, failedItemIndexes: [], oversizedItemIndexes: [],
    }]);
});

test('completion counts are mutually exclusive and list failed units', async () => {
    const module = await import('../src/deepClean/lifecycle.js');
    const lifecycle = lifecycleFixture({
        run: {
            input: { characterKeys: ['fixture.png'], chats: [], processingMode: 'program-ai' },
            scanResult: { affectedItemIndexes: [0, 1, 2], affectedItemCount: 3, scannedItemCount: 3 },
        },
        aiBatchSummaries: [summarizeDeepCleanAiBatch({
            aiRequestPlan: { requests: [{}], oversizedItemIndexes: [] },
            aiFailedRequestIndexes: [0],
            aiFailedItemIndexes: [0, 1],
        })],
        applyResults: [{
            unitResults: [
                { status: 'applied', itemIndexes: [0], resourceType: 'character', resourceKey: 'fixture.png' },
                { status: 'failed', itemIndexes: [1], resourceType: 'chat', resourceKey: 'fixture.png/chat', error: 'fixture failure' },
            ],
        }],
    });
    const summary = module.deriveDeepCleanCompletionSummary(lifecycle);
    assert.equal(summary.appliedItemCount, 1);
    assert.equal(summary.failedItemCount, 1);
    assert.equal(summary.retainedOriginalItemCount, 1);
    assert.equal(summary.appliedItemCount + summary.failedItemCount + summary.retainedOriginalItemCount, 3);
    assert.equal(summary.aiFailedItemCount, 2);
    assert.equal(summary.aiFailedAppliedItemCount, 1);
    assert.equal(summary.aiFailedOriginalItemCount, 0);
    assert.equal(summary.aiFailedReviewItemCount, 1);
    assert.equal(summary.failedUnits.length, 1);
    assert.equal(summary.failedUnits[0].resourceKey, 'fixture.png/chat');
});

test('receipts group only affected positions by resource without keeping source, candidates or diagnostic identifiers', async () => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/summary.js');
    const item = (kind, locator, displayName) => ({ kind, locator, displayName, originalText: 'private-body' });
    const chat = { characterKey: 'one.png', chatId: 'private-branch', messageIndex: 35 };
    const run = {
        input: { characterKeys: ['one.png'], chats: [chat, { ...chat, characterKey: 'two.png' }],
            worldBookKeys: ['private-book'], personaKeys: ['private-user'], processingMode: 'program' },
        contentItems: [
            item('character-personality', { characterKey: 'one.png' }),
            item('user-message', chat),
            item('assistant-swipe', { ...chat, swipeIndex: 1 }),
            item('user-message', { ...chat, characterKey: 'two.png' }),
            { ...item('shujuku-cell', { ...chat, sheetKey: '表一', rowId: 0, columnKey: '姓名', isolationKey: '隔离区一' }), storageProtocol: 'v2' },
            item('embedded-world-book-entry', { characterKey: 'one.png', entryId: 0 }, '内嵌书'),
            item('persona-description', { personaKey: 'private-user' }),
            item('external-world-book-entry', { worldBookKey: 'private-book', entryKey: 0 }, '同名条目'),
            item('external-world-book-entry', { worldBookKey: 'private-book', entryKey: 1 }, '同名条目'),
        ],
        scanResult: { scannedItemCount: 9, affectedItemCount: 8, affectedItemIndexes: [1, 2, 3, 4, 5, 6, 7, 8],
            affectedByType: { Message: 3, Shujuku: 1, Character: 1, Persona: 1, 'World Book': 2 } },
    };
    const lifecycle = { run, aiBatchSummaries: [], applyResults: [
        { unitResults: [{ status: 'failed', resourceKey: 'private-branch', failureReason: 'conflict', itemIndexes: [1, 2], partialWrite: true }] },
        { unitResults: [{ status: 'applied', itemIndexes: [1, 3, 7] }] },
    ] };
    const summary = deriveDeepCleanCompletionSummary(lifecycle);
    assert.equal(summary.personaResourceCount, 1);
    assert.equal(summary.worldBookResourceCount, 1);
    assert.equal(summary.affectedByType.Message, 3);
    assert.equal(summary.saveGroups.length, 5);
    assert.deepEqual(summary.saveGroups[0].items.map(row => row.status), ['saved', 'review', 'retained']);
    assert.match(summary.saveGroups[0].items[0].position, /消息 36.*用户/u);
    assert.match(summary.saveGroups[0].items[1].position, /消息 36.*Swipe 2/u);
    assert.match(summary.saveGroups[0].items[2].position, /Shujuku V2.*隔离区一.*表一.*行 0.*姓名/u);
    assert.match(summary.saveGroups[1].name, /two\.png.*private-branch/u);
    assert.match(summary.saveGroups[2].items[0].position, /内嵌世界书.*内嵌书.*0/u);
    assert.match(summary.saveGroups[3].name, /private-user/u);
    assert.match(summary.saveGroups[4].items[0].position, /同名条目.*0/u);
    assert.notEqual(summary.saveGroups[4].items[0].position, summary.saveGroups[4].items[1].position);
    assert.deepEqual(summary.failedUnits[0].itemIndexes, [2]);
    assert.equal(summary.failedUnits[0].partialWrite, true);
    assert.equal(summary.failedUnits[0].failureReason, 'conflict');
    assert.doesNotMatch(JSON.stringify(summary), /private-body|originalText|性格/u);
    const record = createDeepCleanSafeDiagnostic({ input: run.input, scanResult: run.scanResult, summary });
    assert.doesNotMatch(JSON.stringify(record), /private-|saveGroups|failedUnits|隔离区一/u);
    const stopped = deriveDeepCleanCompletionSummary(lifecycle, { stopped: true });
    assert.equal(stopped.saveGroups[0].items[2].status, 'unconfirmed');
    assert.equal(stopped.unconfirmedItemCount, 4);
    assert.equal(stopped.retainedOriginalItemCount, undefined);
    const interrupted = createDeepCleanSafeDiagnostic({ input: run.input, scanResult: run.scanResult, summary: stopped });
    assert.equal(interrupted.summary.unconfirmedItemCount, 4);
    assert.equal(interrupted.summary.retainedOriginalItemCount, undefined);
    assert.equal(interrupted.summary.aiFailedReviewItemCount, undefined);
    assert.doesNotMatch(JSON.stringify(interrupted), /private-|saveGroups|failedUnits|隔离区一/u);
});

test('stopping after scan but before the first receipt leaves every hit unconfirmed', async t => {
    const { requestDeepCleanStop } = await import('../src/deepClean/lifecycle.js');
    const previous = { ...deepCleanRuntimeState };
    t.after(() => Object.assign(deepCleanRuntimeState, previous));
    deepCleanRuntimeState.deepCleanPhase = 'review';
    deepCleanRuntimeState.deepCleanSelection = lifecycleFixture({
        run: { input: { processingMode: 'program', characterKeys: [], chats: [] },
            scanResult: { affectedItemIndexes: [2], affectedItemCount: 1, scannedItemCount: 3 } },
    });
    let summary;
    requestDeepCleanStop(value => { summary = value; });
    assert.equal(summary.unconfirmedItemCount, 1);
    assert.equal(summary.retainedOriginalItemCount, undefined);
    assert.equal(deepCleanRuntimeState.deepCleanSelection, null);
});

test('AI changes and unchanged replies compare with the program candidate, independent of review decisions', async t => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/lifecycle.js');
    installFakeHost({ t });
    const run = planningRun(['A', 'B']);
    Object.assign(run.input, { characterKeys: [], chats: [] });
    run.contentItems[0].originalText = 'before program edits';
    run.input.aiConnection = { baseUrl: 'https://fixture.invalid', apiKey: 'fixture', model: 'fixture' };
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    t.after(installTavernHelper(async () => '{"item-0-hit-1":"A","item-1-hit-1":"X"}'));
    const result = await executeDeepCleanAiRequests(run);
    run.scanResult = { scannedItemCount: 2, affectedItemCount: 2, affectedItemIndexes: [0, 1] };
    const summary = deriveDeepCleanCompletionSummary(lifecycleFixture({
        run, aiBatchSummaries: [summarizeDeepCleanAiBatch({ ...run, ...result })], applyResults: [],
    }));
    assert.equal(summary.aiChangedItemCount, 1);
    assert.equal(summary.aiUnchangedItemCount, 1);
    assert.equal(summary.retainedOriginalItemCount, 2);
    assert.equal(summary.aiFailedItemCount, 0);
    const diagnostic = createDeepCleanSafeDiagnostic({ summary });
    assert.equal(diagnostic.summary.aiUnchangedItemCount, 1);
    assert.equal(diagnostic.summary.aiChangedItemCount, 1);
});

test('AI item validation distinguishes partial, failed and successful requests without discarding valid edits', async (t) => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/lifecycle.js');
    t.after(installGlobals({ Luker: undefined, CultivationRuleRouter: undefined }));
    const responses = [{ 'item-0-hit-1': 'valid' }, {}, { 'item-3-hit-1': 'valid' }];
    t.after(installTavernHelper(async () => JSON.stringify(responses.shift())));
    const requestItem = itemIndex => ({
        itemIndex, requestSource: 'x', sourceSegments: [{ start: 0, end: 1 }],
        rewriteItems: [{ id: `item-${itemIndex}-hit-1`, text: 'x', relativeStart: 0, segmentIndex: 0, matches: [] }],
    });
    const run = {
        input: {
            preset: { aiRewrite: {} }, processingMode: 'program-ai', characterKeys: [], chats: [],
            aiConnection: { baseUrl: 'https://fixture.invalid', apiKey: 'fixture', model: 'fixture', maxRetries: 0 },
        },
        contentItems: [0, 1, 2, 3].map(() => ({ originalText: 'x' })),
        scanResult: { affectedItemIndexes: [0, 1, 2, 3], affectedItemCount: 4, scannedItemCount: 4 },
        programProposedResults: [],
        aiRequestPlan: {
            requests: [[0, 1], [2], [3]].map(indexes => ({ requestItems: indexes.map(requestItem) })),
            oversizedItemIndexes: [],
        },
    };
    const result = await executeDeepCleanAiRequests(run);
    assert.deepEqual(result.aiProposedResults.map(item => item.itemIndex), [0, 3]);
    assert.deepEqual(result.aiFailedItemIndexes, [1, 2]);
    assert.deepEqual(result.aiFailedRequestIndexes, [1]);
    assert.deepEqual(result.aiFailureCounts, { id_mismatch: 2 });
    const summary = deriveDeepCleanCompletionSummary(lifecycleFixture({
        run, aiBatchSummaries: [summarizeDeepCleanAiBatch({ ...run, ...result })],
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [0, 1, 3] }] }],
    }));
    assert.equal(summary.totalAiRequestCount, 3);
    assert.equal(summary.aiAttemptCount, 3);
    assert.deepEqual(summary.recentAiFailures.map(r => r.itemCount), [1, 2]);
    assert.deepEqual(summary.aiFailureCounts, { id_mismatch: 2 });
    assert.equal(summary.successfulAiRequestCount, 1);
    assert.equal(summary.partialAiRequestCount, 1);
    assert.equal(summary.failedAiRequestCount, 1);
    assert.equal(summary.aiFailedItemCount, 2);
    assert.equal(summary.aiFailedAppliedItemCount, 1);
    assert.equal(summary.aiFailedOriginalItemCount, 1);
    assert.equal(summary.appliedItemCount, 3);
    assert.equal(summary.retainedOriginalItemCount, 1);
    assert.equal(summary.failedItemCount, 0);
});

test('applied fallback after a partial AI failure still produces a safe failure diagnostic', async (t) => {
    const { runDeepCleanApply } = await import('../src/deepClean/lifecycle.js');
    installFakeHost({ t });
    let stored;
    t.after(installGlobals({ localStorage: { getItem: () => stored, setItem: (_, value) => { stored = value; } } }));
    t.after(() => {
        deepCleanRuntimeState.deepCleanSelection = null;
        deepCleanRuntimeState.deepCleanPhase = null;
    });
    deepCleanRuntimeState.deepCleanPhase = 'review';
    deepCleanRuntimeState.deepCleanSelection = lifecycleFixture({
        diagnosticStartedAt: Date.now(),
        currentReviewSession: { reviewItemIndexes: [] },
        run: {
            input: { processingMode: 'program-ai', characterKeys: [], chats: [] },
            scanResult: { affectedItemIndexes: [0, 1], affectedItemCount: 2, scannedItemCount: 2 },
        },
        aiBatchSummaries: [summarizeDeepCleanAiBatch({
            aiRequestPlan: { requests: [{ prompt: 'private-marker' }], oversizedItemIndexes: [] },
            aiFailedRequestIndexes: [], aiPartialRequestIndexes: [0], aiFailedItemIndexes: [1],
        })],
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [0, 1] }] }],
    });
    const { summary } = await runDeepCleanApply();
    assert.equal(summary.appliedItemCount, 2);
    assert.equal(summary.hasFailures, true);
    const { latestFailure, lastSuccess } = getDeepCleanDiagnosticSlots();
    assert.equal(lastSuccess, null);
    assert.equal(latestFailure.failureCode, 'completed_with_failures');
    assert.equal(latestFailure.summary.successfulAiRequestCount, 0);
    assert.equal(latestFailure.summary.partialAiRequestCount, 1);
    assert.equal(latestFailure.summary.aiFailedItemCount, 1);
    assert.equal(latestFailure.summary.aiFailedAppliedItemCount, 1);
    assert.equal(latestFailure.summary.aiFailedReviewItemCount, 0);
    assert.equal(latestFailure.summary.unconfirmedItemCount, undefined);
    assert.doesNotMatch(stored, /private-marker/);
});

test('diagnostics retain effective AI batch mode and reject unsafe timestamps, models and misplaced outcomes', () => {
    const record = createDeepCleanSafeDiagnostic({
        outcome: 'failure', startedAt: 100, endedAt: 200,
        input: {
            ...builtinPlanningRun([1]).input, processingMode: 'program-ai',
            aiConnection: { model: 'https://private.invalid/?key=private' },
        },
    });
    assert.equal(record.mode.aiBatchMode, 'stable');
    for (const aiBatchMode of ['conservative', 'stable', 'balanced', 'preset', 'unknown', 'constructor', ['stable']]) {
        const projected = projectDeepCleanSafeDiagnostic({ ...record, mode: { ...record.mode, aiBatchMode } });
        const allowed = ['conservative', 'stable', 'balanced', 'preset'].includes(aiBatchMode);
        assert.equal(projected.mode.aiBatchMode, allowed ? aiBatchMode : undefined);
    }
    assert.doesNotMatch(JSON.stringify(record), /private/);
    const old = { ...record, startedAt: 'private', endedAt: ['private'], mode: { model: 'fixture/model-1:free' } };
    const storage = { getItem: () => JSON.stringify({
        schemaVersion: 1, lastSuccess: record,
        recentFailures: [{ ...record, outcome: 'success' }, old, record],
    }) };
    const { latestFailure, previousFailure, lastSuccess } = getDeepCleanDiagnosticSlots(storage);
    assert.equal(lastSuccess, null);
    assert.equal(latestFailure.mode.model, 'fixture/model-1:free');
    assert.equal(latestFailure.mode.aiBatchMode, undefined);
    assert.doesNotMatch(JSON.stringify(latestFailure), /private/);
    assert.deepEqual(previousFailure, record);
});

test('safe diagnostic storage only keeps known AI and write reasons, HTTP codes and numeric peaks', () => {
    let raw;
    const storage = { setItem: (_, value) => { raw = value; }, getItem: () => raw };
    const record = createDeepCleanSafeDiagnostic({
        outcome: 'failure', terminalStage: 'complete',
        summary: {
            aiFailureCounts: { timeout: 2, http_429: 1, http_612: 1, private: 4, invalid_json: -1, id_mismatch: 'private' },
            aiRequestMax: { itemCount: 2, targetCount: 3, promptLength: 30, responseLength: 5, private: 99 },
            aiFailedOriginalItemCount: 1, aiFailedAppliedItemCount: 2,
            writeFailureCounts: { conflict: 1, http_409: 2, timeout: 1, private: 2, http_612: 3 },
        },
    });
    recordDeepCleanFailure(record, storage);
    assert.doesNotMatch(raw, /private|http_612/);
    const tampered = JSON.parse(raw);
    tampered.recentFailures[0].summary.aiFailureCounts.private = 1;
    raw = JSON.stringify(tampered);
    assert.deepEqual(getDeepCleanDiagnosticSlots(storage).latestFailure.summary, {
        aiFailureCounts: { timeout: 2, http_429: 1 },
        aiRequestMax: { itemCount: 2, targetCount: 3, promptLength: 30, responseLength: 5 },
        aiFailedOriginalItemCount: 1, aiFailedAppliedItemCount: 2,
        writeFailureCounts: { conflict: 1, http_409: 2 },
    });
});

test('recovered groups count as success while diagnostics retain the actual attempts across batches', async t => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/lifecycle.js');
    installFakeHost({ t });
    const run = planningRun(['A', 'B']);
    Object.assign(run.input, { characterKeys: [], chats: [], aiConnection: { baseUrl: 'https://fixture.invalid', apiKey: 'fixture', model: 'fixture' } });
    run.scanResult = { scannedItemCount: 2, affectedItemCount: 2, affectedItemIndexes: [0, 1] };
    const replies = [' ', '{"item-0-hit-1":"X"}', '{', '{"item-1-hit-1":"B"}'];
    t.after(installTavernHelper(async () => replies.shift()));
    const lifecycle = lifecycleFixture({ run });
    for (const index of [0, 1]) {
        const batch = { ...run, aiRequestPlan: planDeepCleanAiRequests(run, [index]) };
        lifecycle.aiBatchSummaries.push(summarizeDeepCleanAiBatch({ ...batch, ...await executeDeepCleanAiRequests(batch) }));
    }
    const summary = deriveDeepCleanCompletionSummary(lifecycle);
    assert.equal(summary.hasFailures, false);
    assert.equal(summary.totalAiRequestCount, 2);
    assert.equal(summary.successfulAiRequestCount, 2);
    assert.equal(summary.aiChangedItemCount, 1);
    assert.equal(summary.aiUnchangedItemCount, 1);
    const diagnostic = createDeepCleanSafeDiagnostic({ summary });
    assert.equal(diagnostic.summary.aiAttemptCount, 4);
    assert.equal(diagnostic.summary.aiRecoveryCount, 2);
    assert.equal(diagnostic.summary.aiRecoveredRequestCount, 2);
    assert.deepEqual(diagnostic.summary.aiRequestSettings, { configuredMaxTokens: 0, requestMaxTokens: 'unset', thinkingMode: 'default' });
    assert.deepEqual(diagnostic.summary.aiFailureCounts, { whitespace_response: 1, invalid_json: 1 });
});

test('recent failure details are bounded across batches and only store safe measurements', async () => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/lifecycle.js');
    const input = { processingMode: 'program-ai', characterKeys: [], chats: [] };
    const summary = deriveDeepCleanCompletionSummary(lifecycleFixture({
        run: { input, scanResult: { affectedItemIndexes: [] } },
        aiBatchSummaries: Array.from({ length: 12 }, (_, i) => summarizeDeepCleanAiBatch({
            aiRequestPlan: { requests: [{}], oversizedItemIndexes: [] },
            aiFailedRequestIndexes: [0], aiFailedItemIndexes: [i], aiAttemptCount: 1,
            aiFailureCounts: { output_truncated: 1 },
            recentAiFailures: [{ reason: 'output_truncated', finishReason: 'length', contentLength: i,
                streaming: false, prompt: 'private', contentType: 'private', completionTokens: -1 }],
        })),
    }));
    const report = createDeepCleanSafeDiagnostic({ input, summary, outcome: 'failure' });
    assert.equal(report.summary.aiAttemptCount, 12);
    assert.deepEqual(report.summary.aiFailureCounts, { output_truncated: 12 });
    assert.equal(report.summary.recentAiFailures.length, 10);
    assert.deepEqual(report.summary.recentAiFailures[0], {
        reason: 'output_truncated', finishReason: 'length', contentLength: 11, streaming: false,
    });
    assert.doesNotMatch(JSON.stringify(report), /private/);
});

test('completion aggregates AI requests across batches and counts each affected item once', async () => {
    const { deriveDeepCleanCompletionSummary } = await import('../src/deepClean/lifecycle.js');
    const lifecycle = lifecycleFixture({
        run: {
            input: { processingMode: 'program-ai', characterKeys: [], chats: [] },
            scanResult: { affectedItemIndexes: [0, 1, 2], affectedItemCount: 3, scannedItemCount: 4 },
        },
        aiBatchSummaries: [0, 1].map(index => summarizeDeepCleanAiBatch({
            aiRequestPlan: { requests: [{}], oversizedItemIndexes: index ? [2] : [] },
            aiFailedRequestIndexes: index ? [] : [0],
            aiPartialRequestIndexes: index ? [0] : [],
            aiFailedItemIndexes: [index],
            aiFailureCounts: { id_mismatch: 1 },
            aiRequestMax: { itemCount: index + 1, targetCount: 4 - index, promptLength: 20, responseLength: 5 },
        })),
        applyResults: [
            { unitResults: [{ status: 'failed', itemIndexes: [0, 1], resourceKey: 'first' }] },
            { unitResults: [{ status: 'applied', itemIndexes: [0] }] },
        ],
    });
    const summary = deriveDeepCleanCompletionSummary(lifecycle);
    assert.equal(summary.totalAiRequestCount, 2);
    assert.deepEqual(summary.aiFailureCounts, { id_mismatch: 2 });
    assert.deepEqual(summary.aiRequestMax, { itemCount: 2, targetCount: 4, promptLength: 20, responseLength: 5 });
    assert.equal(summary.successfulAiRequestCount, 0);
    assert.equal(summary.partialAiRequestCount, 1);
    assert.equal(summary.failedAiRequestCount, 1);
    assert.equal(summary.oversizedAiItemCount, 1);
    assert.equal(summary.aiFailedAppliedItemCount, 1);
    assert.equal(summary.appliedItemCount, 1);
    assert.equal(summary.failedItemCount, 1);
    assert.equal(summary.retainedOriginalItemCount, 1);
    assert.equal(summary.failedUnitCount, 1);
    assert.equal(summary.hasFailures, true);
    summary.failedUnits[0].itemIndexes.pop();
    assert.deepEqual(lifecycle.applyResults[0].unitResults[0].itemIndexes, [0, 1]);
});

test('a failed lookahead reports the error after review instead of returning a user stop', async (t) => {
    const { runDeepCleanApply } = await import('../src/deepClean/lifecycle.js');
    installFakeHost({ t });
    deepCleanRuntimeState.deepCleanPhase = 'review';
    deepCleanRuntimeState.deepCleanSelection = lifecycleFixture({
        diagnosticStartedAt: Date.now(),
        currentReviewSession: { reviewItemIndexes: [] },
        lookahead: { error: new Error('fixture lookahead failure') },
        run: {
            input: { processingMode: 'program', characterKeys: [], chats: [] },
            scanResult: { affectedItemIndexes: [], affectedItemCount: 0, scannedItemCount: 0 },
        },
    });
    t.after(() => {
        deepCleanRuntimeState.deepCleanPhase = null;
        deepCleanRuntimeState.deepCleanSelection = null;
    });
    await assert.rejects(runDeepCleanApply(), /fixture lookahead failure/);
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'error');
    assert.equal(deepCleanRuntimeState.deepCleanSelection, null);
});

for (const action of ['replace', 'stop', 'stop-and-reopen']) {
    test(`review apply respects run ownership while waiting for edits: ${action}`, async (t) => {
        const { runDeepCleanApply, requestDeepCleanStop } = await import('../src/deepClean/lifecycle.js');
        installFakeHost({ t });
        const previous = lifecycleFixture({
            currentReviewSession: { reviewItemIndexes: [] },
            run: {
                input: { processingMode: 'program', characterKeys: [], chats: [] },
                scanResult: { affectedItemIndexes: [], affectedItemCount: 0, scannedItemCount: 0 },
            },
        });
        deepCleanRuntimeState.deepCleanPhase = 'review';
        deepCleanRuntimeState.deepCleanSelection = previous;
        t.after(() => {
            deepCleanRuntimeState.deepCleanPhase = null;
            deepCleanRuntimeState.deepCleanSelection = null;
        });
        const progress = [];
        const pending = runDeepCleanApply({ onProgress: value => progress.push(value) });
        if (action !== 'replace') requestDeepCleanStop();
        const next = lifecycleFixture();
        if (action !== 'stop') {
            deepCleanRuntimeState.deepCleanSelection = next;
            deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
        }
        const result = await pending;
        assert.deepEqual(progress, []);
        assert.deepEqual(previous.applyResults, []);
        if (action === 'stop') {
            assert.deepEqual(result, { stopped: true, nextSession: null });
            assert.equal(deepCleanRuntimeState.deepCleanPhase, 'stopped');
        } else {
            assert.equal(result, null);
            assert.equal(deepCleanRuntimeState.deepCleanSelection, next);
            assert.equal(deepCleanRuntimeState.deepCleanPhase, 'initial-selection');
        }
    });
}

test('unit batch reporting distinguishes partial and total failure', async () => {
    const module = await import('../src/deepClean/lifecycle.js');
    assert.equal(module.getDeepCleanUnitBatchStage([{ status: 'applied' }]), 'batch-applied');
    assert.equal(module.getDeepCleanUnitBatchStage([{ status: 'applied' }, { status: 'failed' }]), 'batch-partial');
    assert.equal(module.getDeepCleanUnitBatchStage([{ status: 'failed' }]), 'batch-failed');
    assert.equal(module.shouldAbortDeepCleanDirectApply([{ status: 'failed' }, { status: 'failed' }]), true);
    assert.equal(module.shouldAbortDeepCleanDirectApply([{ status: 'applied' }, { status: 'failed' }]), false);
});

test('any complete EJS tag is treated as template content', async () => {
    const module = await import('../src/deepClean/contentItems.js');
    assert.equal(module.isSuspectedEjsTemplate('plain text'), false);
    assert.equal(module.isSuspectedEjsTemplate('single <%= value %> tag'), true);
    assert.equal(module.isSuspectedEjsTemplate('before <% if (x) { } %> after'), true);
    assert.equal(module.isSuspectedEjsTemplate('unclosed <% tag'), false);
});
