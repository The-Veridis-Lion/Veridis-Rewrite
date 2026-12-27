/**
 * Owns settings import, normalization, and release-to-release data migration.
 */
import { getAppContext } from '../host/appContext.js';
import { normalizeAiApiPresetEntry, normalizeAiModelOptions } from '../aiRewrite/apiPresets.js';
import { snapshotAiConnection } from '../aiRewrite/providers.js';

import { aiRewritePromptProtocolVersion, applyGemini31TemperatureMigration, defaultAiRewriteSettings, defaultSettings, extensionName, modifiedExtensionName, legacyExtensionName, isKnownBuiltInAiRewritePrompt, migrateKnownAiRewritePrompt, needsCustomGlobalPromptMigrationConfirmation, normalizeAiGenerationSettings, normalizeDiffTrackedMessageLimit, normalizeShujukuAutoProgramRewriteEnabled, resolveCustomGlobalPromptMigration } from './defaults.js';
import { markRulesDataDirty } from '../rules/state.js';
import { logger } from '../log.js';
import { cleanupInvalidPresetBindings } from '../presets/bindings.js';
import { builtinPresetName, builtinRulesVersion, ensureBuiltinPreset, upgradeBuiltinPreset } from '../presets/builtin.js';
import { buildPresetEntry, getCurrentPresetAiRewriteSettings, getPresetAiRewriteSettings, getPresetRules } from '../presets/model.js';
import { normalizeRuleActivationSafety } from '../rules/model.js';
import { mergeScopeTagsWithBuiltins, normalizeOptionalXmlTagNameInput, normalizeScopeTagBuiltinDismissedList, normalizeScopeTagCollapsedGroupList, normalizeScopeTagGroupList } from '../scope/model.js';
import { cloneJson as clonePlain } from '../util/primitives.js';

export let legacySettingsCopiedThisBoot = false;
export let modifiedSettingsImportedThisBoot = false;

function getExtensionSettings() {
    const settings = getAppContext().extension_settings;
    if (!settings || typeof settings !== 'object') throw new Error('Extension settings are unavailable.');
    return settings;
}

function saveSettings() {
    const save = getAppContext().saveSettingsDebounced;
    if (typeof save === 'function') save();
}


export function createDefaultSettings() {
    return clonePlain(defaultSettings);
}

function normalizeAiApiPresets(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([rawName, rawPreset]) => {
        const name = String(rawName || '').trim();
        const preset = normalizeAiApiPresetEntry(rawPreset);
        return name && preset ? [[name, preset]] : [];
    }));
}

// The live field is global. An empty string explicitly means the whole reply.
// Keep only the old names and tags for reference, never a second copy of credentials.
function migrateBodyScope(current, next) {
    const tags = Object.fromEntries(Object.entries(current.apiPresets || {}).flatMap(([name, preset]) =>
        name.trim() && typeof preset?.xmlScopeTag === 'string'
            ? [[name.trim(), normalizeOptionalXmlTagNameInput(preset.xmlScopeTag)]] : []));
    const fallback = Object.hasOwn(tags, next.activeApiPreset) ? tags[next.activeApiPreset] : defaultAiRewriteSettings.xmlScopeTag;
    next.xmlScopeTag = typeof current.xmlScopeTag === 'string' ? normalizeOptionalXmlTagNameInput(current.xmlScopeTag) : fallback;
    const previous = Object.fromEntries(Object.entries(current.legacyXmlScopes || {}).flatMap(([name, tag]) =>
        name.trim() && typeof tag === 'string' ? [[name, normalizeOptionalXmlTagNameInput(tag)]] : []));
    if (Object.keys(previous).length) next.legacyXmlScopes = previous;
    else if (Object.values(tags).some(tag => tag !== next.xmlScopeTag)) next.legacyXmlScopes = tags;
    else delete next.legacyXmlScopes;
}

function normalizeAiRewriteSettings(settings) {
    const current = settings.aiRewrite && typeof settings.aiRewrite === 'object' ? settings.aiRewrite : {};
    const shouldApplyEnabledDefault = current.enabledDefaultApplied !== true;
    const next = { ...defaultAiRewriteSettings, ...current };
    delete next.maxRewriteCharsPerItem;
    if (shouldApplyEnabledDefault) {
        next.enabled = true;
        next.enabledDefaultApplied = true;
    }
    next.enabled = next.enabled === true;
    next.autoTriggerEnabled = next.autoTriggerEnabled === true;
    next.enabledDefaultApplied = next.enabledDefaultApplied === true;
    delete next.streamingRoughPreview;
    delete next.preferStableBatch;
    Object.assign(next, snapshotAiConnection(next));
    next.modelOptions = normalizeAiModelOptions(next.modelOptions, next.providerId);
    next.apiPresets = normalizeAiApiPresets(next.apiPresets);
    next.activeApiPreset = String(next.activeApiPreset || '').trim();
    if (!Object.prototype.hasOwnProperty.call(next.apiPresets, next.activeApiPreset)) next.activeApiPreset = '';
    delete next.samplingOverrides;
    next.gemini31TemperatureMigrationApplied = current.gemini31TemperatureMigrationApplied === true;
    applyGemini31TemperatureMigration(next);
    Object.assign(next, normalizeAiGenerationSettings(next));
    delete next.promptScope;
    const savedPromptTemplate = String(current.promptTemplate || '');
    next.promptTemplate = migrateKnownAiRewritePrompt(savedPromptTemplate) || defaultAiRewriteSettings.promptTemplate;
    next.promptProtocolVersion = aiRewritePromptProtocolVersion;
    next.globalPromptMigrationDecisionMade = !savedPromptTemplate
        || isKnownBuiltInAiRewritePrompt(savedPromptTemplate)
        || savedPromptTemplate === defaultAiRewriteSettings.promptTemplate
        || current.globalPromptMigrationDecisionMade === true;
    if (current.timeoutDefault120sApplied !== true && next.timeoutMs === 20000) next.timeoutMs = defaultAiRewriteSettings.timeoutMs;
    next.timeoutDefault120sApplied = true;
    if (current.maxItemsDefault20Applied !== true && next.maxItemsPerRequest === 8) next.maxItemsPerRequest = defaultAiRewriteSettings.maxItemsPerRequest;
    next.maxItemsDefault20Applied = true;
    migrateBodyScope(current, next);
    next.protectXmlComments = next.protectXmlComments === true;
    settings.aiRewrite = next;
}

function hasConfiguredAiRewrite(settings) {
    const aiSettings = settings?.aiRewrite;
    if (!aiSettings || typeof aiSettings !== 'object') return false;
    return Object.entries(defaultAiRewriteSettings).some(([key, defaultValue]) => (
        Object.prototype.hasOwnProperty.call(aiSettings, key)
        && JSON.stringify(aiSettings[key]) !== JSON.stringify(defaultValue)
    ));
}

function isSettingsEffectivelyEmpty(settings) {
    if (!settings || typeof settings !== 'object') return true;
    const hasRules = Array.isArray(settings.rules) && settings.rules.length > 0;
    const hasPresets = settings.presets && typeof settings.presets === 'object' && Object.keys(settings.presets).length > 0;
    return !hasRules && !hasPresets && !settings.activePreset && !hasConfiguredAiRewrite(settings);
}

export function maybeImportModifiedSettingsIntoSharedNamespace() {
    const extensionSettings = getExtensionSettings();
    const sharedSettings = extensionSettings[extensionName];
    const modifiedSettings = extensionSettings[modifiedExtensionName];
    if (!sharedSettings || !modifiedSettings || sharedSettings === modifiedSettings) return false;
    if (!isSettingsEffectivelyEmpty(sharedSettings) || isSettingsEffectivelyEmpty(modifiedSettings)) return false;

    extensionSettings[extensionName] = clonePlain(modifiedSettings);
    modifiedSettingsImportedThisBoot = true;
    logger.info('[AI八股智能替换] 已将旧改版设置导入共享设置命名空间');
    return true;
}

export function maybeCopyLegacySettings() {
    const extensionSettings = getExtensionSettings();
    const settings = extensionSettings[extensionName];
    const legacySettings = extensionSettings[legacyExtensionName];
    if (!settings || settings.legacySettingsCopied === true || !isSettingsEffectivelyEmpty(settings)) return;
    if (!legacySettings || typeof legacySettings !== 'object') return;

    [
        'rules',
        'presets',
        'activePreset',
        'defaultPreset',
        'characterBindings',
        'chatCompletionPresetBindings',
        'scopeTags',
        'scopeTagGroups',
        'scopeTagCollapsedGroups',
        'scopeTagBuiltinDismissed',
        'scopeTagMode',
        'enableVisualDiff',
        'diffViewMode',
        'diffButtonInExtraMenu',
        'showBottomDiffButton',
        'diffTrackedMessageLimit',
        'themeMode',
        'logLevel',
        'skipUserMessages',
        'protectPersonaDescription',
    ].forEach((key) => {
        if (legacySettings[key] !== undefined) settings[key] = clonePlain(legacySettings[key]);
    });

    settings.aiRewrite = { ...defaultAiRewriteSettings };
    settings.guidedTourSeen = { main: true, deepClean: true };
    settings.legacySettingsCopied = true;
    legacySettingsCopiedThisBoot = true;
    logger.info('[AI八股智能替换] 已复制旧版设置到独立命名空间');
}

const removedZhVariantCachePrefix = `${extensionName}:zh-variant-dictionary:`;

function removeRemovedZhVariantCache() {
    try {
        const storage = globalThis.window?.localStorage;
        if (!storage) return;
        const keys = [];
        for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key && key.startsWith(removedZhVariantCachePrefix)) keys.push(key);
        }
        keys.forEach((key) => storage.removeItem(key));
    } catch (_error) {
        // Blocked localStorage must not prevent settings migration.
    }
}

export function cleanupRemovedZhVariantSettings(settings) {
    if (!settings || typeof settings !== 'object') return settings;
    delete settings.zhVariantCompatEnabled;
    delete settings.zhVariantCompatOptions;
    delete settings.zhVariantDictionary;
    removeRemovedZhVariantCache();
    return settings;
}

export function ensureSettingsShape() {
    const settings = getExtensionSettings()[extensionName];
    if (!settings) return;
    if (!settings.rules) settings.rules = [];
    if (!settings.presets) settings.presets = {};
    if (settings.activePreset === undefined) settings.activePreset = "";
    if (settings.defaultPreset === undefined) settings.defaultPreset = "";
    if (!settings.characterBindings || typeof settings.characterBindings !== 'object') settings.characterBindings = {};
    if (!settings.chatCompletionPresetBindings || typeof settings.chatCompletionPresetBindings !== 'object') settings.chatCompletionPresetBindings = {};
    settings.scopeTagGroups = normalizeScopeTagGroupList(settings.scopeTagGroups);
    settings.scopeTagCollapsedGroups = normalizeScopeTagCollapsedGroupList(settings.scopeTagCollapsedGroups, settings.scopeTagGroups);
    settings.scopeTagBuiltinDismissed = normalizeScopeTagBuiltinDismissedList(settings.scopeTagBuiltinDismissed);
    settings.scopeTags = mergeScopeTagsWithBuiltins(settings.scopeTags, settings.scopeTagBuiltinDismissed);
    if (!['protect', 'cleanse-inside'].includes(settings.scopeTagMode)) settings.scopeTagMode = 'protect';
    settings.enableVisualDiff = true;
    if (!['sentence', 'snippet', 'full'].includes(settings.diffViewMode)) settings.diffViewMode = 'snippet';
    if (settings.diffButtonInExtraMenu === undefined) settings.diffButtonInExtraMenu = false;
    if (settings.showBottomDiffButton === undefined) settings.showBottomDiffButton = true;
    settings.diffTrackedMessageLimit = normalizeDiffTrackedMessageLimit(settings.diffTrackedMessageLimit);
    settings.uiFontScale = Number.isFinite(Number(settings.uiFontScale)) ? Math.min(1.6, Math.max(1, Math.round(Number(settings.uiFontScale) * 10) / 10)) : 1;
    settings.diffFontScale = Number.isFinite(Number(settings.diffFontScale)) ? Math.min(1.6, Math.max(1, Math.round(Number(settings.diffFontScale) * 10) / 10)) : 1;
    if (!['auto', 'light', 'dark'].includes(settings.themeMode)) settings.themeMode = 'auto';
    if (settings.logLevel === undefined) settings.logLevel = 2;
    if (settings.skipUserMessages === undefined) settings.skipUserMessages = false;
    settings.showComposerAiRewriteButton = settings.showComposerAiRewriteButton === true;
    settings.shujukuAutoProgramRewriteEnabled = normalizeShujukuAutoProgramRewriteEnabled(settings.shujukuAutoProgramRewriteEnabled);
    cleanupRemovedZhVariantSettings(settings);
    if (settings.protectPersonaDescription === undefined) settings.protectPersonaDescription = false;
    if (settings.guidedTourSeen === undefined) settings.guidedTourSeen = { main: true, deepClean: true };
    normalizeAiRewriteSettings(settings);
    if (settings.legacySettingsCopied === undefined) settings.legacySettingsCopied = false;
    cleanupInvalidPresetBindings();
}

export { needsCustomGlobalPromptMigrationConfirmation, resolveCustomGlobalPromptMigration };

function normalizeRuleShape(rule, index = 0) {
    if (!rule || typeof rule !== 'object') return;
    if (!rule.name) rule.name = `合集 ${index + 1}`;
    const normalizedRule = normalizeRuleActivationSafety(rule);
    if (normalizedRule.activationWarning) rule.activationWarning = normalizedRule.activationWarning;
    else delete rule.activationWarning;
    if (normalizedRule.activationWarningEnabled === true) rule.activationWarningEnabled = true;
    else delete rule.activationWarningEnabled;
    rule.enabled = normalizedRule.enabled;

    if (rule.targets) {
        rule.subRules = [{
            targets: rule.targets,
            replacements: rule.replacements || [],
            mode: 'text',
            rewriteMode: 'program',
            enabled: true,
        }];
        delete rule.targets;
        delete rule.replacements;
    }

    if (!Array.isArray(rule.subRules)) rule.subRules = [];
    rule.subRules.forEach((sub) => {
        if (!sub || typeof sub !== 'object') return;
        if (!sub.mode) sub.mode = 'text';
        if (sub.enabled === undefined) sub.enabled = true;
        if (!['program', 'ai'].includes(sub.rewriteMode)) sub.rewriteMode = 'program';
        sub.aiPromptTemplate = String(sub.aiPromptTemplate || '');
    });
}

function normalizeRulesListShape(rules) {
    if (!Array.isArray(rules)) return;
    rules.forEach((rule, index) => normalizeRuleShape(rule, index));
}

function normalizePresetEntriesShape(settings) {
    if (!settings || !settings.presets || typeof settings.presets !== 'object') {
        if (settings) settings.presets = {};
        return;
    }
    Object.keys(settings.presets).forEach((name) => {
        const presetEntry = settings.presets[name];
        const rules = getPresetRules(presetEntry);
        const currentAiRewrite = presetEntry?.aiRewrite;
        const migratedAiRewrite = currentAiRewrite && typeof currentAiRewrite === 'object'
            ? {
                ...currentAiRewrite,
                promptTemplate: migrateKnownAiRewritePrompt(currentAiRewrite.promptTemplate) || defaultAiRewriteSettings.promptTemplate,
                promptProtocolVersion: aiRewritePromptProtocolVersion,
            }
            : currentAiRewrite;
        normalizeRulesListShape(rules);
        settings.presets[name] = buildPresetEntry(
            rules,
            getPresetAiRewriteSettings({ ...presetEntry, aiRewrite: migratedAiRewrite })
                || getCurrentPresetAiRewriteSettings(settings.aiRewrite)
        );
    });
}

export function migrateOldData() {
    const settings = getExtensionSettings()[extensionName];
    if (settings && settings.bannedWords) {
        if (settings.bannedWords.length > 0) {
            settings.rules = settings.rules || [];
            settings.rules.push({
                name: "旧版本过滤词",
                subRules: [{ targets: [...settings.bannedWords], replacements: [], mode: 'text' }],
                enabled: true
            });
        }
        delete settings.bannedWords;
        markRulesDataDirty();
    }

    if (settings) {
        const previousBuiltin = settings.presets?.[builtinPresetName];
        // An inherited prompt cannot establish factory provenance on a later boot.
        if (previousBuiltin && !previousBuiltin.aiRewrite?.promptTemplate && !(settings.builtinRulesVersion >= builtinRulesVersion)) {
            settings.builtinRulesVersion = null;
        }
        ensureSettingsShape();
        normalizePresetEntriesShape(settings);
        const wasEmpty = isSettingsEffectivelyEmpty(settings);

        if (settings.rules && settings.rules.length > 0) {
            normalizeRulesListShape(settings.rules);

            if (Object.keys(settings.presets).length === 0) {
                settings.presets["默认存档"] = buildPresetEntry(settings.rules, getCurrentPresetAiRewriteSettings(settings.aiRewrite));
                settings.activePreset = "默认存档";
            }
        }
        ensureBuiltinPreset(settings, { activate: wasEmpty });
        saveSettings();
        if (previousBuiltin) {
            return upgradeBuiltinPreset(settings).then(changed => {
                if (!changed || getExtensionSettings()[extensionName] !== settings) return;
                markRulesDataDirty({ presetsUi: true });
                saveSettings();
            });
        }
    }
}
