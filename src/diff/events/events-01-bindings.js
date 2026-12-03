/**
 * 负责按需的差异弹窗渲染、操作，以及现有 DOM 绑定。
 */
import { getAppContext } from '../../host/appContext.js';
import { extensionName, minTrackedDiffMessages, maxTrackedDiffMessages } from '../../settings/defaults.js';
import { openSingleRuleModal, openEditModal } from '../../rules/view.js';
import { diffRuntimeState, getCurrentDiffIndex, refreshDiffViewer } from '../state.js';
import { cycleDiffPreference } from '../preferences.js';
import { injectDiffButtons } from '../view.js';
import { showToast } from '../../ui/notifications.js';

export function bindDiffEventHandlers(core) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const {
        getDiffMessageByIndex,
        closeDiffActionsMenu,
        openDiffActionsMenu,
        syncDiffLimitControlState,
        applyDiffLimitDraft,
        closeDiffRelatedModal,
        showRelatedRulesForDiffElement,
        syncDiffPreferenceMenuState,
        syncDiffFilterState,
        setDiffFilterEnabled,
        toggleDiffSourceFilter,
        navigateDiffItems,
        toggleCurrentDiffRevert,
        setDiffPickMode,
        syncDiffPickConfirmState,
        applySelectedDiffReverts,
        closeDiffModal,
        renderDiffModalContent,
        establishDiffBaselineAtIndex,
    } = core;

    diffRuntimeState.diffModalClose = closeDiffModal;
    syncDiffFilterState();

    diffRuntimeState.diffModalRefresh = (index) => {
        if ($('#blai-diff-modal').is(':visible')) renderDiffModalContent(index);
    };


    $(document).off('click', '.blai-diff-btn').on('click', '.blai-diff-btn', function() {
        const index = Number($(this).attr('data-index'));
        if (!Number.isInteger(index) || index < 0) return;
        const msg = getDiffMessageByIndex(index);
        if (!msg) return;
        diffRuntimeState.currentMessage = msg;
        diffRuntimeState.diffPickMode = false;
        closeDiffRelatedModal();
        renderDiffModalContent(index);
        closeDiffActionsMenu();
        // 吸顶保险：清掉上一次可能残留的卡片/遮罩滚动位移，标题行始终从顶部开始。
        const modalEl = document.getElementById('blai-diff-modal');
        if (modalEl) {
            modalEl.scrollTop = 0;
            const card = modalEl.querySelector('.blai-diff-modal-card');
            if (card) card.scrollTop = 0;
        }
        $('#blai-diff-modal').css('display', 'flex');
    });


    $(document).off('click', '#blai-diff-menu-toggle').on('click', '#blai-diff-menu-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if ($('#blai-diff-actions-menu').prop('hidden')) openDiffActionsMenu();
        else closeDiffActionsMenu();
    });


    $(document).off('click', '#blai-diff-actions-menu').on('click', '#blai-diff-actions-menu', function(e) {
        e.stopPropagation();
    });


    $(document).off('click.blai-diff-menu').on('click.blai-diff-menu', function(e) {
        if ($(e.target).closest('#blai-diff-menu-toggle, #blai-diff-actions-menu').length === 0) closeDiffActionsMenu();
    });

    $(document).off('mousedown.blai-diff-portal').on('mousedown.blai-diff-portal', function(e) {
        if (!core.isDiffMenuOpen()) return;
        if ($(e.target).closest('#blai-diff-menu-toggle, #blai-diff-actions-menu').length > 0) return;
        closeDiffActionsMenu();
    });


    // 更多操作菜单的偏好项统一走一个入口：按 data-blai-pref 循环取值并持久化。
    // 顶部/尾部按钮位置需要重建消息按钮，其余只回显菜单文案。
    $(document).off('click', '#blai-diff-actions-menu [data-blai-pref]').on('click', '#blai-diff-actions-menu [data-blai-pref]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const key = $(this).attr('data-blai-pref');
        if (cycleDiffPreference(key) === null) return;
        saveSettingsDebounced();
        syncDiffPreferenceMenuState();
        closeDiffActionsMenu();
        if (key === 'diffButtonInExtraMenu' || key === 'showBottomDiffButton') injectDiffButtons();
    });

    // 顶栏动作在窄屏收进 ⋮：镜像项触发同一个顶栏按钮的 click，复用原有业务绑定，
    // 不复制 setDiffPickMode / AI 改写等逻辑；只在打开菜单前同步动态文案。
    $(document).off('click', '#blai-diff-actions-menu [data-blai-header-action]').on('click', '#blai-diff-actions-menu [data-blai-header-action]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const target = $(this).attr('data-blai-header-action');
        closeDiffActionsMenu();
        const button = document.getElementById(target);
        if (button && !button.disabled) button.click();
    });


    $(document).off('click', '#blai-diff-mode-toggle').on('click', '#blai-diff-mode-toggle', function() {
        const settings = extension_settings[extensionName];
        settings.diffViewMode = settings.diffViewMode === 'full' ? 'snippet' : 'full';
        saveSettingsDebounced();
        refreshDiffViewer();
    });


    $(document).off('input', '#blai-diff-limit-input').on('input', '#blai-diff-limit-input', function() {
        const raw = String($(this).val() || '').trim();
        if (!/^\d+$/.test(raw)) return;
        const clamped = Math.max(minTrackedDiffMessages, Math.min(maxTrackedDiffMessages, Number(raw)));
        if (String(clamped) !== raw) $(this).val(clamped);
    });


    $(document).off('change', '#blai-diff-limit-input').on('change', '#blai-diff-limit-input', applyDiffLimitDraft);


    $(document).off('keydown', '#blai-diff-limit-input').on('keydown', '#blai-diff-limit-input', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            applyDiffLimitDraft();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            syncDiffLimitControlState();
        }
    });


    $(document).off('click', '#blai-diff-revert-toggle').on('click', '#blai-diff-revert-toggle', () => toggleCurrentDiffRevert());

    $(document).off('click', '#blai-diff-baseline-btn').on('click', '#blai-diff-baseline-btn', (e) => {
        e.preventDefault();
        e.stopPropagation();
        establishDiffBaselineAtIndex(getCurrentDiffIndex());
    });


    $(document).off('click', '#blai-diff-pick-toggle').on('click', '#blai-diff-pick-toggle', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const index = getCurrentDiffIndex();
        const msg = getDiffMessageByIndex(index);
        setDiffPickMode(diffRuntimeState.diffPickMode !== true, msg);
        closeDiffActionsMenu();
    });

    $(document).off('click', '#blai-diff-pick-cancel').on('click', '#blai-diff-pick-cancel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setDiffPickMode(false, getDiffMessageByIndex(getCurrentDiffIndex()));
    });

    $(document).off('click', '#blai-diff-pick-confirm').on('click', '#blai-diff-pick-confirm', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applySelectedDiffReverts();
    });


    $(document).off('click', '#blai-diff-modal-content del.blai-diff-change, #blai-diff-modal-content ins.blai-diff-change').on('click', '#blai-diff-modal-content del.blai-diff-change, #blai-diff-modal-content ins.blai-diff-change', function(e) {
        if (diffRuntimeState.diffPickMode === true) {
            e.preventDefault();
            e.stopPropagation();
            const id = $(this).attr('data-blai-revert-item');
            const targets = id
                ? $(`#blai-diff-modal-content [data-blai-revert-item="${id}"]`)
                : $(this);
            const willPick = !targets.first().hasClass('blai-diff-change-picked');
            targets.toggleClass('blai-diff-change-picked');
            // 用缓存计数，避免每次勾选都全表扫描；重渲染路径仍走无参全量重算。
            const current = Number(String($('#blai-diff-pick-hint').text()).match(/已勾选\s*(\d+)/)?.[1] || 0);
            syncDiffPickConfirmState(Math.max(0, current + (willPick ? 1 : -1)));
            return;
        }
        if (diffRuntimeState.diffRelatedRuleMode !== true) return;
        e.preventDefault();
        e.stopPropagation();
        $('#blai-diff-modal-content .blai-diff-change').removeClass('blai-diff-change-selected');
        $(this).addClass('blai-diff-change-selected');
        showRelatedRulesForDiffElement(this);
    });


    $(document).off('click', '.blai-diff-related-candidate').on('click', '.blai-diff-related-candidate', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if ($(this).attr('data-missing') === 'true') {
            showToast('这条规则已被删除或修改，无法打开。', undefined, 'error');
            return;
        }
        const ruleIndex = Number($(this).attr('data-rule-index'));
        const subRuleIndex = Number($(this).attr('data-subrule-index'));
        const rules = extension_settings[extensionName]?.rules || [];
        if (!Number.isInteger(ruleIndex) || ruleIndex < 0 || ruleIndex >= rules.length) return;
        if (!Number.isInteger(subRuleIndex) || subRuleIndex < 0 || subRuleIndex >= (rules[ruleIndex]?.subRules || []).length) return;
        closeDiffRelatedModal();
        openEditModal(ruleIndex, { source: 'search', returnMode: 'related', subRuleIndex });
        openSingleRuleModal(subRuleIndex, { hideEditModal: true });
    });


    $(document).off('click', '#blai-diff-related-close').on('click', '#blai-diff-related-close', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeDiffRelatedModal();
    });

    $(document).off('click', '#blai-diff-related-modal').on('click', '#blai-diff-related-modal', function(e) {
        if (e.target && e.target.id === 'blai-diff-related-modal') closeDiffRelatedModal();
    });


    // 筛选只展开/收起右侧的筛选行；来源图例纯展示，不再承担筛选交互。
    // 行内三项可多选，再点同一项取消；都不触碰勾选态与已落盘设置。
    $(document).off('click', '#blai-diff-filter-toggle').on('click', '#blai-diff-filter-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        setDiffFilterEnabled(!diffRuntimeState.diffFilterEnabled);
    });

    $(document).off('click', '#blai-diff-filter-panel [data-blai-diff-filter-source]').on('click', '#blai-diff-filter-panel [data-blai-diff-filter-source]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        toggleDiffSourceFilter($(this).attr('data-blai-diff-filter-source'));
    });

    $(document).off('click', '#blai-diff-nav-prev').on('click', '#blai-diff-nav-prev', (e) => {
        e.preventDefault();
        e.stopPropagation();
        navigateDiffItems(-1);
    });

    $(document).off('click', '#blai-diff-nav-next').on('click', '#blai-diff-nav-next', (e) => {
        e.preventDefault();
        e.stopPropagation();
        navigateDiffItems(1);
    });


    $(document).off('click', '#blai-diff-modal-close').on('click', '#blai-diff-modal-close', () => closeDiffModal());

    $(document).off('click', '#blai-diff-modal').on('click', '#blai-diff-modal', function(e) { if (e.target && e.target.id === 'blai-diff-modal') closeDiffModal(); });
}
