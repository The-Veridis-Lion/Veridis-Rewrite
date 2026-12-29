import { aiRewritePromptProtocolVersion, defaultAiRewriteSettings, migrateKnownAiRewritePrompt, normalizeAiNumericSetting, normalizeAiSamplingSettings } from '../settings/defaults.js';

// 预设序列化与 AI 设置快照语义。

export function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
}

function normalizePresetAiPrompt(value) {
    return {
        promptTemplate: migrateKnownAiRewritePrompt(value?.promptTemplate) || defaultAiRewriteSettings.promptTemplate,
        promptProtocolVersion: aiRewritePromptProtocolVersion,
    };
}

export function normalizePresetAiRewriteSettings(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return {
        ...normalizeAiSamplingSettings(value),
        timeoutMs: normalizeAiNumericSetting('timeoutMs', value.timeoutMs),
        maxRetries: normalizeAiNumericSetting('maxRetries', value.maxRetries),
        maxItemsPerRequest: normalizeAiNumericSetting('maxItemsPerRequest', value.maxItemsPerRequest),
        maxContextChars: normalizeAiNumericSetting('maxContextChars', value.maxContextChars),
        ...normalizePresetAiPrompt(value),
    };
}

// 只存提示词的预设可用于独立模式；旧预设继续保留其生成快照。
export function normalizeStoredPresetAiRewriteSettings(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const promptOnly = Object.hasOwn(value, 'promptTemplate')
        && Object.keys(value).every(key => key === 'promptTemplate' || key === 'promptProtocolVersion');
    return promptOnly ? normalizePresetAiPrompt(value) : normalizePresetAiRewriteSettings(value);
}

export function getActivePresetAiSettings(aiRewriteSettings = null) {
    return normalizePresetAiRewriteSettings(aiRewriteSettings || defaultAiRewriteSettings)
        || normalizePresetAiRewriteSettings(defaultAiRewriteSettings);
}

export function getPresetRules(presetEntry) {
    if (Array.isArray(presetEntry)) return presetEntry;
    if (presetEntry && typeof presetEntry === 'object' && Array.isArray(presetEntry.rules)) return presetEntry.rules;
    return [];
}

export function getPresetAiRewriteSettings(presetEntry) {
    if (!presetEntry || Array.isArray(presetEntry) || typeof presetEntry !== 'object') return null;
    return normalizePresetAiRewriteSettings(presetEntry.aiRewrite);
}

export function getPresetAiPromptSettings(presetEntry) {
    return normalizePresetAiPrompt(presetEntry?.aiRewrite);
}

export function buildPresetEntry(rules = [], aiRewriteSettings = null) {
    const entry = {
        rules: deepClone(Array.isArray(rules) ? rules : []),
    };
    const normalizedAiRewrite = normalizeStoredPresetAiRewriteSettings(aiRewriteSettings);
    if (normalizedAiRewrite) entry.aiRewrite = normalizedAiRewrite;
    return entry;
}

export function buildWorkspacePresetEntry(rules, aiRewrite, previousEntry = null) {
    if (aiRewrite?.independentApiPreset !== true) {
        return buildPresetEntry(rules, getActivePresetAiSettings(aiRewrite));
    }
    const entry = buildPresetEntry(rules);
    const previousAi = previousEntry?.aiRewrite;
    entry.aiRewrite = {
        ...(previousAi && typeof previousAi === 'object' && !Array.isArray(previousAi) ? previousAi : {}),
        ...normalizePresetAiPrompt(aiRewrite),
    };
    return entry;
}

function isRuleLikeObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Array.isArray(value.subRules)
        || Array.isArray(value.targets)
        || (typeof value.name === 'string' && ('enabled' in value || 'subRules' in value));
}

export function normalizeImportedRulesPayload(payload) {
    if (Array.isArray(payload)) return payload;

    if (!payload || typeof payload !== 'object') {
        throw new Error('格式非对象或数组');
    }

    if ('rules' in payload) {
        return normalizeImportedRulesPayload(payload.rules);
    }

    if ('__content__' in payload) {
        return normalizeImportedRulesPayload(payload.__content__);
    }

    if ('content' in payload) {
        return normalizeImportedRulesPayload(payload.content);
    }

    const numericKeys = Object.keys(payload)
        .filter((key) => /^\d+$/.test(key))
        .sort((a, b) => Number(a) - Number(b));
    if (numericKeys.length > 0) {
        const numericRules = numericKeys
            .map((key) => payload[key])
            .filter(isRuleLikeObject);
        if (numericRules.length > 0) return numericRules;
    }

    const candidateRules = Object.entries(payload)
        .filter(([key]) => !String(key).startsWith('_'))
        .map(([, value]) => value)
        .filter(isRuleLikeObject);
    if (candidateRules.length > 0) return candidateRules;

    throw new Error('未识别的预设格式');
}
