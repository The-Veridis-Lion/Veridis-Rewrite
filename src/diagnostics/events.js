// Owns diagnostics workspace action binding.
import {
    clearDeepCleanDiagnostics,
    getDeepCleanDiagnosticSlots,
} from '../deepClean/diagnostics.js';
import {
    closeDiagnosticsWorkspace,
    openDiagnosticsWorkspace,
    renderDiagnostics,
    renderDeepCleanDiagnostics,
    showDeepCleanDiagnosticJson,
} from './view.js';
import { clearAiRewriteDebugLog, getAiRewriteDebugLogText } from './runtimeLog.js';
import { clearAiCommunicationRecords, getAiCommunicationSource, renderAiCommunicationMonitor } from '../aiRewrite/communicationMonitor.js';
import { confirmAction, showRiskInfoModal, showToast } from '../ui/notifications.js';
import { copyDiagnosticText } from './clipboard.js';
import { downloadDiagnosticReport } from './export.js';
import { bindInlineHelp } from '../ui/inlineHelp.js';

export function bindDiagnosticsEvents() {
    bindInlineHelp('blai-diagnostics-deep-clean-help');
    $(document).off('click', '#blai-tools-diagnostics-open').on('click', '#blai-tools-diagnostics-open', () => {
        openDiagnosticsWorkspace();
        renderDiagnostics(getDeepCleanDiagnosticSlots());
    });
    $(document).off('click', '#blai-diagnostics-help').on('click', '#blai-diagnostics-help', () => {
        showRiskInfoModal('点记录可查看详情。排查问题时可先复制脱敏日志。AI 上下文仅导出或清除当前来源，分享前请检查隐私。点深度清理记录可查看详情和安全 JSON。');
    });
    $(document).off('click', '#blai-diagnostics-close').on('click', '#blai-diagnostics-close', () => {
        closeDiagnosticsWorkspace();
    });

    for (const [selector, kind, empty] of [
        ['#blai-diagnostics-export-log', 'runtime-log', '暂无可导出的运行日志'],
        ['#blai-ai-monitor-export', 'ai-context', '暂无可导出的 AI 上下文'],
        ['#blai-diagnostics-export-failures', 'deep-clean-failures', '暂无可导出的深度清理异常记录'],
    ]) {
        $(document).off('click', selector).on('click', selector, async () => {
            try {
                const deepContext = kind === 'ai-context' && getAiCommunicationSource() === 'deep-clean';
                if (!await downloadDiagnosticReport(deepContext ? 'deep-clean-ai-context' : kind)) {
                    showToast(deepContext ? '暂无可导出的深度清理上下文' : empty);
                }
            } catch {
                showToast('无法启动下载，请检查宿主的下载支持和权限。');
            }
        });
    }

    $(document).off('click', '#blai-diagnostics-copy-log').on('click', '#blai-diagnostics-copy-log', async () => {
        const logText = getAiRewriteDebugLogText();
        if (!logText || logText === '[]') {
            return showToast('暂无可复制的运行日志');
        }
        try {
            await copyDiagnosticText(logText);
        } catch {
            showToast('复制失败，请检查剪贴板权限或使用导出日志。');
        }
    });

    $(document).off('click', '#blai-diagnostics-clear-log').on('click', '#blai-diagnostics-clear-log', async () => {
        if (!await confirmAction('清除全部运行日志？AI 上下文和深度清理记录会保留。')) return;
        const cleared = clearAiRewriteDebugLog();
        showToast(cleared ? '运行日志已清空' : '已清空当前页的运行日志。未能清除本地全部记录，请检查存储权限。');
    });

    $(document).off('change', '#blai-ai-monitor-source input').on('change', '#blai-ai-monitor-source input', () => {
        renderAiCommunicationMonitor();
    });

    $(document).off('click', '#blai-ai-monitor-clear').on('click', '#blai-ai-monitor-clear', async () => {
        const source = getAiCommunicationSource();
        const name = source === 'deep-clean' ? '深度清理' : '普通改写';
        if (!await confirmAction(`清除「${name}」的 AI 上下文？其他来源不受影响。正在进行的请求会继续，但回复不会重新出现在这里。`)) return;
        clearAiCommunicationRecords(source);
        showToast(source === 'deep-clean' ? '深度清理上下文已清空' : 'AI 上下文已清空');
    });

    $(document).off('click', '[data-diagnostics-expand]').on('click', '[data-diagnostics-expand]', function() {
        const slot = String($(this).attr('data-diagnostics-expand') || '');
        const record = getDeepCleanDiagnosticSlots()[slot];
        if (!record) return;
        const expanded = $(this).attr('aria-expanded') !== 'true';
        showDeepCleanDiagnosticJson(slot, record, expanded);
    });

    $(document).off('click', '#blai-diagnostics-clear-deep-clean').on('click', '#blai-diagnostics-clear-deep-clean', async () => {
        if (!await confirmAction('清除本机的全部深度清理记录？运行日志和 AI 上下文会保留。')) return;
        if (!clearDeepCleanDiagnostics()) {
            showToast('未能清除深度清理记录', '请检查本地存储权限。');
            return;
        }
        renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
    });
}
