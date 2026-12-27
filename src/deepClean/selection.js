// Owns inventory loading, editable initial selection and the frozen input snapshot.
// Lifecycle takes over the run before resource reads begin.
import { extensionName, normalizeAiGenerationSettings } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { snapshotAiConnection } from '../aiRewrite/providers.js';
import { logger } from '../log.js';
import { normalizeOptionalXmlTagNameInput } from '../scope/model.js';
import { loadDeepCleanResourceInventory } from './inventory.js';
import { isDeepCleanAiBatchMode, resolveDeepCleanAiBatchMode } from './aiPlanning.js';
import { resolveDeepCleanMessageScope } from './scan.js';
import { deepCleanRuntimeState, freezeDeepCleanValue } from './state.js';

function validKeys(keys, items, property) {
    if (!Array.isArray(keys) || !keys.length) return [];
    const available = new Set(items.map(item => item[property]));
    return [...new Set(keys)].filter(key => typeof key === 'string' && available.has(key));
}

export async function startDeepCleanRun() {
    deepCleanRuntimeState.deepCleanInitialController?.abort();
    const controller = new AbortController();
    deepCleanRuntimeState.deepCleanInitialController = controller;
    deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
    deepCleanRuntimeState.deepCleanSelection = null;
    const protectPersonaDescription = getAppContext().extension_settings?.[extensionName]?.protectPersonaDescription === true;
    let inventory;
    try {
        inventory = await loadDeepCleanResourceInventory({ signal: controller.signal, skipPersonas: protectPersonaDescription });
    } catch (error) {
        if (controller.signal.aborted) return null;
        cancelDeepCleanInitialSelection();
        throw error;
    }
    if (controller.signal.aborted) return null;
    const settings = getAppContext().extension_settings?.[extensionName] ?? {};
    const presetNames = Object.keys(settings.presets ?? {});
    const activePreset = String(settings.activePreset || '');
    const presetName = presetNames.includes(activePreset) ? activePreset : (presetNames[0] || '');
    deepCleanRuntimeState.deepCleanSelection = {
        inventory,
        protectPersonaDescription,
        presetName,
        processingMode: 'program',
        aiBatchMode: resolveDeepCleanAiBatchMode(),
        programApplyPolicy: 'direct',
        messageAiScope: 'body',
        characterKeys: [], chatKeys: [], personaKeys: [], worldBookKeys: [],
    };
    logger.info('[深度清理] initial-selection');
    return deepCleanRuntimeState.deepCleanSelection;
}

export function getDeepCleanInitialSelection() {
    return deepCleanRuntimeState.deepCleanPhase === 'initial-selection'
        ? deepCleanRuntimeState.deepCleanSelection
        : null;
}

export function cancelDeepCleanInitialSelection() {
    if (deepCleanRuntimeState.deepCleanPhase !== 'initial-selection') return false;
    deepCleanRuntimeState.deepCleanInitialController?.abort();
    deepCleanRuntimeState.deepCleanInitialController = null;
    deepCleanRuntimeState.deepCleanSelection = null;
    deepCleanRuntimeState.deepCleanPhase = null;
    return true;
}

export function setDeepCleanFinalSelection(kind, keys) {
    const selection = getDeepCleanInitialSelection();
    const propertyByKind = {
        character: 'characterKeys',
        chat: 'chatKeys',
        persona: 'personaKeys',
        'world-book': 'worldBookKeys',
    };
    const sourceByKind = {
        character: ['characters', 'characterKey'],
        chat: ['chats', 'key'],
        persona: ['personas', 'personaKey'],
        'world-book': ['worldBooks', 'worldBookKey'],
    };
    const property = propertyByKind[kind];
    const source = sourceByKind[kind];
    if (!selection || !property || !source) return null;
    selection[property] = validKeys(keys, selection.inventory[source[0]], source[1]);
    return selection;
}

export function setDeepCleanLocalOption(option, value) {
    const selection = getDeepCleanInitialSelection();
    if (!selection) return null;
    if (option === 'presetName') {
        const presetName = String(value || '');
        const settings = getAppContext().extension_settings?.[extensionName] ?? {};
        if (Object.hasOwn(settings.presets ?? {}, presetName)) selection.presetName = presetName;
    }
    if (option === 'aiBatchMode' && isDeepCleanAiBatchMode(value)) {
        selection.aiBatchMode = value;
    }
    if (option === 'processingMode' && (value === 'program' || value === 'program-ai')) {
        selection.processingMode = value;
    }
    if (option === 'programApplyPolicy' && (value === 'direct' || value === 'review')) {
        selection.programApplyPolicy = value;
    }
    if (option === 'messageAiScope' && (value === 'body' || value === 'whole-message')) {
        selection.messageAiScope = value;
    }
    return selection;
}

export function freezeDeepCleanInput(selection) {
    const settings = getAppContext().extension_settings?.[extensionName] ?? {};
    const preset = settings?.presets?.[selection.presetName];
    if (!preset) throw new Error('Deep Clean selected preset no longer exists');
    const chatByKey = new Map();
    if (selection.chatKeys.length) {
        for (const chat of selection.inventory.chats) {
            const key = chat.key;
            if (!chatByKey.has(key)) chatByKey.set(key, chat);
        }
    }
    const chats = selection.chatKeys.map((key) => {
        const chat = chatByKey.get(key);
        if (!chat) throw new Error(`Deep Clean selected Chat no longer exists: ${key}`);
        return { characterKey: chat.characterKey, chatId: chat.chatId };
    });
    return freezeDeepCleanValue({
        presetName: selection.presetName,
        preset: structuredClone(preset),
        processingMode: selection.processingMode,
        aiBatchMode: resolveDeepCleanAiBatchMode(selection),
        programApplyPolicy: selection.programApplyPolicy,
        messageAiScope: resolveDeepCleanMessageScope(selection),
        aiConnection: {
            ...snapshotAiConnection(settings.aiRewrite),
            ...normalizeAiGenerationSettings(settings.aiRewrite),
        },
        characterKeys: [...selection.characterKeys],
        chatKeys: [...selection.chatKeys],
        chats,
        personaKeys: settings.protectPersonaDescription === true ? [] : [...selection.personaKeys],
        worldBookKeys: [...selection.worldBookKeys],
        processingSemantics: {
            skipUserMessages: settings.skipUserMessages === true,
            scopeTags: structuredClone(settings.scopeTags || []),
            scopeTagBuiltinDismissed: structuredClone(settings.scopeTagBuiltinDismissed || []),
            scopeTagMode: settings.scopeTagMode === 'cleanse-inside' ? 'cleanse-inside' : 'protect',
            aiXmlScopeTag: normalizeOptionalXmlTagNameInput(settings.aiRewrite?.xmlScopeTag, 'content'),
            aiProtectXmlComments: settings.aiRewrite?.protectXmlComments === true,
        },
    });
}
