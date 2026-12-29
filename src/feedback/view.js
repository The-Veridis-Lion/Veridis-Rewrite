// 仅渲染本地日志与诊断。
import {
    applyDebugDisplayOrder,
    getAiRewriteDebugDisplayText,
    getAiRewriteDebugEventCount,
    readDebugDisplayOrderPreference,
} from '../aiRewrite/debug.js';
import { formatAiCommunicationRecords } from '../aiRewrite/communicationMonitor.js';
import {
    diagnosticSummaryRows,
    diagnosticTitle,
    formatDeepCleanDiagnosticsText,
} from './diagnosticsFormat.js';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

const emptyRuntimeLogText = '暂无运行事件。';
const emptyAiContextText = '暂无通信记录。';

// 顶栏动作按钮统一由这里生成。日志类视图只用图标，文字放进 title / aria-label。
function logActionButton(id, icon, label, {
    pressed = null,
    danger = false,
    iconOnly = false,
    disabled = false,
    title = '',
} = {}) {
    const classes = ['blai-feedback-heading-action'];
    if (danger) classes.push('is-danger');
    if (iconOnly) classes.push('is-icon-only');
    const pressedAttr = pressed === null ? '' : ` aria-pressed="${pressed}"`;
    const disabledAttr = disabled ? ' disabled' : '';
    const accessibleLabel = title || label;
    const labelAttr = ` title="${escapeHtml(accessibleLabel)}" aria-label="${escapeHtml(accessibleLabel)}"`;
    const labelHtml = iconOnly ? '' : `<span>${escapeHtml(label)}</span>`;
    return `<button id="${id}" class="${classes.join(' ')}" type="button"${pressedAttr}${disabledAttr}${labelAttr}><i class="${icon}" aria-hidden="true"></i>${labelHtml}</button>`;
}

function logActionGroup(buttons) {
    return `<div class="blai-feedback-heading-actions">${buttons.join('')}</div>`;
}

export function renderRuntimeLog() {
    const content = document.getElementById('blai-feedback-workspace-content');
    if (!content) return;
    const order = readDebugDisplayOrderPreference();
    applyDebugDisplayOrder(order);
    const descending = order === 'desc';
    const logText = getAiRewriteDebugDisplayText();
    const hasEntries = logText !== emptyRuntimeLogText;
    content.innerHTML = `
        <section class="blai-feedback-local-view">
            <header class="blai-feedback-local-heading">
                <div>
                    <h2>运行日志<span class="blai-feedback-log-badge"><b id="blai-feedback-log-count">${getAiRewriteDebugEventCount()}</b> 条</span></h2>
                    <p>最近 100 条运行事件，按时间${descending ? '倒序' : '正序'}显示。</p>
                </div>
                ${logActionGroup([
                    logActionButton('blai-feedback-log-order', descending ? 'blai-ico blai-ico-arrow-down-wide-narrow' : 'blai-ico blai-ico-arrow-up-wide-narrow', descending ? '日期倒序' : '日期正序', {
                        pressed: descending,
                        iconOnly: true,
                        title: descending ? '当前为日期倒序，点击切换为日期正序' : '当前为日期正序，点击切换为日期倒序',
                    }),
                    logActionButton('blai-feedback-log-copy', 'blai-ico blai-ico-copy', '复制运行日志', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '复制运行日志到剪贴板',
                    }),
                    logActionButton('blai-feedback-log-export', 'blai-ico blai-ico-file-down', '导出运行日志', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '导出运行日志为文本文件',
                    }),
                    logActionButton('blai-feedback-clear-log', 'blai-ico blai-ico-eraser', '清空运行日志', {
                        danger: true,
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '清空全部运行日志',
                    }),
                ])}
            </header>
            <pre id="blai-ai-debug-log" class="blai-feedback-log-output" tabindex="0" aria-live="polite"></pre>
        </section>
    `;
    content.querySelector('#blai-ai-debug-log').textContent = logText;
}

export function renderAiContext() {
    const content = document.getElementById('blai-feedback-workspace-content');
    if (!content) return;
    const recordText = formatAiCommunicationRecords();
    const hasEntries = recordText !== emptyAiContextText;
    content.innerHTML = `
        <section class="blai-feedback-local-view">
            <header class="blai-feedback-local-heading">
                <div><h2>模型返回</h2><p>仅本地保存的请求与返回结果，可能含提示词和模型回复。</p></div>
                ${logActionGroup([
                    logActionButton('blai-ai-monitor-copy', 'blai-ico blai-ico-copy', '复制模型返回', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '复制模型返回到剪贴板',
                    }),
                    logActionButton('blai-ai-monitor-export', 'blai-ico blai-ico-file-down', '导出模型返回', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '导出模型返回为文本文件',
                    }),
                    logActionButton('blai-ai-monitor-clear', 'blai-ico blai-ico-eraser', '清空模型返回', {
                        danger: true,
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '清空全部模型返回记录',
                    }),
                ])}
            </header>
            <pre id="blai-ai-monitor-output" class="blai-feedback-log-output" tabindex="0" aria-label="模型返回"></pre>
        </section>
    `;
    content.querySelector('#blai-ai-monitor-output').textContent = recordText;
}

function diagnosticSlot(slot, title, record) {
    if (!record) {
        return `
            <section class="blai-feedback-diagnostic-record" data-diagnostic-slot="${slot}">
                <h3>${escapeHtml(title)}</h3>
                <p class="blai-feedback-no-record">暂无记录</p>
            </section>
        `;
    }
    return `
        <section class="blai-feedback-diagnostic-record" data-diagnostic-slot="${slot}">
            <div class="blai-feedback-diagnostic-heading">
                <h3>${escapeHtml(title)}</h3>
                <button type="button" data-feedback-expand-diagnostic="${slot}" aria-expanded="false" aria-label="展开安全 JSON" title="展开安全 JSON">展开</button>
            </div>
            <dl>
                ${diagnosticSummaryRows(record).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}
            </dl>
            <pre data-feedback-diagnostic-json="${slot}" tabindex="0" hidden></pre>
        </section>
    `;
}

export function renderDeepCleanDiagnostics(slots = {}) {
    const content = document.getElementById('blai-feedback-workspace-content');
    if (!content) return;
    const titles = [
        [diagnosticTitle('失败记录 · 最新'), slots.latestFailure],
        [diagnosticTitle('失败记录 · 更早'), slots.previousFailure],
        [diagnosticTitle('成功记录 · 最近'), slots.lastSuccess],
    ];
    const hasEntries = titles.some(([, record]) => Boolean(record));
    content.innerHTML = `
        <div class="blai-feedback-diagnostics-view">
            <header class="blai-feedback-diagnostics-intro">
                <div>
                    <h2>清理诊断</h2>
                    <p>仅本地保存的深度清理安全记录。</p>
                </div>
                ${logActionGroup([
                    logActionButton('blai-feedback-diagnostics-copy', 'blai-ico blai-ico-copy', '复制清理诊断', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '复制清理诊断到剪贴板',
                    }),
                    logActionButton('blai-feedback-diagnostics-export', 'blai-ico blai-ico-file-down', '导出清理诊断', {
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '导出清理诊断为文本文件',
                    }),
                    logActionButton('blai-feedback-clear-deep-clean', 'blai-ico blai-ico-eraser', '清空清理诊断', {
                        danger: true,
                        iconOnly: true,
                        disabled: !hasEntries,
                        title: '清空全部清理诊断记录',
                    }),
                ])}
            </header>
            ${diagnosticSlot('latestFailure', titles[0][0], titles[0][1])}
            ${diagnosticSlot('previousFailure', titles[1][0], titles[1][1])}
            ${diagnosticSlot('lastSuccess', titles[2][0], titles[2][1])}
            <pre id="blai-feedback-diagnostics-text" hidden></pre>
        </div>
    `;
    content.querySelector('#blai-feedback-diagnostics-text').textContent = formatDeepCleanDiagnosticsText(titles);
}

export function openFeedbackWorkspace(view) {
    const workspace = document.getElementById('blai-feedback-workspace');
    if (!workspace) return;
    workspace.dataset.feedbackView = view;
    workspace.querySelectorAll('[data-feedback-view]').forEach((button) => {
        const active = button.dataset.feedbackView === view;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
        button.setAttribute('aria-selected', String(active));
    });
}

export function showDeepCleanDiagnosticJson(slot, record, expanded) {
    const output = document.querySelector(`[data-feedback-diagnostic-json="${slot}"]`);
    const button = document.querySelector(`[data-feedback-expand-diagnostic="${slot}"]`);
    if (!output || !button) return;
    output.textContent = expanded ? JSON.stringify(record, null, 2) : '';
    output.hidden = !expanded;
    button.setAttribute('aria-expanded', String(expanded));
    button.textContent = expanded ? '收起安全 JSON' : '展开安全 JSON';
}
