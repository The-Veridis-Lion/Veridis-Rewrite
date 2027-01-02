/** 规则事件：search。实现从原 events.js 拆出，对外仍从 events.js 的 bindRuleEvents 进入。 */
import { openRuleEditTarget, resetRuleSearchQueryState, commitRuleSearchKeyword, noteRuleSearchInput } from './shared.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { rulesUiState } from '.././state.js';
import { showConfirmModal } from '../../ui/notifications.js';
import { clearRuleSearchHistory, pushRuleSearchHistory, removeRuleSearchHistoryItem, closeRuleSearchModal, openRuleSearchModal, renderRuleSearchModal, closeRuleSearchPopover, renderSubrulesToModal, syncRuleEditFilterUi, syncRuleSearchInputUi, toggleRuleEditFilterMenu, closeRuleEditFilterMenu } from '.././view.js';

// 搜索防抖计时器：只在搜索组内读写，单独持有以免跨模块赋值。
let ruleSearchDebounceTimer = 0;

function cancelPendingSearch() {
    window.clearTimeout(ruleSearchDebounceTimer);
    ruleSearchDebounceTimer = 0;
}

export function bindRuleSearchEvents() {
    const { extension_settings } = getAppContext();



    $(document).off('click', '#blai-preset-search').on('click', '#blai-preset-search', () => {
        openRuleSearchModal();
    });

    $(document).off('click', '#blai-rule-search-back').on('click', '#blai-rule-search-back', () => {
        cancelPendingSearch();
        closeRuleSearchModal({ reset: true });
    });

    $(document).off('input compositionend', '#blai-rule-search-input').on('input compositionend', '#blai-rule-search-input', function(e) {
        cancelPendingSearch();
        if (e.originalEvent?.isComposing) return;
        noteRuleSearchInput();
        rulesUiState.ruleSearchDraftKeyword = String($(this).val() || '');
        rulesUiState.ruleSearchExpandedMenuKey = '';
        syncRuleSearchInputUi();
        if (rulesUiState.ruleSearchDraftKeyword.trim() === '') {
            rulesUiState.ruleSearchKeyword = '';
            rulesUiState.ruleSearchHasSearched = false;
            rulesUiState.ruleSearchHistorySessionOpen = false;
            rulesUiState.ruleSearchLastInputAt = 0;
        }
        ruleSearchDebounceTimer = window.setTimeout(() => {
            ruleSearchDebounceTimer = 0;
            commitRuleSearchKeyword();
        }, 220);
    });

    $(document).off('keydown', '#blai-rule-search-input').on('keydown', '#blai-rule-search-input', function(e) {
        if (e.key !== 'Enter' || e.originalEvent?.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        cancelPendingSearch();
        commitRuleSearchKeyword({ endSession: true });
    });

    $(document).off('click', '#blai-rule-search-history-clear').on('click', '#blai-rule-search-history-clear', async function(e) {
        e.preventDefault();
        if (!await showConfirmModal('确定要清空全部搜索记录吗？', { danger: true, okText: '清除' })) return;
        clearRuleSearchHistory();
        renderRuleSearchModal();
    });

    $(document).off('click', '#blai-rule-search-clear').on('click', '#blai-rule-search-clear', () => {
        cancelPendingSearch();
        resetRuleSearchQueryState();
        syncRuleSearchInputUi({ syncValue: true });
        renderRuleSearchModal();
        $('#blai-rule-search-input').trigger('focus');
    });

    $(document).off('click', '.blai-rule-search-history-item').on('click', '.blai-rule-search-history-item', function(e) {
        cancelPendingSearch();
        e.preventDefault();
        const keyword = String($(this).attr('data-keyword') || '');
        rulesUiState.ruleSearchDraftKeyword = keyword;
        rulesUiState.ruleSearchKeyword = keyword;
        rulesUiState.ruleSearchHasSearched = keyword.trim().length > 0;
        rulesUiState.ruleSearchExpandedMenuKey = '';
        syncRuleSearchInputUi({ syncValue: true });
        pushRuleSearchHistory(keyword);
        rulesUiState.ruleSearchHistorySessionOpen = false;
        rulesUiState.ruleSearchLastInputAt = 0;
        renderRuleSearchModal();
    });

    $(document).off('click', '.blai-rule-search-history-remove').on('click', '.blai-rule-search-history-remove', function(e) {
        e.preventDefault();
        e.stopPropagation();
        removeRuleSearchHistoryItem($(this).attr('data-keyword'));
        renderRuleSearchModal();
    });

    $(document).off('click', '#blai-edit-filter').on('click', '#blai-edit-filter', function(e) {
        e.preventDefault();
        e.stopPropagation();
        toggleRuleEditFilterMenu();
    });

    $(document).off('click', '.blai-edit-filter-item').on('click', '.blai-edit-filter-item', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const nextFilter = String($(this).attr('data-filter') || 'all');
        closeRuleEditFilterMenu();
        if ((rulesUiState.currentEditingFilter || 'all') === nextFilter) return;
        rulesUiState.currentEditingFilter = nextFilter;
        syncRuleEditFilterUi();
        renderSubrulesToModal();
    });

    // 命中条目过多时，按分组聚合后默认只列前 N 条；点击展开/收起仅改会话态，不重查规则。
    $(document).off('click', '.blai-rule-search-expand-group').on('click', '.blai-rule-search-expand-group', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const ruleIndex = Number($(this).attr('data-rule-index'));
        if (!Number.isInteger(ruleIndex) || ruleIndex < 0) return;
        const expanded = rulesUiState.ruleSearchExpandedGroups;
        const at = expanded.indexOf(ruleIndex);
        if (at >= 0) expanded.splice(at, 1);
        else expanded.push(ruleIndex);
        renderRuleSearchModal();
    });

    $(document).off('click', '.blai-rule-search-menu-toggle').on('click', '.blai-rule-search-menu-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const nextKey = String($(this).data('key') || '');
        // 以真实 DOM 展开状态为准：菜单被 popover.js 静默关闭后 key 会残留，
        // 只认 key 会把下一次点击当成「收起」吞掉，要点两次才展开。
        const visibleMenu = document.querySelector('.blai-rule-search-menu.blai-portal-menu:not([hidden])');
        const alreadyOpen = !!visibleMenu && rulesUiState.ruleSearchExpandedMenuKey === nextKey;
        rulesUiState.ruleSearchExpandedMenuKey = alreadyOpen ? '' : nextKey;
        renderRuleSearchModal();
    });

    // 菜单由 popover.js 挂到 body，不在搜索弹窗内；委托选择器不能带 #blai-rule-search-modal 祖先。
    const editTarget = '.blai-rule-search-menu-item, .blai-rule-search-open-group';
    $(document).off('click', editTarget).on('click', editTarget, function(e) {
        e.preventDefault();
        e.stopPropagation();
        const action = String($(this).data('action') || '');
        const ruleIndex = Number($(this).attr('data-rule-index'));
        const subRuleIndex = Number($(this).attr('data-subrule-index'));
        const rules = extension_settings[extensionName].rules || [];
        if (!Number.isInteger(ruleIndex) || ruleIndex < 0 || ruleIndex >= rules.length) return;
        if (action === 'subrule' && (!Number.isInteger(subRuleIndex) || subRuleIndex < 0 || subRuleIndex >= (rules[ruleIndex]?.subRules || []).length)) return;

        cancelPendingSearch();
        rulesUiState.ruleSearchExpandedMenuKey = '';
        closeRuleSearchModal();

        if (action === 'group') {
            openRuleEditTarget(ruleIndex, subRuleIndex, 'group');
            return;
        }

        if (action === 'subrule') {
            openRuleEditTarget(ruleIndex, subRuleIndex, 'subrule');
        }
    });

    $(document).off('mousedown', '#blai-rule-search-modal').on('mousedown', '#blai-rule-search-modal', function(e) {
        if (!rulesUiState.ruleSearchExpandedMenuKey) return;
        if ($(e.target).closest('.blai-rule-search-menu-wrap').length > 0) return;
        rulesUiState.ruleSearchExpandedMenuKey = '';
        closeRuleSearchPopover();
        renderRuleSearchModal();
    });
}
