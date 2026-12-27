// Owns the single local diagnostics workspace rendering.
import { renderRuntimeLog } from './runtimeLog.js';
import { getAiCommunicationRecords, getAiCommunicationSource, renderAiCommunicationMonitor } from '../aiRewrite/communicationMonitor.js';
import { formatDeepCleanFailures } from '../deepClean/diagnostics.js';
import { getReasoningLimitHint } from './fields.js';
import { formatLocalLogTime } from '../aiRewrite/logTime.js';
import { thinkingLabels } from '../aiRewrite/thinking.js';
import { safeHtml as escapeHtml } from '../ui/html.js';
import { closeModal, openModal } from '../ui/modal.js';

function runtimeLogPanel() {
    return `
        <section class="blai-diagnostics-panel blai-diagnostics-log" aria-labelledby="blai-diagnostics-log-title">
            <header class="blai-diagnostics-heading">
                <h2 id="blai-diagnostics-log-title"><i class="fas fa-list" aria-hidden="true"></i>运行日志<small><span id="blai-diagnostics-log-count">0</span> 条</small></h2>
                <div class="blai-diagnostics-actions">
                    <button id="blai-diagnostics-copy-log" type="button"><i class="fas fa-copy" aria-hidden="true"></i>复制日志</button>
                    <button id="blai-diagnostics-export-log" type="button"><i class="fas fa-download" aria-hidden="true"></i>导出日志</button>
                    <button id="blai-diagnostics-clear-log" type="button" class="blai-diagnostics-clear"><i class="fas fa-trash-can" aria-hidden="true"></i>清除日志</button>
                </div>
            </header>
            <div class="blai-diagnostics-legend">
                <span><i class="fas fa-shield-halved" aria-hidden="true"></i> 复制和导出仅含脱敏日志，不含 AI 上下文</span>
                <span id="blai-diagnostics-log-date"></span>
            </div>
            <div id="blai-ai-debug-log" class="blai-diagnostics-list" aria-live="polite"></div>
        </section>
    `;
}

function aiContextPanel() {
    const deepClean = getAiCommunicationSource() === 'deep-clean'
        || (!getAiCommunicationRecords().length && getAiCommunicationRecords('deep-clean').length > 0);
    return `
        <section class="blai-diagnostics-panel blai-diagnostics-context" aria-labelledby="blai-diagnostics-ai-title">
            <header class="blai-diagnostics-heading">
                <h2 id="blai-diagnostics-ai-title"><i class="fas fa-comments" aria-hidden="true"></i>AI 上下文</h2>
                <span>每个来源保留最近 10 条</span>
            </header>
            <div id="blai-ai-monitor-source" role="radiogroup" aria-label="AI 上下文来源">
                <label>
                    <input type="radio" name="blai-ai-source" value="rewrite"${deepClean ? '' : ' checked'}>
                    <span>普通改写 <b id="blai-ai-monitor-rewrite-count">0</b></span>
                </label>
                <label>
                    <input type="radio" id="blai-ai-monitor-deep" name="blai-ai-source" value="deep-clean"${deepClean ? ' checked' : ''}>
                    <span>深度清理 <b id="blai-ai-monitor-deep-count">0</b></span>
                </label>
            </div>
            <div id="blai-ai-monitor-output" class="blai-diagnostics-list" aria-label="AI 上下文"></div>
            <footer>
                <p><i class="fas fa-lock" aria-hidden="true"></i>仅操作当前来源。导出文件可能包含提示词、聊天正文和 AI 回复，分享前请检查</p>
                <div class="blai-diagnostics-actions">
                    <button id="blai-ai-monitor-export" type="button"><i class="fas fa-download" aria-hidden="true"></i>导出上下文</button>
                    <button id="blai-ai-monitor-clear" type="button" class="blai-diagnostics-clear"><i class="fas fa-trash-can" aria-hidden="true"></i>清除上下文</button>
                </div>
            </footer>
        </section>
    `;
}

function diagnosticSummaryRows(record, aiFailures, writeFailures) {
    const summary = record?.summary || {};
    const separateAiFailures = Object.hasOwn(summary, 'aiFailedItemCount');
    const rows = [
        ['时间', formatLocalLogTime(record.endedAt) || '—'],
        ['时长', Number.isFinite(record?.durationMs) ? `${record.durationMs} ms` : '—'],
        ['处理模式', record?.mode?.processingMode || '—'],
        ['终止阶段', record?.terminalStage || '—'],
        ['结果', record?.outcome || '—'],
    ];
    if (record?.failureCode) rows.push(['失败代码', record.failureCode]);
    const settings = summary.aiRequestSettings;
    if (settings) {
        const modes = { ...thinkingLabels, default: '未指定' };
        if (settings.configuredMaxTokens != null) rows.push(['设置的 Max Tokens', settings.configuredMaxTokens]);
        if (settings.requestMaxTokens != null) rows.push(['请求 max_tokens', settings.requestMaxTokens === 'unset' ? '未指定' : settings.requestMaxTokens]);
        if (settings.requestMaxCompletionTokens != null) rows.push(['请求 max_completion_tokens', settings.requestMaxCompletionTokens]);
        if (settings.thinkingMode) rows.push(['请求思考模式', modes[settings.thinkingMode]]);
    }
    rows.push(
        ['扫描项', summary.scannedItemCount ?? '—'],
        ['受影响项', summary.affectedItemCount ?? '—'],
        ['已应用项', summary.appliedItemCount ?? '—'],
        [separateAiFailures ? '写入失败或需复核' : '失败项', summary.failedItemCount ?? '—'],
    );
    if (Object.hasOwn(summary, 'totalAiRequestCount')) rows.push(['AI 计划请求', summary.totalAiRequestCount]);
    if (Object.hasOwn(summary, 'aiAttemptCount')) rows.push(['AI 尝试调用', summary.aiAttemptCount]);
    if (Object.hasOwn(summary, 'aiRecoveryCount')) rows.push(['额外恢复请求', summary.aiRecoveryCount]);
    if (Object.hasOwn(summary, 'aiRecoveredRequestCount')) rows.push(['恢复成功组数', summary.aiRecoveredRequestCount]);
    if (Object.hasOwn(summary, 'aiChangedItemCount')) rows.push(['AI 实际修改', summary.aiChangedItemCount]);
    if (Object.hasOwn(summary, 'aiUnchangedItemCount')) rows.push(['AI 返回原文', summary.aiUnchangedItemCount]);
    if (Object.hasOwn(summary, 'successfulAiRequestCount')) rows.push(['AI 请求成功', summary.successfulAiRequestCount]);
    if (Object.hasOwn(summary, 'failedAiRequestCount')) {
        rows.push(['AI 请求失败', summary.failedAiRequestCount]);
    }
    if (separateAiFailures) {
        rows.push(['AI 请求部分成功', summary.partialAiRequestCount], ['AI 处理失败项', summary.aiFailedItemCount]);
    }
    if (aiFailures) rows.push(['AI 失败原因（按请求）', aiFailures]);
    const hint = getReasoningLimitHint(summary.recentAiFailures);
    if (hint) rows.push(['部分请求的处理建议', hint]);
    if (writeFailures) rows.push(['写入失败原因（按写入单元）', writeFailures]);
    if (summary.partialWriteUnitCount) rows.push(['其中已写入需复核的单元', summary.partialWriteUnitCount]);
    return rows;
}

function diagnosticSlot(slot, title, record) {
    if (!record) return '';
    const success = slot === 'lastSuccess';
    const { summary = {} } = record;
    const aiFailures = formatDeepCleanFailures(summary.aiFailureCounts, 'ai');
    const writeFailures = formatDeepCleanFailures(summary.writeFailureCounts, 'write');
    const brief = success ? '处理完成' : summary.partialWriteUnitCount ? '部分已写入，需复核'
        : writeFailures || aiFailures || record.failureCode || '处理失败';
    const time = formatLocalLogTime(record.endedAt);
    return `
        <details class="blai-diagnostics-record" data-diagnostics-slot="${slot}">
            <summary>
                <strong><i class="fas ${success ? 'fa-circle-check blai-diagnostics-success' : 'fa-circle-exclamation blai-diagnostics-warning'}" aria-hidden="true"></i>${title}</strong>
                <span class="blai-diagnostics-brief">${escapeHtml(brief)}</span>
                <time title="${escapeHtml(time)}">${escapeHtml(time.slice(11, 19)) || '—'}</time>
                <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </summary>
            <dl>
                ${diagnosticSummaryRows(record, aiFailures, writeFailures).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value ?? '—'))}</dd></div>`).join('')}
            </dl>
            <button type="button" data-diagnostics-expand="${slot}" aria-expanded="false">展开安全 JSON</button>
            <pre data-diagnostics-json="${slot}" tabindex="0" hidden></pre>
        </details>
    `;
}

function deepCleanPanel(slots = {}) {
    const records = diagnosticSlot('latestFailure', '最近一次失败', slots.latestFailure)
        + diagnosticSlot('previousFailure', '上一次失败', slots.previousFailure)
        + diagnosticSlot('lastSuccess', '最近一次成功', slots.lastSuccess);
    return `
        <section class="blai-diagnostics-panel" aria-labelledby="blai-diagnostics-deep-clean-title">
            <header class="blai-diagnostics-heading">
                <h2 id="blai-diagnostics-deep-clean-title"><i class="fas fa-wave-square" aria-hidden="true"></i>深度清理诊断</h2>
                <span><i class="fas fa-hard-drive" aria-hidden="true"></i> 仅保存在本机</span>
            </header>
            <div class="blai-diagnostics-list">${records || '暂无深度清理记录'}</div>
            <footer>
                <p><i class="fas fa-shield-halved" aria-hidden="true"></i>只导出最近两次失败，不含成功记录、模型名和资源名称</p>
                <div class="blai-diagnostics-actions">
                    <button id="blai-diagnostics-export-failures" type="button"${slots.latestFailure || slots.previousFailure ? '' : ' disabled'}><i class="fas fa-download" aria-hidden="true"></i>导出失败记录</button>
                    <button id="blai-diagnostics-clear-deep-clean" type="button" class="blai-diagnostics-clear"${records ? '' : ' disabled'}><i class="fas fa-trash-can" aria-hidden="true"></i>清除本地诊断</button>
                </div>
            </footer>
        </section>
    `;
}

export function renderDeepCleanDiagnostics(slots) {
    const panel = document.getElementById('blai-diagnostics-deep-clean-title').closest('section');
    panel.outerHTML = deepCleanPanel(slots);
    document.getElementById('blai-diagnostics-close').focus({ preventScroll: true });
}

export function renderDiagnostics(slots = {}) {
    const content = document.getElementById('blai-diagnostics-workspace-content');
    if (!content) return;
    content.innerHTML = `
        <div class="blai-diagnostics-page">
            ${runtimeLogPanel()}
            ${aiContextPanel()}
            ${deepCleanPanel(slots)}
        </div>
    `;
    renderRuntimeLog(content.querySelector('#blai-ai-debug-log'));
    renderAiCommunicationMonitor();
}

export function openDiagnosticsWorkspace() {
    openModal('#blai-diagnostics-workspace', {
        display: 'grid',
        closeOnBackdrop: false,
        focusSelector: '#blai-diagnostics-close',
        onRequestClose: () => closeDiagnosticsWorkspace(),
        onDispose: () => {
            // Drop the expanded request text, but keep the last source selected on reopen.
            document.getElementById('blai-ai-monitor-output')?.remove();
        },
    });
}

export function closeDiagnosticsWorkspace() {
    closeModal('#blai-diagnostics-workspace');
}

export function showDeepCleanDiagnosticJson(slot, record, expanded) {
    const output = document.querySelector(`[data-diagnostics-json="${slot}"]`);
    const button = document.querySelector(`[data-diagnostics-expand="${slot}"]`);
    if (!output || !button) return;
    output.textContent = expanded ? JSON.stringify(record, null, 2) : '';
    output.hidden = !expanded;
    button.setAttribute('aria-expanded', String(expanded));
    button.textContent = expanded ? '收起安全 JSON' : '展开安全 JSON';
}
