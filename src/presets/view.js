/**
 * Owns Preset toolbar, binding, and rule prompt projection.
 * This module does not own Preset selection, binding cleanup, or settings persistence.
 */
import { defaultAiRewriteSettings, extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { presetsRuntimeState, markPresetsUiDirty } from './state.js';
import { getCurrentCharacterContext, getCurrentChatCompletionPresetName } from '../host/context.js';
import { getPresetBindingInspection, getPresetBindingResolution, getPresetBindingUsage } from './bindings.js';
import { buildBuiltinPresetPrompt, builtinRulesVersion, isBuiltinPreset } from './builtin.js';
import { builtinDefaultRules } from './builtinRules.js';
import { describeRuleChanges, hasPresetAiRewriteChanges, hasPresetRuleChanges } from './model.js';
import { safeHtml } from '../ui/html.js';

export function syncPresetPromptUI(settings) {
    const prompt = settings.aiRewrite?.promptTemplate || defaultAiRewriteSettings.promptTemplate;
    for (const selector of ['#blai-ai-prompt', '#blai-ai-prompt-expanded']) {
        const field = $(selector);
        if (!field.is(':focus')) field.val(prompt);
    }
}

function formatBindingList(names = []) {
    if (!names.length) return '';
    const shown = names.slice(0, 2).join('、');
    return names.length > 2 ? `${shown} 等 ${names.length} 个` : shown;
}

function syncBindingButton($button, active, disabled, title) {
    $button.prop('disabled', disabled)
        .attr('aria-pressed', String(active))
        .attr('title', title);
}

export function refreshCharacterBindingUI() {
    const $defaultBtn = $('#blai-default-toggle');
    if (!$defaultBtn.length) return;
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const context = getCurrentCharacterContext();
    const activePreset = String(settings.activePreset || '');
    const chatCompletionPresetName = getCurrentChatCompletionPresetName();
    const bindingResolution = getPresetBindingResolution(context.key, { chatCompletionPresetName });
    const currentBound = bindingResolution.characterPreset;
    const currentChatBound = bindingResolution.chatCompletionPreset;
    const bindingInspection = getPresetBindingInspection();
    const activeUsage = getPresetBindingUsage(activePreset);

    const isDefaultActive = !!(activePreset && settings.defaultPreset === activePreset);
    $('#blai-preset-origin').text([isBuiltinPreset(activePreset) && '内置', isDefaultActive && '全局默认',
        activePreset && currentBound === activePreset && '当前角色绑定',
        activePreset && currentChatBound === activePreset && '对话补全预设绑定'].filter(Boolean).join(' · '));
    syncBindingButton($defaultBtn, isDefaultActive, !activePreset,
        activePreset ? (isDefaultActive ? `已设为全局默认：${activePreset}（点击取消）` : `将当前规则集设为全局默认：${activePreset}`) : '请先选择一个规则集');

    const isCharacterBound = !!(context.key && activePreset && currentBound === activePreset);
    const isChatPresetBound = !!(chatCompletionPresetName && activePreset && currentChatBound === activePreset);
    const roleBindingWillSwitchFromChatPreset = !!(activePreset && activeUsage.hasChatCompletionPresetBindings && !isCharacterBound);
    const chatPresetBindingWillSwitchFromRole = !!(activePreset && activeUsage.hasCharacterBindings && !isChatPresetBound);
    const skipped = presetsRuntimeState.skippedBinding;
    const kept = skipped && skipped.activePreset === activePreset && skipped.presetName === bindingResolution.presetName
        && skipped.characterKey === context.key && skipped.chatCompletionPresetName === chatCompletionPresetName;
    const sources = { character: '角色绑定', chatCompletionPreset: '预设绑定', default: '全局默认' };
    let source = activePreset === bindingResolution.presetName ? sources[bindingResolution.source] : '手动选择';
    if (kept) source = '已保留当前内容，本次未自动切换';
    if (!activePreset) source = (kept ? '本次未自动切换。' : '') + '请先在「规则配置」页另存为规则集';
    $('#blai-tools-active-preset').text(activePreset || '临时规则');
    $('#blai-tools-binding-source').text(source);
    $('#blai-tools-global-preset').text(settings.defaultPreset || '未设置');
    $('#blai-tools-default-action').text(isDefaultActive ? '取消默认' : '设为默认');

    function showBinding(target, name, bound, isActive, emptyText, entries) {
        const status = bound ? `已绑定「${bound}」` : '未绑定';
        $(`#blai-tools-${target}-context`).text(name || emptyText);
        $(`#blai-tools-${target}-status`).text(name ? status : '');
        $(`#blai-tools-${target}-action`).text(isActive ? '解除绑定' : bound ? '更换绑定' : '绑定');
        $(`#blai-tools-${target}-count`).text(String(entries.length));
        const panel = $(`#blai-tools-${target}-detail`).prop('hidden', !entries.length);
        if (!entries.length) panel.prop('open', false);
    }
    showBinding('character', context.key && context.name, currentBound, isCharacterBound, '请先打开角色聊天', bindingInspection.characterBindings);
    showBinding('chat', chatCompletionPresetName, currentChatBound, isChatPresetBound, '未检测到酒馆对话补全预设', bindingInspection.chatCompletionPresetBindings);

    const renderInspectionRows = (selector, entries) => {
        const $list = $(selector).empty();
        entries.forEach(({ name, presetName }) => {
            const $row = $('<div>', { class: 'blai-tools-binding-detail-row' });
            $('<span>', { text: name }).appendTo($row);
            $('<strong>', { text: presetName }).appendTo($row);
            $row.appendTo($list);
        });
    };
    renderInspectionRows('#blai-tools-character-detail-list', bindingInspection.characterBindings);
    renderInspectionRows('#blai-tools-chat-detail-list', bindingInspection.chatCompletionPresetBindings);

    syncBindingButton($('#blai-bind-current-character'), isCharacterBound, !activePreset || !context.key, !activePreset
        ? '请先选择规则集'
        : !context.key
            ? '未检测到角色'
            : roleBindingWillSwitchFromChatPreset
                ? `切换为角色绑定，会移除：${formatBindingList(activeUsage.chatCompletionPresetNames)}`
                : currentBound && currentBound !== activePreset
                    ? `将当前角色的规则集从「${currentBound}」更换为「${activePreset}」`
                    : isCharacterBound ? `取消当前角色绑定：${activePreset}` : `使用规则集：${activePreset}`);

    syncBindingButton($('#blai-bind-current-chat-preset'), isChatPresetBound, !activePreset || !chatCompletionPresetName, !activePreset
        ? '请先选择规则集'
        : !chatCompletionPresetName
            ? '未检测到酒馆对话补全预设'
            : chatPresetBindingWillSwitchFromRole
                ? `切换为对话补全预设绑定，会移除角色绑定：${activeUsage.characterKeys.length} 个`
                : currentChatBound && currentChatBound !== activePreset
                    ? `将当前预设的规则集从「${currentChatBound}」更换为「${activePreset}」`
                    : isChatPresetBound ? `取消对话补全预设绑定：${activePreset}` : `跟随对话预设：${chatCompletionPresetName}`);
}

function syncBuiltinUpdateUI(settings, hasUnsavedChanges) {
    const panel = $('#blai-builtin-update');
    if (!panel.length) return;
    const active = isBuiltinPreset(settings.activePreset);
    panel.prop('hidden', !active);
    if (!active) {
        panel.prop('open', false);
        return;
    }
    const recommended = !hasUnsavedChanges && presetsRuntimeState.ruleComparison.factoryRules
        && settings.aiRewrite?.promptTemplate === buildBuiltinPresetPrompt();
    const label = recommended ? '正在使用内置推荐规则'
        : settings.builtinRulesVersion === builtinRulesVersion ? '已修改内置推荐规则' : '有新版推荐规则可用';
    $('#blai-builtin-summary').text(`${label} v${builtinRulesVersion}`);
    $('#blai-builtin-actions').prop('hidden', recommended);
}

export function syncPresetSaveStateUI({ aiOnly = false } = {}) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const { activePreset, rules, aiRewrite } = settings;
    const saved = settings.presets?.[activePreset];
    // Only AI input may reuse this result. Switch and discard decisions always compare live data.
    const previous = presetsRuntimeState.ruleComparison;
    if (!aiOnly || !previous || previous.rules !== rules || previous.saved !== saved) {
        presetsRuntimeState.ruleComparison = {
            rules, saved, changed: !!activePreset && hasPresetRuleChanges(rules, saved),
            factoryRules: isBuiltinPreset(activePreset) && !hasPresetRuleChanges(rules, { rules: builtinDefaultRules }),
        };
    }
    const comparison = presetsRuntimeState.ruleComparison;
    const changes = comparison.changed ? [...(comparison.fields ??= describeRuleChanges(rules, saved))] : [];
    if (activePreset && hasPresetAiRewriteChanges(aiRewrite, saved)) changes.push('AI 改写提示词');
    const hasUnsavedChanges = changes.length > 0;
    const $summary = $('#blai-rule-changes');
    if ($summary.length) {
        $summary.prop('hidden', !hasUnsavedChanges);
        $('#blai-rule-changed-fields').text(changes.join('、'));
        $('#blai-preset-revert').prop('hidden', !hasUnsavedChanges);
        $('#blai-preset-copy').prop('hidden', !activePreset);
        const prompt = aiRewrite?.promptTemplate || defaultAiRewriteSettings.promptTemplate;
        const standard = prompt === defaultAiRewriteSettings.promptTemplate || prompt === buildBuiltinPresetPrompt();
        $('#blai-home-prompt-state').text(standard ? '使用内置提示词' : '已自定义');
    }
    syncBuiltinUpdateUI(settings, hasUnsavedChanges);
    const state = !activePreset ? 'temporary' : hasUnsavedChanges ? 'dirty' : 'saved';
    const actionLabel = !activePreset ? '另存为规则集' : hasUnsavedChanges ? '更新规则集（有未保存改动）' : '更新规则集';
    $('#blai-preset-save-state')
        .attr('data-state', state)
        .text({ temporary: '未关联规则集', dirty: '规则集有修改', saved: '与规则集一致' }[state]);
    $('#blai-preset-save').text(activePreset ? '更新规则集' : '保存为规则集')
        .attr('title', hasUnsavedChanges
            ? '当前规则集有未保存的规则或提示词改动；点击保存'
            : actionLabel)
        .attr('aria-label', actionLabel);
}

export function updateToolbarUI() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const $select = $('#blai-preset-select');
    if (!$select.length) return;

    if (presetsRuntimeState.presetsUiDirty || !$select.children().length) {
        const presetNames = settings.presets ? Object.keys(settings.presets) : [];
        const optionsHtml = ['<option value="">-- 临时规则（未保存为规则集） --</option>']
            .concat(presetNames.map((name) => `<option value="${safeHtml(name)}">${safeHtml(name)}</option>`))
            .join('');
        $select.html(optionsHtml);
        markPresetsUiDirty(false);
    }
    $select.val(settings.activePreset || '');

    const builtinActive = isBuiltinPreset(settings.activePreset);
    const builtinActionTitle = builtinActive ? '内置规则集不能删除或重命名' : '';
    $('#blai-preset-delete, #blai-preset-rename')
        .prop('disabled', builtinActive || !settings.activePreset)
        .attr('aria-disabled', String(builtinActive || !settings.activePreset));
    $('#blai-preset-delete').attr('title', builtinActionTitle || '删除规则集');
    $('#blai-preset-rename').attr('title', builtinActionTitle || '重命名规则集');

    refreshCharacterBindingUI();
}
