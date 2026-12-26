/** 清理诊断的中文格式化：时间、标题、摘要表与可复制文本。 */

export const emptyDiagnosticsText = '暂无深度清理诊断记录。';

const diagnosticOutcomeLabels = {
    failed: '失败',
    success: '成功',
    succeeded: '成功',
    skipped: '已跳过',
};

// 诊断里的英文代号统一译为界面同款中文：处理模式与深度清理选项文案保持一致。
// 展示层只做映射，不改存储里的原始代号，避免影响诊断记录的读写与导出兼容。
const diagnosticProcessingModeLabels = {
    program: '程序改写',
    'program-ai': '程序 + AI 改写',
};

const diagnosticTerminalStageLabels = {
    read: '读取',
    scan: '扫描',
    processing: '处理',
    'lookahead-processing': '预检查处理',
    'direct-apply': '直接应用',
    'review-apply': '预览应用',
    complete: '完成',
};

const diagnosticFailureCodeLabels = {
    read_failed: '读取失败',
    scan_failed: '扫描失败',
    processing_failed: '处理失败',
    lookahead_processing_failed: '预检查处理失败',
    direct_apply_failed: '直接应用失败',
    review_apply_failed: '预览应用失败',
    completed_with_failures: '完成但有失败项',
};

const diagnosticClockFormatter = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
});

export function formatDiagnosticTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return diagnosticClockFormatter.format(date).replace(/\//g, '-');
}

// 标题只保留基础名：时间放在摘要行里，标题再挂时间后缀会过长（手机端尤其明显）。
export function diagnosticTitle(base) {
    return base;
}

export function diagnosticSummaryRows(record) {
    const summary = record?.summary || {};
    const rows = [
        ['时间', formatDiagnosticTime(record?.endedAt)],
        ['时长', Number.isFinite(record?.durationMs) ? `${record.durationMs} 毫秒` : '—'],
        ['处理模式', diagnosticProcessingModeLabels[record?.mode?.processingMode] || record?.mode?.processingMode || '—'],
        ['终止阶段', diagnosticTerminalStageLabels[record?.terminalStage] || record?.terminalStage || '—'],
        ['结果', diagnosticOutcomeLabels[record?.outcome] || record?.outcome || '—'],
    ];
    if (record?.failureCode) rows.push(['失败代码', diagnosticFailureCodeLabels[record.failureCode] || record.failureCode]);
    rows.push(
        ['扫描项', summary.scannedItemCount ?? '—'],
        ['受影响项', summary.affectedItemCount ?? '—'],
        ['已应用项', summary.appliedItemCount ?? '—'],
        ['失败项', summary.failedItemCount ?? '—'],
    );
    if (Object.hasOwn(summary, 'failedAiRequestCount')) {
        rows.push(['AI 请求失败', summary.failedAiRequestCount]);
    }
    return rows;
}

export function formatDeepCleanDiagnosticsText(titles) {
    const lines = [];
    for (const [title, record] of titles) {
        lines.push(title);
        if (!record) {
            lines.push('    暂无记录');
        } else {
            lines.push(...diagnosticSummaryRows(record).map(([label, value]) => `    ${label}：${value}`));
        }
        lines.push('');
    }
    return lines.join('\n').trimEnd() || emptyDiagnosticsText;
}
