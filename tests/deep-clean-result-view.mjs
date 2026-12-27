import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveDeepCleanCompletionSummary } from '../src/deepClean/summary.js';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import {
    renderDeepCleanComplete,
    renderDeepCleanScanProgress,
    renderDeepCleanScanResult,
    renderDeepCleanStopped,
    showDeepCleanInitialSelectionError,
} from '../src/deepClean/view.js';
import { bindDiagnosticsEvents } from '../src/diagnostics/events.js';
import { beginAiCommunication, clearAiCommunicationRecords } from '../src/aiRewrite/communicationMonitor.js';
import { deepCleanDiagnosticsStorageKey } from '../src/deepClean/diagnostics.js';
import { renderDiagnostics } from '../src/diagnostics/view.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';
import { installGlobals } from './helpers/globals.mjs';

const scanCounts = {
    scannedItemCount: 1234, affectedItemCount: 12, pendingCharacterCount: 34567,
    affectedByType: { Character: 1, Message: 5, Persona: 2, 'World Book': 3, Shujuku: 1 },
    programHitCount: 20, aiHitCount: 1001,
};

test('the scan checkpoint has three metrics, a single help button and collapsed raw rule counts', t => {
    const { content } = installViewFixture(t);
    deepCleanRuntimeState.deepCleanSelection = { run: { input: { processingMode: 'program-ai' } } };
    renderDeepCleanScanResult(scanCounts);
    const { html } = content;
    const metrics = html.match(/<dl [^>]*aria-label="扫描统计">([\s\S]*?)<\/dl>/u)[1];
    assert.deepEqual([...metrics.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/gu)].map(match => match.slice(1)), [
        ['已扫描内容', '1,234 项'], ['命中规则的内容', '12 项'], ['命中内容总字数', '34,567 字符'],
    ]);
    assert.equal(html.match(/class="blai-deep-clean-help-toggle"/gu).length, 1);
    assert.match(html, /aria-expanded="false" aria-controls="blai-deep-clean-scan-help"/u);
    assert.match(html, /id="blai-deep-clean-scan-help" hidden>[\s\S]*只计一次[\s\S]*完整原文[\s\S]*实际修改/u);
    const details = html.match(/<details(.*?)>([\s\S]*?)<\/details>/u);
    assert.doesNotMatch(details[1], /open/u);
    assert.match(details[2], /<summary>规则命中明细[\s\S]*程序替换规则[\s\S]*20 次[\s\S]*AI 改写规则[\s\S]*1,001 次/u);
    assert.match(html, /命中内容分布[\s\S]*角色卡内容[\s\S]*聊天消息[\s\S]*用户人设[\s\S]*世界书[\s\S]*Shujuku/u);
    assert.doesNotMatch(html, /受影响项目|AI 原始匹配|待处理字符|删除风险|停止/u);
    renderDeepCleanScanResult({ ...scanCounts, aiHitCount: 0 });
    assert.match(content.html, /未命中 AI 改写规则，不会调用 AI/u);
    assert.doesNotMatch(content.html, /合并处理|请求次数|删除风险/u);
});

test('scan guidance and visible empty fallback warnings distinguish local replacement from AI failure', t => {
    const { content } = installViewFixture(t);
    for (const [processingMode, programApplyPolicy, label] of [
        ['program', 'direct', '仅程序 · 直接应用'],
        ['program', 'review', '仅程序 · 批改后应用'],
        ['program-ai', 'direct', '程序 + AI · 逐批审核'],
    ]) {
        deepCleanRuntimeState.deepCleanSelection = { run: { input: { processingMode, programApplyPolicy } } };
        renderDeepCleanScanResult({ ...scanCounts, emptyFallbackHitCount: 2 });
        const { html } = content;
        const visible = html.replace(/<details[\s\S]*?<\/details>|<small[^>]+hidden>[\s\S]*?<\/small>|<[^>]+>/gu, '');
        assert.ok(visible.includes(label));
        assert.match(visible, /尚未写入/u);
        assert.match(visible, /2 次命中[\s\S]*删除风险[\s\S]*程序回退候选[\s\S]*删除命中的文字/u);
        assert.match(html, /id="blai-deep-clean-dismiss-scan"[^>]*>取消/u);
        if (processingMode === 'program') {
            assert.match(visible, /不会调用 AI/u);
            assert.match(html, /AI 改写规则（本地替换）/u);
            assert.doesNotMatch(visible, /改写失败|超限/u);
        } else {
            assert.match(visible, /确认后[\s\S]*AI[\s\S]*改写失败或内容超限/u);
            assert.match(html, /合并[\s\S]*请求次数/u);
            assert.doesNotMatch(html, /AI 改写规则（本地替换）/u);
        }
        if (processingMode === 'program' && programApplyPolicy === 'direct') {
            assert.match(visible, /按批保存[\s\S]*备份[\s\S]*开始处理并保存/u);
        } else {
            assert.match(visible, /审核[\s\S]*开始处理并审核/u);
            assert.doesNotMatch(visible, /直接应用|备份/u);
        }
        renderDeepCleanScanResult({ ...scanCounts, emptyFallbackHitCount: 0 });
        assert.doesNotMatch(content.html, /删除风险/u);
    }
});

test('an interrupted run shows prior writes, failed resources and missing receipts only for that run', t => {
    const { content } = installViewFixture(t);
    const summary = deriveDeepCleanCompletionSummary({
        run: {
            input: { characterKeys: [], chats: [], processingMode: 'program' },
            scanResult: { scannedItemCount: 5, affectedItemCount: 5, affectedItemIndexes: [0, 1, 2, 3, 4] },
        },
        aiBatchSummaries: [],
        applyResults: [
            { unitResults: [{ status: 'applied', itemIndexes: [0] }] },
            { unitResults: [{
                status: 'failed', itemIndexes: [1, 2], partialWrite: true,
                resourceType: 'world-book', resourceKey: '<book>', error: 'A & B',
            }] },
        ],
    }, { stopped: true });
    showDeepCleanInitialSelectionError({
        message: 'Deep Clean direct apply failed for every unit',
        deepCleanFailureCode: 'direct_apply_all_failed', deepCleanSummary: summary,
    });
    assert.match(content.html, /当前批次/u);
    assert.match(content.html, /已保存的修改不会回滚/u);
    assert.match(content.html, /已保存<\/dt>\s*<dd>1 项/u);
    assert.match(content.html, /需复核<\/dt>\s*<dd>2 项/u);
    assert.match(content.html, /未确认<\/dt>\s*<dd>2 项/u);
    assert.match(content.html, /可能已部分生效/u);
    assert.match(content.html, /&lt;book&gt;[\s\S]*A &amp; B/u);
    assert.doesNotMatch(content.html, /<book>|every unit|所有批次均已处理|保持原文|NaN/u);

    showDeepCleanInitialSelectionError(new Error('Deep Clean 读取 <失败>'));
    assert.match(content.html, /深度清理 · 读取 &lt;失败&gt;/u);
    assert.doesNotMatch(content.html, /已保存|回滚|&lt;book&gt;/u);
});

test('empty runs lead with the write outcome and keep zero AI counts in a closed disclosure', t => {
    const { content } = installViewFixture(t);
    const run = {
        input: { characterKeys: [], chats: ['first'], processingMode: 'program-ai' },
        scanResult: { scannedItemCount: 0, affectedItemCount: 0, affectedItemIndexes: [] },
    };
    const lifecycle = { run, aiBatchSummaries: [], applyResults: [] };
    $('#blai-deep-clean-live').text('正在写入');
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.equal($('#blai-deep-clean-title').text(), '深度清理');
    assert.match($('#blai-deep-clean-header-actions').html(), /aria-label="关闭"/u);
    assert.match($('#blai-deep-clean-live').text(), /深度清理完成.*无需保存/u);
    assert.match(content.html, /未扫描到可处理的内容[\s\S]*已保存[\s\S]*本次处理范围[\s\S]*已扫描内容[\s\S]*命中规则的内容/u);
    assert.match(content.html, /<details[^>]*>\s*<summary>[\s\S]*AI 处理明细[\s\S]*未发起 AI 请求[\s\S]*<\/summary>/u);
    assert.doesNotMatch(content.html, /<details[^>]* open|Content Items|Program \+ AI|NaN|undefined/u);
    assert.doesNotMatch(content.html, /AI 改写失败后的保存结果|请求与重试详情|保存明细/u);
    assert.match(content.html, /id="blai-deep-clean-close"[^>]*>关闭<\/button>/u);

    run.input.processingMode = 'program';
    run.scanResult.scannedItemCount = 1024;
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.match(content.html, /没有命中规则[\s\S]*已扫描内容 1,024 项/u);
    assert.doesNotMatch(content.html, /未扫描到|AI 处理明细|需要复核的内容|保存明细/u);
});

test('oversized content explains skipped AI work without counting it as a failure', t => {
    const { content } = installViewFixture(t);
    const summary = deriveDeepCleanCompletionSummary({
        run: {
            input: { characterKeys: ['a'], chats: [], processingMode: 'program-ai' },
            scanResult: { scannedItemCount: 1, affectedItemCount: 1, affectedItemIndexes: [0] },
        },
        aiBatchSummaries: [{ requestCount: 0, partialRequestCount: 0, failedRequestCount: 0,
            oversizedItemIndexes: [0], failedItemIndexes: [] }],
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [0] }] }],
    });
    renderDeepCleanComplete(summary);
    assert.match(content.html, /已保存<\/dt>\s*<dd>1 项<\/dd>/u);
    assert.match(content.html, /1 项内容过长[\s\S]*跳过 AI[\s\S]*本次未发起 AI 请求/u);
    assert.doesNotMatch(content.html, /存在失败项|NaN|undefined/u);
});

test('the stopped screen replaces stale progress without inventing missing receipts', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanScanProgress();
    renderDeepCleanStopped();
    assert.match($('#blai-deep-clean-live').text(), /已停止/u);
    assert.doesNotMatch($('#blai-deep-clean-header-actions').html(), /停止处理/u);
    assert.match(content.html, /blai-deep-clean-panel[\s\S]*已停止[\s\S]*未应用的修改已丢弃/u);
    assert.doesNotMatch(content.html, /已保存<\/dt>|保持原文|AI 处理明细|已完成/u);
});

test('completion reports failed items separately from applied and retained items across batches', t => {
    const { content } = installViewFixture(t);
    const lifecycle = {
        run: {
            input: { characterKeys: ['fixture.png'], chats: [], processingMode: 'program' },
            scanResult: { scannedItemCount: 6, affectedItemCount: 6, affectedItemIndexes: [0, 1, 2, 3, 4, 5] },
        },
        aiBatchSummaries: [],
        applyResults: [
            { unitResults: [{ status: 'applied', itemIndexes: [0, 1, 2] }] },
            { unitResults: [{ status: 'failed', partialWrite: true, itemIndexes: [3, 4], resourceType: 'character', resourceKey: 'fixture.png', error: 'conflict' }] },
        ],
    };
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.match(content.html, /深度清理完成，有 2 项需复核/u);
    assert.match($('#blai-deep-clean-live').text(), /有 2 项需复核/u);
    assert.match(content.html, /需要复核的内容[\s\S]*fixture\.png[\s\S]*可能已部分生效[\s\S]*conflict[\s\S]*本次处理范围/u);
    assert.match(content.html, /保存结果待确认/u);
    assert.match(content.html, /已保存<\/dt>\s*<dd>3 项<\/dd>/u);
    assert.match(content.html, /保持原文<\/dt>\s*<dd>1 项<\/dd>/u);
    assert.match(content.html, /需复核<\/dt>\s*<dd>2 项<\/dd>/u);
    assert.match(content.html, /查看错误详情[\s\S]*conflict/u);
    assert.doesNotMatch(content.html, /均已得到最终结果/u);

    lifecycle.applyResults[1].unitResults[0].status = 'applied';
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.match(content.html, /<h3>深度清理完成<\/h3>/u);
    assert.match(content.html, /需复核<\/dt>\s*<dd>0 项<\/dd>/u);
    assert.doesNotMatch(content.html, /需复核的内容|部分生效|fixture\.png|conflict/u);
});

test('completion separates failed AI items from successful fallback writes', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanComplete({
        characterResourceCount: 1, chatBranchResourceCount: 0, scannedItemCount: 2, affectedItemCount: 2,
        hasFailures: true,
        appliedItemCount: 2, retainedOriginalItemCount: 0, failedItemCount: 0,
        totalAiRequestCount: 1, successfulAiRequestCount: 0, partialAiRequestCount: 1, failedAiRequestCount: 0,
        aiChangedItemCount: 0, aiUnchangedItemCount: 1,
        aiAttemptCount: 2, aiRecoveryCount: 1, aiRecoveredRequestCount: 0,
        aiFailedItemCount: 1, aiFailedAppliedItemCount: 1, aiFailedOriginalItemCount: 0, oversizedAiItemCount: 0,
    });
    assert.match(content.html, /<h3>深度清理完成<\/h3>[\s\S]*所有需要修改的内容均已保存/u);
    assert.doesNotMatch(content.html, /存在失败项|需要复核的内容|is-warning|<h3>保存失败/u);
    assert.match(content.html, /1 项 AI 改写失败[\s\S]*AI 处理明细[\s\S]*请求与重试详情[\s\S]*计划 1 组[\s\S]*尝试调用 2 次/u);
    assert.match(content.html, /部分成功组数<\/dt>\s*<dd>1/);
    assert.match(content.html, /AI 已改写<\/dt>\s*<dd>0/);
    assert.match(content.html, /AI 未改动<\/dt>\s*<dd>1/);
    assert.match(content.html, /尝试调用次数<\/dt>\s*<dd>2/);
    assert.match(content.html, /额外重试次数<\/dt>\s*<dd>1/);
    assert.match(content.html, /重试成功组数<\/dt>\s*<dd>0/);
    assert.match(content.html, /AI 改写失败后的保存结果/);
    assert.match(content.html, /已保存其他修改<\/dt>\s*<dd>1/);
    assert.doesNotMatch(content.html, /AI 失败保留原文/);
});

test('completion escapes host resource labels once and preserves a zero key', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanComplete({
        characterResourceCount: 1, chatBranchResourceCount: 0, scannedItemCount: 1, affectedItemCount: 1,
        hasFailures: true, appliedItemCount: 0, retainedOriginalItemCount: 0, failedItemCount: 1,
        failedUnits: [{ resourceType: '<host>', resourceKey: 0, error: `"A" & 'B'` },
            { resourceType: 'chat', resourceKey: 'Deep Clean <book>', error: 'Deep Clean 读取失败' }],
    });
    assert.match(content.html, /&lt;host&gt;.*0[\s\S]*&quot;A&quot; &amp; &#39;B&#39;/u);
    assert.match(content.html, /Deep Clean &lt;book&gt;[\s\S]*深度清理 · 读取失败/u);
});

test('save receipts render positions on demand by resource and keep the original scope and counts', t => {
    const { content, register } = installViewFixture(t);
    const root = register('#blai-deep-clean-saves', 'details');
    const listeners = {};
    root.addEventListener = (name, listener) => { listeners[name] = listener; };
    const indexes = Array.from({ length: 51 }, (_, i) => i);
    const summary = deriveDeepCleanCompletionSummary({
        run: {
            input: { characterKeys: [], chats: ['a'], personaKeys: ['u'], worldBookKeys: ['b'], processingMode: 'program' },
            contentItems: indexes.map(messageIndex => ({
                kind: 'assistant-swipe', originalText: 'private-text',
                locator: { characterKey: 'one.png', chatId: '<chat>', messageIndex, swipeIndex: 0 },
            })),
            scanResult: { scannedItemCount: 60, affectedItemCount: 51, affectedItemIndexes: indexes, affectedByType: { Message: 51 } },
        },
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [0] }] }], aiBatchSummaries: [],
    });
    renderDeepCleanComplete(summary);
    assert.match(content.html, /aria-controls="blai-deep-clean-outcome-help"[\s\S]*已保存[\s\S]*保持原文[\s\S]*需复核/u);
    assert.match(content.html, /保存明细[\s\S]*&lt;chat&gt;[\s\S]*已保存 1 项[\s\S]*保持原文 50 项/u);
    assert.match(content.html, /本次处理范围[\s\S]*已选角色卡[\s\S]*已选聊天分支[\s\S]*已选用户人设[\s\S]*已选世界书[\s\S]*聊天消息[\s\S]*51 项/u);
    assert.doesNotMatch(content.html, /<chat>|private-text|消息 1 · Swipe|AI 处理明细|<details[^>]* open/u);
    const rows = { innerHTML: '' };
    const scrolls = [];
    const group = { open: true, dataset: { receiptGroup: '0' }, lastElementChild: rows,
        scrollIntoView: options => scrolls.push(options.block) };
    listeners.toggle({ target: group });
    assert.match(rows.innerHTML, /消息 1 · Swipe 1[\s\S]*已保存[\s\S]*消息 50 · Swipe 1[\s\S]*保持原文/u);
    assert.doesNotMatch(rows.innerHTML, /消息 51 · Swipe|private-text/u);
    assert.match(rows.innerHTML, /下一页/u);
    listeners.click({ target: { dataset: { receiptPage: '1' }, closest: () => group } });
    assert.match(rows.innerHTML, /消息 51 · Swipe 1[\s\S]*保持原文/u);
    assert.doesNotMatch(rows.innerHTML, /消息 1 · Swipe/u);
    listeners.click({ target: { dataset: { receiptPage: '0' }, closest: () => group } });
    assert.match(rows.innerHTML, /消息 1 · Swipe 1/u);
    assert.deepEqual(scrolls, ['start', 'start']);
    group.open = false;
    rows.replaceChildren = () => { rows.innerHTML = ''; };
    listeners.toggle({ target: group });
    assert.equal(rows.innerHTML, '');
});

test('only proven pre-write failures are labelled unsaved, partial or missing acknowledgements require verification', t => {
    const { content } = installViewFixture(t);
    const unit = { resourceType: 'chat-branch', resourceKey: 'A :: B', itemIndexes: [0], status: 'failed', error: '<failure>' };
    for (const [reason, partialWrite, expected] of [
        ['conflict', false, /未保存[\s\S]*内容已变化[\s\S]*重新扫描/u],
        ['target_missing', false, /未保存[\s\S]*目标[\s\S]*存在/u],
        ['conflict', true, /保存结果待确认[\s\S]*可能已部分生效[\s\S]*不要重复/u],
        ['unconfirmed', false, /保存结果待确认[\s\S]*先核对/u],
        ['http_500', false, /保存结果待确认[\s\S]*先核对/u],
    ]) {
        renderDeepCleanComplete(deriveDeepCleanCompletionSummary({
            run: { input: { characterKeys: [], chats: ['B'], processingMode: 'program-ai' },
                scanResult: { scannedItemCount: 1, affectedItemCount: 1, affectedItemIndexes: [0] },
                contentItems: [{ kind: 'assistant-swipe', locator: { characterKey: 'A', chatId: 'B', messageIndex: 35, swipeIndex: 1 } }] },
            applyResults: [{ unitResults: [{ ...unit, failureReason: reason, partialWrite }] }],
            aiBatchSummaries: [{ requestCount: 1, failedRequestCount: 1, partialRequestCount: 0,
                failedItemIndexes: [0], oversizedItemIndexes: [], aiAttemptCount: 1 }],
        }));
        assert.match(content.html, expected);
        assert.match(content.html, /需要复核的内容[\s\S]*消息 36 · Swipe 2[\s\S]*查看错误详情[\s\S]*&lt;failure&gt;[\s\S]*保存明细/u);
        assert.match(content.html, /aria-controls="blai-deep-clean-ai-result-help"[\s\S]*AI 改写失败后的保存结果[\s\S]*需复核<\/dt><dd>1 项/u);
        assert.doesNotMatch(content.html, /<failure>|所有需要修改的内容均已保存/u);
        if (partialWrite || ['unconfirmed', 'http_500'].includes(reason)) assert.doesNotMatch(content.html, /<h3>保存失败|未保存/u);
        else assert.match(content.html, /<h3>保存失败/u);
    }
});

test('unchanged hits and recovered requests have a normal save status, independent of attempt counts', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary({
        run: { input: { characterKeys: [], chats: [], processingMode: 'program-ai' },
            scanResult: { scannedItemCount: 1, affectedItemCount: 1, affectedItemIndexes: [0] } },
        applyResults: [], aiBatchSummaries: [{ requestCount: 1, failedRequestCount: 0, partialRequestCount: 0,
            failedItemIndexes: [], oversizedItemIndexes: [], aiAttemptCount: 3, aiRecoveryCount: 2, aiRecoveredRequestCount: 1 }],
    }));
    assert.match(content.html, /均保持原文，本次无需保存/u);
    assert.match(content.html, /成功组数<\/dt><dd>1 组[\s\S]*额外重试次数<\/dt><dd>2 次[\s\S]*重试成功组数<\/dt><dd>1 组/u);
    assert.doesNotMatch(content.html, /AI 改写失败后的保存结果|需要复核的内容/u);
});

test('completion explains that authentication failures stop subsequent requests', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanComplete({ hasFailures: true, aiFailureCounts: { http_403: 1, auth_blocked: 3 } });
    assert.match(content.html, /API Key.*权限/);
});

function installResultDiagnostics(t) {
    const { register, content, handlers } = installViewFixture(t);
    const panel = register('#blai-diagnostics-workspace-content');
    register('#blai-ai-debug-log').parent = panel;
    register('#blai-ai-monitor-output').parent = panel;
    return { content, panel, register, handlers };
}

test('only a confirmed reasoning budget exhaustion prompts advice in the result and diagnostics', t => {
    const { content, panel } = installResultDiagnostics(t);
    const failure = { reason: 'output_truncated', finishReason: 'length', contentType: 'reasoning_only',
        contentLength: 0, completionTokens: 80, reasoningTokenCount: 80 };
    const summary = { hasFailures: true, aiFailureCounts: { output_truncated: 3 },
        recentAiFailures: [{ ...failure, contentType: 'text', contentLength: 10 }, failure] };
    renderDeepCleanComplete(summary);
    assert.match(content.html, /思考耗尽.*关闭思考/);
    renderDiagnostics({ latestFailure: { summary } });
    assert.match(panel.innerHTML, /输出达到长度限制 × 3/);
    assert.match(panel.innerHTML, /思考耗尽.*关闭思考/);
    for (const detail of [{ contentType: 'refusal' }, { contentLength: 1 }, { reasoningTokenCount: 45 },
        { completionTokens: 0, reasoningTokenCount: 0 }, { finishReason: 'stop' }, { reasoningTokenCount: undefined }]) {
        renderDeepCleanComplete({ ...summary, recentAiFailures: [{ ...failure, ...detail }] });
        assert.doesNotMatch(content.html, /思考耗尽/);
    }
});

test('diagnostics combine missing slots and only enable failure export for failures', t => {
    const { panel } = installResultDiagnostics(t);
    renderDiagnostics({});
    assert.equal(panel.innerHTML.match(/暂无深度清理记录/gu)?.length, 1);
    assert.doesNotMatch(panel.innerHTML, /data-diagnostics-slot/u);
    assert.match(panel.innerHTML, /id="blai-diagnostics-clear-deep-clean"[^>]*disabled/u);
    renderDiagnostics({ lastSuccess: { outcome: 'success', endedAt: '2026-12-22T01:00:00Z' } });
    assert.match(panel.innerHTML, /<details[^>]*data-diagnostics-slot="lastSuccess"[^>]*>\s*<summary>[\s\S]*已完成/u);
    assert.match(panel.innerHTML, /id="blai-diagnostics-export-failures"[^>]*disabled/u);
    assert.doesNotMatch(panel.innerHTML, /id="blai-diagnostics-clear-deep-clean"[^>]*disabled/u);
    assert.doesNotMatch(panel.innerHTML, /上一次失败|最近一次失败/u);
});

test('diagnostics distinguish write failures from AI failures without reclassifying older records', t => {
    const { panel } = installResultDiagnostics(t);
    renderDiagnostics({
        latestFailure: { summary: {
            failedItemCount: 16, partialAiRequestCount: 1, failedAiRequestCount: 2, aiFailedItemCount: 3,
            totalAiRequestCount: 3, successfulAiRequestCount: 0, aiAttemptCount: 2,
            aiRecoveryCount: 1, aiRecoveredRequestCount: 0,
            aiRequestSettings: { configuredMaxTokens: 0, requestMaxTokens: 'unset', thinkingMode: 'max' },
            writeFailureCounts: { http_409: 1, conflict: 1 }, partialWriteUnitCount: 1,
            aiFailureCounts: { timeout: 1, http_429: 1, id_mismatch: 1 },
        } },
        previousFailure: { summary: { failedItemCount: 3, failedAiRequestCount: 1 } },
    });
    assert.match(panel.innerHTML, /需复核 16 项/);
    assert.match(panel.innerHTML, /aria-controls="blai-diagnostics-log-help"[\s\S]*全部记录[\s\S]*需关注[\s\S]*保存相关/u);
    assert.match(panel.innerHTML, /AI 请求记录[\s\S]*aria-controls="blai-diagnostics-ai-help"[\s\S]*刷新/u);
    assert.match(panel.innerHTML, /id="blai-diagnostics-export-log"[^>]*>.*导出脱敏日志/);
    assert.match(panel.innerHTML, /id="blai-diagnostics-clear-log"[^>]*>.*清除日志/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-export"[^>]*>.*导出请求记录/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-source"[^>]*aria-label="AI 请求记录来源"/);
    assert.match(panel.innerHTML, /type="radio"[^>]*value="rewrite"[^>]*>\s*<span>普通改写/);
    assert.match(panel.innerHTML, /type="radio"[^>]*value="deep-clean"[^>]*>\s*<span>深度清理/u);
    assert.match(panel.innerHTML, /id="blai-diagnostics-deep-clean-title"[^>]*>.*深度清理记录/u);
    assert.match(panel.innerHTML, /data-diagnostics-slot="latestFailure"[\s\S]*查看安全 JSON/u);
    assert.doesNotMatch(panel.innerHTML, /id="blai-diagnostics-export-failures"[^>]*disabled/u);
    assert.match(panel.innerHTML, /导出文件.*聊天正文.*分享/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-clear"[^>]*>.*清除请求记录/);
    assert.match(panel.innerHTML, /id="blai-diagnostics-export-failures"[^>]*>.*导出异常记录/);
    assert.match(panel.innerHTML, /计划请求组数<\/dt><dd>3/);
    assert.match(panel.innerHTML, /设置的 Max Tokens<\/dt><dd>0/);
    assert.match(panel.innerHTML, /请求 max_tokens<\/dt><dd>未指定/);
    assert.match(panel.innerHTML, /请求思考模式<\/dt><dd>最高/);
    assert.equal(panel.innerHTML.match(/请求 max_tokens/g)?.length, 1);
    assert.match(panel.innerHTML, /尝试调用次数<\/dt><dd>2/);
    assert.equal(panel.innerHTML.match(/额外重试次数<\/dt><dd>1/g)?.length, 1);
    assert.equal(panel.innerHTML.match(/重试成功组数<\/dt><dd>0/g)?.length, 1);
    assert.match(panel.innerHTML, /成功组数<\/dt><dd>0/);
    assert.match(panel.innerHTML, /保存异常原因.*HTTP 409.*1.*内容冲突.*1/);
    assert.match(panel.innerHTML, /部分写入需复核.*<\/dt><dd>1/);
    assert.match(panel.innerHTML, /部分成功组数<\/dt><dd>1/);
    assert.match(panel.innerHTML, /改写失败<\/dt><dd>3/);
    assert.match(panel.innerHTML, /AI 异常原因.*超时.*1.*HTTP 429.*1.*ID 不匹配.*1/);
    assert.match(panel.innerHTML, /<dt>失败项<\/dt><dd>3/);
});

test('records sort across slots by end time, preserve JSON targets and separate saved edits from AI errors', t => {
    const { panel } = installResultDiagnostics(t);
    const latestFailure = {
        outcome: 'failure', failureCode: 'completed_with_failures', terminalStage: 'complete',
        endedAt: '2026-04-01T21:00:00.000Z', durationMs: 15320,
        mode: { processingMode: 'program-ai', aiBatchMode: 'stable', messageAiScope: 'body' },
        resources: { chatBranches: 1 },
        summary: { appliedItemCount: 2, retainedOriginalItemCount: 1, failedItemCount: 0, failedUnitCount: 0,
            aiFailedItemCount: 2, aiFailedAppliedItemCount: 1, aiFailedOriginalItemCount: 1, aiFailedReviewItemCount: 0,
            partialAiRequestCount: 1, totalAiRequestCount: 1, aiFailureCounts: { http_429: 1 } },
    };
    renderDiagnostics({ latestFailure,
        previousFailure: { endedAt: 'bad-date', summary: { failedItemCount: 8, failedAiRequestCount: 1 } },
        lastSuccess: { outcome: 'success', endedAt: '2026-04-03T01:00:00.000Z',
            summary: { appliedItemCount: 1, failedItemCount: 0, aiFailedItemCount: 0, aiRecoveredRequestCount: 1,
                aiFailureCounts: { timeout: 2 }, failedAiRequestCount: 0, partialAiRequestCount: 0 } },
    });
    const [, normal, saved, old] = panel.innerHTML.split('data-diagnostics-slot="');
    assert.match(normal, /^lastSuccess"[\s\S]*正常完成[\s\S]*重试后已恢复[\s\S]*data-diagnostics-expand="lastSuccess"/u);
    assert.doesNotMatch(normal, /AI 改写异常|处理建议/u);
    assert.match(saved, /^latestFailure"[\s\S]*已完成，AI 改写异常[\s\S]*\d\d-\d\d \d\d:\d\d[\s\S]*已保存 2 项[\s\S]*保持原文 1 项[\s\S]*需复核 0 项[\s\S]*<\/summary>/u);
    assert.match(saved, /15\.3 秒[\s\S]*程序 \+ AI[\s\S]*仅正文标签内[\s\S]*稳定/u);
    assert.match(saved, /HTTP 429[\s\S]*限流/u);
    assert.match(saved, /2 项 AI 改写失败，其中 1 项已保存其他修改/u);
    assert.equal(saved.match(/已保存 2 项/gu)?.length, 1);
    assert.doesNotMatch(saved, /已保存<\/dt><dd>2 项/u);
    assert.match(saved, /处理建议[\s\S]*处理模式/u);
    assert.match(saved, /扫描与处理范围[\s\S]*AI 处理明细[\s\S]*已保存其他修改<\/dt><dd>1 项[\s\S]*请求与重试详情[\s\S]*技术详情[\s\S]*data-diagnostics-expand="latestFailure"/u);
    assert.doesNotMatch(saved, /保存失败|最近一次失败|<details[^>]* open/u);
    assert.match(old, /^previousFailure"[\s\S]*时间未记录[\s\S]*旧版记录未区分/u);
    assert.doesNotMatch(old, /bad-date|undefined|NaN|保存失败|已保存 0 项|需复核 8 项/u);
    assert.match(old, /不含聊天正文、资源名称和模型名称[\s\S]*清除本地记录/u);
});

test('only explicit rejections can say save failed, unknown or partial writes require inspection', t => {
    const { panel } = installResultDiagnostics(t);
    function render(extra) {
        renderDiagnostics({ latestFailure: { outcome: 'failure', terminalStage: 'complete',
            mode: { processingMode: 'program', programApplyPolicy: 'direct', messageAiScope: 'body' },
            summary: { appliedItemCount: 0, failedItemCount: 2, failedUnitCount: 1, partialWriteUnitCount: 0,
                writeFailureCounts: { conflict: 1 }, ...extra } } });
        return panel.innerHTML.split('data-diagnostics-slot="')[1];
    }
    const failed = render({});
    assert.match(failed, /保存失败[\s\S]*内容冲突[\s\S]*重新扫描/u);
    assert.match(failed, /仅程序 · 直接应用/u);
    assert.doesNotMatch(failed, /AI 处理明细|请求与重试详情|仅正文标签内/u);
    for (const details of [{ partialWriteUnitCount: 1 }, { partialWriteUnitCount: undefined },
        { writeFailureCounts: { unconfirmed: 1 } }, { appliedItemCount: 1 }, { failedUnitCount: 2 }]) {
        const review = render(details);
        assert.match(review, /已完成，需复核[\s\S]*核对/u);
        assert.doesNotMatch(review, /保存失败/u);
    }
    const partial = render({ partialWriteUnitCount: 1, writeFailureCounts: { verification_failed: 1 } });
    assert.match(partial, /可能已写入.*不要重复应用/u);
    assert.match(render({ failedItemCount: 0, failedUnitCount: 0, retainedOriginalItemCount: 2, writeFailureCounts: {} }), /保持原文 2 项/u);
});

test('stops, interruptions, unchanged results and AI advice reflect the available receipts', t => {
    const { panel } = installResultDiagnostics(t);
    function display(record) {
        renderDiagnostics({ [record.outcome === 'success' ? 'lastSuccess' : 'latestFailure']: record });
        return panel.innerHTML.split('data-diagnostics-slot="')[1];
    }
    const counts = { appliedItemCount: 1, failedItemCount: 0, unconfirmedItemCount: 2, failedUnitCount: 0 };
    const stopped = display({ terminalStage: 'stopped', summary: counts });
    assert.match(stopped, /已停止[\s\S]*已保存 1 项[\s\S]*未确认 2 项/u);
    assert.doesNotMatch(stopped, /保持原文|保存失败/u);
    assert.match(display({ terminalStage: 'review-apply', summary: counts }), /执行中断[\s\S]*未确认 2 项[\s\S]*核对/u);
    assert.match(display({ terminalStage: 'scan' }), /执行中断[\s\S]*扫描/u);
    const review = display({ outcome: 'failure', terminalStage: 'complete', summary: {
        aiFailedItemCount: 3, aiFailedReviewItemCount: 1, aiFailedAppliedItemCount: 2,
        appliedItemCount: 2, failedItemCount: 1, partialWriteUnitCount: 1, writeFailureCounts: { conflict: 1 },
        aiFailureCounts: { http_403: 1 },
    } });
    assert.match(review, /已完成，需复核[\s\S]*不要重复应用[\s\S]*API Key[\s\S]*AI 改写失败后的保存结果[\s\S]*需复核<\/dt><dd>1 项/u);
    assert.doesNotMatch(review, /保存失败|重新扫描/u);
    const oldStop = display({ terminalStage: 'stopped', summary: { appliedItemCount: 1, failedItemCount: 0 } });
    assert.doesNotMatch(oldStop, /未确认 0 项|保持原文|保存失败/u);
    const unsent = display({ outcome: 'success', summary: { appliedItemCount: 2, failedItemCount: 0,
        aiFailedItemCount: 0, oversizedAiItemCount: 2, aiAttemptCount: 0, totalAiRequestCount: 0 } });
    assert.match(unsent, /正常完成[\s\S]*超长跳过<\/dt><dd>2 项/u);
    assert.doesNotMatch(unsent, /AI 改写异常|保存失败/u);
    assert.match(display({ outcome: 'success', summary: { appliedItemCount: 0, retainedOriginalItemCount: 3,
        failedItemCount: 0, failedUnitCount: 0 } }), /无需修改/u);
    for (const [reason, hint] of [['http_401', /API Key.*权限/u], ['auth_blocked', /API Key/u],
        ['timeout', /请求规模.*超时/u], ['output_truncated', /请求规模.*输出上限/u], ['invalid_json', /格式/u]]) {
        const html = display({ terminalStage: 'complete', summary: { aiFailedItemCount: 1, aiFailureCounts: { [reason]: 1 } } });
        assert.match(html, /保存结果未记录/u);
        assert.match(html.split('处理建议')[1], hint);
        assert.doesNotMatch(html, /思考耗尽|保存失败/u);
    }
});

test('a first pending Deep Clean request selects the correct source and both diagnostic helps use local Escape', t => {
    const { register, handlers, panel } = installResultDiagnostics(t);
    t.after(() => clearAiCommunicationRecords('deep-clean'));
    const finish = beginAiCommunication('{}', 'fixture', 'deep-clean');
    renderDiagnostics();
    assert.match(panel.innerHTML, /id="blai-ai-monitor-deep"[^>]* checked/u);
    finish();
    bindDiagnosticsEvents();
    for (const kind of ['ai', 'log']) {
        const id = '#blai-diagnostics-' + kind + '-help';
        const button = register(id + '-toggle', 'button');
        const help = register(id, 'small');
        handlers.get('click:' + id + '-toggle').call(button);
        assert.equal(help.properties.hidden, false);
        let local = false;
        handlers.get('keydown:' + id + '-toggle').call(button, {
            key: 'Escape', preventDefault() {}, stopImmediatePropagation() { local = true; },
        });
        assert.equal(local, true);
        assert.equal(help.properties.hidden, true);
    }
});

test('Deep Clean diagnostic help shares hover, tap and local Escape behavior', t => {
    const { register, handlers, panel } = installResultDiagnostics(t);
    renderDiagnostics();
    assert.match(panel.innerHTML, /aria-controls="blai-diagnostics-deep-clean-help"[\s\S]*1 次正常[\s\S]*2 次异常/u);
    const id = '#blai-diagnostics-deep-clean-help';
    const button = register(id + '-toggle', 'button');
    const help = register(id, 'small');
    bindDiagnosticsEvents();
    const fire = (type, event = {}) => handlers.get(type + ':' + id + '-toggle').call(button, event);
    fire('pointerenter', { pointerType: 'mouse' });
    assert.equal(help.properties.hidden, false);
    fire('pointerleave');
    assert.equal(help.properties.hidden, true);
    fire('click');
    fire('pointerleave');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
    assert.equal(help.properties.hidden, true);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    fire('click');
    fire('focusout');
    assert.equal(help.properties.hidden, true);
});

test('local JSON expands the requested projected slot as text and clears it on collapse', t => {
    const { register, handlers } = installResultDiagnostics(t);
    const record = { schemaVersion: 1, outcome: 'failure', mode: { model: 'local-model' }, body: '<private>' };
    const store = { schemaVersion: 1, recentFailures: [record, { ...record, durationMs: 550 }] };
    t.after(installGlobals({ localStorage: { getItem: key => key === deepCleanDiagnosticsStorageKey ? JSON.stringify(store) : null } }));
    const button = register('#json-toggle', 'button');
    button.setAttribute('data-diagnostics-expand', 'previousFailure');
    const output = register('#json-output', 'pre');
    output.setAttribute('data-diagnostics-json', 'previousFailure');
    bindDiagnosticsEvents();
    const toggle = () => handlers.get('click:[data-diagnostics-expand]').call(button);
    toggle();
    assert.equal(JSON.parse(output.textContent).durationMs, 550);
    assert.match(output.textContent, /local-model/u);
    assert.doesNotMatch(output.textContent, /private/u);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    toggle();
    assert.equal(output.textContent, '');
    assert.equal(output.hidden, true);
    assert.equal(button.textContent, '查看安全 JSON');
});
