// Scan checkpoint and terminal screens present counts and receipts supplied by the lifecycle.
import { deepCleanRuntimeState } from './state.js';
import { deepCleanBodyTag } from './scan.js';
import { getReasoningLimitHint } from '../diagnostics/fields.js';
import {
    deepCleanApplyResourceTypeLabel, deepCleanSafeHtml, formatDeepCleanError,
    setDeepCleanClosableHeader, setDeepCleanWorkspaceHeader,
} from './workspaceView.js';

export function renderDeepCleanScanResult(scanResult = {}) {
    const affectedByType = scanResult.affectedByType || {};
    const metrics = [
        ['扫描项目', scanResult.scannedItemCount],
        ['受影响项目', scanResult.affectedItemCount],
        ['程序命中', scanResult.programHitCount],
        ['AI 原始匹配', scanResult.aiHitCount],
        ['待处理字符', scanResult.pendingCharacterCount],
    ];
    const categories = [
        ['Character', '角色卡内容'],
        ['Message', '消息'],
        ['Persona', 'User 设定'],
        ['World Book', '世界书'],
        ['Shujuku', 'Shujuku'],
    ];
    const input = deepCleanRuntimeState.deepCleanSelection?.run?.input;
    const directProgramApply = input?.processingMode === 'program' && input.programApplyPolicy === 'direct';
    const missing = scanResult.missingBodyCount;
    const tag = deepCleanBodyTag(input?.processingSemantics?.aiXmlScopeTag);
    setDeepCleanWorkspaceHeader(
        '深度清理 · 扫描结果',
        '扫描结果',
        directProgramApply ? '扫描检查点：确认后开始按批处理并直接应用。' : '扫描检查点：确认后才开始处理审核批次。',
    );
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-result" aria-label="深度清理扫描结果">
            <header><h3>扫描完成</h3><p>仅显示本次扫描的规则命中情况，尚未处理或写入</p></header>
            ${missing > 0 ? `
                <div class="blai-deep-clean-scope-warning">
                    <p role="status"><strong>${Number(missing)} 条聊天消息</strong>未找到完整且非空的 &lt;${deepCleanSafeHtml(tag)}&gt; 正文，将跳过 AI 改写。程序规则仍会生效</p>
                    <button id="blai-deep-clean-adjust-scope" class="blai-deep-clean-secondary-action" type="button">返回调整范围</button>
                </div>` : ''}
            <div class="blai-deep-clean-scan-metrics">
                ${metrics.map(([label, value]) => `<div><span>${deepCleanSafeHtml(label)}</span><strong>${Number(value) || 0}</strong></div>`).join('')}
            </div>
            <section class="blai-deep-clean-scan-categories" aria-labelledby="blai-deep-clean-scan-categories-title">
                <h3 id="blai-deep-clean-scan-categories-title">受影响内容项</h3>
                ${categories.map(([key, label]) => `<div><span>${deepCleanSafeHtml(label)}</span><strong>${Number(affectedByType[key]) || 0}</strong></div>`).join('')}
            </section>
            <div class="blai-deep-clean-actions">
                <button id="blai-deep-clean-stop" class="blai-deep-clean-secondary-action" type="button">停止</button>
                <button id="blai-deep-clean-process-program" class="blai-deep-clean-primary-action" type="button">${directProgramApply ? '开始处理并直接应用' : '开始处理审核批次'}</button>
            </div>
        </section>
    `);
}

function renderMetrics(metrics, label) {
    return `<dl class="blai-deep-clean-completion-metrics" aria-label="${label}">
        ${metrics.map(([name, value]) => `<div><dt>${name}</dt><dd>${value == null ? '—' : Number(value).toLocaleString('zh-CN')}</dd></div>`).join('')}
    </dl>`;
}

function renderFailedResources(units) {
    if (!units?.length) return '';
    const rows = units.map(unit => {
        const type = deepCleanSafeHtml(deepCleanApplyResourceTypeLabel(unit.resourceType));
        const error = unit.error ? `：${deepCleanSafeHtml(formatDeepCleanError(unit.error))}` : '';
        return `<li><strong>${type}</strong> ${deepCleanSafeHtml(unit.resourceKey)}${error}</li>`;
    }).join('');
    return `<section class="blai-deep-clean-panel blai-deep-clean-failures" aria-labelledby="blai-deep-clean-completion-failures">
        <h2 id="blai-deep-clean-completion-failures" class="blai-deep-clean-panel-head">
            <span><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>失败 / 需复核资源</span>
        </h2>
        <ul>${rows}</ul>
    </section>`;
}

function renderAiDetails(summary) {
    let preview = summary.totalAiRequestCount
        ? `计划 ${summary.totalAiRequestCount} 组 · 尝试调用 ${summary.aiAttemptCount} 次 · AI 实际修改 ${summary.aiChangedItemCount} 项`
        : '本次未发起 AI 请求';
    if (summary.oversizedAiItemCount) preview += ` · ${summary.oversizedAiItemCount} 项因超长跳过 AI`;
    const requests = renderMetrics([
        ['AI 计划请求', summary.totalAiRequestCount],
        ['全部成功', summary.successfulAiRequestCount],
        ['部分成功', summary.partialAiRequestCount],
        ['失败请求', summary.failedAiRequestCount],
    ], '计划组结果');
    const calls = renderMetrics([
        ['AI 尝试调用', summary.aiAttemptCount],
        ['额外恢复请求', summary.aiRecoveryCount],
        ['恢复成功组数', summary.aiRecoveredRequestCount],
    ], '调用与恢复');
    const items = renderMetrics([
        ['AI 实际修改', summary.aiChangedItemCount],
        ['AI 返回原文', summary.aiUnchangedItemCount],
        ['AI 处理失败项', summary.aiFailedItemCount],
        ['超长未执行 AI', summary.oversizedAiItemCount],
    ], '内容处理');
    const fallback = renderMetrics([
        ['已应用其他结果', summary.aiFailedAppliedItemCount],
        ['保留原文', summary.aiFailedOriginalItemCount],
    ], 'AI 处理失败项的写入结果');
    return `<details class="blai-deep-clean-panel">
        <summary>
            <span class="blai-deep-clean-panel-head">
                <span><i class="fas fa-microchip" aria-hidden="true"></i>AI 处理明细</span>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </span>
            <small>${deepCleanSafeHtml(preview)}</small>
        </summary>
        ${requests}${calls}${items}
        <h4>AI 处理失败项的写入结果</h4>
        ${fallback}
    </details>`;
}

function renderScope(summary) {
    const metrics = renderMetrics([
        ['角色资源', summary.characterResourceCount],
        ['聊天分支', summary.chatBranchResourceCount],
        ['扫描内容项', summary.scannedItemCount],
        ['受影响内容项', summary.affectedItemCount],
    ], '处理范围');
    return `<section class="blai-deep-clean-panel">
        <h2 class="blai-deep-clean-panel-head"><span><i class="fas fa-folder-open" aria-hidden="true"></i>处理范围</span></h2>
        ${metrics}
    </section>`;
}

function renderReceiptNotes(summary, complete) {
    if (!summary) return '';
    const notes = [];
    // Interrupted runs have no final count of retained originals.
    if (!complete) notes.push(`成功应用 ${summary.appliedItemCount} 项，写入失败或需复核 ${summary.failedItemCount} 项。`);
    if (summary.partialWriteUnitCount) notes.push(`其中 ${summary.partialWriteUnitCount} 个写入单元可能已部分生效，请核对相关资源。`);
    if (summary.unconfirmedItemCount) notes.push(`另有 ${summary.unconfirmedItemCount} 项无写入回执，包括未处理或未提交的项目。`);
    if (summary.aiFailedItemCount) notes.push(`有 ${summary.aiFailedItemCount} 项 AI 处理失败，最终写入结果单独统计。`);
    const failures = summary.aiFailureCounts;
    if (failures?.http_401 || failures?.http_403 || failures?.auth_blocked) notes.push('鉴权失败，本轮已停止后续 AI 请求。请检查 API Key 和模型访问权限。');
    const hint = getReasoningLimitHint(summary.recentAiFailures);
    if (hint) notes.push(`部分 AI 请求中，${hint}`);

    if (!notes.length) return '';
    return `<div class="blai-deep-clean-receipts">${notes.map(note => `<p>${deepCleanSafeHtml(note)}</p>`).join('')}</div>`;
}

function renderTerminal({ state, title, message, icon, summary }) {
    const complete = state === 'complete';
    const tone = state === 'error' ? 'is-error' : (summary?.hasFailures ? 'is-warning' : '');
    const hasAi = complete && Object.hasOwn(summary, 'totalAiRequestCount');
    const outcome = complete ? renderMetrics([
        ['成功应用', summary.appliedItemCount],
        ['保留原文', summary.retainedOriginalItemCount],
        ['写入失败或需复核', summary.failedItemCount],
    ], '最终写入结果') : '';

    setDeepCleanClosableHeader();
    $('#blai-deep-clean-live').text(complete ? `${title}。${message}` : title);
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-page blai-deep-clean-finish" aria-label="${title}">
            <div class="blai-deep-clean-panel blai-deep-clean-outcome ${tone}">
                <header>
                    <i class="fas fa-${icon}" aria-hidden="true"></i>
                    <div><h3>${title}</h3><p>${deepCleanSafeHtml(message)}</p></div>
                </header>
                ${outcome}
                ${renderReceiptNotes(summary, complete)}
            </div>
            ${renderFailedResources(summary?.failedUnits)}
            ${complete ? renderScope(summary) : ''}
            ${hasAi ? renderAiDetails(summary) : ''}
            <footer class="blai-deep-clean-selection-actions">
                <button id="blai-deep-clean-close" class="blai-deep-clean-primary-action" type="button">${state === 'error' ? '关闭工作区' : '关闭'}</button>
            </footer>
        </section>
    `);
}

export function showDeepCleanInitialSelectionError(error, summary = error?.deepCleanSummary) {
    const message = error?.deepCleanFailureCode === 'direct_apply_all_failed'
        ? '当前批次的写入全部失败或需要复核，后续批次已停止。'
        : formatDeepCleanError(error?.message || error);
    renderTerminal({
        state: 'error', title: '无法完成', icon: 'triangle-exclamation', summary,
        message: summary ? `${message} 已保存的修改不会回滚。请先核对写入结果，再决定是否重新扫描。` : message,
    });
}

export function renderDeepCleanStopped(summary) {
    renderTerminal({
        state: 'stopped', title: '已停止', icon: 'stop-circle', summary,
        message: '已保存的修改不会回滚。未应用的修改已丢弃。',
    });
}

export function renderDeepCleanComplete(summary) {
    let message = '所有批次均已处理。';
    if (summary.failedItemCount) {
        message = `有 ${summary.failedItemCount} 项写入失败或需复核，详见下方资源列表。`;
    } else if (!summary.hasFailures && summary.affectedItemCount === 0) {
        message = summary.scannedItemCount ? '没有命中规则，本次没有写入。' : '未扫描到可处理的内容，本次没有写入。';
    }
    renderTerminal({
        state: 'complete', title: summary.hasFailures ? '已完成，存在失败项' : '已完成',
        icon: summary.hasFailures ? 'triangle-exclamation' : 'check', message, summary,
    });
}
