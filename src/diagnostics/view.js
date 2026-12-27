// Owns the single local diagnostics workspace rendering.
import { renderRuntimeLog } from './runtimeLog.js';
import { getAiCommunicationSource, hasAiCommunicationActivity, renderAiCommunicationMonitor } from '../aiRewrite/communicationMonitor.js';
import { renderInlineHelpButton } from '../ui/inlineHelp.js';
import { deepCleanPanel } from './deepCleanView.js';
import { closeModal, openModal } from '../ui/modal.js';

function runtimeLogPanel() {
    return `
        <section class="blai-diagnostics-panel blai-diagnostics-log" aria-labelledby="blai-diagnostics-log-title">
            <header class="blai-diagnostics-heading">
                <div class="blai-diagnostics-label">
                    <h2 id="blai-diagnostics-log-title"><i class="fas fa-list" aria-hidden="true"></i>运行日志<small><span id="blai-diagnostics-log-count">0</span> 条</small></h2>
                    ${renderInlineHelpButton('blai-diagnostics-log-help', '运行日志')}
                </div>
                <div class="blai-diagnostics-actions">
                    <button id="blai-diagnostics-copy-log" type="button"><i class="fas fa-copy" aria-hidden="true"></i>复制脱敏日志</button>
                    <button id="blai-diagnostics-export-log" type="button"><i class="fas fa-download" aria-hidden="true"></i>导出脱敏日志</button>
                    <button id="blai-diagnostics-clear-log" type="button" class="blai-diagnostics-clear"><i class="fas fa-trash-can" aria-hidden="true"></i>清除日志</button>
                </div>
            </header>
            <small class="blai-inline-help" id="blai-diagnostics-log-help" hidden>
                <span>每条日志记录一个步骤。展开任务可查看过程，警告可能只影响其中一步</span>
                <span>已应用表示内容已更新，聊天保存另有记录。无法关联到任务的步骤归入「其他运行记录」</span>
                <span>日志保存在本机，旧记录会自动覆盖。筛选只影响显示，复制和导出包含全部脱敏日志</span>
            </small>
            <div id="blai-diagnostics-log-filter" role="radiogroup" aria-label="筛选运行日志">
                <label><input type="radio" name="blai-log-filter" value="all" checked><span>全部记录</span></label>
                <label><input type="radio" name="blai-log-filter" value="attention"><span>需关注</span></label>
                <label><input type="radio" name="blai-log-filter" value="save"><span>保存相关</span></label>
            </div>
            <div class="blai-diagnostics-legend">
                <span><i class="fas fa-shield-halved" aria-hidden="true"></i> 复制和导出全部脱敏日志，不含提示词和聊天正文</span>
                <span id="blai-diagnostics-log-date"></span>
            </div>
            <div id="blai-ai-debug-log" class="blai-diagnostics-list" aria-live="polite"></div>
        </section>
    `;
}

function aiContextPanel() {
    const deepClean = getAiCommunicationSource() === 'deep-clean'
        || (!hasAiCommunicationActivity() && hasAiCommunicationActivity('deep-clean'));
    return `
        <section class="blai-diagnostics-panel blai-diagnostics-context" aria-labelledby="blai-diagnostics-ai-title">
            <header class="blai-diagnostics-heading">
                <div class="blai-diagnostics-label">
                    <h2 id="blai-diagnostics-ai-title"><i class="fas fa-comments" aria-hidden="true"></i>AI 请求记录</h2>
                    ${renderInlineHelpButton('blai-diagnostics-ai-help', 'AI 请求记录')}
                </div>
                <span>每类保留最近 10 次请求</span>
            </header>
            <small class="blai-inline-help" id="blai-diagnostics-ai-help" hidden>
                <span>一次请求可改写多个目标，重试单独计数。仅程序模式不会产生 AI 请求</span>
                <span>普通改写的「已收到回复」还需校验。深度清理的「校验通过」和「部分通过」只说明本次请求的结果，保存状态请看对应记录</span>
                <span>记录只保留在当前页面，刷新后清空。清除不会中止请求或删除聊天内容</span>
            </small>
            <div id="blai-ai-monitor-source" role="radiogroup" aria-label="AI 请求记录来源">
                <label>
                    <input type="radio" name="blai-ai-source" value="rewrite"${deepClean ? '' : ' checked'}>
                    <span>普通改写 <b id="blai-ai-monitor-rewrite-count">0</b></span>
                </label>
                <label>
                    <input type="radio" id="blai-ai-monitor-deep" name="blai-ai-source" value="deep-clean"${deepClean ? ' checked' : ''}>
                    <span>深度清理 <b id="blai-ai-monitor-deep-count">0</b></span>
                </label>
            </div>
            <p id="blai-ai-monitor-pending" role="status" hidden></p>
            <div id="blai-ai-monitor-output" class="blai-diagnostics-list" aria-label="AI 请求记录"></div>
            <footer>
                <p><i class="fas fa-lock" aria-hidden="true"></i>仅操作当前来源。导出文件可能包含提示词、聊天正文和 AI 回复，分享前请检查</p>
                <div class="blai-diagnostics-actions">
                    <button id="blai-ai-monitor-export" type="button"><i class="fas fa-download" aria-hidden="true"></i>导出请求记录</button>
                    <button id="blai-ai-monitor-clear" type="button" class="blai-diagnostics-clear"><i class="fas fa-trash-can" aria-hidden="true"></i>清除请求记录</button>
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
    button.textContent = expanded ? '收起安全 JSON' : '查看安全 JSON';
}
