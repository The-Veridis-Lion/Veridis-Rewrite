/** 规则事件：batch。实现从原 events.js 拆出，对外仍从 events.js 的 bindRuleEvents 进入。 */
import { getSelectedIndexesFromState, syncBatchSelectionStateFromDom, deleteSingleRule, deleteSelectedRules, renderTagsPreserveBatchSelection } from './shared.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { markRulesDataDirty, rulesUiState } from '.././state.js';
import { buildRuleActivationConfirmMessage, isRuleActivationWarningEnabled } from '../model.js';
import { showConfirmModal, showRiskConfirmModal } from '../../ui/notifications.js';
import { openTransferModal } from '.././view.js';
import { updateBatchSelectionControls } from '../view/modal.js';

export function bindRuleBatchEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();



    $(document).off('click', '#blai-batch-toggle').on('click', '#blai-batch-toggle', function() {
        const $popup = $('#blai-purifier-popup');
        const isBatchMode = !$popup.hasClass('blai-is-batch-mode');
        $popup.toggleClass('blai-is-batch-mode', isBatchMode);
        $(this)
            .toggleClass('blai-active', isBatchMode)
            .attr('aria-expanded', String(isBatchMode));
        if (!isBatchMode) {
            $('.batch-item-checkbox').prop('checked', false);
            syncBatchSelectionStateFromDom(extension_settings[extensionName].rules || []);
        }
    });

    $(document).off('click', '#blai-btn-select-all').on('click', '#blai-btn-select-all', () => {
        $('.batch-item-checkbox').prop('checked', true);
        syncBatchSelectionStateFromDom(extension_settings[extensionName].rules || []);
    });

    $(document).off('click', '#blai-btn-select-invert').on('click', '#blai-btn-select-invert', () => {
        $('.batch-item-checkbox').each(function() { $(this).prop('checked', !$(this).prop('checked')); });
        syncBatchSelectionStateFromDom(extension_settings[extensionName].rules || []);
    });

    const enabledActions = '#blai-btn-batch-enable, #blai-btn-batch-disable';
    $(document).off('click', enabledActions).on('click', enabledActions, async function() {
        if (!$('#blai-purifier-popup').hasClass('blai-is-batch-mode')) return;
        const settings = extension_settings[extensionName];
        const rules = settings.rules || [];
        const activePreset = settings.activePreset;
        const enabled = this.id === 'blai-btn-batch-enable';
        const indexes = getSelectedIndexesFromState(rules).filter(index => (rules[index].enabled !== false) !== enabled);
        if (!indexes.length) return;

        const groups = indexes.map(index => rules[index]);
        const riskyRules = enabled ? groups.filter(isRuleActivationWarningEnabled) : [];
        if (riskyRules.length) {
            const selection = rulesUiState.batchSelectedRuleIds;
            if (!await showRiskConfirmModal(buildRuleActivationConfirmMessage(riskyRules))) return;
            if (!$('#blai-purifier-popup').hasClass('blai-is-batch-mode')
                || selection !== rulesUiState.batchSelectedRuleIds
                || settings !== extension_settings[extensionName] || rules !== settings.rules || activePreset !== settings.activePreset
                || groups.some((group, index) => group !== rules[indexes[index]])) return;
        }

        // 这里只改变开关，保留卡片、滚动位置和复选框，避免重建整个长列表。
        const cards = document.querySelectorAll('#blai-home-rule-grid .blai-home-card');
        for (const index of indexes) {
            const card = cards[index];
            rules[index].enabled = enabled;
            card.classList.toggle('blai-is-disabled', !enabled);
            card.querySelector('.blai-rule-toggle').checked = enabled;
            card.querySelector('.blai-home-enabled-control').title = enabled ? '停用此规则分组' : '启用此规则分组';
        }
        // 绑定预设由 markRulesDataDirty 的入口钩子同步写回并安排保存。
        markRulesDataDirty({ rulesUi: false });
        if (!activePreset) saveSettingsDebounced();
    });

    $(document).off('click', '#blai-btn-batch-copy').on('click', '#blai-btn-batch-copy', () => {
        const selectedIndexes = getSelectedIndexesFromState(extension_settings[extensionName].rules || []);
        if (selectedIndexes.length > 0) openTransferModal(selectedIndexes, 'copy');
    });

    $(document).off('click', '#blai-btn-batch-move').on('click', '#blai-btn-batch-move', () => {
        const selectedIndexes = getSelectedIndexesFromState(extension_settings[extensionName].rules || []);
        if (selectedIndexes.length > 0) openTransferModal(selectedIndexes, 'move');
    });

    $(document).off('click', '#blai-btn-batch-delete').on('click', '#blai-btn-batch-delete', async () => {
        const rules = extension_settings[extensionName].rules || [];
        const selectedIndexes = getSelectedIndexesFromState(rules);
        if (selectedIndexes.length <= 0 || !await showConfirmModal(`确定要删除选中的 ${selectedIndexes.length} 个规则分组吗？`, { danger: true, okText: '删除' })) return;
        if (selectedIndexes.length > 1 ? deleteSelectedRules(rules, selectedIndexes) : deleteSingleRule(rules, selectedIndexes[0])) {
            markRulesDataDirty();
            saveSettingsDebounced();
            renderTagsPreserveBatchSelection();
        }
    });

    $(document).off('change', '.batch-item-checkbox').on('change', '.batch-item-checkbox', () => syncBatchSelectionStateFromDom(extension_settings[extensionName].rules || []));
    updateBatchSelectionControls(rulesUiState.batchSelectedRuleIds.length);
}
