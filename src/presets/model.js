import { aiRewritePromptProtocolVersion, defaultAiRewriteSettings, migrateKnownAiRewritePrompt } from '../settings/defaults.js';
import { cloneJson } from '../util/primitives.js';

// Preset serialization and AI-setting snapshot semantics.

export const deepClone = cloneJson;

export function normalizePresetAiRewriteSettings(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return {
        promptTemplate: migrateKnownAiRewritePrompt(value.promptTemplate) || defaultAiRewriteSettings.promptTemplate,
        promptProtocolVersion: aiRewritePromptProtocolVersion,
    };
}

// Rule sets own their instructions. Connection and generation settings stay with the API profile.
export function applyPresetAiSettings(settings, presetAiRewrite) {
    settings.aiRewrite = {
        ...defaultAiRewriteSettings,
        ...settings.aiRewrite,
        promptTemplate: presetAiRewrite.promptTemplate,
        promptProtocolVersion: presetAiRewrite.promptProtocolVersion,
        globalPromptMigrationDecisionMade: true,
    };
}

export function getCurrentPresetAiRewriteSettings(aiRewriteSettings = null) {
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

function serializeRules(rules) {
    return JSON.stringify((Array.isArray(rules) ? rules : []).map(rule => rule || {}));
}

export function hasPresetRuleChanges(currentRules, savedPresetEntry) {
    return serializeRules(currentRules) !== serializeRules(getPresetRules(savedPresetEntry));
}

export function hasPresetAiRewriteChanges(currentAiRewrite, savedPresetEntry) {
    const savedAiRewrite = getPresetAiRewriteSettings(savedPresetEntry);
    if (!savedAiRewrite) return false;
    return JSON.stringify(getCurrentPresetAiRewriteSettings(currentAiRewrite)) !== JSON.stringify(savedAiRewrite);
}

export function hasPresetContentChanges(currentRules, savedPresetEntry, currentAiRewrite) {
    return hasPresetRuleChanges(currentRules, savedPresetEntry)
        || hasPresetAiRewriteChanges(currentAiRewrite, savedPresetEntry);
}

export function buildPresetEntry(rules = [], aiRewriteSettings = null) {
    const entry = {
        rules: deepClone(Array.isArray(rules) ? rules : []),
    };
    const normalizedAiRewrite = normalizePresetAiRewriteSettings(aiRewriteSettings);
    if (normalizedAiRewrite) entry.aiRewrite = normalizedAiRewrite;
    return entry;
}

export function buildImportedPresetEntry(rules = [], aiRewriteSettings = null, currentAiRewriteSettings = null) {
    const normalizedAiRewrite = normalizePresetAiRewriteSettings(aiRewriteSettings)
        || normalizePresetAiRewriteSettings(currentAiRewriteSettings);
    return buildPresetEntry(rules, normalizedAiRewrite);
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

// Compare group identities separately from order. Duplicate names are valid.
export function describeRuleChanges(rules, saved) {
    const previous = getPresetRules(saved);
    const names = list => list.map(rule => rule?.name);
    const switches = list => list.map(rule => [rule?.enabled !== false, ...(rule?.subRules || []).map(sub => sub.enabled !== false)]);
    const content = list => list.map(rule => JSON.stringify(rule, (key, value) => key === 'enabled' ? undefined : value));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const changes = [];
    if (!same(names(rules), names(previous)) && same(names(rules).sort(), names(previous).sort())) changes.push('规则组顺序');
    if (!same(content(rules).sort(), content(previous).sort())) changes.push('规则内容');
    if (!changes.length || (same(names(rules), names(previous)) && !same(switches(rules), switches(previous)))) changes.push('规则开关');
    return changes;
}
