// Scan checkpoint and terminal screens present counts and receipts supplied by the lifecycle.
import { deepCleanRuntimeState } from './state.js';
import { deepCleanBodyTag } from './scan.js';
import { getReasoningLimitHint } from '../diagnostics/fields.js';
import {
    deepCleanSafeHtml, formatDeepCleanError,
    renderOptionHelpButton, setDeepCleanClosableHeader, setDeepCleanWorkspaceHeader,
} from './workspaceView.js';
import { allWritesRejected, bindSaveDetails, renderFailedResources, renderSaveDetails } from './receiptView.js';

function formatCount(value) {
    return (Number(value) || 0).toLocaleString('zh-CN');
}

function renderCategories(counts = {}) {
    const categories = [
        ['角色卡内容', counts.Character, '项'],
        ['聊天消息', counts.Message, '项'],
        ['用户人设', counts.Persona, '项'],
        ['世界书', counts['World Book'], '项'],
        ['Shujuku', counts.Shujuku, '项'],
    ];
    return `
        <section class="blai-deep-clean-scan-categories" aria-labelledby="blai-deep-clean-scan-categories-title">
            <h3 id="blai-deep-clean-scan-categories-title">命中内容分布</h3>
            ${renderMetrics(categories, '命中内容分布', 'blai-deep-clean-scan-counts')}
        </section>`;
}

function renderScanBreakdown(scan, program) {
    const rules = [
        ['程序替换规则', scan.programHitCount, '次'],
        [program ? 'AI 改写规则（本地替换）' : 'AI 改写规则', scan.aiHitCount, '次'],
    ];
    return `
        ${renderCategories(scan.affectedByType)}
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
                <small class="blai-inline-help" id="blai-deep-clean-scan-help" hidden>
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
                ${hasHits ? `<p>${direct ? '跳过审核，按批保存。建议先备份' : '逐批审核，点击「保存本批修改」后才会保存'}</p>` : ''}
                <button id="blai-deep-clean-dismiss-scan" class="blai-deep-clean-secondary-action" type="button">${hasHits ? '取消' : '关闭'}</button>
                ${hasHits ? `<button id="blai-deep-clean-process-program" class="blai-deep-clean-primary-action" type="button">${direct ? '开始处理并保存' : '开始处理并审核'}</button>` : ''}
            </div>
        </section>
    `);
}

function renderMetrics(metrics, label, className = 'blai-deep-clean-metrics') {
    const rows = metrics.map(([name, value, unit, tone]) => {
        const count = value == null && !unit ? '—' : formatCount(value);
        return `<div${tone ? ` class="${tone}"` : ''}><dt>${name}</dt><dd>${count}${unit ? ' ' + unit : ''}</dd></div>`;
    });
    return `<dl class="${className}" aria-label="${label}">${rows.join('')}</dl>`;
}

function renderAiDetails(summary) {
    const { totalAiRequestCount: planned, aiAttemptCount: attempts, aiFailedItemCount: failed, oversizedAiItemCount: skipped } = summary;
    const preview = attempts
        ? `改写 ${summary.aiChangedItemCount} 项 · 未改动 ${summary.aiUnchangedItemCount} 项 · 失败 ${failed} 项`
        : '本次未发起 AI 请求';
    const items = renderMetrics([
        ['AI 已改写', summary.aiChangedItemCount, '项'],
        ['AI 未改动', summary.aiUnchangedItemCount, '项'],
        ['改写失败', failed, '项'],
        ['超长跳过', skipped, '项'],
    ], 'AI 内容处理');
    const fallback = failed ? `<h4>AI 改写失败后的保存结果</h4>${renderMetrics([
        ['已保存其他修改', summary.aiFailedAppliedItemCount, '项'],
        ['保持原文', summary.aiFailedOriginalItemCount, '项'],
        ['需复核', summary.aiFailedReviewItemCount, '项'],
    ], 'AI 改写失败后的保存结果')}` : '';
    const requests = planned ? `<details class="blai-deep-clean-request-details">
        <summary>
            <span class="blai-deep-clean-panel-head">请求与重试详情<i class="fas fa-chevron-down" aria-hidden="true"></i></span>
            <small>计划 ${planned} 组 · 尝试调用 ${attempts} 次</small>
        </summary>
        ${renderMetrics([
            ['计划请求组数', planned, '组'],
            ['成功组数', summary.successfulAiRequestCount, '组'],
            ['部分成功组数', summary.partialAiRequestCount, '组'],
            ['失败组数', summary.failedAiRequestCount, '组'],
        ], '计划组结果')}
        ${renderMetrics([
            ['尝试调用次数', attempts, '次'],
            ['额外重试次数', summary.aiRecoveryCount, '次'],
            ['重试成功组数', summary.aiRecoveredRequestCount, '组'],
        ], '调用与重试')}
        <p>一组可包含多项内容。组结果以重试后为准，部分成功表示组内仍有失败项。尝试调用包含额外重试，因鉴权失败而取消的组不计入调用次数</p>
    </details>` : '';
    return `<details class="blai-deep-clean-panel blai-deep-clean-ai-result">
        <summary>
            <span class="blai-deep-clean-panel-head">
                <span><i class="fas fa-microchip" aria-hidden="true"></i>AI 处理明细</span>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </span>
            <small>${deepCleanSafeHtml(preview)}${skipped ? ` · 超长跳过 ${skipped} 项` : ''}</small>
        </summary>
        <div class="blai-deep-clean-option-heading">
            <p>这里只统计自动改写，保存结果请看页面顶部</p>
            ${renderOptionHelpButton('ai-result', 'AI 处理明细')}
        </div>
        <small class="blai-inline-help" id="blai-deep-clean-ai-result-help" hidden>
            <span><b>AI 已改写 / 未改动</b> 与程序处理后的内容比较，不包含审核时的选择和手动修改</span>
            <span><b>改写失败</b> 未获得有效结果，仍可保存程序回退结果或手动修改</span>
            <span><b>超长跳过</b> 内容超过请求长度限制，使用程序回退，不计入 AI 失败</span>
        </small>
        ${items}${fallback}${requests}
    </details>`;
}

function renderScope(summary) {
    const metrics = renderMetrics([
        ['已选角色卡', summary.characterResourceCount, '张'],
        ['已选聊天分支', summary.chatBranchResourceCount, '个'],
        ['已选用户人设', summary.personaResourceCount, '个'],
        ['已选世界书', summary.worldBookResourceCount, '本'],
    ], '所选资源');
    return `<details class="blai-deep-clean-panel">
        <summary>
            <span class="blai-deep-clean-panel-head">
                <span><i class="fas fa-folder-open" aria-hidden="true"></i>本次处理范围</span>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </span>
            <small>已扫描内容 ${formatCount(summary.scannedItemCount)} 项 · 命中规则的内容 ${formatCount(summary.affectedItemCount)} 项</small>
        </summary>
        ${metrics}
        ${summary.affectedItemCount && summary.affectedByType ? renderCategories(summary.affectedByType) : ''}
    </details>`;
}

function renderReceiptNotes(summary, complete) {
    if (!summary) return '';
    const notes = [];
    if (!complete && summary.unconfirmedItemCount) notes.push('未确认项没有保存回执，可能尚未处理或未提交。请核对后再决定是否重新扫描');
    if (summary.aiFailedItemCount) notes.push(`${summary.aiFailedItemCount} 项 AI 改写失败${complete ? '，详见「AI 处理明细」' : '，与保存状态分开统计'}`);
    if (summary.oversizedAiItemCount) notes.push(`${summary.oversizedAiItemCount} 项内容过长，已跳过 AI 并使用程序回退`);
    const failures = summary.aiFailureCounts;
    if (failures?.http_401 || failures?.http_403 || failures?.auth_blocked) notes.push('鉴权失败，本轮已停止后续 AI 请求。请检查 API Key 和模型访问权限');
    const hint = getReasoningLimitHint(summary.recentAiFailures);
    if (hint) notes.push(`部分 AI 请求中，${hint}`);
    if (!notes.length) return '';
    return `<div class="blai-deep-clean-receipts">${notes.map(note => `<p>${deepCleanSafeHtml(note)}</p>`).join('')}</div>`;
}

function renderOutcomeHelp(complete) {
    return `<small class="blai-inline-help" id="blai-deep-clean-outcome-help" hidden>
        <span><b>已保存</b> 内容发生变化，并已确认保存成功</span>
        ${complete ? '<span><b>保持原文</b> 命中规则后内容没有变化或审核时选择了原文，无需保存</span>' : ''}
        <span><b>需复核</b> 保存失败或无法确认结果，请按下方提示检查对应内容</span>
        ${complete ? '' : '<span><b>未确认</b> 任务结束时没有保存回执，无法判断是否需要修改</span>'}
        <span>每个角色卡字段、消息版本、人设、世界书条目或 Shujuku 单元格算一项，同一项只计一次</span>
    </small>`;
}

function renderTerminal({ state, title, message, icon, summary }) {
    const complete = state === 'complete';
    const tone = state === 'error' || (complete && allWritesRejected(summary)) ? 'is-error'
        : (summary?.failedItemCount || !complete ? 'is-warning' : '');
    const hasAi = complete && Object.hasOwn(summary, 'totalAiRequestCount');
    const metrics = [];
    if (summary) {
        metrics.push(['已保存', summary.appliedItemCount, '项', summary.appliedItemCount ? 'is-saved' : '']);
        if (complete) metrics.push(['保持原文', summary.retainedOriginalItemCount, '项']);
        metrics.push(['需复核', summary.failedItemCount, '项', summary.failedItemCount ? 'is-review' : '']);
        if (!complete) metrics.push(['未确认', summary.unconfirmedItemCount, '项']);
    }

    setDeepCleanClosableHeader();
    $('#blai-deep-clean-live').text(`${title}。${message}`);
    $('#blai-deep-clean-content').removeAttr('data-deep-clean-progress-key').html(`
        <section class="blai-deep-clean-page blai-deep-clean-finish" aria-label="${title}">
            <div class="blai-deep-clean-panel blai-deep-clean-outcome ${tone}">
                <header>
                    <i class="fas fa-${icon}" aria-hidden="true"></i>
                    <div>
                        <div class="blai-deep-clean-option-heading">
                            <h3>${title}</h3>
                            ${summary ? renderOptionHelpButton('outcome', '保存结果') : ''}
                        </div>
                        <p>${deepCleanSafeHtml(message)}</p>
                    </div>
                </header>
                ${summary ? renderOutcomeHelp(complete) : ''}
                ${summary ? renderMetrics(metrics, '保存结果') : ''}
                ${renderReceiptNotes(summary, complete)}
            </div>
            ${renderFailedResources(summary)}
            ${renderSaveDetails(summary?.saveGroups)}
            ${hasAi ? renderAiDetails(summary) : ''}
            ${complete ? renderScope(summary) : ''}
            <footer class="blai-deep-clean-selection-actions">
                <button id="blai-deep-clean-close" type="button" class="blai-deep-clean-primary-action">${state === 'error' ? '关闭工作区' : '关闭'}</button>
            </footer>
        </section>
    `);
    bindSaveDetails(summary?.saveGroups);
}

export function showDeepCleanInitialSelectionError(error, summary = error?.deepCleanSummary) {
    const message = error?.deepCleanFailureCode === 'direct_apply_all_failed'
        ? '当前批次未能确认保存成功，后续批次已停止'
        : formatDeepCleanError(error?.message || error);
    renderTerminal({
        state: 'error', title: summary ? (allWritesRejected(summary) ? '保存失败' : '深度清理中断') : '无法完成',
        icon: 'triangle-exclamation', summary,
        message: summary ? `${message}。已保存的修改不会回滚，请先核对保存结果` : message,
    });
}

export function renderDeepCleanStopped(summary) {
    renderTerminal({
        state: 'stopped', title: '深度清理已停止', icon: 'stop-circle', summary,
        message: '已保存的修改不会回滚。未应用的修改已丢弃',
    });
}

export function renderDeepCleanComplete(summary) {
    let title = '深度清理完成';
    let message = '所有需要修改的内容均已保存';
    if (allWritesRejected(summary)) {
        title = '保存失败';
        message = '本次修改未能保存，请检查下方原因';
    } else if (summary.failedItemCount) {
        title += `，有 ${formatCount(summary.failedItemCount)} 项需复核`;
        message = '请先核对下方内容，避免重复应用';
    } else if (summary.affectedItemCount === 0) {
        message = summary.scannedItemCount ? '没有命中规则，本次无需保存' : '未扫描到可处理的内容，本次无需保存';
    } else if (!summary.appliedItemCount) {
        message = '所有内容均保持原文，本次无需保存';
    }
    renderTerminal({ state: 'complete', title, icon: summary.failedItemCount ? 'triangle-exclamation' : 'check', message, summary });
}
