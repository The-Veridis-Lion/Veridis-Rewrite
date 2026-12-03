// 负责单次匿名反馈 POST 与网关响应解析。
import { feedbackEndpoint } from './config.js';

export function validateFeedbackAttachments(attachments) {
    if (attachments.length > 5) throw new Error('最多选择 5 个附件。');
    for (const file of attachments) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`附件「${file.name}」超过 10 MiB。`);
        if (!/^(image\/[^\s;]+|text\/[^\s;]+|application\/(pdf|json))$/i.test(file.type)) {
            throw new Error(`附件「${file.name}」仅支持图片、PDF、文本或 JSON 格式。`);
        }
    }
}

export async function submitFeedbackPayloadJson(payloadJson, attachments = [], fetchImpl = globalThis.fetch?.bind(globalThis)) {
    if (typeof fetchImpl !== 'function') throw new Error('当前环境无法提交反馈。');
    validateFeedbackAttachments(attachments);
    const body = new FormData();
    body.append('payload', payloadJson);
    for (const file of attachments) body.append('attachments', file, file.name);
    const response = await fetchImpl(feedbackEndpoint, {
        method: 'POST',
        body,
    });
    const responseBody = await response.json();
    if (!response.ok) {
        throw new Error(String(responseBody?.error || `无法提交反馈（${response.status}）。`));
    }
    if (responseBody?.feedbackId === undefined || responseBody?.feedbackId === null || responseBody?.feedbackId === '') {
        throw new Error('反馈服务未返回反馈 ID，请稍后再试。');
    }
    return { feedbackId: String(responseBody.feedbackId) };
}
