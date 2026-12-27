import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearAiRewriteDebugLog, getAiRewriteDebugDisplayText, getAiRewriteRuntimeLog, recordAiRewriteDebug, renderRuntimeLog, getAiRewriteDebugLogText } from '../src/aiRewrite/debug.js';
import { installGlobals } from './helpers/globals.mjs';
import { extensionName } from '../src/settings/defaults.js';
import { diagnosticList } from './helpers/diagnostics.mjs';
import { installFakeHost } from './helpers/host.mjs';

const storageKey = `${extensionName}_ai_rewrite_debug_events`;
const criticalKey = `${extensionName}_ai_rewrite_critical_debug_events`;

function installStorage(t) {
    const { restore } = installFakeHost();
    const store = new Map();
    const writes = [];
    const storage = {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => {
            writes.push(key);
            store.set(key, String(value));
        },
        removeItem: (key) => store.delete(key),
    };
    t.after(() => clearAiRewriteDebugLog());
    t.after(installGlobals({ localStorage: storage }));
    t.after(restore);
    clearAiRewriteDebugLog();
    return { store, writes };
}

test('diagnostics keep classified response failures but omit native proxy credentials', async t => {
    const { store } = installStorage(t);
    recordAiRewriteDebug('fetch-start', {
        proxy_password: 'private', base_url: 'https://private.invalid', reverse_proxy: 'private',
        custom_include_body: '{"headers":"private"}', responses_url: 'private',
    });
    recordAiRewriteDebug('request-error', { reason: 'output_truncated' });
    await Promise.resolve();
    assert.doesNotMatch(JSON.stringify([...store]), /private/);
    assert.equal(getAiRewriteRuntimeLog().at(-1).details.reason, 'output_truncated');
});

test('diagnostic storage writes are coalesced and keep only the latest events', async t => {
    const { store, writes } = installStorage(t);
    for (let index = 0; index < 100; index += 1) {
        recordAiRewriteDebug('test-throttle', { index });
    }
    await Promise.resolve();
    assert.ok(writes.length <= 2, `expected coalesced writes, got ${writes.length}`);
    const stored = JSON.parse(store.get(storageKey) || '[]');
    assert.equal(stored.length, 60);
    assert.equal(stored[0].details.index, 40);
    assert.equal(stored.at(-1).details.index, 99);
});

test('clearing diagnostics cancels pending writes without recreating either log', async t => {
    const { store, writes } = installStorage(t);
    recordAiRewriteDebug('run-start');
    assert.equal(clearAiRewriteDebugLog(), true);
    await Promise.resolve();
    assert.deepEqual(writes, []);
    assert.equal(store.size, 0);
});

for (const denied of [storageKey, criticalKey]) {
    test(`clearing logs reports a blocked removal of ${denied} without reloading stale events`, async t => {
        const { store } = installStorage(t);
        recordAiRewriteDebug('run-start');
        await Promise.resolve();
        t.mock.method(localStorage, 'removeItem', key => {
            if (key === denied) throw new Error('access denied');
            store.delete(key);
        });

        assert.equal(clearAiRewriteDebugLog(), false);
        assert.deepEqual([...store.keys()], [denied]);
        assert.deepEqual(getAiRewriteRuntimeLog(), []);
        const next = recordAiRewriteDebug('apply-success');
        await Promise.resolve();
        assert.deepEqual(getAiRewriteRuntimeLog(), [next]);
        assert.deepEqual(JSON.parse(store.get(denied)), [next]);
    });
}

test('diagnostics recorded immediately after clearing persist once without earlier events', async t => {
    const { store, writes } = installStorage(t);
    recordAiRewriteDebug('run-start');
    clearAiRewriteDebugLog();
    const current = recordAiRewriteDebug('apply-success');
    const next = recordAiRewriteDebug('test-throttle');
    await Promise.resolve();
    assert.deepEqual(writes.sort(), [storageKey, criticalKey].sort());
    assert.deepEqual(JSON.parse(store.get(storageKey)), [current, next]);
    assert.deepEqual(JSON.parse(store.get(criticalKey)), [current]);
});

test('same-millisecond events keep order and multiplicity across both logs and reload', async t => {
    const { store } = installStorage(t);
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const events = [
        recordAiRewriteDebug('request-group', { attempt: 1 }),
        recordAiRewriteDebug('fetch-start'),
        recordAiRewriteDebug('fetch-start'),
        recordAiRewriteDebug('request-error', { reason: '请求超时' }, 'warn'),
    ];
    await Promise.resolve();
    assert.deepEqual(getAiRewriteRuntimeLog(), events);
    const snapshot = [...store];
    clearAiRewriteDebugLog();
    for (const [key, value] of snapshot) store.set(key, value);
    assert.deepEqual(getAiRewriteRuntimeLog(), events);
    assert.equal(getAiRewriteRuntimeLog().at(-1).level, 'warn');
    assert.match(getAiRewriteDebugDisplayText(), /警告.*request-error/);
});

test('live diagnostics retain critical failures and agree with the log after ordinary events roll over', async t => {
    const { store } = installStorage(t);
    const panel = diagnosticList();
    t.after(installGlobals({ document: { getElementById: id => id === 'blai-ai-debug-log' ? panel : null } }));
    recordAiRewriteDebug('parse-failed', { reason: 'invalid-rewrite-value' }, 'warn');
    for (let index = 0; index < 61; index++) recordAiRewriteDebug('test-throttle', { index });
    await Promise.resolve();
    const group = panel.children[0];
    group.toggle(true);
    assert.equal(group.children[1].children.length, 61);
    const failure = group.section('响应校验失败');
    assert.match(failure.innerHTML, /需检查.*响应校验失败/su);
    assert.match(failure.toggle(true), /返回格式/);
    const detail = failure.section('技术详情').toggle(true);
    assert.match(detail, /invalid-rewrite-value/);
    assert.ok(getAiRewriteDebugDisplayText().includes(detail));
    recordAiRewriteDebug('<unsafe>', { messageId: '<input>' });
    await Promise.resolve();
    assert.equal(group.section('响应校验失败'), failure);
    assert.equal(failure.open, true);
    assert.doesNotMatch(panel.children[0].innerHTML, /<unsafe>|<input>/u);
    assert.match(group.textContent, /其他运行事件/u);
    const unknown = group.section('其他运行事件');
    unknown.toggle(true);
    assert.match(unknown.section('技术详情').toggle(true), /<unsafe>/u);
    assert.equal(JSON.parse(store.get(criticalKey))[0].level, 'warn');
    assert.equal(getAiRewriteRuntimeLog().length, 61);
});

test('diagnostic headings move to the latest event without changing the stored order', async t => {
    installStorage(t);
    const panel = diagnosticList();
    t.after(installGlobals({ document: { getElementById: id => id === 'blai-ai-debug-log' ? panel : null } }));
    const task = { generationId: 'generation-1' };
    recordAiRewriteDebug('generation-created', task);
    await Promise.resolve();
    const first = panel.children[0];
    assert.match(first.innerHTML, /自动改写/u);
    first.toggle(true);
    const stage = first.section('生成任务已创建');
    stage.toggle(true);
    recordAiRewriteDebug('fetch-start', task);
    await Promise.resolve();
    assert.equal(panel.children[0], first);
    assert.match(first.textContent, /开始请求/u);
    assert.equal(first.section('生成任务已创建'), stage);
    assert.equal(stage.open, true);
    assert.deepEqual(getAiRewriteRuntimeLog().map(event => event.stage), ['generation-created', 'fetch-start']);
});

test('log filters use semantic results, keep save receipts separate and never narrow the shared export', async t => {
    installStorage(t);
    const panel = diagnosticList(), count = {}, button = {};
    const nodes = { 'blai-ai-debug-log': panel, 'blai-diagnostics-log-count': count, 'blai-diagnostics-export-log': button };
    t.after(installGlobals({ document: { getElementById: id => nodes[id] } }));
    const task = { generationId: 'generation-3', index: 36 };
    recordAiRewriteDebug('generation-created', task);
    recordAiRewriteDebug('request-error', { ...task, status: 401 }, 'warn');
    recordAiRewriteDebug('incremental-save', { outcome: 'unconfirmed' });
    recordAiRewriteDebug('fallback-applied', task, 'warn');
    recordAiRewriteDebug('run-start', { index: 0 });
    recordAiRewriteDebug('apply-skip', { reason: 'no-text-change' }, 'warn');
    recordAiRewriteDebug('run-no-change', { reason: 'no-text-change' });
    await Promise.resolve();
    const original = getAiRewriteDebugLogText();
    assert.equal(count.textContent, '7');
    const [manual, automatic, saves] = panel.children;
    assert.match(manual.innerHTML, /无需修改[\s\S]*手动改写.*第 0 层/u);
    assert.match(automatic.innerHTML, /已回退[\s\S]*自动改写.*第 36 层/u);
    assert.match(saves.innerHTML, /需检查[\s\S]*保存未确认/u);
    assert.match(saves.toggle(true), /核对内容/u);
    assert.match(saves.section('技术详情').toggle(true), /incremental-save/u);
    assert.doesNotMatch(automatic.toggle(true), /generation-3|保存未确认|request-error/u);
    assert.match(automatic.section('请求失败').toggle(true), /API Key.*权限/u);
    panel.dataset.filter = 'attention';
    renderRuntimeLog(panel);
    assert.equal(panel.children.length, 2);
    assert.doesNotMatch(panel.textContent, /手动改写/u);
    assert.equal(saves.children[1].children.length, 2);
    panel.dataset.filter = 'save';
    renderRuntimeLog(panel);
    assert.equal(panel.children.length, 1);
    assert.match(panel.textContent, /保存未确认/u);
    assert.equal(getAiRewriteDebugLogText(), original);
    recordAiRewriteDebug('incremental-save', { outcome: 'failed' }, 'warn');
    await Promise.resolve();
    assert.match(panel.children[0].innerHTML, /保存失败/u);
    assert.equal(JSON.parse(getAiRewriteDebugLogText()).length, 8);
    clearAiRewriteDebugLog();
    recordAiRewriteDebug('run-start');
    await Promise.resolve();
    assert.match(panel.textContent, /暂无.*保存/u);
    assert.equal(button.disabled, false);
});

test('latest result wins over earlier warnings without claiming that an applied result was saved', t => {
    installStorage(t);
    const panel = diagnosticList();
    t.after(installGlobals({ document: { getElementById: () => null } }));
    const events = ['generation-created', 'request-error', 'retry', 'apply-success', 'run-success', 'popup-cleared']
        .map(stage => ({ stage, details: { generationId: 'generation-2', appliedCount: 3, mode: 'ai' } }));
    renderRuntimeLog(panel, events);
    assert.match(panel.children[0].innerHTML, /已应用[\s\S]*3 个目标/u);
    assert.doesNotMatch(panel.children[0].innerHTML, /已保存|保存成功|失败|undefined|null/u);
    panel.children[0].toggle(true);
    assert.match(panel.children[0].section('改写已应用').toggle(true), /保存结果请查看「保存相关」/u);
    panel.dataset.filter = 'attention';
    renderRuntimeLog(panel, events);
    assert.match(panel.children[0].innerHTML, /已应用[\s\S]*1 条需关注/u);
    assert.match(panel.children[0].toggle(true), /请求失败/u);
    assert.doesNotMatch(panel.children[0].children[1].textContent, /改写已应用/u);
    panel.dataset.filter = 'all';
    renderRuntimeLog(panel, [{ stage: 'incremental-save', details: { outcome: 'discarded-chat-switch' } }]);
    assert.match(panel.textContent, /聊天已切换/u);
    renderRuntimeLog(panel, [{ stage: 'incremental-save', details: { outcome: 'unavailable' } }]);
    assert.match(panel.textContent, /保存功能不可用/u);
    renderRuntimeLog(panel, [{ stage: 'incremental-save', details: { outcome: 'success' } }]);
    assert.match(panel.textContent, /保存已确认/u);
});

test('a later popup closure does not hide a skipped or failed write and its recovery advice', t => {
    installStorage(t);
    t.after(installGlobals({ document: { getElementById: () => null } }));
    const panel = diagnosticList();
    const task = { generationId: 'generation-2' };
    const show = (stage, reason) => renderRuntimeLog(panel, [
        { stage, level: 'warn', details: { ...task, reason } },
        { stage: 'popup-cleared', details: task },
    ]);
    show('run-skip', 'generation-message-mismatch');
    assert.match(panel.textContent, /已跳过.*目标消息不匹配/su);
    show('run-apply-failed', 'item-locate-failed');
    const group = panel.children[0];
    assert.match(group.textContent, /失败.*未找到原改写片段/su);
    group.toggle(true);
    assert.match(group.section('改写未能应用').toggle(true), /请核对.*消息/u);
});

test('old events with missing fields and mixed task targets never invent a floor or expose raw summary values', t => {
    installStorage(t);
    t.after(installGlobals({ document: { getElementById: () => null } }));
    const panel = diagnosticList();
    const task = { generationId: 'generation-1' };
    renderRuntimeLog(panel, [
        { stage: 'run-start', details: { ...task, index: 7 } },
        { stage: 'apply-success', details: { ...task, index: 9, mode: 'ai', unchangedCount: 3 } },
        { stage: 'run-unchanged-targets', details: { ...task, unchangedCount: 3 } },
        { stage: 'unknown', details: null },
    ]);
    assert.match(panel.textContent, /需检查.*部分目标保持原文/su);
    assert.doesNotMatch(panel.textContent, /第 [79] 层|undefined|null|generation-1/u);
});
