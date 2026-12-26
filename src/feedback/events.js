// 负责反馈工作区操作绑定，以及提交给网关的精确序列化预览。
import { buildFeedbackPayload, getFeedbackPayloadReaders } from './payload.js';
import { submitFeedbackPayloadJson, validateFeedbackAttachments } from './client.js';
import {
    clearDeepCleanDiagnostics,
    getDeepCleanDiagnosticSlots,
} from '../deepClean/diagnostics.js';
import {
    clearRenderedFeedbackPreview,
    openFeedbackWorkspace,
    renderAiContext,
    renderDeepCleanDiagnostics,
    renderFeedbackForm,
    renderFeedbackPreview,
    renderRuntimeLog,
    setFeedbackSubmitEnabled,
    showFeedbackSubmissionStatus,
    showDeepCleanDiagnosticJson,
    showFeedbackStatus,
    updateFeedbackAreaSummary,
} from './view.js';
import {
    applyDebugDisplayOrder,
    clearAiRewriteDebugEvents,
    readDebugDisplayOrderPreference,
} from '../aiRewrite/debug.js';
import { clearAiCommunicationRecords } from '../aiRewrite/communicationMonitor.js';
import { showConfirmModal } from '../ui/notifications.js';
import { showToast } from '../ui/notifications.js';
import { withModalFocus } from '../ui/modalFocus.js';
import { scrollIntoContainer } from '../ui/scrollContainer.js';

let previewPayloadJson = '';
let previewAttachments = [];
let previewRevision = 0;

// 涉及区域对话框常驻 body，checkbox 脱离 form；统一按面板容器查询，读写都不依赖 form。
const areaInputs = () => [...document.querySelectorAll('#blai-feedback-area-options input[name="feedbackArea"]')];
let areaDraftSnapshot = null;
let releaseAreaDialogFocus = null;

function isAreaDialogOpen() {
    return document.getElementById('blai-feedback-area-modal')?.classList.contains('blai-is-open') === true;
}

function openAreaDialog() {
    const modal = document.getElementById('blai-feedback-area-modal');
    const trigger = document.getElementById('blai-feedback-area-trigger');
    if (!modal || isAreaDialogOpen()) return;
    areaDraftSnapshot = areaInputs().map((input) => input.checked);
    modal.setAttribute('data-theme', String($('#blai-purifier-popup').attr('data-theme') || 'auto'));
    modal.classList.add('blai-is-open');
    modal.setAttribute('aria-hidden', 'false');
    trigger?.setAttribute('aria-expanded', 'true');
    updateFeedbackAreaSummary({ updateForm: false });
    $(document).on('keydown.blaiFeedbackAreaDialog', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        closeAreaDialog(false);
    });
    releaseAreaDialogFocus = withModalFocus(modal.querySelector('.blai-modal-card'), {
        initialFocus: () => areaInputs()[0] || document.getElementById('blai-feedback-area-done'),
    });
}

function closeAreaDialog(commit) {
    const modal = document.getElementById('blai-feedback-area-modal');
    if (!modal || !isAreaDialogOpen()) return;
    const inputs = areaInputs();
    const changed = Boolean(areaDraftSnapshot) && inputs.some((input, index) => input.checked !== areaDraftSnapshot[index]);
    if (commit) {
        if (changed) {
            updateFeedbackAreaSummary();
            invalidateFeedbackPreview();
            clearRenderedFeedbackPreview();
            showFeedbackStatus('内容已更改，请重新生成预览。', 'notice');
        }
    } else if (areaDraftSnapshot) {
        inputs.forEach((input, index) => { input.checked = areaDraftSnapshot[index] === true; });
        updateFeedbackAreaSummary({ updateForm: false });
    }
    $(document).off('keydown.blaiFeedbackAreaDialog');
    modal.classList.remove('blai-is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.getElementById('blai-feedback-area-trigger')?.setAttribute('aria-expanded', 'false');
    releaseAreaDialogFocus?.();
    releaseAreaDialogFocus = null;
    areaDraftSnapshot = null;
}

function currentWorkspaceText(kind) {
    const selector = kind === 'runtime'
        ? '#blai-ai-debug-log'
        : kind === 'context'
            ? '#blai-ai-monitor-output'
            : '#blai-feedback-diagnostics-text';
    return document.querySelector(`#blai-feedback-workspace ${selector}`)?.textContent || '';
}

async function copyTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    // 老旧宿主或非安全上下文下 clipboard API 不可用，退回临时 textarea。
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('复制失败');
}

function filenameStamp() {
    const date = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function exportWorkspaceText(kind, label) {
    const text = currentWorkspaceText(kind);
    if (!text || text.startsWith('暂无')) return;
    const blob = new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `Veridis-${label}-${filenameStamp()}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
}

async function copyWorkspaceText(kind, label) {
    const text = currentWorkspaceText(kind);
    if (!text || text.startsWith('暂无')) return;
    try {
        await copyTextToClipboard(text);
    } catch (_) {
        showToast(`${label}复制失败`, undefined, 'error');
    }
}

async function resolveFeedbackPreviewReaders(selected, readers) {
    const unresolvedReaders = readers || getFeedbackPayloadReaders();
    if (typeof unresolvedReaders.readExtensionManifest !== 'function') return unresolvedReaders;

    const pluginManifest = await unresolvedReaders.readExtensionManifest(unresolvedReaders.veridisExternalId);
    const resolvedReaders = {
        ...unresolvedReaders,
        getPluginVersion: () => pluginManifest?.version || '',
    };
    if (selected.installedEnabledExtensions === true) {
        const extensions = await unresolvedReaders.getInstalledEnabledExtensions();
        resolvedReaders.getInstalledEnabledExtensions = () => extensions;
    }
    return resolvedReaders;
}

export async function createFeedbackPreviewPayloadJson(form, selected, readers) {
    const resolvedReaders = await resolveFeedbackPreviewReaders(selected, readers);
    return JSON.stringify(buildFeedbackPayload(form, selected, resolvedReaders), null, 2);
}

export function invalidateFeedbackPreview() {
    previewRevision += 1;
    previewPayloadJson = '';
    previewAttachments = [];
    return previewPayloadJson;
}

export function submitCurrentFeedbackPreview(fetchImpl) {
    if (!previewPayloadJson) throw new Error('请先生成提交预览。');
    return submitFeedbackPayloadJson(previewPayloadJson, previewAttachments, fetchImpl);
}

function readFeedbackAttachments(form) {
    return [...(form.querySelector('#blai-feedback-files')?.files || [])];
}

function readFeedbackForm(form) {
    return {
        type: form.querySelector('[name="feedbackType"]')?.value || '',
        area: areaInputs().filter((input) => input.checked).map((input) => input.value),
        title: form.querySelector('#blai-feedback-title')?.value || '',
        details: form.querySelector('#blai-feedback-details')?.value || '',
    };
}

function readDiagnosticSelections(form) {
    const checked = (name) => form.querySelector(`input[name="${name}"]`)?.checked === true;
    return {
        installedEnabledExtensions: checked('installedEnabledExtensions'),
        runtimeLog: checked('runtimeLog'),
        deepCleanLatestFailure: checked('deepCleanLatestFailure'),
        deepCleanPreviousFailure: checked('deepCleanPreviousFailure'),
        deepCleanLastSuccess: checked('deepCleanLastSuccess'),
    };
}

function haveSameValues(left, right) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}

function isCurrentVisibleFeedbackForm(form) {
    const workspace = document.getElementById('blai-feedback-workspace');
    const page = workspace?.closest?.('.page-panel[data-page="feedback"]');
    // 反馈表单常驻右栏，不依赖顶部标签；只要日志页还在前台就算有效。
    return document.getElementById('blai-feedback-form') === form
        && Boolean(page?.classList?.contains('active'));
}

function feedbackPreviewInputsStillMatch(form, capturedForm, capturedDiagnostics, capturedAttachments) {
    if (!isCurrentVisibleFeedbackForm(form)) return false;
    const currentForm = readFeedbackForm(form);
    const currentDiagnostics = readDiagnosticSelections(form);
    return currentForm.type === capturedForm.type
        && currentForm.title === capturedForm.title
        && currentForm.details === capturedForm.details
        && haveSameValues(currentForm.area, capturedForm.area)
        && haveSameValues(readFeedbackAttachments(form), capturedAttachments)
        && currentDiagnostics.installedEnabledExtensions === capturedDiagnostics.installedEnabledExtensions
        && currentDiagnostics.runtimeLog === capturedDiagnostics.runtimeLog
        && currentDiagnostics.deepCleanLatestFailure === capturedDiagnostics.deepCleanLatestFailure
        && currentDiagnostics.deepCleanPreviousFailure === capturedDiagnostics.deepCleanPreviousFailure
        && currentDiagnostics.deepCleanLastSuccess === capturedDiagnostics.deepCleanLastSuccess;
}

// 手机端日志页左右滑动切换标签：只在 touchend 判定一次位移，动画走合成层，不在
// touchmove 逐帧计算，避免重排/重绘耗性能。passive 监听不阻塞内容区正常滚动。
const FEEDBACK_SWIPE_VIEWS = ['runtime-log', 'ai-context', 'diagnostics', 'feedback'];
// 表单控件与可横向滚动区（诊断表格 / JSON）不接管滑动，避免抢占原生编辑与横向滚动。
const FEEDBACK_SWIPE_EXCLUDE = 'input, textarea, select, pre, table, [contenteditable="true"], .blai-feedback-workspace-nav';
let feedbackSwipeStart = null;

function onFeedbackSwipeStart(event) {
    if (!window.matchMedia('(max-width: 600px)').matches) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('#blai-feedback-workspace')) return;
    if (event.touches.length !== 1) { feedbackSwipeStart = null; return; }
    if (target.closest(FEEDBACK_SWIPE_EXCLUDE)) {
        feedbackSwipeStart = null;
        return;
    }
    const touch = event.touches[0];
    feedbackSwipeStart = { x: touch.clientX, y: touch.clientY };
}

function onFeedbackSwipeEnd(event) {
    const start = feedbackSwipeStart;
    feedbackSwipeStart = null;
    if (!start || !window.matchMedia('(max-width: 600px)').matches) return;
    if (event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // 水平位移足够大、且明显大于垂直位移才算切页，避免滚动时误触。
    if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy) * 1.3) return;
    const workspace = document.getElementById('blai-feedback-workspace');
    if (!workspace) return;
    const current = workspace.dataset.feedbackView || 'runtime-log';
    const index = FEEDBACK_SWIPE_VIEWS.indexOf(current);
    if (index < 0) return;
    const next = index + (dx < 0 ? 1 : -1);
    if (next < 0 || next >= FEEDBACK_SWIPE_VIEWS.length) return;
    showWorkspaceView(FEEDBACK_SWIPE_VIEWS[next]);
    // 一次性过渡：只动 transform / opacity，合成层完成、结束即释放，不常驻样式。
    const body = workspace.querySelector('.blai-feedback-workspace-body');
    if (body && typeof body.animate === 'function') {
        body.animate(
            [
                { opacity: 0.35, transform: `translateX(${dx < 0 ? 14 : -14}px)` },
                { opacity: 1, transform: 'translateX(0)' },
            ],
            { duration: 170, easing: 'ease-out' },
        );
    }
}

function onFeedbackSwipeCancel() {
    feedbackSwipeStart = null;
}

function showWorkspaceView(view) {
    // 反馈表单常驻右栏，切换顶部标签不再重置草稿或预览。
    // 'feedback' 是手机端第 4 个标签：只切视图状态，不重渲染任何日志正文，
    // 也不调用 renderFeedbackForm（那会清空已填内容）。
    if (view === 'feedback') {
        openFeedbackWorkspace('feedback');
        return;
    }
    if (view === 'runtime-log') renderRuntimeLog();
    else if (view === 'ai-context') renderAiContext();
    else renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
    openFeedbackWorkspace(view);
}

export function openFeedbackPage(view = 'runtime-log') {
    // 手机端表单 DOM 常驻，只在首次渲染一次；再次进入不清空已填草稿。
    // 桌面/窄屏保留原来每次同步附件与草稿的行为。
    const form = document.getElementById('blai-feedback-form');
    const mobile = window.matchMedia('(max-width: 600px)').matches;
    if (!mobile || !form) {
        renderFeedbackForm(getDeepCleanDiagnosticSlots());
    }
    showWorkspaceView(view);
    syncFeedbackRailToggle();
}

// 记录上次断点，跨断点时丢弃用户覆盖，让默认态重新生效。
let feedbackRailWasNarrow = null;

/** 开关文案与实际展开态对齐：宽屏默认展开、窄屏默认收起。 */
function syncFeedbackRailToggle() {
    const toggle = document.getElementById('blai-feedback-rail-toggle');
    const rail = document.getElementById('blai-feedback-rail');
    if (!toggle || !rail) return;
    const workspace = rail.closest('#blai-feedback-workspace');
    const narrow = window.innerWidth < 1200;
    if (feedbackRailWasNarrow !== null && narrow !== feedbackRailWasNarrow) delete workspace?.dataset.feedbackRail;
    feedbackRailWasNarrow = narrow;
    const open = getComputedStyle(rail).display !== 'none';
    toggle.setAttribute('aria-expanded', String(open));
    if (window.matchMedia('(max-width: 600px)').matches) {
        // 手机端它是第 4 个标签，不是覆盖层开关；文案与展开态无关。
        toggle.title = '提交反馈';
        return;
    }
    toggle.title = open ? '收起提交反馈' : '展开提交反馈';
}

export function bindFeedbackEvents() {
    // 涉及区域：对话框内勾选只改草稿，点「完成」才写回表单；“取消 / Esc / 关闭”恢复快照。
    $(document).off('click', '.blai-feedback-area-clear').on('click', '.blai-feedback-area-clear', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!isAreaDialogOpen()) return;
        areaInputs().forEach((input) => { input.checked = false; });
        updateFeedbackAreaSummary({ updateForm: false });
    });

    $(document).off('click', '#blai-feedback-area-done').on('click', '#blai-feedback-area-done', () => closeAreaDialog(true));
    $(document).off('click', '#blai-feedback-area-cancel, #blai-feedback-area-dialog-close').on('click', '#blai-feedback-area-cancel, #blai-feedback-area-dialog-close', () => closeAreaDialog(false));

    $(document).off('click', '#blai-feedback-area-trigger').on('click', '#blai-feedback-area-trigger', function(e) {
        e.preventDefault();
        e.stopPropagation();
        openAreaDialog();
    });

    // 右侧反馈栏：宽屏默认展开、窄屏默认收起；用户点击可覆盖当前断点默认值。
    $(document).off('click', '#blai-feedback-rail-toggle').on('click', '#blai-feedback-rail-toggle', function() {
        const workspace = document.getElementById('blai-feedback-workspace');
        const rail = document.getElementById('blai-feedback-rail');
        if (!workspace || !rail) return;
        // 手机端：提交反馈是第 4 个标签页，走视图互斥；表单常驻不重建，已填内容保留。
        // 桌面与窄屏保持原「覆盖层开关」逻辑，不受影响。
        if (window.matchMedia('(max-width: 600px)').matches) {
            openFeedbackWorkspace('feedback');
            return;
        }
        const isOpen = getComputedStyle(rail).display !== 'none';
        workspace.dataset.feedbackRail = isOpen ? 'closed' : 'open';
        syncFeedbackRailToggle();
    });

    $(window).off('resize.blaiFeedbackRail').on('resize.blaiFeedbackRail', syncFeedbackRailToggle);

    $(document).off('click', '#blai-feedback-workspace [data-feedback-view]').on('click', '#blai-feedback-workspace [data-feedback-view]', function() {
        showWorkspaceView(String($(this).attr('data-feedback-view') || 'runtime-log'));
    });

    // 手机端左右滑动切换标签：document 级 passive touch，先解绑再绑定避免重复。
    document.removeEventListener('touchstart', onFeedbackSwipeStart, { passive: true });
    document.removeEventListener('touchend', onFeedbackSwipeEnd);
    document.removeEventListener('touchcancel', onFeedbackSwipeCancel);
    document.addEventListener('touchstart', onFeedbackSwipeStart, { passive: true });
    document.addEventListener('touchend', onFeedbackSwipeEnd);
    document.addEventListener('touchcancel', onFeedbackSwipeCancel);

    const feedbackDirtySelector = '#blai-feedback-form input, #blai-feedback-form textarea, #blai-feedback-form select, #blai-feedback-area-options input[name="feedbackArea"]';
    $(document).off('input change', feedbackDirtySelector).on('input change', feedbackDirtySelector, function() {
        if (this.id === 'blai-feedback-confirm') return;
        if (this.name === 'feedbackArea') {
            // 对话框内只更新草稿计数；写回与预览失效统一放到「完成」时处理。
            updateFeedbackAreaSummary({ updateForm: false });
            return;
        }
        invalidateFeedbackPreview();
        clearRenderedFeedbackPreview();
        showFeedbackStatus('内容已更改，请重新生成预览。', 'notice');
    });

    $(document).off('click', '#blai-feedback-preview-generate').on('click', '#blai-feedback-preview-generate', async function() {
        const form = document.getElementById('blai-feedback-form');
        if (!form || this.disabled) return;
        const capturedForm = readFeedbackForm(form);
        const capturedDiagnostics = readDiagnosticSelections(form);
        const capturedAttachments = readFeedbackAttachments(form);
        invalidateFeedbackPreview();
        clearRenderedFeedbackPreview();
        this.disabled = true;
        const revision = previewRevision;
        try {
            validateFeedbackAttachments(capturedAttachments);
            const payloadJson = await createFeedbackPreviewPayloadJson(capturedForm, capturedDiagnostics);
            if (revision !== previewRevision || !feedbackPreviewInputsStillMatch(form, capturedForm, capturedDiagnostics, capturedAttachments)) return;
            previewPayloadJson = payloadJson;
            previewAttachments = capturedAttachments;
            renderFeedbackPreview(payloadJson, capturedAttachments);
            // 只滚反馈栏：scrollIntoView 会连带滚动弹窗祖先与手机 visualViewport，
            // 高度锁定后偏移无处消化，页面会被顶出并露出宿主黑底。
            const previewSection = document.getElementById('blai-feedback-preview-section');
            scrollIntoContainer(previewSection, previewSection?.closest('#blai-feedback-rail'), { block: 'start' });
            showFeedbackStatus('预览已生成。请检查完整 JSON 和所选文件后确认提交。', 'success');
        } catch (error) {
            if (revision !== previewRevision || !feedbackPreviewInputsStillMatch(form, capturedForm, capturedDiagnostics, capturedAttachments)) return;
            invalidateFeedbackPreview();
            clearRenderedFeedbackPreview();
            showFeedbackStatus(`无法生成预览：${error instanceof Error ? error.message : String(error)}`, 'error');
        } finally {
            this.disabled = false;
        }
    });

    $(document).off('click', '#blai-feedback-files-trigger').on('click', '#blai-feedback-files-trigger', () => {
        document.getElementById('blai-feedback-files')?.click();
    });

    $(document).off('click', '#blai-feedback-log-order').on('click', '#blai-feedback-log-order', function() {
        const next = readDebugDisplayOrderPreference() === 'desc' ? 'asc' : 'desc';
        applyDebugDisplayOrder(next);
        renderRuntimeLog();
    });

    $(document).off('click', '#blai-feedback-log-copy').on('click', '#blai-feedback-log-copy', () => {
        copyWorkspaceText('runtime', '运行日志');
    });

    $(document).off('click', '#blai-feedback-log-export').on('click', '#blai-feedback-log-export', () => {
        exportWorkspaceText('runtime', '运行日志');
    });

    $(document).off('click', '#blai-feedback-clear-log').on('click', '#blai-feedback-clear-log', async () => {
        const confirmed = await showConfirmModal('清空后，已记录的全部运行事件将从本地移除，无法恢复。确定清空吗？', {
            okText: '清空',
            danger: true,
        });
        if (!confirmed) return;
        clearAiRewriteDebugEvents();
        renderRuntimeLog();
        showToast('运行日志已清空', undefined, 'success');
    });

    $(document).off('click', '#blai-ai-monitor-copy').on('click', '#blai-ai-monitor-copy', () => {
        copyWorkspaceText('context', '模型返回');
    });

    $(document).off('click', '#blai-ai-monitor-export').on('click', '#blai-ai-monitor-export', () => {
        exportWorkspaceText('context', '模型返回');
    });

    $(document).off('click', '#blai-ai-monitor-clear').on('click', '#blai-ai-monitor-clear', async () => {
        const confirmed = await showConfirmModal('清空后，本地保存的模型返回记录将移除，无法恢复。确定清空吗？', {
            okText: '清空',
            danger: true,
        });
        if (!confirmed) return;
        clearAiCommunicationRecords();
        // 清空后立刻重绘，否则旧内容还留在屏幕上，用户会以为按钮没生效。
        renderAiContext();
        showToast('模型返回已清空', undefined, 'success');
    });

    $(document).off('click', '#blai-feedback-diagnostics-copy').on('click', '#blai-feedback-diagnostics-copy', () => {
        copyWorkspaceText('diagnostics', '清理诊断');
    });

    $(document).off('click', '#blai-feedback-diagnostics-export').on('click', '#blai-feedback-diagnostics-export', () => {
        exportWorkspaceText('diagnostics', '清理诊断');
    });


    $(document).off('change', '#blai-feedback-confirm').on('change', '#blai-feedback-confirm', function() {
        setFeedbackSubmitEnabled(this.checked === true && Boolean(previewPayloadJson));
    });

    $(document).off('click', '#blai-feedback-submit').on('click', '#blai-feedback-submit', async function() {
        if (!previewPayloadJson || document.getElementById('blai-feedback-confirm')?.checked !== true) return;
        const form = this.form;
        const submittedInputs = [...form.querySelectorAll('input, textarea, select'), ...areaInputs()]
            .filter((input) => !input.disabled);
        submittedInputs.forEach((input) => { input.disabled = true; });
        const previewButton = form.querySelector('#blai-feedback-preview-generate');
        previewButton.disabled = true;
        $(this).prop('disabled', true);
        showFeedbackSubmissionStatus('正在提交匿名反馈…', 'notice');
        try {
            const result = await submitCurrentFeedbackPreview();
            form.reset();
            // 涉及区域 checkbox 常驻对话框，form.reset() 清不到，显式清空。
            areaInputs().forEach((input) => { input.checked = false; });
            updateFeedbackAreaSummary();
            invalidateFeedbackPreview();
            showFeedbackSubmissionStatus(`提交成功。反馈 ID：${result.feedbackId}`, 'success');
            clearRenderedFeedbackPreview({ preserveSubmissionStatus: true });
            showToast(`反馈已提交（ID ${result.feedbackId}）`, undefined, 'success');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            showFeedbackSubmissionStatus(`提交失败：${message}`, 'error');
            setFeedbackSubmitEnabled(Boolean(previewPayloadJson) && document.getElementById('blai-feedback-confirm')?.checked === true);
        } finally {
            submittedInputs.forEach((input) => { input.disabled = false; });
            previewButton.disabled = false;
        }
    });

    $(document).off('click', '[data-feedback-expand-diagnostic]').on('click', '[data-feedback-expand-diagnostic]', function() {
        const slot = String($(this).attr('data-feedback-expand-diagnostic') || '');
        const record = getDeepCleanDiagnosticSlots()[slot];
        if (!record) return;
        const expanded = $(this).attr('aria-expanded') !== 'true';
        showDeepCleanDiagnosticJson(slot, record, expanded);
    });

    $(document).off('click', '#blai-feedback-clear-deep-clean').on('click', '#blai-feedback-clear-deep-clean', async () => {
        if (!await showConfirmModal('仅清除本地深度清理诊断记录？', { danger: true, okText: '清除' })) return;
        clearDeepCleanDiagnostics();
        renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
        showToast('清理诊断已清空', undefined, 'success');
    });
}
