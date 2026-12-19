import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { getCurrentChatCompletionPresetName, getSillyTavernContextSnapshot } from '../host/context.js';

// 绑定解析与清理语义；没有 UI，也不做持久化调度。

export function getPresetBindingUsage(presetName) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const target = String(presetName || '');
    const usage = {
        characterKeys: [],
        chatCompletionPresetNames: [],
        hasCharacterBindings: false,
        hasChatCompletionPresetBindings: false,
    };
    if (!settings || !target) return usage;

    Object.entries(settings.characterBindings || {}).forEach(([key, preset]) => {
        if (preset === target) usage.characterKeys.push(key);
    });
    Object.entries(settings.chatCompletionPresetBindings || {}).forEach(([name, preset]) => {
        if (preset === target) usage.chatCompletionPresetNames.push(name);
    });

    usage.hasCharacterBindings = usage.characterKeys.length > 0;
    usage.hasChatCompletionPresetBindings = usage.chatCompletionPresetNames.length > 0;
    return usage;
}

/**
 * 供只读历史面板使用的完整绑定台账：保留预设已删除的条目，
 * 因为这些条目仍被存储，且仍参与解析清理。
 */
export function getPresetBindingHistory() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const presets = settings?.presets || {};
    const characters = getSillyTavernContextSnapshot()?.characters;
    const resolveCharacterName = (key) => {
        if (!key.startsWith('chid:')) return key;
        const characterId = key.slice('chid:'.length).trim();
        const character = Array.isArray(characters) ? characters[characterId] : null;
        return String(character?.name || '').trim() || `角色 #${characterId}`;
    };
    const entries = [];
    Object.entries(settings?.characterBindings || {}).forEach(([key, presetName]) => {
        const preset = String(presetName || '');
        if (!preset) return;
        entries.push({
            type: 'character',
            // 保留原始映射键：显示名可能是角色快照解析出来的，删除时必须按真键操作。
            key,
            name: resolveCharacterName(key),
            presetName: preset,
            valid: !!presets[preset],
        });
    });
    Object.entries(settings?.chatCompletionPresetBindings || {}).forEach(([name, presetName]) => {
        const preset = String(presetName || '');
        if (!preset) return;
        entries.push({
            type: 'chatPreset',
            key: String(name || '').trim(),
            name: String(name || '').trim(),
            presetName: preset,
            valid: !!presets[preset],
        });
    });
    return {
        entries,
        hasEntries: entries.length > 0,
        invalidCount: entries.filter((entry) => !entry.valid).length,
    };
}

export function getPresetBindingResolution(characterKey = '', options = {}) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const presets = settings?.presets || {};
    if (!settings) {
        return { presetName: '', source: '', chatCompletionPresetName: '', characterPreset: '', chatCompletionPreset: '' };
    }

    const chatCompletionPresetName = options.chatCompletionPresetName !== undefined
        ? String(options.chatCompletionPresetName || '').trim()
        : getCurrentChatCompletionPresetName();
    const characterPreset = characterKey ? String(settings.characterBindings?.[characterKey] || '') : '';
    const chatCompletionPreset = chatCompletionPresetName
        ? String(settings.chatCompletionPresetBindings?.[chatCompletionPresetName] || '')
        : '';
    const defaultPreset = String(settings.defaultPreset || '');

    if (characterPreset && presets[characterPreset]) {
        return { presetName: characterPreset, source: 'character', chatCompletionPresetName, characterPreset, chatCompletionPreset };
    }
    if (chatCompletionPreset && presets[chatCompletionPreset]) {
        return { presetName: chatCompletionPreset, source: 'chatCompletionPreset', chatCompletionPresetName, characterPreset, chatCompletionPreset };
    }
    if (defaultPreset && presets[defaultPreset]) {
        return { presetName: defaultPreset, source: 'default', chatCompletionPresetName, characterPreset, chatCompletionPreset };
    }
    return { presetName: '', source: '', chatCompletionPresetName, characterPreset, chatCompletionPreset };
}

export function getPresetForCharacter(characterKey, options = {}) {
    return getPresetBindingResolution(characterKey, options).presetName;
}

export function cleanupInvalidPresetBindings() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const presets = settings.presets || {};
    if (settings.defaultPreset && !presets[settings.defaultPreset]) settings.defaultPreset = '';
    if (!settings.characterBindings || typeof settings.characterBindings !== 'object') {
        settings.characterBindings = {};
    }
    if (!settings.chatCompletionPresetBindings || typeof settings.chatCompletionPresetBindings !== 'object') {
        settings.chatCompletionPresetBindings = {};
    }

    Object.keys(settings.characterBindings).forEach((key) => {
        const preset = settings.characterBindings[key];
        if (!preset || !presets[preset]) delete settings.characterBindings[key];
    });
    Object.keys(settings.chatCompletionPresetBindings).forEach((name) => {
        const preset = settings.chatCompletionPresetBindings[name];
        if (!preset || !presets[preset]) delete settings.chatCompletionPresetBindings[name];
    });
}
