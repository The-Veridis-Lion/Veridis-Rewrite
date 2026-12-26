/** 规则事件：subruleEditor。实现从原 events.js 拆出，对外仍从 events.js 的 bindRuleEvents 进入。 */
import { validateRegexTargetField, syncRegexHighlightScroll, renderRegexHighlightPreview, syncRegexBracketPairHighlight, runRegexTestPreview, syncRegexTestScroll, syncSubrulePrefMenuUi, subruleModeUIMap } from './shared.js';
import { setTestReplacementView, rerollTestReplacement } from './testPreview.js';
import { applySubruleModeUI, applySubruleRewriteModeUI } from './ui.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { rulesUiState } from '.././state.js';
import { showConfirmModal, showPromptModal, showToast } from '../../ui/notifications.js';
import { closeSubruleTransferModal, openSingleRuleModal, openSubruleTransferModal, runSubruleTransfer, goSubruleTransferGroupStep, backSubruleTransferPresetStep, recognizeRegexReplacementInput, removeRegexReplacementInput, renderSubrulesToModal, startEditingRegexReplacementInput, setupSubruleModeSheet, syncSubruleModeSheetUi } from '.././view.js';
import { closeMenuPopover, getPortalMenu, openMenuPopover } from '../../ui/popover.js';
import { deepClone } from '../../presets/model.js';

export function bindRuleSubruleEditorEvents() {
    setupSubruleModeSheet(subruleModeUIMap);
    syncSubrulePrefMenuUi();

    $(document).off('click', '#blai-add-subrule-btn').on('click', '#blai-add-subrule-btn', () => openSingleRuleModal(-1));

    $(document).off('change', '.blai-subrule-toggle').on('change', '.blai-subrule-toggle', function() {
        const index = Number($(this).data('index'));
        if (!Number.isInteger(index) || index < 0 || index >= rulesUiState.currentEditingSubrules.length) return;
        rulesUiState.currentEditingSubrules[index].enabled = $(this).prop('checked');
        renderSubrulesToModal();
    });

    $(document).off('click', '.blai-edit-subrule-btn').on('click', '.blai-edit-subrule-btn', function() {
        openSingleRuleModal(Number($(this).attr('data-index')));
    });

    const SUBRULE_MENU_ACTIVE_ID = 'blai-subrule-menu-active';

    const closeSubruleMenu = () => {
        const menu = document.getElementById(SUBRULE_MENU_ACTIVE_ID);
        if (!menu) return null;
        // 菜单若已是 hidden，说明是被 popover 的外部点击（mousedown 捕获）关掉的，
        // 只是残留了活动 id。此时清掉 id、当作「本来就没开」返回，
        // 否则第二次点同一个 toggle 会被当成「关闭当前菜单」吞掉，要点两次才展开。
        if (menu.hasAttribute('hidden')) {
            menu.id = '';
            return null;
        }
        const rowIndex = String(menu.dataset.rowIndex || '');
        menu.id = '';
        menu.setAttribute('hidden', '');
        closeMenuPopover(menu);
        $(document).find('.blai-subrule-menu-toggle').filter(function() {
            return String($(this).attr('data-index')) === rowIndex;
        }).attr('aria-expanded', 'false');
        return { menu, rowIndex };
    };

    $(document).off('click', '.blai-subrule-menu-toggle').on('click', '.blai-subrule-menu-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const $toggle = $(this);
        // 菜单首次打开会被搬到 body，优先从锚点引用取回，避免第二次点不到。
        const menu = getPortalMenu(this, '.blai-subrule-menu-wrap', '.blai-subrule-menu');
        if (!menu) return;
        const rowIndex = String($toggle.attr('data-index') || '');
        const active = closeSubruleMenu();
        if (active && active.rowIndex === rowIndex) return;
        menu.removeAttribute('hidden');
        menu.id = SUBRULE_MENU_ACTIVE_ID;
        menu.dataset.rowIndex = rowIndex;
        $toggle.attr('aria-expanded', 'true');
        openMenuPopover(this, menu);
    });

    const runSubruleAction = async (action, index) => {
        const list = rulesUiState.currentEditingSubrules;
        closeSubruleMenu();
        if (!Number.isInteger(index) || index < 0 || index >= list.length) return;

        if (action === 'up' && index > 0) {
            [list[index - 1], list[index]] = [list[index], list[index - 1]];
            renderSubrulesToModal();
        } else if (action === 'down' && index < list.length - 1) {
            [list[index], list[index + 1]] = [list[index + 1], list[index]];
            renderSubrulesToModal();
        } else if (action === 'copy') {
            list.splice(index + 1, 0, deepClone(list[index]));
            renderSubrulesToModal();
        } else if (action === 'transfer') {
            openSubruleTransferModal(index);
        } else if (action === 'remark') {
            const sub = list[index];
            const newRemark = await showPromptModal('快捷修改规则备注：\n（若不需要备注，请直接清空并点击保存）', sub.remark || '', { okText: '保存' });
            if (newRemark !== null) {
                sub.remark = newRemark.trim();
                renderSubrulesToModal();
            }
        } else if (action === 'delete') {
            if (!await showConfirmModal('确定要删除这条规则吗？', { danger: true, okText: '删除' })) return;
            list.splice(index, 1);
            renderSubrulesToModal();
            showToast('已删除该条规则', undefined, 'success');
        }
    };

    $(document).off('click', '.blai-subrule-menu-item').on('click', '.blai-subrule-menu-item', function(e) {
        e.preventDefault();
        e.stopPropagation();
        runSubruleAction(String($(this).attr('data-subrule-action') || ''), Number($(this).attr('data-index')));
    });

    // 外显的上移/下移按钮与省略号菜单共用同一套动作，避免两处规则顺序逻辑漂移。
    $(document).off('click', '.blai-subrule-move-btn').on('click', '.blai-subrule-move-btn', function(e) {
        e.preventDefault();
        e.stopPropagation();
        runSubruleAction(String($(this).attr('data-subrule-action') || ''), Number($(this).attr('data-index')));
    });

    $(document).off('click', '#blai-subrule-transfer-confirm').on('click', '#blai-subrule-transfer-confirm', () => runSubruleTransfer());

    $(document).off('click', '#blai-subrule-transfer-cancel').on('click', '#blai-subrule-transfer-cancel', () => closeSubruleTransferModal());

    $(document).off('click', '#blai-subrule-transfer-next').on('click', '#blai-subrule-transfer-next', () => goSubruleTransferGroupStep());

    $(document).off('click', '#blai-subrule-transfer-back').on('click', '#blai-subrule-transfer-back', () => backSubruleTransferPresetStep());

    $(document).off('change', '#blai-modal-sub-mode').on('change', '#blai-modal-sub-mode', function() {
        const mode = String($(this).val() || 'simple');
        applySubruleModeUI(mode);
        syncSubruleModeSheetUi();
    });

    $(document).off('change', '#blai-modal-sub-rewrite-mode').on('change', '#blai-modal-sub-rewrite-mode', function() {
        applySubruleRewriteModeUI();
    });

    $(document).off('click', '#blai-modal-sub-rewrite-mode-segment .blai-subrule-rewrite-option')
        .on('click', '#blai-modal-sub-rewrite-mode-segment .blai-subrule-rewrite-option', function() {
            const value = String($(this).attr('data-value') || 'program');
            const $select = $('#blai-modal-sub-rewrite-mode');
            if ($select.val() !== value) $select.val(value).trigger('change');
            // 无论值是否已一致都同步一次高亮：手机端曾出现 select 已是 ai、但分段高亮
            // 停在 program 的失步，看着像「选了 AI 改写却没有蓝底白字」。
            applySubruleRewriteModeUI();
        });

    $(document).off('input', '#blai-modal-sub-target').on('input', '#blai-modal-sub-target', () => {
        validateRegexTargetField();
        renderRegexHighlightPreview();
        runRegexTestPreview();
    });

    // 点击 / 键盘移动光标到括号左侧或右侧时，整对闭合范围加底纹。
    $(document).off('click.bracketPair keyup.bracketPair select.bracketPair', '#blai-modal-sub-target')
        .on('click.bracketPair keyup.bracketPair select.bracketPair', '#blai-modal-sub-target', syncRegexBracketPairHighlight);

    $(document).off('scroll', '#blai-modal-sub-target').on('scroll', '#blai-modal-sub-target', syncRegexHighlightScroll);

    $(document).off('scroll', '#blai-regex-test-text').on('scroll', '#blai-regex-test-text', syncRegexTestScroll);

    $(document).off('change', '#blai-regex-highlight-toggle').on('change', '#blai-regex-highlight-toggle', function() {
        const { extension_settings, saveSettingsDebounced } = getAppContext();
        const settings = extension_settings[extensionName];
        if (!settings) return;
        settings.regexHighlightEnabled = $(this).prop('checked') !== false;
        saveSettingsDebounced();
        syncSubrulePrefMenuUi();
        renderRegexHighlightPreview();
    });

    const PREF_MENU_ACTIVE_ID = 'blai-subrule-pref-active';
    // 两个弹窗各有一个设置齿轮，共用一个 active 菜单；记下当前触发器，
    // 关闭时才知道该把哪枚齿轮的 aria-expanded 复位（原来是写死编辑规则那枚）。
    let activePrefToggle = null;
    const closePrefMenu = () => {
        const menu = document.getElementById(PREF_MENU_ACTIVE_ID);
        if (!menu) return false;
        const wasOpen = !menu.hasAttribute('hidden');
        menu.id = '';
        menu.setAttribute('hidden', '');
        closeMenuPopover(menu);
        if (activePrefToggle) $(activePrefToggle).attr('aria-expanded', 'false');
        activePrefToggle = null;
        return wasOpen;
    };

    $(document).off('click', '#blai-subrule-pref-toggle, #blai-edit-pref-toggle')
        .on('click', '#blai-subrule-pref-toggle, #blai-edit-pref-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const menu = getPortalMenu(this, '.blai-subrule-pref-wrap, .blai-edit-pref-wrap', '.blai-subrule-pref-menu');
        if (!menu) return;
        const active = closePrefMenu();
        if (active) return;
        menu.id = PREF_MENU_ACTIVE_ID;
        menu.removeAttribute('hidden');
        $(this).attr('aria-expanded', 'true');
        activePrefToggle = this;
        openMenuPopover(this, menu);
    });

    $(document).off('click', '.blai-subrule-pref-item').on('click', '.blai-subrule-pref-item', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const pref = String($(this).attr('data-blai-subrule-pref') || '');
        const { extension_settings, saveSettingsDebounced } = getAppContext();
        const settings = extension_settings[extensionName];
        if (!settings || !['highlight', 'moveMenu'].includes(pref)) return;
        if (pref === 'highlight') {
            $('#blai-regex-highlight-toggle').prop('checked', settings.regexHighlightEnabled === false).trigger('change');
        } else {
            settings.subruleMoveActionsCollapsed = settings.subruleMoveActionsCollapsed === false;
            saveSettingsDebounced();
            syncSubrulePrefMenuUi();
            renderSubrulesToModal();
        }
        closePrefMenu();
    });

    $(document).off('click', '#blai-regex-test-toggle').on('click', '#blai-regex-test-toggle', function() {
        const $panel = $('#blai-regex-test-panel');
        const nextOpen = $panel.prop('hidden');
        $panel.prop('hidden', !nextOpen);
        // 计数与视图标签都跟着测试框走：收起时一并隐藏，展开时由 runRegexTestPreview 恢复显示。
        if (!nextOpen) {
            $('#blai-regex-test-stat').prop('hidden', true);
            $('#blai-regex-test-tabs').prop('hidden', true);
        }
        $(this).attr('aria-expanded', nextOpen ? 'true' : 'false');
        $(this).toggleClass('is-open', nextOpen);
        // 记忆文本测试开关状态。
        const { extension_settings, saveSettingsDebounced } = getAppContext();
        const settings = extension_settings[extensionName];
        if (settings && settings.subruleTestPanelOpen !== nextOpen) {
            settings.subruleTestPanelOpen = nextOpen;
            saveSettingsDebounced();
        }
        if (nextOpen) {
            $('#blai-regex-test-text').trigger('focus');
            runRegexTestPreview();
        }
    });

    $(document).off('input', '#blai-regex-test-text').on('input', '#blai-regex-test-text', () => {
        runRegexTestPreview();
    });

    $(document).off('click', '#blai-regex-test-tabs [data-test-view]').on('click', '#blai-regex-test-tabs [data-test-view]', function() {
        setTestReplacementView(this.dataset.testView);
    });

    $(document).off('click', '#blai-regex-test-reroll').on('click', '#blai-regex-test-reroll', () => {
        rerollTestReplacement();
    });

    // text/simple 模式替换项直接来自这个 textarea，输入时同步刷新替换后预览。
    $(document).off('input', '#blai-modal-sub-rep').on('input', '#blai-modal-sub-rep', () => {
        runRegexTestPreview();
    });

    $(document).off('click', '#blai-modal-sub-regex-recognize').on('click', '#blai-modal-sub-regex-recognize', () => {
        const result = recognizeRegexReplacementInput();
        if (!result.ok) {
            $('#blai-modal-sub-rep').trigger('focus');
            return;
        }
        // 替换项变了，重算替换后预览。
        runRegexTestPreview();
    });

    $(document).off('click', '.blai-regex-replacement-chip-main').on('click', '.blai-regex-replacement-chip-main', function() {
        if (startEditingRegexReplacementInput($(this).data('index'))) {
            $('#blai-modal-sub-rep').trigger('focus');
        }
    });

    $(document).off('click', '.blai-regex-replacement-chip-remove').on('click', '.blai-regex-replacement-chip-remove', function(e) {
        e.preventDefault();
        e.stopPropagation();
        removeRegexReplacementInput($(this).data('index'));
        runRegexTestPreview();
    });
}
