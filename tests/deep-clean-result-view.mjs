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
import { renderDiagnostics } from '../src/diagnostics/view.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';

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
    assert.match(content.html, /成功应用 1 项/u);
    assert.match(content.html, /写入失败或需复核 2 项/u);
    assert.match(content.html, /2 项无写入回执/u);
    assert.match(content.html, /1 个写入单元/u);
    assert.match(content.html, /&lt;book&gt;：A &amp; B/u);
    assert.doesNotMatch(content.html, /<book>|every unit|所有批次均已处理|保留原文|NaN/u);

    showDeepCleanInitialSelectionError(new Error('Deep Clean 读取 <失败>'));
    assert.match(content.html, /深度清理 · 读取 &lt;失败&gt;/u);
    assert.doesNotMatch(content.html, /成功应用|回滚|&lt;book&gt;/u);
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
    assert.match($('#blai-deep-clean-live').text(), /已完成.*没有写入/u);
    assert.match(content.html, /未扫描到可处理的内容[\s\S]*成功应用[\s\S]*处理范围[\s\S]*扫描内容项[\s\S]*受影响内容项/u);
    assert.match(content.html, /<details[^>]*>\s*<summary>[\s\S]*AI 处理明细[\s\S]*未发起 AI 请求[\s\S]*<\/summary>/u);
    assert.doesNotMatch(content.html, /<details[^>]* open|Content Items|Program \+ AI|NaN|undefined/u);
    assert.equal(content.html.split('</summary>')[1].match(/<dd>0<\/dd>/gu).length, 13);
    assert.match(content.html, /id="blai-deep-clean-close"[^>]*>关闭<\/button>/u);

    run.input.processingMode = 'program';
    run.scanResult.scannedItemCount = 1024;
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.match(content.html, /没有命中规则[\s\S]*扫描内容项<\/dt>\s*<dd>1,024/u);
    assert.doesNotMatch(content.html, /未扫描到|AI 处理明细|<details|失败 \/ 需复核资源/u);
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
    assert.match(content.html, /成功应用<\/dt>\s*<dd>1<\/dd>/u);
    assert.match(content.html, /<small>[^<]*未发起 AI 请求[^<]*1 项因超长跳过 AI<\/small>/u);
    assert.doesNotMatch(content.html, /存在失败项|NaN|undefined/u);
});

test('the stopped screen replaces stale progress without inventing missing receipts', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanScanProgress();
    renderDeepCleanStopped();
    assert.match($('#blai-deep-clean-live').text(), /已停止/u);
    assert.doesNotMatch($('#blai-deep-clean-header-actions').html(), /停止处理/u);
    assert.match(content.html, /blai-deep-clean-panel[\s\S]*已停止[\s\S]*未应用的修改已丢弃/u);
    assert.doesNotMatch(content.html, /成功应用|保留原文|AI 处理明细|已完成/u);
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
    assert.match(content.html, /已完成，存在失败项/u);
    assert.match($('#blai-deep-clean-live').text(), /存在失败项/u);
    assert.match(content.html, /1 个写入单元可能已部分生效[\s\S]*角色<\/strong> fixture\.png：conflict[\s\S]*处理范围/u);
    assert.match(content.html, /有 2 项写入失败或需复核/u);
    assert.match(content.html, /成功应用<\/dt>\s*<dd>3<\/dd>/u);
    assert.match(content.html, /保留原文<\/dt>\s*<dd>1<\/dd>/u);
    assert.match(content.html, /写入失败或需复核<\/dt>\s*<dd>2<\/dd>/u);
    assert.match(content.html, /fixture\.png：conflict/u);
    assert.doesNotMatch(content.html, /均已得到最终结果/u);

    lifecycle.applyResults[1].unitResults[0].status = 'applied';
    renderDeepCleanComplete(deriveDeepCleanCompletionSummary(lifecycle));
    assert.match(content.html, /<h3>已完成<\/h3>/u);
    assert.match(content.html, /写入失败或需复核<\/dt>\s*<dd>0<\/dd>/u);
    assert.doesNotMatch(content.html, /存在失败项|部分生效|fixture\.png|conflict/u);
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
    assert.match(content.html, /已完成，存在失败项/);
    assert.match(content.html, /1 项 AI 处理失败[\s\S]*<details[\s\S]*计划 1 组[\s\S]*尝试调用 2 次/u);
    assert.match(content.html, /部分成功<\/dt>\s*<dd>1/);
    assert.match(content.html, /AI 实际修改<\/dt>\s*<dd>0/);
    assert.match(content.html, /AI 返回原文<\/dt>\s*<dd>1/);
    assert.match(content.html, /AI 尝试调用<\/dt>\s*<dd>2/);
    assert.match(content.html, /额外恢复请求<\/dt>\s*<dd>1/);
    assert.match(content.html, /恢复成功组数<\/dt>\s*<dd>0/);
    assert.match(content.html, /AI 处理失败/);
    assert.match(content.html, /已应用其他结果<\/dt>\s*<dd>1/);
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
    assert.ok(content.html.includes('<strong>&lt;host&gt;</strong> 0：&quot;A&quot; &amp; &#39;B&#39;'));
    assert.match(content.html, /Deep Clean &lt;book&gt;：深度清理 · 读取失败/u);
});

test('completion explains that authentication failures stop subsequent requests', t => {
    const { content } = installViewFixture(t);
    renderDeepCleanComplete({ hasFailures: true, aiFailureCounts: { http_403: 1, auth_blocked: 3 } });
    assert.match(content.html, /API Key.*权限/);
});

function installResultDiagnostics(t) {
    const { register, content } = installViewFixture(t);
    const panel = register('#blai-diagnostics-workspace-content');
    register('#blai-ai-debug-log').parent = panel;
    register('#blai-ai-monitor-output').parent = panel;
    return { content, panel };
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
    assert.match(panel.innerHTML, /<details[^>]*data-diagnostics-slot="lastSuccess"[^>]*>\s*<summary>[\s\S]*最近一次成功/u);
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
    assert.match(panel.innerHTML, /写入失败或需复核<\/dt><dd>16/);
    assert.match(panel.innerHTML, /id="blai-diagnostics-export-log"[^>]*>.*导出日志/);
    assert.match(panel.innerHTML, /id="blai-diagnostics-clear-log"[^>]*>.*清除日志/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-export"[^>]*>.*导出上下文/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-source"[^>]*aria-label="AI 上下文来源"/);
    assert.match(panel.innerHTML, /type="radio"[^>]*value="rewrite"[^>]*>\s*<span>普通改写/);
    assert.match(panel.innerHTML, /type="radio"[^>]*value="deep-clean"[^>]*>\s*<span>深度清理/u);
    assert.match(panel.innerHTML, /id="blai-diagnostics-deep-clean-title"[^>]*>.*深度清理诊断/u);
    assert.match(panel.innerHTML, /data-diagnostics-slot="latestFailure"[\s\S]*展开安全 JSON/u);
    assert.doesNotMatch(panel.innerHTML, /id="blai-diagnostics-export-failures"[^>]*disabled/u);
    assert.match(panel.innerHTML, /导出文件.*聊天正文.*分享/);
    assert.match(panel.innerHTML, /id="blai-ai-monitor-clear"[^>]*>.*清除上下文/);
    assert.match(panel.innerHTML, /id="blai-diagnostics-export-failures"[^>]*>.*导出失败记录/);
    assert.match(panel.innerHTML, /AI 计划请求<\/dt><dd>3/);
    assert.match(panel.innerHTML, /设置的 Max Tokens<\/dt><dd>0/);
    assert.match(panel.innerHTML, /请求 max_tokens<\/dt><dd>未指定/);
    assert.match(panel.innerHTML, /请求思考模式<\/dt><dd>最高/);
    assert.equal(panel.innerHTML.match(/请求 max_tokens/g)?.length, 1);
    assert.match(panel.innerHTML, /AI 尝试调用<\/dt><dd>2/);
    assert.equal(panel.innerHTML.match(/额外恢复请求<\/dt><dd>1/g)?.length, 1);
    assert.equal(panel.innerHTML.match(/恢复成功组数<\/dt><dd>0/g)?.length, 1);
    assert.match(panel.innerHTML, /AI 请求成功<\/dt><dd>0/);
    assert.match(panel.innerHTML, /写入失败原因.*HTTP 409.*1.*内容冲突.*1/);
    assert.match(panel.innerHTML, /已写入需复核.*<\/dt><dd>1/);
    assert.match(panel.innerHTML, /AI 请求部分成功<\/dt><dd>1/);
    assert.match(panel.innerHTML, /AI 处理失败项<\/dt><dd>3/);
    assert.match(panel.innerHTML, /AI 失败原因.*超时.*1.*HTTP 429.*1.*ID 不匹配.*1/);
    assert.match(panel.innerHTML, /<dt>失败项<\/dt><dd>3/);
});
