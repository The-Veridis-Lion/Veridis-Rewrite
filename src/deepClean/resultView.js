// Scan checkpoint and terminal screens present counts and receipts supplied by the lifecycle.
import { deepCleanRuntimeState } from './state.js';
import { deepCleanBodyTag } from './scan.js';
import { getReasoningLimitHint } from '../diagnostics/fields.js';
import {
    deepCleanApplyResourceTypeLabel, deepCleanSafeHtml, formatDeepCleanError,
    renderOptionHelpButton, setDeepCleanClosableHeader, setDeepCleanWorkspaceHeader,
} from './workspaceView.js';

function formatCount(value) {
    return (Number(value) || 0).toLocaleString('zh-CN');
}

function renderScanBreakdown(scan, program) {
    const counts = scan.affectedByType || {};
    const categories = [
        ['角色卡内容', counts.Character, '项'],
        ['聊天消息', counts.Message, '项'],
        ['用户人设', counts.Persona, '项'],
        ['世界书', counts['World Book'], '项'],
        ['Shujuku', counts.Shujuku, '项'],
    ];
    const rules = [
        ['程序替换规则', scan.programHitCount, '次'],
        [program ? 'AI 改写规则（本地替换）' : 'AI 改写规则', scan.aiHitCount, '次'],
    ];
    return `
        <section class="blai-deep-clean-scan-categories" aria-labelledby="blai-deep-clean-scan-categories-title">
            <h3 id="blai-deep-clean-scan-categories-title">命中内容分布</h3>
            ${renderMetrics(categories, '命中内容分布', 'blai-deep-clean-scan-counts')}
        </section>
        <details class="blai-deep-clean-scan-rules">
            <summary>规则命中明细<i class="fas fa-chevron-down" aria-hidden="true"></i></summary>
            ${renderMetrics(rules, '规则命中次数', 'blai-deep-clean-scan-counts')}
            ${scan.aiHitCount > 0 ? `<p>${program
                ? '<span>AI 改写规则也会参与匹配，</span><span>使用「程序回退候选」在本地替换</span>'
                : '<span>同一片段的多次命中可能合并处理，</span><span>命中次数不等于 AI 请求次数</span>'}</p>` : ''}
        </details>`;
}

function renderScanWarnings(scan, input, program) {
    const tag = deepCleanBodyTag(input.processingSemantics?.aiXmlScopeTag);
    return `
        ${scan.missingBodyCount > 0 ? `
            <div class="blai-deep-clean-scan-warning">
                <p role="status"><strong>${formatCount(scan.missingBodyCount)} 条聊天消息</strong>未找到完整且非空的 &lt;${deepCleanSafeHtml(tag)}&gt; 正文，将跳过 AI 改写。程序规则仍会生效</p>
                <button id="blai-deep-clean-adjust-scope" class="blai-deep-clean-secondary-action" type="button">返回调整范围</button>
            </div>` : ''}
        ${scan.emptyFallbackHitCount > 0 ? `
            <div class="blai-deep-clean-scan-warning">
                <p role="status"><strong>${formatCount(scan.emptyFallbackHitCount)} 次命中有删除风险</strong>
                    ${program
                        ? 'AI 改写规则的「程序回退候选」为空时，本地替换会删除命中的文字'
                        : 'AI 改写失败或内容超限时，若「程序回退候选」为空，会删除命中的文字'}</p>
            </div>` : ''}`;
}

export function renderDeepCleanScanResult(scanResult = {}) {
    const input = deepCleanRuntimeState.deepCleanSelection?.run?.input || {};
    const program = input.processingMode === 'program';
    const direct = program && input.programApplyPolicy === 'direct';
    const mode = program ? (direct ? '仅程序 · 直接应用' : '仅程序 · 批改后应用') : '程序 + AI · 逐批审核';
    const hasHits = scanResult.affectedItemCount > 0;
    const metrics = [
        ['已扫描内容', scanResult.scannedItemCount, '项'],
        ['命中规则的内容', scanResult.affectedItemCount, '项'],
        ['命中内容总字数', scanResult.pendingCharacterCount, '字符'],
    ];
    const guidance = program ? '仅在本地处理，不会调用 AI'
        : scanResult.aiHitCount > 0 ? '确认后才会按需调用 AI' : '未命中 AI 改写规则，不会调用 AI';
    setDeepCleanWorkspaceHeader('', '扫描结果', '');
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-result" aria-label="深度清理扫描结果">
            <header>
                <div class="blai-deep-clean-option-heading">
                    <h3>扫描完成</h3>
                    ${renderOptionHelpButton('scan', '扫描结果')}
                    <span>${mode}</span>
                </div>
                <p role="status">${hasHits ? `<span>尚未写入任何内容。</span><span>${guidance}</span>` : '未发现需要清理的内容'}</p>
                <small id="blai-deep-clean-scan-help" hidden>
                    <span><b>已扫描内容</b> 角色卡字段、消息的每个版本、世界书条目、人设和 Shujuku 单元格分别计为一项</span>
                    <span><b>命中规则的内容</b> 同一项命中多次也只计一次，受保护的内容会在处理时跳过</span>
                    <span><b>命中内容总字数</b> 按命中项的完整原文统计，包含未命中的部分，不代表实际修改字数或 AI 用量</span>
                    <span><b>规则命中明细</b> 每次匹配都计数，同一项可以命中多条规则</span>
                </small>
            </header>
            ${renderMetrics(metrics, '扫描统计')}
            ${hasHits ? renderScanBreakdown(scanResult, program) : ''}
            ${renderScanWarnings(scanResult, input, program)}
            <div class="blai-deep-clean-actions">
                ${hasHits ? `<p>${direct ? '跳过审核，按批保存。建议先备份' : '逐批审核，点击「正式应用本批修改」后才会保存'}</p>` : ''}
                <button id="blai-deep-clean-dismiss-scan" class="blai-deep-clean-secondary-action" type="button">${hasHits ? '取消' : '关闭'}</button>
                ${hasHits ? `<button id="blai-deep-clean-process-program" class="blai-deep-clean-primary-action" type="button">${direct ? '开始处理并保存' : '开始处理并审核'}</button>` : ''}
            </div>
        </section>
    `);
}

function renderMetrics(metrics, label, className = 'blai-deep-clean-metrics') {
    const rows = metrics.map(([name, value, unit]) => {
        const count = value == null && !unit ? '—' : formatCount(value);
        return `<div><dt>${name}</dt><dd>${count}${unit ? ' ' + unit : ''}</dd></div>`;
    });
    return `<dl class="${className}" aria-label="${label}">${rows.join('')}</dl>`;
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
