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

let previewPayloadJson = '';
let previewAttachments = [];
let previewRevision = 0;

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
        area: [...form.querySelectorAll('input[name="feedbackArea"]:checked')].map((input) => input.value),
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
    return document.getElementById('blai-feedback-form') === form
        && Boolean(page?.classList?.contains('active'))
        && workspace?.dataset.feedbackView === 'submit';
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

function showWorkspaceView(view) {
    invalidateFeedbackPreview();
    clearRenderedFeedbackPreview({ preserveSubmissionStatus: true });

    // 标签切换直接渲染，不做淡出/淡入：与切页一致，点击后内容立刻到位。
    const render = () => {
        if (view === 'runtime-log') renderRuntimeLog();
        else if (view === 'ai-context') renderAiContext();
        else if (view === 'diagnostics') renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
        else renderFeedbackForm(getDeepCleanDiagnosticSlots());
    };
    render();
    openFeedbackWorkspace(view);
}

export function openFeedbackPage(view = 'runtime-log') {
    showWorkspaceView(view);
}

import { openMenuPopover, closeMenuPopover, getPortalMenu } from '../ui/popover.js';

export function bindFeedbackEvents() {
    $(document).off('click', '#blai-feedback-workspace [data-blai-area-select] .blai-feedback-area-trigger').on('click', '#blai-feedback-workspace [data-blai-area-select] .blai-feedback-area-trigger', function(e) {
        e.preventDefault();
        e.stopPropagation();
        // 菜单打开后被 portal 到 body，不能只从原 wrap 里找（第二次会找不到）。
        const menu = getPortalMenu(this, '[data-blai-area-select]', '.blai-feedback-area-options');
        if (!menu) return;
        // 浮层被外部点击静默关闭时只改 hidden，这里以 hidden 为唯一真源。
        if (!menu.hidden) {
            closeMenuPopover(menu);
            menu.hidden = true;
            this.setAttribute('aria-expanded', 'false');
        } else {
            menu.style.width = `${Math.round(this.getBoundingClientRect().width)}px`;
            menu.hidden = false;
            this.setAttribute('aria-expanded', 'true');
            openMenuPopover(this, menu);
        }
    });

    // 浮层选项点击：切换 form 内的隐藏 checkbox（业务读取源），保持菜单展开以连续多选。
    $(document).off('click', '.blai-feedback-area-option').on('click', '.blai-feedback-area-option', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const area = String($(this).attr('data-area') || '');
        const form = document.getElementById('blai-feedback-form');
        const checkbox = form?.querySelector(`input[name="feedbackArea"][value="${CSS.escape(area)}"]`);
        if (!checkbox) return;
        checkbox.checked = !checkbox.checked;
        $(checkbox).trigger('change');
        $(this).attr('aria-checked', checkbox.checked ? 'true' : 'false')
            .toggleClass('is-checked', checkbox.checked);
    });

    // 表单重渲染 / 外部改 checkbox 时同步浮层勾选态（用 change 委托即可覆盖）。
    $(document).off('change', '#blai-feedback-workspace input[name="feedbackArea"]').on('change', '#blai-feedback-workspace input[name="feedbackArea"]', function() {
        updateFeedbackAreaSummary();
        const area = String(this.value || '');
        $(`.blai-feedback-area-option[data-area="${CSS.escape(area)}"]`)
            .attr('aria-checked', this.checked ? 'true' : 'false')
            .toggleClass('is-checked', this.checked);
    });

    $(document).off('click', '#blai-feedback-workspace [data-feedback-view]').on('click', '#blai-feedback-workspace [data-feedback-view]', function() {
        showWorkspaceView(String($(this).attr('data-feedback-view') || 'runtime-log'));
    });

    $(document).off('input change', '#blai-feedback-form input, #blai-feedback-form textarea, #blai-feedback-form select').on('input change', '#blai-feedback-form input, #blai-feedback-form textarea, #blai-feedback-form select', function() {
        if (this.id === 'blai-feedback-confirm') return;
        if (this.name === 'feedbackArea') updateFeedbackAreaSummary();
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
            document.getElementById('blai-feedback-preview-section')?.scrollIntoView({ block: 'start' });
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

    $(document).off('click', '#blai-ai-monitor-clear').on('click', '#blai-ai-monitor-clear', () => {
        clearAiCommunicationRecords();
        // 清空后立刻重绘，否则旧内容还留在屏幕上，用户会以为按钮没生效。
        renderAiContext();
    });


    $(document).off('change', '#blai-feedback-confirm').on('change', '#blai-feedback-confirm', function() {
        setFeedbackSubmitEnabled(this.checked === true && Boolean(previewPayloadJson));
    });

    $(document).off('click', '#blai-feedback-submit').on('click', '#blai-feedback-submit', async function() {
        if (!previewPayloadJson || document.getElementById('blai-feedback-confirm')?.checked !== true) return;
        const form = this.form;
        const submittedInputs = [...form.querySelectorAll('input, textarea, select')]
            .filter((input) => !input.disabled);
        submittedInputs.forEach((input) => { input.disabled = true; });
        const previewButton = form.querySelector('#blai-feedback-preview-generate');
        previewButton.disabled = true;
        $(this).prop('disabled', true);
        showFeedbackSubmissionStatus('正在提交匿名反馈…', 'notice');
        try {
            const result = await submitCurrentFeedbackPreview();
            form.reset();
            updateFeedbackAreaSummary();
            invalidateFeedbackPreview();
            showFeedbackSubmissionStatus(`提交成功。反馈 ID：${result.feedbackId}`, 'success');
            clearRenderedFeedbackPreview({ preserveSubmissionStatus: true });
            showToast(`匿名反馈提交成功 · ID ${result.feedbackId}`, '如需更新提醒，请在贴内附 ID 并 @我，处理后会在贴内回复。', 'success');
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
    });
}
