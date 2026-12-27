// Owns per-attempt labels and lazy, local-only request details. Never serialize request configs for sharing.
import { formatLocalLogTime } from '../aiRewrite/logTime.js';
import { formatAiFailureReason } from './fields.js';
import { requestAdvice } from './advice.js';
import { appendDiagnosticNote, appendDiagnosticText } from './records.js';

function requestStatus(record, deepClean) {
    const { diagnostics, error, status } = record;
    if (status === 'succeeded') return deepClean ? ['校验通过', 'success'] : ['已收到回复', 'info'];
    if (status === 'partial') return ['部分通过', 'warn'];
    if (diagnostics?.reason === 'timeout') return ['请求失败', 'error'];
    if (error?.name === 'AbortError') return ['已取消', 'info'];
    if (/^(invalid_json|id_mismatch|invalid_value|target_mismatch)$/u.test(diagnostics?.reason)) return ['校验失败', 'warn'];
    return ['请求失败', 'error'];
}

function requestParameters(record) {
    const settings = {};
    try {
        const snapshot = JSON.parse(record.requestJson);
        const source = snapshot.custom_api || snapshot;
        for (const key of ['temperature', 'top_p', 'top_k', 'frequency_penalty', 'presence_penalty', 'max_tokens', 'max_completion_tokens']) {
            if (Number.isFinite(source[key])) settings[key] = source[key];
        }
        const streaming = snapshot.stream ?? snapshot.should_stream;
        if (typeof streaming === 'boolean') settings.stream = streaming;
    } catch {
        // A missing or malformed legacy snapshot never falls back to raw input.
    }
    const d = record.diagnostics || {};
    for (const key of ['configuredMaxTokens', 'requestMaxTokens', 'requestMaxCompletionTokens', 'thinkingMode']) {
        if (d[key] != null) settings[key] = d[key];
    }
    return Object.keys(settings).length ? JSON.stringify(settings, null, 2) : '';
}

export function describeRequest(record, deepClean, readPrompt) {
    const { timestamp, durationMs, diagnostics: d = {}, error } = record;
    const [status, tone] = requestStatus(record, deepClean);
    const reason = d.reason || (error?.status ? 'http_' + error.status : '');
    const issue = formatAiFailureReason(reason) || error?.message || '';
    const brief = [
        d.recovery && '重试', d.itemCount != null && `${d.itemCount} 条内容`,
        d.targetCount != null && `${d.targetCount} 个目标`, issue,
        durationMs >= 0 && (durationMs < 100 ? '耗时不到 0.1 秒' : `耗时 ${Number((durationMs / 1000).toFixed(1))} 秒`),
    ].filter(Boolean).join(' · ');
    return {
        time: timestamp, status, tone, brief,
        detail(body) {
            const context = [deepClean ? '深度清理' : '日常改写', '请求开始 ' + formatLocalLogTime(timestamp)];
            if (record.status === 'succeeded' || record.status === 'partial') {
                context.push(deepClean ? '保存结果见「深度清理记录」' : '校验和应用结果见「运行日志」');
            }
            appendDiagnosticNote(body, context.join(' · '));
            if (issue) appendDiagnosticNote(body, '原因 · ' + issue);
            if (error && tone !== 'info') appendDiagnosticNote(body, '处理建议 · ' + requestAdvice(reason, d, deepClean));
            if (record.status !== 'succeeded') appendDiagnosticNote(body, '本次请求未保留有效回复');
            appendDiagnosticText(body, '发送给 AI 的内容', () => readPrompt(record.requestJson) ?? '未记录提示词');
            if (record.status === 'succeeded') appendDiagnosticText(body, 'AI 返回的内容', () => record.response);
            const parameters = requestParameters(record);
            if (parameters) appendDiagnosticText(body, '请求参数', () => parameters);
            appendDiagnosticText(body, '技术详情', () => JSON.stringify({
                timestamp, durationMs, status: record.status, endpoint: record.endpoint,
                diagnostics: record.diagnostics, error,
            }, null, 2));
        },
    };
}
