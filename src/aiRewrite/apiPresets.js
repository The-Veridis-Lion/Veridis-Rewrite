// API presets include sampling settings shared with rulesets, but never own prompts or rules.
import { normalizeAiGenerationSettings } from '../settings/defaults.js';
import { getAiProviderIssue, normalizeAiModelId, snapshotAiConnection } from './providers.js';

export function normalizeAiModelOptions(options, providerId) {
    if (!Array.isArray(options)) return [];
    const ids = options.filter(value => typeof value === 'string' && !getAiProviderIssue(providerId, value))
        .map(value => normalizeAiModelId(providerId, value)).filter(Boolean);
    return [...new Set(ids)];
}

export function normalizeAiApiPresetEntry(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return {
        ...snapshotAiConnection(value),
        modelOptions: normalizeAiModelOptions(value.modelOptions, value.providerId),
        ...normalizeAiGenerationSettings(value),
    };
}

const fieldNames = {
    providerId: '服务商', baseUrl: '地址', apiKey: '密钥', vertexAuth: '鉴权', vertexProject: '项目', vertexRegion: '区域',
    modelOptions: '模型列表', model: '模型', customProfile: '参数匹配', customTokenField: '输出上限字段',
    thinkingMode: '思考模式', jsonMode: '返回格式', streamingEnabled: '流式接收',
    additionalParameters: '附加参数', excludedParameters: '排除字段', temperature: '温度', topP: 'Top P', topK: 'Top K',
    maxTokens: 'Max Tokens', frequencyPenalty: '频率惩罚', presencePenalty: '存在惩罚', repetitionPenalty: '重复惩罚',
    maxRetries: '失败重试次数', timeoutMs: '单次请求超时', maxItemsPerRequest: '单次改写目标上限', maxContextChars: '上下文参考长度',
};

function changedFields(ai) {
    const preset = ai.apiPresets[ai.activeApiPreset];
    if (!preset) return [];
    return Object.keys(preset).filter(key => {
        if (key === 'xmlScopeTag') return false;
        if (key !== 'modelOptions') return preset[key] !== ai[key];
        return preset.modelOptions.length !== ai.modelOptions.length
            || preset.modelOptions.some((model, index) => model !== ai.modelOptions[index]);
    });
}

export function isActiveAiApiPresetDirty(aiSettings) {
    return changedFields(aiSettings).length > 0;
}

export function syncAiApiPresetLabel(aiSettings) {
    const changes = changedFields(aiSettings);
    const active = Boolean(aiSettings.activeApiPreset);
    const state = !active ? 'empty' : changes.length ? 'dirty' : 'saved';
    const dirty = changes.length === 1 && changes[0] === 'modelOptions' ? '模型列表已更新' : '预设有修改';
    $('#blai-ai-api-preset-state').attr('data-state', state).text({ empty: '未关联预设', dirty, saved: '与预设一致' }[state]);
    $('#blai-ai-api-preset-save').text(active ? '更新预设' : '保存为预设');
    $('#blai-ai-changes').prop('hidden', !changes.length);
    $('#blai-ai-changed-fields').text(changes.map(key => fieldNames[key] || '其他配置').join('、'));
}
