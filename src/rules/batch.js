/** Owns group selection, ordering, activation and transfer between rulesets. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { markRulesDataDirty, rulesUiState } from './state.js';
import { buildRuleActivationConfirmMessage, isRuleActivationWarningEnabled } from './model.js';
import { buildPresetEntry, getCurrentPresetAiRewriteSettings, getPresetAiRewriteSettings, getPresetRules } from '../presets/model.js';
import { confirmAction, showRiskConfirmModal, showToast } from '../ui/notifications.js';
import { safeHtml } from '../ui/html.js';
import { closeModal, openModal } from '../ui/modal.js';
import { applyRuleEnabledStateToDom, renderTags, syncBatchSelectionUI } from './view.js';

function batchCheckboxes() {
    return document.querySelectorAll('#blai-home-rule-grid .batch-item-checkbox');
}

function selectedRuleIndexes(rules) {
    return [...batchCheckboxes()]
        .filter(box => box.checked)
        .map(box => Number(box.dataset.index))
        .filter(index => Number.isInteger(index) && index >= 0 && index < rules.length)
        .sort((a, b) => a - b);
}

function renderGroupChanges() {
    const panel = document.querySelector('#blai-purifier-popup .page-panel.active');
    const previousScrollTop = panel?.scrollTop;
    renderTags();
    if (panel?.isConnected) panel.scrollTop = previousScrollTop;
}

function removeGroups(rules, indexes) {
    const selected = new Set(indexes);
    const remaining = rules.filter((_, index) => !selected.has(index));
    rules.splice(0, rules.length, ...remaining);
}

function unchanged(settings, target = '') {
    const rules = settings.rules;
    const snapshot = () => JSON.stringify([settings.activePreset, rules, settings.aiRewrite?.promptTemplate, settings.presets?.[target]]);
    const before = snapshot();
    return () => settings === getAppContext().extension_settings[extensionName] && rules === settings.rules && before === snapshot();
}

let transferValid;
function openTransferModal(indexes) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const presets = settings?.presets || {};
    const currentPreset = settings?.activePreset || "";
    const targetNames = Object.keys(presets).filter(name => name !== currentPreset);
    if (targetNames.length === 0) {
        showToast('没有可用的目标规则集。请先创建至少一个其他规则集。');
        return;
    }

    transferValid = unchanged(settings);
    $('#blai-transfer-title').text('复制或移动 ' + indexes.length + ' 个规则组');
    $('#blai-transfer-source').text('来源 · ' + (currentPreset || '临时规则'));
    rulesUiState.currentTransferRuleIndexes = indexes;
    const $select = $('#blai-transfer-target');
    $select.html(targetNames.map((name) => `<option value="${safeHtml(name)}">${safeHtml(name)}</option>`).join(''));
    openModal('#blai-rule-transfer-modal', {
        focusSelector: '#blai-transfer-target',
        onClose: () => closeTransferModal(),
    });
}

function closeTransferModal() {
    transferValid = null;
    rulesUiState.currentTransferRuleIndexes = [];
    closeModal('#blai-rule-transfer-modal');
}

async function runRuleTransfer(isMove) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const targetPreset = String($('#blai-transfer-target').val() || '');
    const sourcePreset = String(settings.activePreset || '');
    const transferIndexes = rulesUiState.currentTransferRuleIndexes;
    if (!transferIndexes.length) return;
    if (!targetPreset) {
        showToast('请选择目标规则集。');
        return;
    }
    if (targetPreset === sourcePreset) {
        closeTransferModal();
        return;
    }

    const sourceRules = settings.rules || [];
    const movingRules = transferIndexes.map(index => sourceRules[index]).filter(Boolean);
    if (!movingRules.length) {
        closeTransferModal();
        return;
    }

    if (!transferValid?.() || !Object.hasOwn(settings.presets, targetPreset)) {
        closeTransferModal();
        return showToast('当前规则已变化，请重新选择');
    }
    const targetEntry = settings.presets[targetPreset];
    const valid = unchanged(settings, targetPreset);
    const action = isMove ? '移动' : '复制';
    const notice = !isMove ? '来源规则保持不变' : sourcePreset
        ? '将从当前配置移除这些组，来源规则集仍需手动更新' : '将从当前临时规则移除这些组';
    const message = `从「${sourcePreset || '临时规则'}」${action} ${movingRules.length} 个规则组到「${targetPreset}」？\n目标规则集将立即更新。${notice}`;
    if (!await showRiskConfirmModal(message, { confirmLabel: action })) return;
    if (!valid() || rulesUiState.currentTransferRuleIndexes !== transferIndexes || $('#blai-transfer-target').val() !== targetPreset) {
        return showToast('规则或目标已变化，请重新选择');
    }
    settings.presets[targetPreset] = buildPresetEntry(
        [...getPresetRules(targetEntry), ...movingRules],
        getPresetAiRewriteSettings(targetEntry) || getCurrentPresetAiRewriteSettings(settings.aiRewrite)
    );
    if (isMove) {
        removeGroups(sourceRules, transferIndexes);
        markRulesDataDirty();
    }

    closeTransferModal();
    saveSettingsDebounced();
    if (isMove) renderTags();
    showToast('已' + action + '到「' + targetPreset + '」' + (isMove && sourcePreset ? '，请更新来源规则集' : ''));
}

export function bindRuleBatchEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();

    const syncSelection = () => syncBatchSelectionUI(selectedRuleIndexes(extension_settings[extensionName].rules || []).length);
    $(document).off('change', '.batch-item-checkbox').on('change', '.batch-item-checkbox', syncSelection);

    $(document).off('click', '#blai-rule-sort-toggle').on('click', '#blai-rule-sort-toggle', async function(e) {
        e.preventDefault();
        const settings = extension_settings[extensionName];
        const valid = unchanged(settings);
        const rules = settings.rules || [];
        if (rules.length < 2 || !await showRiskConfirmModal('反转所有规则组的实际顺序？这可能改变相互影响的规则的处理结果',
            { confirmLabel: '反转规则顺序' }) || !valid()) return;
        $('#blai-rule-display-sort').val('');
        const checked = new Set(selectedRuleIndexes(rules).map(index => rules[index]));
        rules.reverse();
        markRulesDataDirty();
        saveSettingsDebounced();
        renderGroupChanges();
        for (const box of batchCheckboxes()) box.checked = checked.has(rules[box.dataset.index]);
        syncSelection();
    });

    $(document).off('click', '#blai-batch-toggle').on('click', '#blai-batch-toggle', function() {
        const $popup = $('#blai-purifier-popup');
        const isBatchMode = !$popup.hasClass('blai-is-batch-mode');
        $popup.toggleClass('blai-is-batch-mode', isBatchMode);
        $(this)
            .toggleClass('blai-active', isBatchMode)
            .attr('aria-expanded', String(isBatchMode));
        $('#blai-batch-toggle span').text(isBatchMode ? '退出批量管理' : '批量管理');
        if (!isBatchMode) {
            for (const box of batchCheckboxes()) box.checked = false;
            syncBatchSelectionUI(0);
        }
    });

    $(document).off('click', '#blai-btn-select-all').on('click', '#blai-btn-select-all', () => {
        const boxes = batchCheckboxes();
        for (const box of boxes) box.checked = true;
        syncBatchSelectionUI(boxes.length);
    });

    $(document).off('click', '#blai-btn-select-invert').on('click', '#blai-btn-select-invert', () => {
        for (const box of batchCheckboxes()) box.checked = !box.checked;
        syncSelection();
    });

    $(document).off('click', '#blai-btn-batch-transfer').on('click', '#blai-btn-batch-transfer', () => {
        const selectedIndexes = selectedRuleIndexes(extension_settings[extensionName].rules || []);
        if (selectedIndexes.length > 0) openTransferModal(selectedIndexes);
    });

    $(document).off('click', '#blai-btn-batch-delete').on('click', '#blai-btn-batch-delete', async () => {
        const rules = extension_settings[extensionName].rules || [];
        const selectedIndexes = selectedRuleIndexes(rules);
        const valid = unchanged(extension_settings[extensionName]);
        if (!selectedIndexes.length || !await confirmAction(`删除选中的 ${selectedIndexes.length} 个规则组及组内所有规则？`) || !valid()) return;
        removeGroups(rules, selectedIndexes);
        markRulesDataDirty();
        saveSettingsDebounced();
        renderGroupChanges();
    });

    async function setGroups(targetIndexes, targetEnabled) {
        const settings = extension_settings[extensionName];
        const rules = settings.rules;
        if (!targetIndexes.length) return false;
        if (targetEnabled) {
            const valid = unchanged(settings);
            const riskyRules = targetIndexes
                .map((ruleIndex) => rules[ruleIndex])
                .filter(isRuleActivationWarningEnabled);
            if (riskyRules.length && (!await showRiskConfirmModal(buildRuleActivationConfirmMessage(riskyRules)) || !valid())) return false;
        }
        targetIndexes.forEach((ruleIndex) => { rules[ruleIndex].enabled = targetEnabled; });
        markRulesDataDirty();
        saveSettingsDebounced();
        applyRuleEnabledStateToDom(targetIndexes, targetEnabled);
        return true;
    }

    for (const key of ['enable', 'disable']) {
        const selector = '#blai-btn-batch-' + key;
        $(document).off('click', selector).on('click', selector, () =>
            setGroups(selectedRuleIndexes(extension_settings[extensionName].rules), key === 'enable'));
    }

    $(document).off('change', '.blai-rule-toggle').on('change', '.blai-rule-toggle', async function() {
        const index = Number($(this).data('index'));
        const group = extension_settings[extensionName].rules[index];
        if (!group) return;
        if (!await setGroups([index], $(this).prop('checked'))) $(this).prop('checked', group.enabled !== false);
    });

    $(document).off('click', '.blai-rule-quick').on('click', '.blai-rule-quick', async function() {
        const settings = extension_settings[extensionName];
        const index = Number($(this).data('index'));
        const subIndex = Number($(this).data('sub-index'));
        const group = settings.rules[index];
        const rule = group?.subRules?.[subIndex];
        if (!rule) return;
        const valid = unchanged(settings);
        if (rule.enabled === false && group.enabled !== false && isRuleActivationWarningEnabled(group)
            && (!await showRiskConfirmModal(buildRuleActivationConfirmMessage(group)) || !valid())) return;
        rule.enabled = rule.enabled === false;
        markRulesDataDirty();
        saveSettingsDebounced();
        applyRuleEnabledStateToDom(index, group.enabled !== false);
        document.querySelector('#blai-rule-preview-' + index + ' .blai-rule-quick[data-sub-index="' + subIndex + '"]')?.focus({ preventScroll: true });
        if (group.enabled === false) showToast('已更新组内开关，整组仍处于停用状态');
    });

    $(document).off('click', '#blai-transfer-cancel').on('click', '#blai-transfer-cancel', () => closeTransferModal());
    $(document).off('click', '#blai-transfer-copy').on('click', '#blai-transfer-copy', () => runRuleTransfer(false));
    $(document).off('click', '#blai-transfer-move').on('click', '#blai-transfer-move', () => runRuleTransfer(true));
}
