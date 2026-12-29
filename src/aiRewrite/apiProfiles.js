// 只在用户开启独立模式并保存 API 预设时，追加该预设的请求限制。
// 旧条目没有 limits，加载时沿用开启独立模式前的全局限制。
import { AI_SAMPLING_KEYS, aiRewritePromptProtocolVersion, normalizeAiNumericSetting, normalizeAiSamplingSettings } from '../settings/defaults.js';
import { providerFields } from './providers.js';
import { getPresetAiPromptSettings } from '../presets/model.js';

const limitFields = ['timeoutMs', 'maxRetries', 'maxItemsPerRequest', 'maxContextChars'];
const connectionFields = [
    'baseUrl', 'apiKey', 'model', 'modelOptions', 'manualModels', 'xmlScopeTag',
    'additionalParameters', 'excludedParameters', 'customIncludeHeaders', 'streamingEnabled',
    'providerThinking', ...AI_SAMPLING_KEYS,
];

export function isProfileField(ai, key) {
    return connectionFields.includes(key) || (ai.independentApiPreset === true && limitFields.includes(key));
}

export function readLimits(value) {
    return Object.fromEntries(limitFields.map(key => [key, normalizeAiNumericSetting(key, value?.[key])]));
}

export function normalizeAiModelOptions(options) {
    if (!Array.isArray(options)) return [];
    return [...new Set(options.map(value => String(value || '').trim()).filter(Boolean))];
}

export function normalizeApiProfile(value = {}) {
    return {
        ...providerFields(value),
        baseUrl: String(value.baseUrl || '').trim(),
        apiKey: String(value.apiKey || ''),
        model: String(value.model || '').trim(),
        xmlScopeTag: String(value.xmlScopeTag || '').trim(),
        additionalParameters: String(value.additionalParameters ?? value.customIncludeBody ?? ''),
        excludedParameters: String(value.excludedParameters ?? value.customExcludeBody ?? ''),
        customIncludeHeaders: String(value.customIncludeHeaders || ''),
        streamingEnabled: value.streamingEnabled === true,
        modelOptions: normalizeAiModelOptions(value.modelOptions),
        manualModels: normalizeAiModelOptions(value.manualModels),
        ...normalizeAiSamplingSettings(value),
        ...(value.limits && typeof value.limits === 'object' ? { limits: readLimits(value.limits) } : {}),
    };
}

function profileLimits(ai, profile) {
    return readLimits(profile.limits || ai.beforeIndependent?.limits || ai);
}

export function currentApiProfile(ai) {
    const snapshot = normalizeApiProfile(ai);
    const previous = ai.apiPresets?.[ai.activeApiPreset];
    if (ai.independentApiPreset === true) snapshot.limits = readLimits(ai);
    else if (previous?.limits) snapshot.limits = readLimits(previous.limits);
    return snapshot;
}

export function hasPendingProfileChanges(ai) {
    const profile = ai.activeApiPreset && ai.apiPresets?.[ai.activeApiPreset];
    if (!profile) return false;
    const saved = normalizeApiProfile(profile);
    if (ai.independentApiPreset === true) saved.limits = profileLimits(ai, saved);
    return JSON.stringify(saved) !== JSON.stringify(currentApiProfile(ai));
}

export function applyApiProfile(ai, profile) {
    const { limits, ...connection } = normalizeApiProfile(profile);
    // 旧自定义地址绝不继承刚才使用的供应商或思考参数。
    delete ai.provider;
    delete ai.providerThinking;
    if (ai.independentApiPreset === true) Object.assign(ai, profileLimits(ai, { limits }));
    Object.assign(ai, connection);
}

export function setIndependentMode(settings, enabled) {
    const ai = settings.aiRewrite;
    if ((ai.independentApiPreset === true) === enabled) return;
    if (enabled) {
        ai.beforeIndependent = { promptTemplate: ai.promptTemplate, limits: readLimits(ai) };
        ai.independentApiPreset = true;
        const entry = settings.activePreset && settings.presets?.[settings.activePreset];
        if (entry) Object.assign(ai, getPresetAiPromptSettings(entry));
        const limits = ai.apiPresets?.[ai.activeApiPreset]?.limits;
        if (limits) Object.assign(ai, readLimits(limits));
    } else {
        if (ai.beforeIndependent) {
            ai.promptTemplate = ai.beforeIndependent.promptTemplate;
            Object.assign(ai, readLimits(ai.beforeIndependent.limits));
        }
        delete ai.independentApiPreset;
        delete ai.beforeIndependent;
    }
}

export function saveIndependentPrompt(settings) {
    const entry = settings.activePreset && settings.presets?.[settings.activePreset];
    if (settings.aiRewrite.independentApiPreset === true && entry) {
        // 用户正在编辑当前格式的文本，无需逐键重跑旧版提示词迁移。
        entry.aiRewrite = {
            ...entry.aiRewrite,
            promptTemplate: settings.aiRewrite.promptTemplate,
            promptProtocolVersion: aiRewritePromptProtocolVersion,
        };
    }
}
