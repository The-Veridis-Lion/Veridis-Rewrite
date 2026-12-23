// 负责专用反馈工作区与深度清理诊断工作区渲染。
import { feedbackAreas, feedbackTypes } from './payload.js';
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
import { projectFeedbackUpdateWarning } from '../update/status.js';

// 为本页保留真实可编辑表单，包括浏览器持有的文件选择。
let feedbackDraftForm = null;

const feedbackAreaLabels = Object.freeze({
    'Deep Clean': '深度清理',
    'AI Rewrite': 'AI 改写',
    'Program Rewrite': '程序改写',
    'Streaming Filter': '流式过滤',
    Regex: '正则',
    'Diff / Review': '净化结果 / 审查',
    'Rule Search': '规则搜索',
    'Settings / API': '设置 / API',
    'UI / Layout': '界面 / 布局',
    'Third-party Integration': '第三方集成',
    Other: '其他',
});

function feedbackAreaDisplayLabel(value) {
    return feedbackAreaLabels[value] || value;
}

/** 涉及区域对话框：checkbox 是业务读取源，表单摘要与对话框计数分别同步。 */
export function updateFeedbackAreaSummary({ updateForm = true } = {}) {
    const form = document.getElementById('blai-feedback-form');
    const panel = document.getElementById('blai-feedback-area-options');
    const inputs = [...document.querySelectorAll('#blai-feedback-area-options input[name="feedbackArea"]')];
    if (!form && updateForm) return;
    const checked = inputs.filter((input) => input.checked);
    panel?.querySelectorAll('.blai-feedback-area-chip').forEach((chip) => {
        const input = chip.querySelector('input[name="feedbackArea"]');
        chip.classList.toggle('is-checked', input?.checked === true);
    });
    const headCount = panel?.querySelector('.blai-feedback-area-head-count');
    if (headCount) headCount.textContent = `已选 ${checked.length} / ${inputs.length}`;
    if (!updateForm) return;
    const summary = form.querySelector('.blai-feedback-area-summary');
    if (summary) {
        summary.innerHTML = checked.length === 0
            ? '<span class="blai-feedback-area-summary-empty">未选择</span>'
            : checked.map((input) => `<span class="blai-feedback-area-selected">${escapeHtml(feedbackAreaDisplayLabel(input.value))}</span>`).join('');
    }
    const count = form.querySelector('.blai-feedback-area-count');
    if (count) count.textContent = checked.length > 0 ? `已选 ${checked.length} 项` : '展开';
}

/** 对话框选项常驻 DOM，表单首次渲染时填一次即可，不随日志标签重绘。 */
function renderFeedbackAreaOptions() {
    const grid = document.getElementById('blai-feedback-area-grid');
    if (!grid) return;
    grid.innerHTML = feedbackAreas.map((area) => `
        <label class="blai-feedback-area-chip">
            <input class="blai-check-native" type="checkbox" name="feedbackArea" value="${escapeHtml(area)}">
            <span>${escapeHtml(feedbackAreaDisplayLabel(area))}</span>
        </label>
    `).join('');
}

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

function diagnosticAttachment(label, name, available = true, description = '') {
    return `
        <label class="blai-feedback-check${available ? '' : ' is-unavailable'}">
            <input class="blai-check-native" type="checkbox" name="${name}"${available ? '' : ' disabled'}>
            <span class="blai-feedback-check-copy">
                <span class="blai-feedback-check-title">${escapeHtml(label)}</span>
                ${description ? `<small class="blai-feedback-check-description">${escapeHtml(description)}</small>` : ''}
            </span>
            <small class="blai-feedback-check-status"${available ? ' hidden' : ''}>不可用</small>
        </label>
    `;
}

export function renderFeedbackForm(slots = {}) {
    // 反馈表单常驻右侧栏，不再跟着顶部标签重渲染；这里只负责首次挂载与附件可用性同步。
    const content = document.getElementById('blai-feedback-rail-content');
    if (!content) return;
    if (feedbackDraftForm?.isConnected) {
        projectFeedbackUpdateWarning();
        updateFeedbackAreaSummary();
        if (!feedbackDraftForm.querySelector('#blai-feedback-preview-generate').disabled) {
            showFeedbackStatus('草稿已保留，请重新生成预览。', 'notice');
            for (const [name, slot] of Object.entries({ deepCleanLatestFailure: 'latestFailure', deepCleanPreviousFailure: 'previousFailure', deepCleanLastSuccess: 'lastSuccess' })) {
                const input = feedbackDraftForm.querySelector(`[name="${name}"]`);
                const available = Boolean(slots[slot]);
                input.disabled = !available;
                input.closest('label').classList.toggle('is-unavailable', !available);
                input.closest('label').querySelector('.blai-feedback-check-status').hidden = available;
            }
        }
        return;
    }
    // 文案按 Ant Design 中文文案规范收敛：用户视角、术语一致、说明只保留决策所需信息。
    content.innerHTML = `
        <form id="blai-feedback-form" class="blai-feedback-form" novalidate>
            <div class="blai-feedback-form-main">
                <div class="blai-feedback-form-pair">
                    <label class="blai-feedback-control">
                        <span>类型</span>
                        <select id="blai-feedback-type" name="feedbackType">
                            <option value="">请选择类型</option>
                            ${feedbackTypes.map((type) => `<option value="${escapeHtml(type)}">${type === 'Feature' ? '功能建议' : escapeHtml(type)}</option>`).join('')}
                        </select>
                    </label>

                    <label class="blai-feedback-control">
                        <span>标题</span>
                        <input id="blai-feedback-title" name="feedbackTitle" type="text" autocomplete="off">
                    </label>
                </div>

                <div class="blai-feedback-control blai-feedback-area-field">
                    <span id="blai-feedback-area-label">涉及区域</span>
                    <button type="button" id="blai-feedback-area-trigger" class="blai-feedback-area-trigger" aria-haspopup="dialog" aria-expanded="false" aria-controls="blai-feedback-area-modal" aria-labelledby="blai-feedback-area-label">
                        <span class="blai-feedback-area-summary"></span>
                        <span class="blai-feedback-area-count">展开</span>
                    </button>
                </div>

                <label class="blai-feedback-control">
                    <span>详细说明</span>
                    <textarea id="blai-feedback-details" name="feedbackDetails" rows="9"></textarea>
                </label>
            </div>

            <aside class="blai-feedback-form-side">
                <section class="blai-feedback-attachments" aria-labelledby="blai-feedback-attachments-title">
                    <h3 id="blai-feedback-attachments-title">可选诊断附件</h3>
                    <p>仅附上你勾选的诊断信息。</p>
                    ${diagnosticAttachment('已启用的扩展与脚本', 'installedEnabledExtensions', true, '包含第三方扩展和酒馆助手全局脚本，不附加脚本正文。')}
                    ${diagnosticAttachment('运行日志', 'runtimeLog', true, '包含词汇映射记录的结构化运行事件，不含提示词、请求正文或模型回复。')}
                    ${diagnosticAttachment('失败记录 · 最新', 'deepCleanLatestFailure', Boolean(slots.latestFailure))}
                    ${diagnosticAttachment('失败记录 · 更早', 'deepCleanPreviousFailure', Boolean(slots.previousFailure))}
                    ${diagnosticAttachment('成功记录 · 最近', 'deepCleanLastSuccess', Boolean(slots.lastSuccess))}
                    <div class="blai-feedback-file-picker">
                        <div class="blai-feedback-file-copy">
                            <span>附加文件</span>
                            <p id="blai-feedback-files-help">最多 5 个，每个不超过 10 MiB；支持图片、PDF、文本和 JSON。只有你选择的文件会随反馈提交。</p>
                        </div>
                        <input id="blai-feedback-files" name="feedbackFiles" type="file" multiple accept="image/*,application/pdf,text/*,application/json" aria-describedby="blai-feedback-files-help">
                        <button id="blai-feedback-files-trigger" class="blai-feedback-file-trigger" type="button" aria-controls="blai-feedback-files"><i class="blai-ico blai-ico-paperclip" aria-hidden="true"></i><span>选择文件</span></button>
                    </div>
                </section>

                <div class="blai-feedback-form-actions">
                    <div id="blai-feedback-status" class="blai-feedback-status" aria-live="polite"></div>
                    <button id="blai-feedback-preview-generate" class="blai-feedback-primary" type="button" aria-label="生成提交预览" title="生成提交预览">生成预览</button>
                </div>
            </aside>

            <div class="blai-feedback-form-footer">
                <p class="blai-feedback-privacy" role="note">
                    插件不会自动附加 API Key、聊天内容、提示词、AI 回复、角色卡正文或世界书正文。提交前可检查详细说明和所选文件，避免包含敏感信息。
                </p>
            </div>

            <section id="blai-feedback-preview-section" class="blai-feedback-preview" hidden>
                <header>
                    <div>
                        <h3>提交预览</h3>
                        <p>下方完整 JSON 将作为 payload 部分原样发送，所选文件将随同一次提交上传。</p>
                    </div>
                </header>
                <pre id="blai-feedback-preview-json" tabindex="0"></pre>
                <div id="blai-feedback-preview-files"></div>
                <label class="blai-feedback-confirm">
                    <input id="blai-feedback-confirm" class="blai-check-native" type="checkbox">
                    <span>我已检查并确认提交以上完整内容。</span>
                </label>
                <button id="blai-feedback-submit" class="blai-feedback-primary" type="button" aria-label="提交匿名反馈" title="提交匿名反馈" disabled>提交反馈</button>
                <div id="blai-feedback-submit-status" class="blai-feedback-submit-status" aria-live="polite"></div>
            </section>
        </form>
    `;
    feedbackDraftForm = document.getElementById('blai-feedback-form');
    renderFeedbackAreaOptions();
    projectFeedbackUpdateWarning();
    updateFeedbackAreaSummary();
}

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

// 反馈与诊断是底部导航里的一个页面：显示状态由 .page-panel[data-page="feedback"].active 决定，
// 因此这里不再维护 aria-hidden，只切换当前视图与按钮态。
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
    // 手机端「提交反馈」是第 4 个标签：与左侧三项在此统一互斥，避免同时亮起。
    // 桌面/窄屏它是覆盖层开关，不参与此互斥，也不写 is-active。
    if (window.matchMedia('(max-width: 600px)').matches) {
        const mobileTab = document.getElementById('blai-feedback-rail-toggle');
        const active = view === 'feedback';
        mobileTab?.classList.toggle('is-active', active);
        mobileTab?.setAttribute('aria-selected', String(active));
    }
}

export function renderFeedbackPreview(payloadJson, attachments = []) {
    const section = document.getElementById('blai-feedback-preview-section');
    const output = document.getElementById('blai-feedback-preview-json');
    if (!section || !output) return;
    output.textContent = payloadJson;
    const files = document.getElementById('blai-feedback-preview-files');
    if (files) files.innerHTML = `<h4>所选文件</h4>${attachments.length
        ? `<ul>${attachments.map((file) => `<li>${escapeHtml(file.name)} · ${escapeHtml(file.type)} · ${file.size} bytes</li>`).join('')}</ul>`
        : '<p>未选择文件</p>'}`;
    section.hidden = false;
    document.getElementById('blai-feedback-confirm')?.removeAttribute('checked');
    const confirmation = document.getElementById('blai-feedback-confirm');
    if (confirmation) confirmation.checked = false;
    const submit = document.getElementById('blai-feedback-submit');
    if (submit) submit.disabled = true;
    clearFeedbackSubmissionStatus();
}

export function clearRenderedFeedbackPreview({ preserveSubmissionStatus = false } = {}) {
    const section = feedbackDraftForm?.querySelector('#blai-feedback-preview-section');
    const output = feedbackDraftForm?.querySelector('#blai-feedback-preview-json');
    if (output) output.textContent = '';
    const files = feedbackDraftForm?.querySelector('#blai-feedback-preview-files');
    if (files) files.textContent = '';
    if (section) section.hidden = true;
    const confirmation = feedbackDraftForm?.querySelector('#blai-feedback-confirm');
    if (confirmation) confirmation.checked = false;
    const submit = feedbackDraftForm?.querySelector('#blai-feedback-submit');
    if (submit) submit.disabled = true;
    if (!preserveSubmissionStatus) clearFeedbackSubmissionStatus();
    if (preserveSubmissionStatus && section && feedbackDraftForm?.querySelector('#blai-feedback-submit-status')?.textContent) {
        section.hidden = false;
    }
}

export function setFeedbackSubmitEnabled(enabled) {
    const submit = document.getElementById('blai-feedback-submit');
    if (submit) submit.disabled = !enabled;
}

export function showFeedbackStatus(message, status = '') {
    const element = document.getElementById('blai-feedback-status');
    if (!element) return;
    element.textContent = String(message || '');
    element.dataset.status = status;
}

export function showFeedbackSubmissionStatus(message, status = '') {
    const element = feedbackDraftForm?.querySelector('#blai-feedback-submit-status');
    if (!element) return;
    element.textContent = String(message || '');
    element.dataset.status = status;
}

export function clearFeedbackSubmissionStatus() {
    const element = feedbackDraftForm?.querySelector('#blai-feedback-submit-status');
    if (!element) return;
    element.textContent = '';
    element.dataset.status = '';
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
