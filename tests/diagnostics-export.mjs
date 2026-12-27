import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { initAppContext } from '../src/host/appContext.js';
import { bindDiagnosticsEvents } from '../src/diagnostics/events.js';
import { clearAiRewriteDebugLog, getAiRewriteDebugDisplayText, recordAiRewriteDebug } from '../src/diagnostics/runtimeLog.js';
import { extensionName } from '../src/settings/defaults.js';
import { beginAiCommunication, clearAiCommunicationRecords, getAiCommunicationRecords, recordAiCommunicationFailure, recordAiCommunicationSuccess } from '../src/aiRewrite/communicationMonitor.js';
import { deepCleanDiagnosticsStorageKey, recordDeepCleanFailure, recordDeepCleanSuccess } from '../src/deepClean/diagnostics.js';
import { diagnosticList } from './helpers/diagnostics.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { installFakeHost, installTavernHelper } from './helpers/host.mjs';
import { deferred } from './helpers/async.mjs';
import { requestAiRewrite } from '../src/aiRewrite/generation.js';

const originalLuker = Object.getOwnPropertyDescriptor(globalThis, 'Luker');
after(() => assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'Luker'), originalLuker));

function setup(t, host = 'Luker') {
    const { restore: restoreHost } = installFakeHost();
    const files = [], copies = [], messages = [];
    const handlers = new Map();
    const confirmations = [];
    const store = new Map();
    const stub = {
        off() { return this; },
        on(type, selector, action) {
            handlers.set(type + selector, action);
            return this;
        },
        remove() {}, attr() {}, append() {}, find() { return this; },
        text(value) { messages.push(value); return this; },
    };
    const restore = installGlobals({
        document: { querySelector: () => null }, window: { setTimeout() {} }, $: selector => {
            if (selector === '#blai-risk-confirm-text') return { text(value) { confirmations.push(value); } };
            if (selector === '#blai-risk-confirm-ok' || selector === '#blai-risk-confirm-cancel') {
                return { text() { return this; }, on(_, handler) { handlers.set(selector, handler); } };
            }
            return stub;
        },
        Luker: host === 'Luker' ? { getContext() {} } : undefined,
        __veridisAiRewriteLog: undefined,
        localStorage: {
            getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
            removeItem: key => store.delete(key),
        },
    });
    initAppContext({
        copyText: value => copies.push(JSON.parse(value)),
        download: (text, name, type) => files.push({ data: JSON.parse(text), name, type }),
        getExtensionVersion: () => '3.10.3',
    });
    t.after(() => {
        clearAiRewriteDebugLog();
        clearAiCommunicationRecords();
        clearAiCommunicationRecords('deep-clean');
        restoreHost();
    });
    t.after(restore);
    clearAiRewriteDebugLog();
    bindDiagnosticsEvents();
    const click = (id, accept = true) => {
        const count = confirmations.length;
        const result = handlers.get('click' + (id.startsWith('#') ? id : '#blai-diagnostics-' + id))();
        if (confirmations.length !== count) handlers.get(accept ? '#blai-risk-confirm-ok' : '#blai-risk-confirm-cancel')();
        return result;
    };
    const change = (id, target) => handlers.get('change' + id).call(target);
    return { files, copies, messages, store, click, change, confirmations };
}

test('runtime export and clipboard keep the same ordered safe events, excluding AI context and identities', async t => {
    const { files, copies, click } = setup(t);
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 2, requestJson: 'privatePrompt', response: 'privateResponse' });
    recordAiRewriteDebug('fetch-start', {
        generationId: 'generation-3', chatId: 'privateChat', index: 0, promptLength: 25, model: 'privateModel',
        transport: 'sillytavern-chat-completions-proxy', extra: { body: 'privateBody' }, custom_headers: 'privateKey',
    });
    recordAiRewriteDebug('request-error', { group: 'batch-2', status: 429, reason: '请求失败 (HTTP 429)' }, 'warn');
    recordAiRewriteDebug('incremental-save', {
        outcome: 'discarded-chat-switch', currentIdentity: 'privateChat', queuedIdentity: 'privateEarlier', hasPending: false,
    });
    recordAiRewriteDebug('v1-migration-applied-mutation-failed', { characterKey: 'privateName', chatId: 'privateChat' }, 'warn');
    recordAiRewriteDebug('shujuku-program-check', { result: 'partial', reason: 'row-validation-failed' }, 'warn');
    recordAiRewriteDebug('fallback-applied', { trigger: 'incomplete-config' }, 'warn');
    recordAiRewriteDebug('private-stage', { reason: 'privateReason', privateField: 7 });
    await click('export-log');
    await click('copy-log');
    assert.equal(files.length, 1);
    const { name, type, data } = files[0];
    assert.match(name, /^blai-runtime-log-[\dTZ.-]+\.json$/);
    assert.equal(type, 'application/json');
    assert.equal(data.kind, 'runtime-log');
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.host, 'Luker');
    assert.equal(data.pluginVersion, '3.10.3');
    assert.equal(new Date(data.exportedAt).toISOString(), data.exportedAt);
    assert.deepEqual(data.events, copies[0]);
    assert.deepEqual(data.events[0].details, {
        generationId: 'generation-3', index: 0, promptLength: 25, transport: 'sillytavern-chat-completions-proxy',
    });
    assert.equal(data.events[1].level, 'warn');
    assert.equal(data.events[1].details.status, 429);
    assert.equal(data.events[1].details.group, 'batch-2');
    assert.deepEqual(data.events[2].details, { outcome: 'discarded-chat-switch', hasPending: false });
    assert.equal(data.events[3].stage, 'v1-migration-applied-mutation-failed');
    assert.equal(data.events[4].details.reason, 'row-validation-failed');
    assert.equal(data.events[5].details.trigger, 'incomplete-config');
    assert.equal(data.events[6].stage, 'unknown');
    assert.doesNotMatch(JSON.stringify([files, copies]), /private|recentFailures/);
});

test('cancelling a clear keeps both the current log and the named context source', async t => {
    const { click, confirmations } = setup(t);
    recordAiRewriteDebug('fetch-start');
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 2, requestJson: '{}', response: 'sample' });
    await click('clear-log', false);
    await click('#blai-ai-monitor-clear', false);
    assert.match(confirmations[0], /运行日志/u);
    assert.match(confirmations[1], /日常改写/u);
    assert.match(getAiRewriteDebugDisplayText(), /fetch-start/u);
    assert.equal(getAiCommunicationRecords().length, 1);
});

test('confirming clears only runtime logs, including the visible output and pending writes', async t => {
    const { files, copies, messages, store, click } = setup(t);
    const output = diagnosticList();
    const attributes = new Map();
    document.getElementById = id => id === 'blai-ai-debug-log' ? output : null;
    document.documentElement = {
        setAttribute: (key, value) => attributes.set(key, value),
        removeAttribute: key => attributes.delete(key),
    };
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 2, requestJson: '{}', response: '{}' });
    recordDeepCleanFailure({ schemaVersion: 1, outcome: 'failure', terminalStage: 'scan', failureCode: 'scan_failed' });
    const diagnostic = store.get(deepCleanDiagnosticsStorageKey);
    assert.ok(diagnostic);
    recordAiRewriteDebug('run-start');
    await Promise.resolve();
    const group = output.children[0];
    group.toggle(true);
    const step = group.section('开始改写');
    step.toggle(true);
    assert.match(step.section('技术详情').toggle(true), /run-start/);
    assert.equal(attributes.size, 1);
    recordAiRewriteDebug('request-group');
    await click('clear-log');
    assert.deepEqual(messages, ['运行日志已清空']);
    assert.equal(output.children.length, 0);
    assert.match(output.textContent, /暂无运行日志/u);
    assert.equal(attributes.size, 0);
    assert.deepEqual(globalThis.__veridisAiRewriteLog, []);
    assert.deepEqual([...store], [[deepCleanDiagnosticsStorageKey, diagnostic]]);
    assert.equal(getAiCommunicationRecords().length, 1);
    await click('copy-log');
    await click('export-log');
    assert.deepEqual([copies, files], [[], []]);
});

test('clearing logs warns when local deletion is denied and keeps old events out of exports', async t => {
    const { files, messages, click } = setup(t);
    recordAiRewriteDebug('run-start');
    await Promise.resolve();
    t.mock.method(localStorage, 'removeItem', () => { throw new Error('private'); });
    await click('clear-log');
    assert.match(messages[0], /未能清除本地/);
    assert.doesNotMatch(messages[0], /private/);
    await click('export-log');
    assert.equal(files.length, 0);
});

test('an in-flight request can be cleared before the first reply, without enabling export', async t => {
    const { click } = setup(t);
    const clear = {}, download = {};
    const nodes = {
        'blai-diagnostics-workspace': { getAttribute: () => 'false' },
        'blai-ai-monitor-output': diagnosticList(),
        'blai-ai-monitor-clear': clear,
        'blai-ai-monitor-export': download,
    };
    document.getElementById = id => nodes[id];
    clearAiCommunicationRecords();
    assert.equal(clear.disabled, true);
    const finish = beginAiCommunication('{}', 'fixture');
    assert.equal(clear.disabled, false);
    assert.equal(download.disabled, true);
    await click('#blai-ai-monitor-clear');
    assert.equal(clear.disabled, true);
    finish({ response: 'late' });
    assert.deepEqual(getAiCommunicationRecords(), []);
});

test('clearing AI context updates only its panel without touching either diagnostic log', async t => {
    const { store, messages, click } = setup(t);
    const output = diagnosticList();
    const workspace = { getAttribute: () => 'false' };
    document.getElementById = id => id === 'blai-ai-monitor-output' ? output : id === 'blai-diagnostics-workspace' ? workspace : null;
    recordAiRewriteDebug('run-start');
    recordDeepCleanFailure({ schemaVersion: 1, outcome: 'failure', terminalStage: 'scan', failureCode: 'scan_failed' });
    await Promise.resolve();
    const before = [...store];
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 2, requestJson: '{}', response: '<fixture reply>' });
    const first = output.children[0];
    assert.doesNotMatch(first.innerHTML, /fixture reply/);
    const expanded = first.toggle(true);
    assert.doesNotMatch(expanded, /<fixture reply>/);
    assert.match(first.innerHTML, /已收到回复/u);
    const reply = first.section('AI 返回的内容');
    assert.equal(reply.toggle(true), '<fixture reply>');
    assert.doesNotMatch(reply.innerHTML, /fixture reply/u);
    assert.equal(reply.toggle(false), '');
    assert.doesNotMatch(expanded, /【AI 请求记录 · 开始】|【本次请求记录 · 结束】/u);
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 3, requestJson: '{}', response: 'next' });
    assert.equal(output.children[1], first);
    assert.equal(first.open, true);
    assert.equal(first.toggle(false), '');
    await click('#blai-ai-monitor-clear');
    assert.deepEqual(getAiCommunicationRecords(), []);
    assert.match(output.textContent, /暂无请求记录/u);
    assert.deepEqual(messages, ['日常改写请求记录已清空']);
    assert.match(getAiRewriteDebugDisplayText(), /run-start/);
    assert.deepEqual([...store], before);
});

for (const status of [200, 429]) {
    test(`clearing AI context ignores late HTTP ${status} without cancelling the rewrite or hiding new requests`, async t => {
        const { click } = setup(t);
        const pending = deferred();
        const reply = text => Response.json({ choices: [{ message: { content: text } }] });
        const fetch = t.mock.method(globalThis, 'fetch', async () => reply('new'));
        fetch.mock.mockImplementationOnce(() => pending.promise);
        const first = requestAiRewrite('first', {});
        assert.equal(fetch.mock.callCount(), 1);
        await click('#blai-ai-monitor-clear');
        assert.equal(await requestAiRewrite('second', {}), 'new');
        pending.resolve(status === 200 ? reply('old') : new Response(null, { status }));
        if (status === 200) assert.equal(await first, 'old');
        else await assert.rejects(first, { status });
        assert.deepEqual(getAiCommunicationRecords().map(record => record.response), ['new']);
    });
}

for (const host of ['Luker', 'SillyTavern Web']) {
    test(host + ' AI context export keeps prompt and reply separate from settings, logs and storage', async t => {
        const { files, copies, store, click } = setup(t, host);
        const prompt = 'fixture prompt\n第二行';
        const response = '{"id":"fixture reply"}';
        if (host === 'Luker') {
            t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: response } }] }));
        } else {
            t.after(installTavernHelper(async () => response));
        }
        await requestAiRewrite(prompt, {
            model: 'privateModel', baseUrl: 'https://private.invalid', apiKey: 'privateKey',
            additionalParameters: '{"options":{"authorization":"privateToken"}}',
        });
        assert.doesNotMatch(getAiCommunicationRecords()[0].requestJson, /privateToken/);
        recordAiCommunicationFailure({
            startedAt: 1, endedAt: 3, requestJson: 'privateMalformed', endpoint: 'privateEndpoint',
            context: { chatId: 'privateChat' }, error: { name: 'privateName', message: 'privateError', status: 429 },
        });
        recordDeepCleanFailure({ schemaVersion: 1, outcome: 'failure', terminalStage: 'scan', failureCode: 'scan_failed' });
        recordAiRewriteDebug('run-start');
        await Promise.resolve();
        const before = [...store];
        await click('#blai-ai-monitor-export');
        assert.equal(files.length, 1);
        const { data, name, type } = files[0];
        assert.match(name, /^blai-ai-context-[\dTZ.-]+\.json$/);
        assert.equal(type, 'application/json');
        assert.equal(data.kind, 'ai-context');
        assert.equal(data.host, host);
        assert.deepEqual(data.records.map(record => record.status), ['failed', 'succeeded']);
        assert.equal(data.records[0].error.status, 429);
        assert.equal(data.records[0].durationMs, 2);
        assert.equal(data.records[1].prompt, prompt);
        assert.equal(data.records[1].response, response);
        assert.equal(data.records[1].timestamp, getAiCommunicationRecords()[1].timestamp);
        assert.doesNotMatch(JSON.stringify(files), /private|requestJson|generation_id|recentFailures|run-start/);
        assert.deepEqual([...store], before);
        assert.deepEqual(copies, []);
        await click('export-log');
        await click('export-failures');
        assert.equal(files.length, 3);
        assert.doesNotMatch(JSON.stringify([files.slice(1), before]), /fixture prompt|fixture reply/);
    });
}

test('AI context export keeps the newest ten records, then reports empty after clearing', async t => {
    const { files, messages, click } = setup(t);
    for (let i = 0; i < 11; i++) {
        recordAiCommunicationSuccess({ startedAt: i, endedAt: i, requestJson: '{}', response: String(i) });
    }
    await click('#blai-ai-monitor-export');
    assert.deepEqual(files[0].data.records.map(record => record.response), ['10', '9', '8', '7', '6', '5', '4', '3', '2', '1']);
    await click('#blai-ai-monitor-clear');
    await click('#blai-ai-monitor-export');
    assert.equal(files.length, 1);
    assert.match(messages.at(-1), /暂无可导出的日常改写请求记录/);
});

test('Deep Clean context has its own log, view, download and clear revision', async t => {
    const { files, store, click, change, messages } = setup(t);
    const output = diagnosticList();
    const source = { checked: false };
    const deepCount = {};
    const nodes = {
        'blai-diagnostics-workspace': { getAttribute: () => 'false' },
        'blai-ai-monitor-output': output,
        'blai-ai-monitor-deep': source,
        'blai-ai-monitor-deep-count': deepCount,
    };
    document.getElementById = id => nodes[id];
    recordAiRewriteDebug('run-start');
    recordDeepCleanFailure({ schemaVersion: 1, outcome: 'failure', terminalStage: 'scan', failureCode: 'scan_failed' });
    await Promise.resolve();
    const before = [...store];
    const start = () => beginAiCommunication('{"messages":[{"content":"deep prompt"}]}', 'fixture', 'deep-clean');
    beginAiCommunication('{}', 'fixture')({ response: 'ordinary reply' });
    for (let i = 0; i < 11; i++) start()({ response: 'deep reply ' + i });
    const diagnostics = { reason: 'id_mismatch', partial: true, itemCount: 3, targetCount: 6, completionTokens: 27 };
    start()({ diagnostics, error: new Error('private') });
    assert.equal(deepCount.textContent, '10');
    output.children[0].toggle(true);
    assert.match(output.children[0].section('AI 返回的内容').toggle(true), /ordinary reply/);
    assert.doesNotMatch(output.children[0].toggle(true), /deep prompt/);
    assert.equal(getAiCommunicationRecords().length, 1);
    source.checked = true;
    change('#blai-ai-monitor-source input');
    assert.match(output.children[0].innerHTML, /部分通过/);
    assert.match(output.children[0].innerHTML, /3 条内容.*6 个目标/u);
    const detail = output.children[0].toggle(true);
    assert.match(detail, /ID 不匹配/);
    assert.match(detail, /未保留有效回复/u);
    assert.match(detail, /保存结果见「深度清理记录」/u);
    assert.match(detail, /处理建议/u);
    assert.equal(output.children[0].section('发送给 AI 的内容').toggle(true), 'deep prompt');
    assert.match(output.children[1].innerHTML, /校验通过/u);
    assert.match(output.children[1].toggle(true), /保存结果见「深度清理记录」/u);
    assert.match(output.children[1].section('AI 返回的内容').toggle(true), /deep reply 10/);
    assert.doesNotMatch(detail, /ordinary reply|private/);
    await click('#blai-ai-monitor-export');
    const { name, data } = files[0];
    assert.match(name, /^blai-deep-clean-ai-context-[\dTZ.-]+\.json$/);
    assert.equal(data.kind, 'deep-clean-ai-context');
    assert.equal(data.records.length, 10);
    assert.equal(data.records[0].status, 'partial');
    assert.deepEqual(data.records[0].diagnostics, diagnostics);
    assert.equal(data.records[1].prompt, 'deep prompt');
    assert.equal(data.records.at(-1).response, 'deep reply 2');
    assert.doesNotMatch(JSON.stringify(data), /private|ordinary reply/);
    await click('export-log');
    await click('export-failures');
    assert.doesNotMatch(JSON.stringify(files.slice(1)), /deep reply|deep prompt|ordinary reply/);
    assert.deepEqual([...store], before);
    const old = start();
    const ordinary = beginAiCommunication('{}', 'fixture');
    await click('#blai-ai-monitor-clear');
    assert.match(messages.at(-1), /深度清理请求记录已清空/u);
    old({ response: 'late' });
    ordinary({ response: 'new' });
    assert.deepEqual(getAiCommunicationRecords('deep-clean'), []);
    assert.match(output.textContent, /暂无请求记录/u);
    await click('#blai-ai-monitor-export');
    assert.equal(files.length, 3);
    assert.match(messages.at(-1), /暂无可导出的深度清理请求记录/u);
    source.checked = false;
    change('#blai-ai-monitor-source input');
    output.children[1].toggle(true);
    assert.match(output.children[1].section('AI 返回的内容').toggle(true), /ordinary reply/);
    await click('#blai-ai-monitor-export');
    assert.deepEqual(files.at(-1).data.records.map(r => r.response), ['new', 'ordinary reply']);
});

test('provider error text and unexpected helper payloads never become exported replies', async t => {
    const { files, click } = setup(t, 'SillyTavern Web');
    let result = '  [API 错误] https://private.invalid/?key=private';
    t.after(installTavernHelper(async () => result));
    assert.equal(await requestAiRewrite('first', {}), result);
    result = { token: 'privateToken' };
    await requestAiRewrite('second', {});
    await click('#blai-ai-monitor-export');
    assert.deepEqual(files[0].data.records.map(record => record.status), ['failed', 'failed']);
    assert.doesNotMatch(JSON.stringify([files, getAiCommunicationRecords()]), /private/);
});

test('unexpected legacy labels do not prevent opening diagnostics or expose unknown fields', async t => {
    const { files, store, click } = setup(t);
    store.set(`${extensionName}_ai_rewrite_debug_events`, JSON.stringify([
        { time: 'private', stage: 'constructor', details: { source: 'constructor' } },
        { time: 'private', stage: 'fetch-start', details: { result: 'toString', source: 'private' } },
    ]));
    assert.match(getAiRewriteDebugDisplayText(), /fetch-start/);
    await click('export-log');
    assert.equal(files[0].data.events.length, 2);
    assert.doesNotMatch(JSON.stringify(files), /private|constructor|toString/);
});

test('Deep Clean export rereads only the two latest failures and removes local model names', async t => {
    const { files, click, store } = setup(t);
    const record = {
        schemaVersion: 1, outcome: 'failure', failureCode: 'completed_with_failures', terminalStage: 'complete',
        mode: { processingMode: 'program-ai', aiBatchMode: 'balanced', model: 'privateModel' },
        summary: { aiFailureCounts: { http_429: 2 }, writeFailureCounts: { conflict: 1 },
            aiFailedReviewItemCount: 1,
            aiRequestSettings: { configuredMaxTokens: 0, requestMaxTokens: 10000, thinkingMode: 'max' } },
    };
    recordDeepCleanSuccess({ ...record, outcome: 'success' });
    for (const durationMs of [1, 2, 3]) recordDeepCleanFailure({ ...record, durationMs });
    const raw = JSON.parse(store.get(deepCleanDiagnosticsStorageKey));
    raw.recentFailures[0].summary.privateBody = 'private';
    raw.recentFailures[0].summary.saveGroups = [{ name: 'private' }];
    raw.recentFailures[0].summary.unconfirmedItemCount = 'private';
    raw.recentFailures[1].summary.aiFailedReviewItemCount = -1;
    raw.recentFailures[1].summary.unconfirmedItemCount = 1.5;
    raw.recentFailures[0].summary.aiRequestSettings.extra = 'private';
    raw.recentFailures[1].summary.aiRequestSettings = { configuredMaxTokens: -1, requestMaxTokens: 'private',
        requestMaxCompletionTokens: 2.5, thinkingMode: 'private' };
    raw.recentFailures[1].startedAt = 'private';
    store.set(deepCleanDiagnosticsStorageKey, JSON.stringify(raw));
    recordAiRewriteDebug('run-start');
    initAppContext({ getExtensionVersion() { throw new Error('private'); } });
    await click('export-failures');
    assert.equal(files.length, 1);
    const { data, name } = files[0];
    assert.match(name, /^blai-deep-clean-failures-[\dTZ.-]+\.json$/);
    assert.equal(data.kind, 'deep-clean-failures');
    assert.deepEqual(data.recentFailures.map(r => r.durationMs), [3, 2]);
    assert.equal(data.recentFailures[0].mode.aiBatchMode, 'balanced');
    assert.deepEqual(data.recentFailures[0].summary, record.summary);
    assert.equal(data.recentFailures[1].summary.aiFailedReviewItemCount, undefined);
    assert.equal(data.recentFailures[1].summary.unconfirmedItemCount, undefined);
    assert.equal(data.recentFailures[1].summary.aiRequestSettings, undefined);
    assert.doesNotMatch(JSON.stringify(files), /private|lastSuccess|run-start|pluginVersion/);
    assert.deepEqual(JSON.parse(store.get(deepCleanDiagnosticsStorageKey)), raw);
});

test('empty, unavailable and failed exports notify locally without sending or copying anything', async t => {
    const { files, copies, messages, click } = setup(t);
    await click('export-log');
    await click('export-failures');
    assert.equal(messages.length, 2);
    recordAiRewriteDebug('run-start');
    initAppContext({ download: undefined });
    await click('export-log');
    initAppContext({ download: async () => { throw new Error('private'); } });
    await click('export-log');
    recordAiCommunicationSuccess({ startedAt: 1, endedAt: 2, requestJson: '{}', response: 'private' });
    await click('#blai-ai-monitor-export');
    assert.equal(messages.length, 5);
    assert.match(messages.at(-1), /无法启动下载/);
    assert.doesNotMatch(messages.join(), /private/);
    assert.deepEqual([files, copies], [[], []]);
});

test('private downloads need consent for the exact source and requests, including a full rolling log', async t => {
    const { files, confirmations, click, messages } = setup(t);
    const source = { checked: true };
    document.getElementById = id => id === 'blai-ai-monitor-deep' ? source : null;
    const append = n => recordAiCommunicationSuccess({ source: 'deep-clean', startedAt: n, endedAt: n,
        requestJson: '{}', response: 'sensitive-' + n });
    for (let i = 0; i < 10; i++) append(i);
    await click('#blai-ai-monitor-export', false);
    assert.match(confirmations[0], /深度清理.*10 次请求[\s\S]*提示词.*聊天正文.*AI 回复[\s\S]*脱敏日志/u);
    assert.doesNotMatch(confirmations[0], /sensitive/u);
    assert.equal(files.length, 0);
    const pending = click('#blai-ai-monitor-export');
    append(11);
    await pending;
    assert.equal(files.length, 0);
    assert.match(messages.at(-1), /重新确认/u);
    const moved = click('#blai-ai-monitor-export');
    source.checked = false;
    await moved;
    assert.equal(files.length, 0);
    source.checked = true;
    await click('#blai-ai-monitor-export');
    assert.equal(files[0].data.records[0].response, 'sensitive-11');
    recordAiRewriteDebug('run-start');
    await click('export-log');
    assert.equal(confirmations.length, 4);
});

test('request overview distinguishes cancellation, timeout, validation, retries and pending calls', t => {
    setup(t);
    const output = diagnosticList(), pending = {}, source = { checked: false };
    const nodes = { 'blai-ai-monitor-output': output, 'blai-ai-monitor-pending': pending,
        'blai-ai-monitor-deep': source, 'blai-diagnostics-workspace': { getAttribute: () => 'false' } };
    document.getElementById = id => nodes[id];
    const start = () => beginAiCommunication('{"messages":[{"content":"<unsafe>"}],"temperature":0.4}', 'fixture');
    start()({ response: 'not JSON' });
    const success = output.children[0];
    assert.match(success.innerHTML, /已收到回复/u);
    const detail = success.toggle(true);
    assert.match(detail, /校验和应用结果见「运行日志」/u);
    assert.doesNotMatch(detail, /unsafe|not JSON|令牌用量|不可用/u);
    assert.match(success.section('请求参数').toggle(true), /0\.4/u);
    assert.doesNotMatch(success.section('请求参数').textContent, /unsafe/);
    assert.equal(success.section('发送给 AI 的内容').toggle(true), '<unsafe>');
    assert.doesNotMatch(success.innerHTML, /unsafe/);
    const one = start(), two = start();
    assert.match(pending.textContent, /2.*请求/u);
    one({ error: new DOMException('hidden', 'AbortError') });
    assert.match(output.children[0].innerHTML, /已取消/u);
    assert.match(pending.textContent, /1.*请求/u);
    one({ response: 'late' });
    two({ error: { status: 429 } });
    assert.equal(pending.hidden, true);
    assert.match(output.children[0].toggle(true), /限流/u);
    assert.equal(getAiCommunicationRecords().length, 3);
    source.checked = true;
    const fail = reason => beginAiCommunication('{}', 'fixture', 'deep-clean')({
        diagnostics: { reason, recovery: true }, error: new Error('private'),
    });
    fail('invalid_json');
    assert.match(output.children[0].innerHTML, /校验失败[\s\S]*重试/u);
    assert.doesNotMatch(output.children[0].toggle(true), /private|unsafe/);
    fail('timeout');
    assert.match(output.children[0].innerHTML, /请求失败/u);
    assert.match(output.children[0].toggle(true), /超时/u);
});

test('ordinary request timeouts and stops have distinct labels and never expose transport errors', async t => {
    setup(t, 'SillyTavern Web');
    const output = diagnosticList();
    const nodes = { 'blai-ai-monitor-output': output, 'blai-diagnostics-workspace': { getAttribute: () => 'false' } };
    document.getElementById = id => nodes[id];
    for (const reason of ['timeout', 'user-terminated']) {
        const controller = new AbortController();
        const restore = installTavernHelper(async () => {
            controller.abort(reason);
            throw new Error('private');
        });
        try {
            await assert.rejects(requestAiRewrite('sample', {}, controller.signal));
            assert.match(output.children[0].innerHTML, reason === 'timeout' ? /请求失败[\s\S]*超时/u : /已取消/u);
            assert.doesNotMatch(output.children[0].toggle(true), /private/u);
        } finally {
            restore();
        }
    }
});

test('filter event updates the list while clipboard and download still use the complete safe log', async t => {
    const { files, copies, change, click } = setup(t);
    const panel = diagnosticList();
    document.getElementById = id => id === 'blai-ai-debug-log' ? panel : null;
    recordAiRewriteDebug('incremental-save', { outcome: 'unconfirmed' });
    recordAiRewriteDebug('generation-created', { generationId: 'generation-5' });
    await Promise.resolve();
    change('#blai-diagnostics-log-filter input', { value: 'save' });
    assert.equal(panel.children.length, 1);
    assert.match(panel.textContent, /保存未确认/u);
    await click('copy-log');
    await click('export-log');
    assert.equal(copies[0].length, 2);
    assert.deepEqual(files[0].data.events, copies[0]);
});
