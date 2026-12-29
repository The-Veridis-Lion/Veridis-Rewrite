/**
 * 预设的导出与导入流程：导出载荷构造、导入规则规范化、导入选择弹窗，
 * 以及「只导入 / 导入并切换 / 临时预览」三种落盘方式。
 * 从 events.js 拆出，events.js 负责切换、绑定与工具栏操作。
 */
import { AI_NUMERIC_LIMITS, AI_SAMPLING_KEYS, extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { markRulesDataDirty } from '../rules/state.js';
import { focusOnFinePointer } from '../ui/popover.js';
import { presetsRuntimeState, markPresetsUiDirty } from './state.js';
import { deepClone, buildPresetEntry, buildWorkspacePresetEntry, getPresetAiPromptSettings, normalizeStoredPresetAiRewriteSettings } from './model.js';
import { applyPresetPrompt } from './application.js';
import { normalizeRuleActivationSafety } from '../rules/model.js';
import { updateToolbarUI } from './view.js';
import { renderTags } from '../rules/view.js';
import { showAlertModal, showConfirmModal, showToast } from '../ui/notifications.js';

export function buildCurrentPresetEntry(rules) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    return buildWorkspacePresetEntry(rules, settings.aiRewrite);
}

function extractPresetImportAiRewriteSettings(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const direct = normalizeStoredPresetAiRewriteSettings(payload.aiRewrite);
    if (direct) return direct;
    if ('__content__' in payload) return extractPresetImportAiRewriteSettings(payload.__content__);
    if ('content' in payload) return extractPresetImportAiRewriteSettings(payload.content);
    return null;
}

function normalizeImportedRuleList(rules) {
    return (Array.isArray(rules) ? rules : []).map((rule, idx) => {
        const next = normalizeRuleActivationSafety(deepClone(rule || {}), { resetRiskyEnabled: true });
        stripAiConnectionFields(next);
        if (!next.name) next.name = next.targets?.[0] || `未命名规则分组 ${idx + 1}`;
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

const independentApiFields = [
    ...AI_SAMPLING_KEYS, ...Object.keys(AI_NUMERIC_LIMITS),
    'provider', 'providerThinking', 'manualModels', 'apiPresets', 'activeApiPreset', 'independentApiPreset',
    'streamingEnabled', 'additionalParameters', 'excludedParameters', 'customIncludeHeaders',
    'customIncludeBody', 'customExcludeBody', 'custom_include_body', 'custom_exclude_body', 'custom_include_headers',
];

function stripAiConnectionFields(value, independent = false) {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        value.forEach(entry => stripAiConnectionFields(entry, independent));
        return value;
    }
    delete value.baseUrl;
    delete value.apiKey;
    delete value.model;
    delete value.modelOptions;
    if (independent) {
        for (const key of independentApiFields) delete value[key];
    }
    Object.values(value).forEach(entry => stripAiConnectionFields(entry, independent));
    return value;
}

export function buildPresetExportPayload(settings) {
    const aiRewrite = settings.aiRewrite;
    const rules = stripAiConnectionFields(deepClone(Array.isArray(settings.rules) ? settings.rules : []),
        aiRewrite?.independentApiPreset === true);
    return {
        type: 'veridis-rewrite-preset',
        version: 2,
        ...buildWorkspacePresetEntry(rules, aiRewrite),
    };
}

function makeUniquePresetName(baseName) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const base = String(baseName || '').trim() || '导入预设';
    const presets = settings.presets || {};
    if (!Object.hasOwn(presets, base)) return base;
    let counter = 2;
    while (Object.hasOwn(presets, `${base} (${counter})`)) counter++;
    return `${base} (${counter})`;
}

let importingRecommendedPreset = false;

export async function importRecommendedPreset() {
    if (importingRecommendedPreset) return;
    importingRecommendedPreset = true;
    const app = getAppContext();
    const settings = app.extension_settings[extensionName];
    try {
        const confirmed = await showConfirmModal(
            '导入 23 组推荐规则到独立预设？导入后可从预设列表手动切换，再使用程序替换和 AI 改写。AI 改写沿用已配置的 API 连接。',
            { okText: '导入' }
        );
        if (!confirmed) return;

        let rules;
        try {
            const response = await fetch(new URL('../../vendor/veridis-recommended-rules.json', import.meta.url));
            if (!response.ok) throw new Error('推荐规则文件不可用');
            const payload = await response.json();
            if (payload?.type !== 'veridis-rewrite-preset' || payload.version !== 2 || !Array.isArray(payload.rules) || !payload.rules.length) {
                throw new Error('推荐规则格式不正确');
            }
            rules = payload.rules.map(rule => normalizeRuleActivationSafety(rule, { resetRiskyEnabled: true }));
        } catch {
            await showAlertModal('读取推荐规则失败，请重试。');
            return;
        }
        if (app.extension_settings[extensionName] !== settings) return;

        const name = makeUniquePresetName('推荐规则');
        // 深度清理可直接选用尚未切换的推荐预设。仅附带内置提示词。
        settings.presets[name] = { rules, aiRewrite: getPresetAiPromptSettings() };
        markPresetsUiDirty(true);
        app.saveSettingsDebounced();
        updateToolbarUI();
        showToast(`已导入预设：${name}`, undefined, 'success');
    } finally {
        importingRecommendedPreset = false;
    }
}

function getImportPresetName() {
    return String($('#blai-import-preset-name').val() || '').trim();
}

export function closeImportChoiceModal() {
    presetsRuntimeState.importPresetDraft = null;
    $('#blai-preset-import-choice-modal')
        .removeClass('blai-is-open')
        .attr('aria-hidden', 'true')
        .hide();
}

async function openImportChoiceModal(rules, defaultName, aiRewriteSettings = null) {
    const normalizedRules = normalizeImportedRuleList(rules);
    if (normalizedRules.length === 0) {
        await showAlertModal('导入失败：未发现有效规则。');
        return;
    }
    const presetName = makeUniquePresetName(defaultName);
    presetsRuntimeState.importPresetDraft = {
        rules: normalizedRules,
        defaultName: presetName,
        aiRewrite: normalizeStoredPresetAiRewriteSettings(aiRewriteSettings),
    };
    $('#blai-import-preset-name').val(presetName);
    const aiSummary = presetsRuntimeState.importPresetDraft.aiRewrite ? '，包含 AI 提示词设置' : '';
    $('#blai-import-choice-summary').text(`已读取 ${normalizedRules.length} 个规则分组${aiSummary}。只导入不会修改当前规则；切换使用和临时预览会替换当前规则并重新净化。`);
    const $modal = $('#blai-preset-import-choice-modal');
    $modal.detach().appendTo(document.body);
    $modal
        .attr('aria-hidden', 'false')
        .addClass('blai-is-open')
        .css('display', 'flex');
    // iOS 浏览器有时需要在文件选择器返回后做一次布局。
    $modal[0]?.getBoundingClientRect();
    window.setTimeout(() => {
        focusOnFinePointer($('#blai-import-preset-name'));
        if (!window.matchMedia?.('(max-width: 600px), (pointer: coarse)').matches) {
            $('#blai-import-preset-name').trigger('select');
        }
    }, 50);
}

// 改动已由 markRulesDataDirty 的钩子实时写回预设快照，导入前无需「未保存」确认。
async function confirmBeforeImportChoiceIfUnsaved() {
    return true;
}

async function validateImportPresetName() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const name = getImportPresetName();
    if (!name) {
        await showAlertModal('请填写预设名称。');
        $('#blai-import-preset-name').trigger('focus');
        return '';
    }
    if (settings.presets?.[name]) {
        await showAlertModal('预设名称已存在，请换一个名称。');
        $('#blai-import-preset-name').trigger('focus').trigger('select');
        return '';
    }
    return name;
}

// 改动已实时写回预设快照，导入并切换/预览前无需「未保存」确认。
async function confirmUnsavedBeforeReplacingCurrentRules(_actionLabel) {
    return true;
}

function getImportDraftRules() {
    const draft = presetsRuntimeState.importPresetDraft;
    return Array.isArray(draft?.rules) ? deepClone(draft.rules) : null;
}

function getImportDraftAiRewriteSettings() {
    return normalizeStoredPresetAiRewriteSettings(presetsRuntimeState.importPresetDraft?.aiRewrite);
}

export async function importPresetOnly() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    const name = await validateImportPresetName();
    if (!name) return;

    settings.presets[name] = buildPresetEntry(rules, getImportDraftAiRewriteSettings());
    markPresetsUiDirty(true);
    saveSettingsDebounced();
    updateToolbarUI();
    closeImportChoiceModal();
    showToast(`已导入预设：${name}`, undefined, 'success');
}

export async function importPresetAndSwitch() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    const name = await validateImportPresetName();
    if (!name) return;
    if (!await confirmUnsavedBeforeReplacingCurrentRules('并切换使用导入预设')) return;

    settings.presets[name] = buildPresetEntry(rules, getImportDraftAiRewriteSettings());
    settings.activePreset = name;
    settings.rules = deepClone(rules);
    applyPresetPrompt(settings, settings.presets[name], { syncUI: true });
    markRulesDataDirty({ presetsUi: true });
    saveSettingsDebounced();
    updateToolbarUI();
    renderTags();
    closeImportChoiceModal();
    showToast(`已导入并切换：${name}`, undefined, 'success');
}

export async function importPresetAsTemporaryPreview() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = getImportDraftRules();
    if (!rules) return;
    if (!await showConfirmModal('仅临时预览会立刻替换当前规则，但不会保存为预设。\n确定继续吗？', { okText: '继续' })) return;
    if (!await confirmUnsavedBeforeReplacingCurrentRules('并进入临时预览')) return;

    settings.rules = rules;
    settings.activePreset = '';
    applyPresetPrompt(settings, presetsRuntimeState.importPresetDraft, { syncUI: true });
    markRulesDataDirty();
    saveSettingsDebounced();
    updateToolbarUI();
    renderTags();
    closeImportChoiceModal();
}

export async function preparePresetImportChoice(importedPayload, importedRules, defaultName) {
    const importedAiRewriteSettings = extractPresetImportAiRewriteSettings(importedPayload);
    if (!await confirmBeforeImportChoiceIfUnsaved()) return false;
    await openImportChoiceModal(importedRules, defaultName, importedAiRewriteSettings);
    return true;
}
