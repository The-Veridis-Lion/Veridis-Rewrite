const maxAiCommunicationRecords = 10;
const redactedCredentialValue = '[REDACTED]';
const aiCommunicationRecords = [];
const recordSeparator = '='.repeat(80);
const communicationClockFormatter = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
});

function formatCommunicationTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value || '—');
    return communicationClockFormatter.format(date).replace(/\//g, '-');
}

function formatCommunicationText(value) {
    return String(value ?? '').replace(/\[REDACTED\]/g, '[已隐藏]');
}

export function snapshotAiCommunicationRequest(requestConfig) {
    const credentialOwner = requestConfig.custom_api;
    return JSON.stringify(requestConfig, function(property, value) {
        if (this === credentialOwner && property === 'key') return redactedCredentialValue;
        return value;
    }, 2);
}

function appendAiCommunicationRecord(record) {
    aiCommunicationRecords.unshift(record);
    if (aiCommunicationRecords.length > maxAiCommunicationRecords) {
        aiCommunicationRecords.length = maxAiCommunicationRecords;
    }
    if (isAiCommunicationMonitorMounted()) renderAiCommunicationMonitor();
}

export function recordAiCommunicationSuccess({ startedAt, endedAt, requestJson, response }) {
    appendAiCommunicationRecord({
        timestamp: new Date(startedAt).toISOString(),
        status: 'succeeded',
        durationMs: endedAt - startedAt,
        tokenUsage: 'unavailable',
        requestJson,
        response,
    });
}

export function recordAiCommunicationFailure({ startedAt, endedAt, requestJson, error }) {
    const errorInfo = {
        name: error?.name,
        message: error?.message,
    };
    if (error?.status !== undefined) errorInfo.status = error.status;
    if (error?.code !== undefined) errorInfo.code = error.code;
    appendAiCommunicationRecord({
        timestamp: new Date(startedAt).toISOString(),
        status: 'failed',
        durationMs: endedAt - startedAt,
        tokenUsage: 'unavailable',
        requestJson,
        error: errorInfo,
    });
}

export function formatAiCommunicationRecords() {
    if (aiCommunicationRecords.length === 0) return '暂无通信记录。';
    return aiCommunicationRecords.map((record) => {
        const lines = [
            `时间：${formatCommunicationTime(record.timestamp)}`,
            `状态：${record.status === 'succeeded' ? '成功' : '失败'}`,
            `耗时：${record.durationMs} 毫秒`,
            '令牌用量：不可用',
            '',
            '请求：词汇映射 → 酒馆助手（generateRaw）',
            formatCommunicationText(record.requestJson),
            '',
        ];
        if (record.status === 'succeeded') {
            lines.push('返回：酒馆助手（generateRaw） → 词汇映射', formatCommunicationText(record.response));
        } else {
            lines.push(
                '错误：酒馆助手（generateRaw） → 词汇映射',
                `名称：${record.error.name ?? '不可用'}`,
                `消息：${record.error.message ?? '不可用'}`,
            );
            if (record.error.status !== undefined) lines.push(`状态码：${record.error.status}`);
            if (record.error.code !== undefined) lines.push(`代码：${record.error.code}`);
        }
        lines.push('', recordSeparator);
        return lines.join('\n');
    }).join('\n\n');
}

export function renderAiCommunicationMonitor(documentRef = globalThis.document) {
    const output = documentRef?.getElementById?.('blai-ai-monitor-output');
    if (output) output.textContent = formatAiCommunicationRecords();
}

export function clearAiCommunicationRecords() {
    aiCommunicationRecords.length = 0;
    if (isAiCommunicationMonitorMounted()) renderAiCommunicationMonitor();
}

export function isAiCommunicationMonitorMounted(documentRef = globalThis.document) {
    const workspace = documentRef?.getElementById?.('blai-feedback-workspace');
    const page = workspace?.closest?.('.page-panel[data-page="feedback"]');
    return Boolean(page?.classList?.contains('active'))
        && workspace?.dataset?.feedbackView === 'ai-context'
        && Boolean(documentRef?.getElementById?.('blai-ai-monitor-output'));
}
