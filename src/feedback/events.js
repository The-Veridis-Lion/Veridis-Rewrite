// 本地日志、模型返回和清理诊断的切换、复制、导出与清除。
import {
    clearDeepCleanDiagnostics,
    getDeepCleanDiagnosticSlots,
} from '../deepClean/diagnostics.js';
import { openFeedbackWorkspace, renderAiContext, renderDeepCleanDiagnostics, renderRuntimeLog, showDeepCleanDiagnosticJson } from './view.js';
import {
    applyDebugDisplayOrder,
    clearAiRewriteDebugEvents,
    readDebugDisplayOrderPreference,
} from '../aiRewrite/debug.js';
import { clearAiCommunicationRecords } from '../aiRewrite/communicationMonitor.js';
import { showConfirmModal, showToast } from '../ui/notifications.js';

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

// 手机端日志页左右滑动切换标签：只在 touchend 判定一次位移，动画走合成层，不在
// touchmove 逐帧计算，避免重排/重绘耗性能。passive 监听不阻塞内容区正常滚动。
const FEEDBACK_SWIPE_VIEWS = ['runtime-log', 'ai-context', 'diagnostics'];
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
    openFeedbackPage(FEEDBACK_SWIPE_VIEWS[next]);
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

export function openFeedbackPage(view = 'runtime-log') {
    if (view === 'runtime-log') renderRuntimeLog();
    else if (view === 'ai-context') renderAiContext();
    else renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
    openFeedbackWorkspace(view);
}

export function bindFeedbackEvents() {
    $(document).off('click', '#blai-feedback-workspace [data-feedback-view]').on('click', '#blai-feedback-workspace [data-feedback-view]', function() {
        openFeedbackPage(String($(this).attr('data-feedback-view') || 'runtime-log'));
    });

    // 手机端左右滑动切换标签：document 级 passive touch，先解绑再绑定避免重复。
    document.removeEventListener('touchstart', onFeedbackSwipeStart, { passive: true });
    document.removeEventListener('touchend', onFeedbackSwipeEnd);
    document.removeEventListener('touchcancel', onFeedbackSwipeCancel);
    document.addEventListener('touchstart', onFeedbackSwipeStart, { passive: true });
    document.addEventListener('touchend', onFeedbackSwipeEnd);
    document.addEventListener('touchcancel', onFeedbackSwipeCancel);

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
