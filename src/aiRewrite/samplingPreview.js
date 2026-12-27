import { snapshotAiRequestSettings } from '../diagnostics/fields.js';
import { buildAiRequestParameters, getAiRewriteTransport } from './generation.js';
import { buildAiRewriteProxyBody } from './isolatedRequest.js';
import { getAiConnectionIssue } from './providers.js';
import { thinkingLabels } from './thinking.js';
import { resolveCustomProfile } from './customProfile.js';
import { isQwenSite } from './qwen.js';
import { glmThinkingPreview } from './glm.js';

const labels = {
    temperature: '温度', top_p: 'Top P', top_k: 'Top K',
    frequency_penalty: '频率惩罚', presence_penalty: '存在惩罚', repetition_penalty: '重复惩罚',
};

export function formatAiSamplingPreview(aiSettings = {}, { keepValuesTogether = false } = {}) {
    const issue = getAiConnectionIssue(aiSettings);
    if (issue) return issue;
    try {
        const api = buildAiRequestParameters(aiSettings);
        const { requestMaxTokens, requestMaxCompletionTokens, thinkingMode } = snapshotAiRequestSettings(api);
        const parts = [];
        if (requestMaxCompletionTokens === undefined || typeof requestMaxTokens === 'number') {
            parts.push(`Max Tokens ${requestMaxTokens === 'unset' ? '接口默认' : requestMaxTokens ?? '请检查'}`);
        }
        if (requestMaxCompletionTokens !== undefined) parts.push(`Max Completion Tokens ${requestMaxCompletionTokens}`);
        // The quiet proxy drops neutral defaults before applying the additional body.
        const base = getAiRewriteTransport() === 'sillytavern-chat-completions-proxy'
            ? buildAiRewriteProxyBody({ custom_api: api, ordered_prompts: [] }) : api;
        const extra = api.custom_include_body;
        const custom = aiSettings.providerId === 'custom' ? resolveCustomProfile(aiSettings) : null;
        const profile = custom?.id ?? aiSettings.providerId;
        if ((isQwenSite(profile) || ['qwen', 'zai', 'siliconflow'].includes(profile)) && !extra.response_format) parts.push('提示词约束 JSON');
        for (const [field, label] of Object.entries(labels)) {
            if (api.custom_exclude_body?.includes(field)) continue;
            const value = Object.hasOwn(extra, field) ? extra[field] : base[field];
            if (Number.isFinite(value)) parts.push(`${label} ${value}`);
        }
        if (aiSettings.providerId && aiSettings.providerId !== 'deepseek') {
            const budget = profile === 'siliconflow' ? extra.thinking_budget : extra.thinking?.budget_tokens;
            const mode = profile === 'zai'
                ? glmThinkingPreview(custom?.model ?? api.model, extra.reasoning_effort, thinkingMode) : thinkingMode;
            if (Number.isSafeInteger(budget)) parts.push('思考预算 ' + budget);
            else if (mode && mode !== 'default') parts.push('思考 ' + thinkingLabels[mode]);
        }
        // Keep each label, value and following separator together in narrow panels.
        if (keepValuesTogether) return parts.map(part => part.replaceAll(' ', '\u00a0')).join('\u00a0· ');
        return parts.join(' · ');
    } catch (error) {
        if (error instanceof RangeError) return error.message;
        return '无法预览，请检查高级请求参数。';
    }
}
