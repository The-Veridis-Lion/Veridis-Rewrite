/**
 * Owns Preset user actions, import/export workflow, binding actions, and their
 * settings-save boundaries.
 */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { markRulesDataDirty } from '../rules/state.js';
import { presetsRuntimeState, markPresetsUiDirty } from './state.js';
import { getCurrentChatCompletionPresetName, getCurrentCharacterContext } from '../host/context.js';
import { normalizeAiApiPresetEntry } from '../aiRewrite/apiPresets.js';
import { deepClone } from './model.js';
import { normalizeRuleActivationSafety } from '../rules/model.js';
import { applyPresetAiSettings, buildImportedPresetEntry, buildPresetEntry, getCurrentPresetAiRewriteSettings, normalizeImportedRulesPayload, normalizePresetAiRewriteSettings } from './model.js';
import { buildBuiltinPresetPrompt, builtinPresetName, builtinRulesVersion, getPresetMutationBlockReason, installBuiltinPreset, isBundledPresetPayload } from './builtin.js';
import { getPresetBindingUsage } from './bindings.js';
import { applyCharacterPresetBinding, applyPresetByName, hasActivePresetUnsavedChanges, hasTemporaryDraft, refreshPresetUI } from './application.js';
import { refreshCharacterBindingUI, syncPresetPromptUI, syncPresetSaveStateUI, updateToolbarUI } from './view.js';
import { confirmAction, showRiskConfirmModal, showToast } from '../ui/notifications.js';
import { closeModal, openModal } from '../ui/modal.js';
import { bindInlineHelpSlots } from '../ui/inlineHelp.js';
import { logger } from '../log.js';

function removeBindingEntriesForPreset(bindingMap, presetName) {
    if (!bindingMap || typeof bindingMap !== 'object' || !presetName) return 0;
    let count = 0;
    Object.keys(bindingMap).forEach((key) => {
        if (bindingMap[key] === presetName) {
            delete bindingMap[key];
            count += 1;
        }
    });
    return count;
}

function buildCurrentPresetEntry(rules) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    return buildPresetEntry(rules, getCurrentPresetAiRewriteSettings(settings.aiRewrite));
}

export function extractPresetImportAiRewriteSettings(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const direct = normalizePresetAiRewriteSettings(payload.aiRewrite);
    if (direct && isBundledPresetPayload(payload)) return { ...direct, promptTemplate: buildBuiltinPresetPrompt() };
    if (direct) return direct;
    if ('__content__' in payload) return extractPresetImportAiRewriteSettings(payload.__content__);
    if ('content' in payload) return extractPresetImportAiRewriteSettings(payload.content);
    return null;
}

function normalizeImportedRuleList(rules) {
    return (Array.isArray(rules) ? rules : []).map((rule, idx) => {
        const next = normalizeRuleActivationSafety(deepClone(rule || {}), { resetRiskyEnabled: true });
        stripAiConnectionFields(next);
        if (!next.name) next.name = next.targets?.[0] || `未命名规则组 ${idx + 1}`;
        if (next.targets) {
            next.subRules = [{
                targets: next.targets,
                replacements: next.replacements || [],
                mode: 'text',
                enabled: true,
            }];
            delete next.targets;
            delete next.replacements;
        }
        if (!Array.isArray(next.subRules)) next.subRules = [];
        next.subRules = next.subRules.map((sub) => {
            const normalizedSub = deepClone(sub || {});
            if (!normalizedSub.mode) normalizedSub.mode = 'text';
            if (!['program', 'ai'].includes(normalizedSub.rewriteMode)) normalizedSub.rewriteMode = 'program';
            if (normalizedSub.enabled === undefined) normalizedSub.enabled = true;
            if (!Array.isArray(normalizedSub.targets)) normalizedSub.targets = [];
            if (!Array.isArray(normalizedSub.replacements)) normalizedSub.replacements = [];
            normalizedSub.aiPromptTemplate = String(normalizedSub.aiPromptTemplate || '');
            return normalizedSub;
        });
        return next;
    });
}

// Legacy rules can carry API settings even inside subrules. Follow the API profile schema.
const apiFields = new Set(['apiPresets', 'activeApiPreset', 'xmlScopeTag', 'legacyXmlScopes', ...Object.keys(normalizeAiApiPresetEntry({}))]);

function stripAiConnectionFields(value) {
    if (!value || typeof value !== 'object') return value;
    for (const key of Object.keys(value)) {
        if (apiFields.has(key)) delete value[key];
        else stripAiConnectionFields(value[key]);
    }
    return value;
}

function buildPresetExportRules(rules) {
    return stripAiConnectionFields(deepClone(Array.isArray(rules) ? rules : []));
}

function buildPresetExportPayload(settings) {
    return {
        type: 'veridis-rewrite-preset',
        version: 2,
        ...buildPresetEntry(buildPresetExportRules(settings.rules), getCurrentPresetAiRewriteSettings(settings.aiRewrite)),
    };
}

function makeUniquePresetName(baseName) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const base = String(baseName || '').trim() || '导入规则集';
    if (!settings.presets?.[base]) return base;
    let counter = 2;
    while (settings.presets?.[`${base} (${counter})`]) counter++;
    return `${base} (${counter})`;
}

function getImportPresetName() {
    return String($('#blai-import-preset-name').val() || '').trim();
}

function closeImportChoiceModal() {
    presetsRuntimeState.importPresetDraft = null;
    closeModal('#blai-preset-import-choice-modal');
}

function openImportChoiceModal(rules, defaultName, aiRewriteSettings = null) {
    const normalizedRules = normalizeImportedRuleList(rules);
    if (normalizedRules.length === 0) {
        showToast('导入失败：未发现有效规则。');
        return;
    }
    const presetName = makeUniquePresetName(defaultName);
    presetsRuntimeState.importPresetDraft = {
        rules: normalizedRules,
        defaultName: presetName,
        aiRewrite: normalizePresetAiRewriteSettings(aiRewriteSettings),
    };
    $('#blai-import-preset-name').val(presetName);
    const all = normalizedRules.flatMap(group => group.subRules || []);
    const ai = all.filter(rule => rule.rewriteMode === 'ai').length;
    const risk = all.filter(rule => !rule.replacements?.length || rule.replacements.includes('')).length;
    const prompt = presetsRuntimeState.importPresetDraft.aiRewrite ? '含改写提示词' : '沿用当前提示词';
    $('#blai-import-choice-summary').text([
        `${normalizedRules.length} 组 · 程序 ${all.length - ai} 条 · AI ${ai} 条 · ${prompt}`,
        risk && `${risk} 条含删除或空回退候选（含停用项）`,
        normalizedRules.some(group => group.activationWarningEnabled) && '含高风险规则组',
        '临时使用会立即替换当前工作配置，不创建规则集',
    ].filter(Boolean).join('\n'));
    const $modal = $('#blai-preset-import-choice-modal');
    $modal.detach().appendTo(document.body);
    // iOS browsers sometimes need a layout pass after the file picker returns.
    $modal[0]?.getBoundingClientRect();
    openModal($modal, {
        focusSelector: '#blai-import-preset-name',
        onClose: () => closeImportChoiceModal(),
    });
    window.setTimeout(() => $('#blai-import-preset-name').trigger('select'), 50);
}

// Recheck drafts, saved contents and the destination after any asynchronous prompt.
function guardDraft(settings, target = '') {
    const snapshot = () => JSON.stringify([settings.activePreset, settings.rules, settings.aiRewrite?.promptTemplate,
        settings.presets[settings.activePreset], settings.presets[target]]);
    const before = snapshot();
    return () => getAppContext().extension_settings[extensionName] === settings && before === snapshot();
}

function needsProtection(settings) {
    return settings.activePreset ? hasActivePresetUnsavedChanges() : hasTemporaryDraft(settings);
}

async function protectDraft(settings, destination, target = '') {
    const active = settings.activePreset;
    const valid = guardDraft(settings, target);
    const choice = await showRiskConfirmModal(active
        ? `「${active}」有未保存的规则或提示词修改，切换到「${destination}」前如何处理？`
        : `切换到「${destination}」会放弃当前临时规则和提示词。如需保留，请取消后保存为规则集`,
    { cancelLabel: '取消切换', confirmLabel: active ? '保存并切换' : '放弃并切换', discardLabel: active ? '放弃并切换' : '' });
    if (!choice) return false;
    if (!valid()) {
        showToast('规则集或草稿已变化，已取消切换');
        return false;
    }
    if (active && choice === true) {
        settings.presets[active] = buildCurrentPresetEntry(settings.rules);
        getAppContext().saveSettingsDebounced();
        syncPresetSaveStateUI();
    }
    return true;
}

function validateImportPresetName() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const name = getImportPresetName();
    if (!name) {
        showToast('请填写规则集名称。');
        $('#blai-import-preset-name').trigger('focus');
        return '';
    }
    if (settings.presets?.[name]) {
        showToast('规则集名称已存在，请换一个名称。');
        $('#blai-import-preset-name').trigger('focus').trigger('select');
        return '';
    }
    return name;
}

function getImportDraftRules() {
    const draft = presetsRuntimeState.importPresetDraft;
    return Array.isArray(draft?.rules) ? deepClone(draft.rules) : null;
}

function getImportDraftAiRewriteSettings() {
    return normalizePresetAiRewriteSettings(presetsRuntimeState.importPresetDraft?.aiRewrite);
}

function applyImportDraftAiRewriteSettings() {
    const aiRewriteSettings = getImportDraftAiRewriteSettings();
    if (!aiRewriteSettings) return false;
    const { extension_settings } = getAppContext();
    const currentSettings = extension_settings[extensionName];
    applyPresetAiSettings(currentSettings, aiRewriteSettings);
    syncPresetPromptUI(currentSettings);
    return true;
}

function importPresetOnly() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    const name = validateImportPresetName();
    if (!name) return;

    settings.presets[name] = buildImportedPresetEntry(rules, getImportDraftAiRewriteSettings(), settings.aiRewrite);
    markPresetsUiDirty(true);
    saveSettingsDebounced();
    updateToolbarUI();
    closeImportChoiceModal();
    showToast(`已导入规则集：${name}`);
}

async function importPresetAndSwitch() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    const name = validateImportPresetName();
    if (!name) return;
    const draft = presetsRuntimeState.importPresetDraft;
    if (needsProtection(settings) && !await protectDraft(settings, name, name)) return;
    if (draft !== presetsRuntimeState.importPresetDraft || getImportPresetName() !== name || settings.presets[name]) return;

    settings.presets[name] = buildImportedPresetEntry(rules, getImportDraftAiRewriteSettings(), settings.aiRewrite);
    settings.activePreset = name;
    settings.rules = deepClone(rules);
    applyImportDraftAiRewriteSettings();
    markRulesDataDirty({ presetsUi: true });
    saveSettingsDebounced();
    refreshPresetUI();
    closeImportChoiceModal();
    showToast(`已导入并切换：${name}`);
}

async function importPresetAsTemporaryPreview() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    const draft = presetsRuntimeState.importPresetDraft;
    const valid = guardDraft(settings);
    const protect = needsProtection(settings);
    const proceed = protect ? await protectDraft(settings, '导入的临时规则')
        : await showRiskConfirmModal('将立即使用导入内容，替换当前配置，不会创建规则集', { confirmLabel: '临时使用' });
    if (!proceed || draft !== presetsRuntimeState.importPresetDraft || getAppContext().extension_settings[extensionName] !== settings
        || (!protect && !valid())) return;

    settings.rules = rules;
    settings.activePreset = '';
    applyImportDraftAiRewriteSettings();
    markRulesDataDirty();
    saveSettingsDebounced();
    refreshPresetUI();
    closeImportChoiceModal();
}

export function saveCurrentPreset() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    if (!settings.activePreset) return;
    settings.presets[settings.activePreset] = buildCurrentPresetEntry(settings.rules);
    saveSettingsDebounced();
    syncPresetSaveStateUI();
    showToast('规则集已更新');
}

async function restoreBuiltinPreset(backup) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const saved = settings.presets?.[builtinPresetName];
    if (settings.activePreset !== builtinPresetName || !saved) return;
    const snapshot = () => JSON.stringify([settings.builtinRulesVersion, saved, settings.rules, settings.aiRewrite?.promptTemplate]);
    const before = snapshot();
    const dirty = hasActivePresetUnsavedChanges();
    const action = backup
        ? '将已保存的配置另存为备份' + (dirty ? '，另存未保存的草稿' : '')
        : '将覆盖已保存的规则和提示词' + (dirty ? '，并放弃未保存的改动' : '') + '，无法撤销';
    if (!await confirmAction(`${action}。确定应用默认规则 v${builtinRulesVersion}？原有绑定和 API 设置保持不变。`)) return;
    if (getAppContext().extension_settings[extensionName] !== settings || settings.activePreset !== builtinPresetName
        || settings.presets?.[builtinPresetName] !== saved || before !== snapshot()) {
        showToast('规则集或草稿已变化，未应用推荐配置。');
        return;
    }
    if (backup) {
        settings.presets[makeUniquePresetName('默认规则集（备份）')] = buildPresetEntry(saved.rules, saved.aiRewrite);
        if (dirty) settings.presets[makeUniquePresetName('默认规则集（草稿）')] = buildCurrentPresetEntry(settings.rules);
    }
    installBuiltinPreset(settings);
    markPresetsUiDirty(true);
    applyPresetByName(builtinPresetName);
    showToast(backup ? '原配置已另存，已应用推荐配置。' : '已恢复推荐配置。');
}

export function bindPresetEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();

    $(document).off('click', '#blai-builtin-restore').on('click', '#blai-builtin-restore', () => restoreBuiltinPreset(false));
    $(document).off('click', '#blai-builtin-backup-update').on('click', '#blai-builtin-backup-update', () => restoreBuiltinPreset(true));

    bindInlineHelpSlots('blai-home-', [['preset', '规则集保存与绑定'], ['stats', '规则统计']]);
    $(document).off('change', '#blai-preset-select').on('change', '#blai-preset-select', async function() {
        const settings = extension_settings[extensionName];
        const name = $(this).val();
        if (name === settings.activePreset) return;
        $(this).val(settings.activePreset || '');
        if (name && !Object.hasOwn(settings.presets, name)) return;
        if (needsProtection(settings) && !await protectDraft(settings, name || '空白临时规则', name)) return;
        applyPresetByName(name);
    });

    $(document).off('click', '#blai-preset-revert').on('click', '#blai-preset-revert', async () => {
        const settings = extension_settings[extensionName];
        if (!settings.activePreset || !hasActivePresetUnsavedChanges()) return;
        const valid = guardDraft(settings);
        if (await showRiskConfirmModal('放弃当前规则和提示词修改，恢复「' + settings.activePreset + '」上次保存的版本？',
            { confirmLabel: '放弃修改' }) && valid()) applyPresetByName(settings.activePreset);
    });

    $(document).off('click', '#blai-default-toggle').on('click', '#blai-default-toggle', async function() {
        const settings = extension_settings[extensionName];
        const activePreset = String(settings.activePreset || '');
        if (!activePreset) return refreshCharacterBindingUI();
        const previous = settings.defaultPreset;
        if (previous && previous !== activePreset) {
            const confirmed = await showRiskConfirmModal(
                `将全局默认从「${previous}」更换为「${activePreset}」？\n仅在角色和预设都没有绑定时使用。`,
                { confirmLabel: '更换默认' });
            if (!confirmed || getAppContext().extension_settings[extensionName] !== settings
                || settings.activePreset !== activePreset || settings.defaultPreset !== previous) {
                return refreshCharacterBindingUI();
            }
        }
        settings.defaultPreset = previous === activePreset ? '' : activePreset;
        presetsRuntimeState.skippedBinding = null;
        saveSettingsDebounced();
        refreshCharacterBindingUI();
    });

    async function toggleBinding(isCharacter) {
        const settings = extension_settings[extensionName];
        const bindingField = isCharacter ? 'characterBindings' : 'chatCompletionPresetBindings';
        const oppositeField = isCharacter ? 'chatCompletionPresetBindings' : 'characterBindings';
        const getTarget = () => {
            if (isCharacter) return getCurrentCharacterContext();
            const name = getCurrentChatCompletionPresetName();
            return { key: name, name };
        };
        const { key, name } = getTarget();
        const activePreset = settings.activePreset;
        if (!activePreset || !key) return refreshCharacterBindingUI();
        const previous = settings[bindingField]?.[key];
        if (previous === activePreset) {
            delete settings[bindingField][key];
            try {
                await applyCharacterPresetBinding(true);
            } catch (error) {
                logger.warn('取消绑定后应用规则集失败', error);
                refreshCharacterBindingUI();
            }
        } else {
            const oppositeKeys = () => {
                const usage = getPresetBindingUsage(activePreset);
                return isCharacter ? usage.chatCompletionPresetNames : usage.characterKeys;
            };
            const removed = oppositeKeys();
            if (previous || removed.length) {
                const target = (isCharacter ? '角色' : '对话补全预设') + `「${name}」`;
                const action = previous ? `将${target}从「${previous}」改绑到「${activePreset}」`
                    : `将${target}绑定到「${activePreset}」`;
                const warning = removed.length ? `\n将同时解除「${activePreset}」与 ${removed.length} 个${isCharacter ? '对话补全预设' : '角色'}的绑定。` : '';
                const confirmed = await showRiskConfirmModal(`${action}？${warning}\n规则集内容和 API 配置会保留。`,
                    { confirmLabel: removed.length ? '解除并重新绑定' : '更换绑定' });
                const current = getTarget();
                // Confirming a count does not authorize removal of a different set of bindings.
                if (!confirmed || getAppContext().extension_settings[extensionName] !== settings
                    || settings.activePreset !== activePreset || current.key !== key || current.name !== name
                    || settings[bindingField]?.[key] !== previous || JSON.stringify(oppositeKeys()) !== JSON.stringify(removed)) {
                    return refreshCharacterBindingUI();
                }
                if (removed.length) removeBindingEntriesForPreset(settings[oppositeField], activePreset);
            }
            if (!settings[bindingField] || typeof settings[bindingField] !== 'object') settings[bindingField] = {};
            settings[bindingField][key] = activePreset;
            presetsRuntimeState.lastPresetBindingSignature = '';
            presetsRuntimeState.skippedBinding = null;
            refreshCharacterBindingUI();
        }
        saveSettingsDebounced();
    }

    $(document).off('click', '#blai-bind-current-character').on('click', '#blai-bind-current-character', () => toggleBinding(true));
    $(document).off('click', '#blai-bind-current-chat-preset').on('click', '#blai-bind-current-chat-preset', () => toggleBinding(false));

    $(document).off('click', '#blai-preset-rename').on('click', '#blai-preset-rename', function() {
        const settings = extension_settings[extensionName];
        const oldName = settings.activePreset;
        if (!oldName) { showToast('当前为临时规则，请先新建规则集。'); return; }
        const mutationBlocked = getPresetMutationBlockReason(oldName);
        if (mutationBlocked) { showToast(mutationBlocked); return; }
        const newName = prompt('输入新规则集名称：', oldName);
        if (!newName || newName === oldName) return;
        if (settings.presets[newName]) { showToast('规则集名称已存在。'); return; }
        settings.presets[newName] = settings.presets[oldName];
        delete settings.presets[oldName];
        if (settings.defaultPreset === oldName) settings.defaultPreset = newName;
        Object.keys(settings.characterBindings || {}).forEach((key) => {
            if (settings.characterBindings[key] === oldName) settings.characterBindings[key] = newName;
        });
        Object.keys(settings.chatCompletionPresetBindings || {}).forEach((name) => {
            if (settings.chatCompletionPresetBindings[name] === oldName) settings.chatCompletionPresetBindings[name] = newName;
        });
        settings.activePreset = newName;
        markPresetsUiDirty(true);
        saveSettingsDebounced();
        updateToolbarUI();
        showToast(`已重命名为：${newName}`);
    });

    $(document).off('click', '#blai-preset-delete').on('click', '#blai-preset-delete', async function() {
        const settings = extension_settings[extensionName];
        const name = settings.activePreset;
        if (!name) { showToast('当前为临时规则，没有可删除的规则集'); return; }
        const mutationBlocked = getPresetMutationBlockReason(name);
        if (mutationBlocked) { showToast(mutationBlocked); return; }
        const usage = () => JSON.stringify([settings.defaultPreset, settings.characterBindings, settings.chatCompletionPresetBindings]);
        const bindings = usage();
        const valid = guardDraft(settings);
        const { characterKeys, chatCompletionPresetNames } = getPresetBindingUsage(name);
        const count = settings.rules.reduce((sum, group) => sum + (group.subRules?.length || 0), 0);
        const impact = [settings.defaultPreset === name && '全局默认', characterKeys.length && characterKeys.length + ' 个角色绑定',
            chatCompletionPresetNames.length && chatCompletionPresetNames.length + ' 个对话补全预设绑定'].filter(Boolean);
        const message = [`删除规则集「${name}」？当前共 ${settings.rules.length} 组、${count} 条规则`,
            impact.length && '同时解除' + impact.join('、'), '将清空当前规则，未保存的修改也将丢失，无法撤销'].filter(Boolean).join('\n');
        if (await showRiskConfirmModal(message, { confirmLabel: '删除规则集' }) && valid() && bindings === usage()) {
            delete settings.presets[name];
            if (settings.defaultPreset === name) settings.defaultPreset = '';
            Object.keys(settings.characterBindings || {}).forEach((key) => {
                if (settings.characterBindings[key] === name) delete settings.characterBindings[key];
            });
            Object.keys(settings.chatCompletionPresetBindings || {}).forEach((presetName) => {
                if (settings.chatCompletionPresetBindings[presetName] === name) delete settings.chatCompletionPresetBindings[presetName];
            });
            settings.activePreset = '';
            settings.rules = [];
            markRulesDataDirty({ presetsUi: true });
            saveSettingsDebounced();
            refreshPresetUI();
            showToast('删除成功');
        }
    });

    async function createPreset(copy = false) {
        const settings = extension_settings[extensionName];
        const active = settings.activePreset;
        const saveTemporary = copy || (!active && hasTemporaryDraft(settings));
        const name = prompt(saveTemporary ? '将当前规则和提示词另存为新规则集，请输入名称：' : '输入新规则集名称：')?.trim();
        if (!name) return;
        if (settings.presets[name]) { showToast('规则集名称已存在。'); return; }
        if (!copy && active && hasActivePresetUnsavedChanges()) {
            const valid = guardDraft(settings, name);
            const shouldSave = await showRiskConfirmModal(
                `规则集「${active}」有未保存的规则或提示词改动。是否先保存，再新建空规则集「${name}」？`
            );
            if (!shouldSave || !valid() || settings.presets[name]) return;
            settings.presets[active] = buildCurrentPresetEntry(settings.rules);
        }
        settings.presets[name] = buildCurrentPresetEntry(saveTemporary ? settings.rules : []);
        settings.activePreset = name;
        if (saveTemporary) {
            markPresetsUiDirty(true);
        } else {
            settings.rules = [];
            markRulesDataDirty({ presetsUi: true });
        }
        saveSettingsDebounced();
        refreshPresetUI();
        showToast(saveTemporary ? `已另存为规则集：${name}` : `已新建规则集：${name}`);
    }

    $(document).off('click', '#blai-preset-new').on('click', '#blai-preset-new', () => createPreset());
    $(document).off('click', '#blai-preset-copy').on('click', '#blai-preset-copy', () => createPreset(true));

    $(document).off('click', '#blai-preset-save').on('click', '#blai-preset-save', function() {
        const settings = extension_settings[extensionName];
        return settings.activePreset ? saveCurrentPreset() : createPreset();
    });

    $(document).off('click', '#blai-preset-export').on('click', '#blai-preset-export', function() {
        const settings = extension_settings[extensionName];
        const data = JSON.stringify(buildPresetExportPayload(settings), null, 2);
        const blob = new Blob([data], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (settings.activePreset || '临时规则') + '.json';
        a.click();
        URL.revokeObjectURL(url);
    });

    $(document).off('click', '#blai-preset-import').on('click', '#blai-preset-import', function() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.position = 'fixed';
        input.style.left = '-1000px';
        input.style.top = '0';
        input.style.width = '1px';
        input.style.height = '1px';
        input.style.opacity = '0';
        input.style.pointerEvents = 'none';
        document.body.appendChild(input);
        const cleanupInput = () => {
            window.setTimeout(() => {
                if (input.parentNode) input.parentNode.removeChild(input);
            }, 0);
        };
        input.onchange = (e) => {
            const file = e.target.files[0];
            if (!file) {
                cleanupInput();
                return;
            }
            const reader = new FileReader();
            reader.onload = (event) => {
                try {
                    const importedPayload = JSON.parse(event.target.result);
                    const importedRules = normalizeImportedRulesPayload(importedPayload);
                    if (!Array.isArray(importedRules)) throw new Error('格式非数组');
                    const importedAiRewriteSettings = extractPresetImportAiRewriteSettings(importedPayload);

                    const defaultName = file.name.replace(/\.json$/i, '');
                    openImportChoiceModal(importedRules, defaultName, importedAiRewriteSettings);
                } catch (err) {
                    showToast('导入失败：检查文件是否为合法规则数组。');
                } finally {
                    cleanupInput();
                }
            };
            reader.onerror = cleanupInput;
            reader.readAsText(file);
        };
        input.click();
        window.setTimeout(cleanupInput, 120000);
    });

    $(document).off('click', '#blai-import-only').on('click', '#blai-import-only', () => importPresetOnly());
    $(document).off('click', '#blai-import-switch').on('click', '#blai-import-switch', () => importPresetAndSwitch());
    $(document).off('click', '#blai-import-preview').on('click', '#blai-import-preview', () => importPresetAsTemporaryPreview());
    $(document).off('click', '#blai-import-choice-close').on('click', '#blai-import-choice-close', () => closeImportChoiceModal());
    $(document).off('keydown', '#blai-import-preset-name').on('keydown', '#blai-import-preset-name', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            importPresetOnly();
        }
    });
}
