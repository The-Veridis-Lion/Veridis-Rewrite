/**
 * 负责把选定/生效的预设应用到权威的 Veridis 设置，
 * 包括规则/AI 生成快照的应用与持久化。它不负责
 * 预设事件注册。
 */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { markRulesDataDirty } from '../rules/state.js';
import { presetsRuntimeState } from './state.js';
import { logger } from '../log.js';
import { getCurrentCharacterContext, getCurrentChatCompletionPresetName } from '../host/context.js';
import { renderTags } from '../rules/view.js';
import { buildWorkspacePresetEntry, deepClone, getPresetAiPromptSettings, getPresetRules } from './model.js';
import { showToast } from '../ui/notifications.js';
import { getPresetForCharacter } from './bindings.js';
import { refreshCharacterBindingUI, updateToolbarUI } from './view.js';

export function hasActivePresetUnsavedChanges() {
    const settings = getAppContext().extension_settings[extensionName];
    if (!settings.activePreset) return false;
    return JSON.stringify(settings.rules || []) !== JSON.stringify(getPresetRules(settings.presets[settings.activePreset]));
}

// 顶栏保存按钮已移除；关闭/切换等场景需要写回当前预设时统一走这里。
export function saveActivePresetSnapshot(options = {}) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const active = String(settings.activePreset || '');
    if (!active) {
        if (options.toast !== false) showToast('临时预设未保存', undefined, 'warning');
        return false;
    }
    settings.presets[active] = buildWorkspacePresetEntry(settings.rules, settings.aiRewrite, settings.presets[active]);
    saveSettingsDebounced();
    markRulesDataDirty({ rulesUi: false });
    return true;
}

// 改动即存：把当前工作区静默写回当前预设快照。
// 由 markRulesDataDirty 的注入钩子调用，必须避免再次触发 markRulesDataDirty（否则递归），
// 因此这里不复用 saveActivePresetSnapshot，直接写 settings + saveSettingsDebounced。
export function syncActivePresetSnapshot() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const active = String(settings.activePreset || '');
    if (!active) return false;
    settings.presets[active] = buildWorkspacePresetEntry(settings.rules, settings.aiRewrite, settings.presets[active]);
    saveSettingsDebounced();
    return true;
}

export function applyPresetPrompt(settings, presetEntry, { syncUI = false } = {}) {
    if (settings.aiRewrite?.independentApiPreset !== true) return false;
    const prompt = getPresetAiPromptSettings(presetEntry);
    if (settings.aiRewrite.promptTemplate === prompt.promptTemplate
        && settings.aiRewrite.promptProtocolVersion === prompt.promptProtocolVersion) return false;
    Object.assign(settings.aiRewrite, prompt);
    if (syncUI && typeof $ === 'function') {
        $('#blai-ai-prompt, #blai-ai-prompt-expanded').val(prompt.promptTemplate);
    }
    return true;
}

export function applyPresetByName(name, options = {}) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const presetName = String(name || '');
    const presetExists = !!(presetName && settings.presets?.[presetName]);
    const presetEntry = presetExists ? settings.presets[presetName] : null;
    settings.activePreset = presetExists ? presetName : '';
    settings.rules = presetExists ? deepClone(getPresetRules(presetEntry)) : [];
    applyPresetPrompt(settings, presetEntry, { syncUI: true });
    // 切换只刷新匹配器和界面。不要把全局参数反写到刚读出的规则快照。
    markRulesDataDirty({ syncPreset: false });
    saveSettingsDebounced();
    logger.info(`切换预设: ${presetName || '(临时规则)'}, 存在=${presetExists}`);
    if (!options.skipRender) {
        updateToolbarUI();
        renderTags();
    }
}

export function applyCharacterPresetBinding(force = false) {
    const { extension_settings } = getAppContext();
    const context = getCurrentCharacterContext();
    const chatCompletionPresetName = getCurrentChatCompletionPresetName();
    const bindingSignature = `${context.key || ''}\n${chatCompletionPresetName || ''}`;
    const bindingContextChanged = bindingSignature !== presetsRuntimeState.lastPresetBindingSignature;
    if (!force && !bindingContextChanged) return;
    presetsRuntimeState.lastPresetBindingSignature = bindingSignature;

    const presetName = getPresetForCharacter(context.key, { chatCompletionPresetName });
    if (presetName && presetName !== extension_settings[extensionName].activePreset) {
        applyPresetByName(presetName, { skipRender: true });
    }
    refreshCharacterBindingUI();
}
