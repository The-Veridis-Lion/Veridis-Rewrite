import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectLatestScope, getScopeConflict } from '../src/scope/inspection.js';
import { installFakeHost, makeSettings } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';

function fixture(t, text, overrides = {}) {
    const settings = makeSettings({
        rules: [{ subRules: ['program', 'ai'].map(rewriteMode => ({
            mode: 'text', targets: ['X'], replacements: ['A', 'B'], rewriteMode,
        })) }],
        ...overrides,
    });
    const chat = [{ is_user: false, mes: text }, { is_user: true, mes: 'X' }];
    const forbidden = t.mock.fn(() => { throw Error('unexpected side effect'); });
    installFakeHost({ t, chat, settings, context: { saveChat: forbidden } });
    t.after(installGlobals({ fetch: forbidden, TavernHelper: { generateRaw: forbidden } }));
    return { chat, settings, forbidden };
}

test('local scope inspection counts nested pairs once per active row without returning private text or drawing candidates', t => {
    const { settings, chat, forbidden } = fixture(t,
        'privateText<content>X<keep>X<think>X</think></keep><thinking>X</thinking><open>X</content>', {
            scopeTags: ['keep', 'think', 'thinking', 'open'].map(name => ({ startTag: '<' + name + '>' })),
        });
    settings.aiRewrite.enabled = false;
    const before = structuredClone({ settings, chat });
    t.mock.method(Math, 'random', forbidden);
    const report = inspectLatestScope();
    assert.equal(report.mode, 'protect');
    assert.equal(report.body, '<content>');
    assert.equal(report.tags.length, 3);
    assert.deepEqual(report.tags.map(tag => tag.matched), [true, true, false]);
    assert.equal(report.programHits, 2);
    assert.equal(report.aiHits, 2);
    assert.equal(report.aiEnabled, false);
    assert.doesNotMatch(JSON.stringify(report), /privateText|<content>X/);
    assert.deepEqual({ settings, chat }, before);
    assert.equal(forbidden.mock.callCount(), 0);
});

test('body conflicts use the current XML name and distinguish a protected body from missing pairs and empty selection', t => {
    const { settings, chat } = fixture(t, '<main>X</main>', { scopeTags: [{ startTag: '<main>' }] });
    settings.aiRewrite.xmlScopeTag = 'main';
    assert.equal(getScopeConflict(settings), '<main>');
    assert.match(inspectLatestScope().aiReason, /保护/);
    chat[0].mes = 'X';
    assert.match(inspectLatestScope().aiReason, /未找到.*<main>/);
    settings.scopeTagMode = 'cleanse-inside';
    assert.equal(getScopeConflict(settings), '');
    assert.match(inspectLatestScope().programReason, /未找到/);
    settings.scopeTags[0].enabled = false;
    assert.match(inspectLatestScope().programReason, /未启用/);
    settings.scopeTagMode = 'protect';
    assert.equal(getScopeConflict(settings), '');
    settings.scopeTags[0].enabled = true;
    settings.aiRewrite.xmlScopeTag = '';
    assert.equal(getScopeConflict(settings), '');
    assert.equal(inspectLatestScope().aiHits, 1);
});

test('inspection distinguishes eligible text with zero hits from comments, code and variable exclusions', t => {
    const { settings, chat } = fixture(t, '<content><!--X-->`X`<UpdateVariable>X</UpdateVariable></content>');
    settings.aiRewrite.protectXmlComments = true;
    const report = inspectLatestScope();
    assert.equal(report.programHits, 3);
    assert.equal(report.aiHits, 0);
    assert.match(report.aiReason, /没有可改写/);
    chat[0].mes = '<content>Y</content>';
    assert.match(inspectLatestScope().aiReason, /未命中/);
    assert.match(inspectLatestScope().programReason, /未命中/);
});

test('inspection does not silently use an older reply for a pending branch or inspect user/system messages', t => {
    const { chat } = fixture(t, 'X');
    chat.push({ is_user: false, mes: '...' });
    assert.match(inspectLatestScope().reason, /空|生成/);
    chat.splice(0, chat.length, { is_user: true, mes: 'X' }, { is_system: true, mes: 'X' });
    assert.match(inspectLatestScope().reason, /暂无助手回复/);
});
