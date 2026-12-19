/** 规则事件：card。实现从原 events.js 拆出，对外仍从 events.js 的 bindRuleEvents 进入。 */
import { getSelectedIndexesFromState, getBatchOperationContext, shouldBatchTransferRule, deleteRulesWithConfirm, renderTagsPreserveBatchSelection, batchMoveRules } from './shared.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { markRulesDataDirty } from '.././state.js';
import { getRuleActivationWarning, isRuleActivationWarningEnabled } from '.././model.js';
import { showRiskInfoModal } from '../../ui/notifications.js';
import { closeMenuPopover, getPortalMenu, openMenuPopover } from '../../ui/popover.js';
import { openEditModal, openTransferModal } from '.././view.js';

export function bindRuleCardEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();



    $(document).off('click', '#blai-open-new-rule-btn').on('click', '#blai-open-new-rule-btn', () => openEditModal(-1));
    $(document).off('click keydown', '.blai-rule-risk-indicator').on('click keydown', '.blai-rule-risk-indicator', function(event) {
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();

        const rules = extension_settings[extensionName].rules || [];
        const index = Number($(this).data('index'));
        if (!Number.isInteger(index) || index < 0 || index >= rules.length) return;
        const rule = rules[index];
        const warning = getRuleActivationWarning(rule);
        if (!isRuleActivationWarningEnabled(rule) || !warning) return;
        showRiskInfoModal(warning);
    });
    $(document).off('click', '.blai-rule-edit').on('click', '.blai-rule-edit', function() { openEditModal($(this).data('index')); });
    const closeRuleCardMenu = () => {
        const menu = document.getElementById('blai-rule-card-menu-active');
        if (!menu) return;
        menu.id = '';
        menu.setAttribute('hidden', '');
        closeMenuPopover(menu);
        $('.blai-home-card-menu-toggle').attr('aria-expanded', 'false');
    };

    $(document).off('click', '.blai-home-card-menu-toggle').on('click', '.blai-home-card-menu-toggle', function(event) {
        event.preventDefault();
        event.stopPropagation();
        const $toggle = $(this);
        // 菜单首次打开会被搬到 body，不能只从原卡片容器里找（第二次就找不到了）。
        const menu = getPortalMenu(this, '.blai-home-card-menu-wrap', '.blai-home-card-menu');
        if (!menu) return;
        const isOpen = !menu.hasAttribute('hidden');
        closeRuleCardMenu();
        if (isOpen) return;
        menu.removeAttribute('hidden');
        menu.id = 'blai-rule-card-menu-active';
        $toggle.attr('aria-expanded', 'true');
        openMenuPopover(this, menu);
    });

    $(document).off('click', '.blai-rule-menu-item').on('click', '.blai-rule-menu-item', async function(event) {
        event.preventDefault();
        event.stopPropagation();
        const action = String($(this).attr('data-rule-action') || '');
        const index = Number($(this).attr('data-index'));
        const rules = extension_settings[extensionName].rules || [];
        closeRuleCardMenu();
        if (!Number.isInteger(index) || index < 0 || index >= rules.length) return;

        // 首页分组菜单的 up/down 是阅读顺序语义（从左到右、从上到下提前 / 延后一位），
        // 不是视觉左右移动；双列下文案换成「前移 / 后移」但语义 ID 不变。
        if (action === 'up' || action === 'down') {
            const ctx = getBatchOperationContext(index, rules);
            if (ctx.shouldBatch) {
                if (!batchMoveRules(rules, ctx.selectedIndexes, action)) return;
            } else {
                if (action === 'up' && index <= 0) return;
                if (action === 'down' && index >= rules.length - 1) return;
                const target = action === 'up' ? index - 1 : index + 1;
                [rules[target], rules[index]] = [rules[index], rules[target]];
            }
            markRulesDataDirty();
            saveSettingsDebounced();
            renderTagsPreserveBatchSelection();
            return;
        }

        if (action === 'transfer') {
            const mode = String($(this).attr('data-transfer-mode') || 'move');
            if (shouldBatchTransferRule(index, rules)) openTransferModal(getSelectedIndexesFromState(rules), mode);
            else openTransferModal(index, mode);
            return;
        }

        if (action === 'delete') {
            await deleteRulesWithConfirm(index, rules);
        }
    });

    $(document).off('mousedown', '#blai-home-rule-grid').on('mousedown', '#blai-home-rule-grid', function(event) {
        if ($(event.target).closest('.blai-home-card-menu-wrap').length > 0) return;
        closeRuleCardMenu();
    });
}
