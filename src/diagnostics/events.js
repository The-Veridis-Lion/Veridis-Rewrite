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
import { clearAiRewriteDebugLog, getAiRewriteDebugLogText, renderRuntimeLog } from './runtimeLog.js';
import { clearAiCommunicationRecords, getAiCommunicationRecords, getAiCommunicationSource, renderAiCommunicationMonitor } from '../aiRewrite/communicationMonitor.js';
import { confirmAction, showRiskConfirmModal, showRiskInfoModal, showToast } from '../ui/notifications.js';
import { copyDiagnosticText } from './clipboard.js';
import { downloadDiagnosticReport } from './export.js';
import { bindInlineHelp } from '../ui/inlineHelp.js';

export function bindDiagnosticsEvents() {
    for (const panel of ['log', 'ai', 'deep-clean']) bindInlineHelp('blai-diagnostics-' + panel + '-help');
    $(document).off('change', '#blai-diagnostics-log-filter input').on('change', '#blai-diagnostics-log-filter input', function() {
        const output = document.getElementById('blai-ai-debug-log');
        output.dataset.filter = this.value;
        renderRuntimeLog(output);
    });
    $(document).off('click', '#blai-tools-diagnostics-open').on('click', '#blai-tools-diagnostics-open', () => {
        openDiagnosticsWorkspace();
        renderDiagnostics(getDeepCleanDiagnosticSlots());
    });
    $(document).off('click', '#blai-diagnostics-help').on('click', '#blai-diagnostics-help', () => {
        showRiskInfoModal('查看处理和保存过程，请看「运行日志」。排查模型回复，请看「AI 请求记录」。批量清理的保存结果请看「深度清理记录」。反馈问题建议优先分享脱敏日志或异常记录。');
    });
    $(document).off('click', '#blai-diagnostics-close').on('click', '#blai-diagnostics-close', () => {
        closeDiagnosticsWorkspace();
    });

    for (const [selector, kind, empty] of [
        ['#blai-diagnostics-export-log', 'runtime-log', '暂无可导出的运行日志'],
        ['#blai-diagnostics-export-failures', 'deep-clean-failures', '暂无可导出的深度清理异常记录'],
    ]) {
        $(document).off('click', selector).on('click', selector, async () => {
            try {
                if (!await downloadDiagnosticReport(kind)) showToast(empty);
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
        if (!await confirmAction('清除全部运行日志？AI 请求记录和深度清理记录会保留。')) return;
        const cleared = clearAiRewriteDebugLog();
        showToast(cleared ? '运行日志已清空' : '已清空当前页的运行日志。未能清除本地全部记录，请检查存储权限。');
    });

    $(document).off('change', '#blai-ai-monitor-source input').on('change', '#blai-ai-monitor-source input', () => {
        renderAiCommunicationMonitor();
    });

    $(document).off('click', '#blai-ai-monitor-export').on('click', '#blai-ai-monitor-export', async () => {
        const source = getAiCommunicationSource();
        const deep = source === 'deep-clean';
        const name = deep ? '深度清理' : '普通改写';
        const records = getAiCommunicationRecords(source);
        if (!records.length) return showToast(`暂无可导出的${name}请求记录`);
        const message = `将导出「${name}」最近 ${records.length} 次请求。文件可能包含提示词、聊天正文、角色设定和 AI 回复。反馈问题建议优先导出脱敏日志。`;
        if (!await showRiskConfirmModal(message, { confirmLabel: '确认导出' })) return;
        // A full ten-record list can rotate without changing its length during confirmation.
        const current = getAiCommunicationRecords(source);
        if (source !== getAiCommunicationSource() || current.length !== records.length || records.some((item, i) => item !== current[i])) {
            return showToast('请求记录已变化，请重新确认导出范围');
        }
        try {
            await downloadDiagnosticReport(deep ? 'deep-clean-ai-context' : 'ai-context');
        } catch {
            showToast('无法启动下载，请检查宿主的下载支持和权限。');
        }
    });

    $(document).off('click', '#blai-ai-monitor-clear').on('click', '#blai-ai-monitor-clear', async () => {
        const source = getAiCommunicationSource();
        const name = source === 'deep-clean' ? '深度清理' : '普通改写';
        if (!await confirmAction(`清除「${name}」的请求记录？其他来源不受影响。正在进行的请求会继续，但回复不会重新出现在这里。`)) return;
        clearAiCommunicationRecords(source);
        showToast(name + '请求记录已清空');
    });

    $(document).off('click', '[data-diagnostics-expand]').on('click', '[data-diagnostics-expand]', function() {
        const slot = String($(this).attr('data-diagnostics-expand') || '');
        const record = getDeepCleanDiagnosticSlots()[slot];
        if (!record) return;
        const expanded = $(this).attr('aria-expanded') !== 'true';
        showDeepCleanDiagnosticJson(slot, record, expanded);
    });

    $(document).off('click', '#blai-diagnostics-clear-deep-clean').on('click', '#blai-diagnostics-clear-deep-clean', async () => {
        if (!await confirmAction('清除本机的全部深度清理记录？运行日志和 AI 请求记录会保留。')) return;
        if (!clearDeepCleanDiagnostics()) {
            showToast('未能清除深度清理记录', '请检查本地存储权限。');
            return;
        }
        renderDeepCleanDiagnostics(getDeepCleanDiagnosticSlots());
    });
}
