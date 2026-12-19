/** 规则事件：sort。分组反序与排序弹窗；排序只在弹窗保存时落盘。 */
import { renderTagsPreserveBatchSelection } from './shared.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { markRulesDataDirty, rulesUiState } from '.././state.js';
import { closeMenuPopover, getPortalMenu, openMenuPopover } from '../../ui/popover.js';
import { showToast, showRiskConfirmModal } from '../../ui/notifications.js';
import { buildRuleActivationConfirmMessage, isRuleActivationWarningEnabled } from '.././model.js';
import { renderTags } from '.././view.js';
import {
    closeGroupSortModal,
    isGroupSortModalOpen,
    openGroupSortModal,
    renderGroupSortModal,
} from '../view/groupSortModal.js';
import { withModalFocus } from '../../ui/modalFocus.js';

export function bindRuleSortEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();

    // 反序立即落盘；排序走弹窗草稿，保存才落盘。
    function reverseRuleOrder() {
        const rules = extension_settings[extensionName].rules || [];
        if (rules.length < 2) {
            showToast('至少需要两个分组');
            return;
        }
        rules.reverse();
        markRulesDataDirty();
        saveSettingsDebounced();
        renderTagsPreserveBatchSelection();
    }

    // ---------------- 分组排序弹窗：草稿只在保存时写回 ----------------
    let releaseSortFocus = null;

    function draftFromSource() {
        const rules = extension_settings[extensionName].rules || [];
        return rules.map((rule, index) => ({ index, enabled: rule.enabled !== false }));
    }

    function copyDraft(source) {
        return (source || []).map((entry) => ({ ...entry }));
    }

    function closeSortDialog() {
        if (!isGroupSortModalOpen()) return;
        clearSortDrag();
        if (releaseSortFocus) {
            releaseSortFocus();
            releaseSortFocus = null;
        }
        closeGroupSortModal();
        rulesUiState.groupSortDraft = null;
        rulesUiState.groupSortBaseline = null;
    }

    function openSortDialog() {
        const rules = extension_settings[extensionName].rules || [];
        if (rules.length < 2) {
            showToast('至少需要两个分组');
            return;
        }
        closeSortMenu();
        closeMoreMenu();
        rulesUiState.groupSortDraft = draftFromSource();
        rulesUiState.groupSortBaseline = copyDraft(rulesUiState.groupSortDraft);
        openGroupSortModal();
        const card = document.querySelector('#blai-group-sort-modal .blai-modal-card');
        if (releaseSortFocus) releaseSortFocus();
        releaseSortFocus = withModalFocus(card, { initialFocus: '#blai-group-sort-close' });
    }

    async function saveSortDialog() {
        const draft = rulesUiState.groupSortDraft || [];
        const rules = extension_settings[extensionName].rules || [];
        const risky = draft
            .filter((entry) => entry.enabled && rules[entry.index] && rules[entry.index].enabled === false)
            .map((entry) => rules[entry.index])
            .filter(isRuleActivationWarningEnabled);
        if (risky.length > 0 && !await showRiskConfirmModal(buildRuleActivationConfirmMessage(risky))) {
            // 取消启用高风险分组时只回退这几个开关，保留用户调好的顺序与其它改动。
            draft.forEach((entry) => {
                if (risky.includes(rules[entry.index])) entry.enabled = false;
            });
            renderGroupSortModal();
            document.querySelector('.blai-group-sort-toggle')?.focus({ preventScroll: true });
            return;
        }
        const ordered = draft.map((entry) => {
            const rule = rules[entry.index];
            if (!rule) return null;
            rule.enabled = entry.enabled;
            return rule;
        }).filter(Boolean);
        rules.splice(0, rules.length, ...ordered);
        markRulesDataDirty();
        saveSettingsDebounced();
        renderTags();
        closeSortDialog();
    }

    // 开关是原生 checkbox，切 checked 已驱动滑块 transition；这里只更新草稿，不重建整张列表。
    // 重建会销毁节点、吞掉动画，并把焦点甩掉。顺序变化（上移/下移）仍走整块重建。
    $(document).off('change', '.blai-group-sort-toggle').on('change', '.blai-group-sort-toggle', function () {
        const draft = rulesUiState.groupSortDraft;
        const row = Number($(this).attr('data-row'));
        if (!Array.isArray(draft) || !draft[row]) return;
        draft[row].enabled = $(this).prop('checked');
    });

    $(document).off('click', '.blai-group-sort-move').on('click', '.blai-group-sort-move', function () {
        const draft = rulesUiState.groupSortDraft;
        const row = Number($(this).attr('data-row'));
        const direction = String($(this).attr('data-sort-move') || '');
        const target = row + (direction === 'up' ? -1 : 1);
        if (!Array.isArray(draft) || !draft[row] || !draft[target]) return;
        [draft[row], draft[target]] = [draft[target], draft[row]];
        renderGroupSortModal();
        document.querySelector(`.blai-group-sort-move[data-sort-move="${direction}"][data-row="${target}"]`)?.focus({ preventScroll: true });
    });

    // ---------------- 分组排序弹窗：拖动预览（方案 A：幽灵卡 + 插入线） ----------------
    // Pointer Events 同时覆盖鼠标与触摸；只改草稿数组，保存才落盘。
    // 事件委托绑在列表容器上（容器在弹窗生命周期内不变，行每次重渲染都重建）。
    const sortList = document.getElementById('blai-group-sort-list');
    let sortDrag = null;

    function clearSortDrag() {
        if (!sortDrag) return;
        document.body.classList.remove('blai-group-sort-dragging');
        sortDrag.ghost?.remove();
        sortDrag.line?.remove();
        if (sortDrag.row) {
            sortDrag.row.classList.remove('is-drag-source');
            sortDrag.row.style.display = '';
        }
        sortList?.querySelectorAll('.blai-group-sort-row').forEach((r) => {
            r.classList.remove('is-drag-source');
        });
        try { sortDrag.handle.releasePointerCapture(sortDrag.pointerId); } catch (_) { /* 已释放 */ }
        sortDrag = null;
    }

    // 落点下标 = 插入到「去掉源行后的行列表」的第几位，正好等于草稿最终下标。
    function updateSortDropTarget(clientY) {
        const rows = Array.from(sortList.querySelectorAll('.blai-group-sort-row'))
            .filter((r) => r !== sortDrag.row);
        let target = rows.length;
        for (let i = 0; i < rows.length; i++) {
            const rect = rows[i].getBoundingClientRect();
            if (clientY < rect.top + rect.height / 2) { target = i; break; }
        }
        sortDrag.target = target;

        const listRect = sortList.getBoundingClientRect();
        const scrollTop = sortList.scrollTop;
        const contentTop = (r) => r.getBoundingClientRect().top - listRect.top + scrollTop;
        const contentBottom = (r) => r.getBoundingClientRect().bottom - listRect.top + scrollTop;
        let y;
        if (!rows.length) y = 0;
        else if (target === 0) y = contentTop(rows[0]) - 3;
        else if (target === rows.length) y = contentBottom(rows[rows.length - 1]) + 3;
        else y = (contentBottom(rows[target - 1]) + contentTop(rows[target])) / 2;
        sortDrag.line.style.top = `${y - 1}px`;
    }

    function startSortDrag() {
        const d = sortDrag;
        d.started = true;
        document.body.classList.add('blai-group-sort-dragging');

        // 幽灵卡只带序号 + 名称，不复制开关与按钮，避免误交互。
        const ghost = document.createElement('div');
        // 幽灵卡挂到 body 后脱离弹窗的 .blai-scope；token 定义在 .blai-scope[data-theme] 上，
        // 所以复制弹窗的 data-theme，让自身命中主题选择器，取到 --bg-surface 等语义 token。
        ghost.className = 'blai-scope blai-group-sort-ghost';
        ghost.dataset.theme = document.getElementById('blai-group-sort-modal')?.dataset.theme || '';
        const index = d.row.querySelector('.blai-group-sort-index')?.textContent || '';
        const name = d.row.querySelector('.blai-group-sort-name')?.textContent || '';
        ghost.innerHTML = `<span class="blai-group-sort-index">${index}</span><span class="blai-group-sort-name" title="${name.replace(/"/g, '&quot;')}">${name}</span>`;
        ghost.style.width = `${d.rect.width}px`;
        ghost.style.left = `${d.rect.left}px`;
        ghost.style.top = `${d.rect.top}px`;
        document.body.appendChild(ghost);
        d.ghost = ghost;

        const line = document.createElement('div');
        line.className = 'blai-group-sort-insert-line';
        sortList.appendChild(line);
        d.line = line;
        d.row.classList.add('is-drag-source');
    }

    function finishSortDrag() {
        const draft = rulesUiState.groupSortDraft;
        if (!Array.isArray(draft) || !draft[sortDrag.from]) return;
        const [entry] = draft.splice(sortDrag.from, 1);
        draft.splice(sortDrag.target, 0, entry);
        renderGroupSortModal();
        document.querySelector(`#blai-group-sort-list .blai-group-sort-handle[data-row="${sortDrag.target}"]`)?.focus({ preventScroll: true });
    }

    sortList?.addEventListener('pointerdown', (e) => {
        const handle = e.target.closest('.blai-group-sort-handle');
        if (!handle || e.button !== 0 || !isGroupSortModalOpen()) return;
        const row = handle.closest('.blai-group-sort-row');
        sortDrag = {
            handle, row, pointerId: e.pointerId, from: Number(row.dataset.row),
            startX: e.clientX, startY: e.clientY, rect: row.getBoundingClientRect(),
            started: false, target: 0, ghost: null, line: null,
        };
        try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 老浏览器忽略 */ }
        e.preventDefault();
    });

    document.addEventListener('pointermove', (e) => {
        if (!sortDrag) return;
        if (!sortDrag.started) {
            if (Math.hypot(e.clientX - sortDrag.startX, e.clientY - sortDrag.startY) < 4) return;
            startSortDrag();
        }
        const dx = e.clientX - sortDrag.startX;
        const dy = e.clientY - sortDrag.startY;
        sortDrag.ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(1.5deg)`;
        updateSortDropTarget(e.clientY);
    });

    document.addEventListener('pointerup', () => {
        if (!sortDrag) return;
        if (sortDrag.started) finishSortDrag();
        clearSortDrag();
    });
    document.addEventListener('pointercancel', clearSortDrag);

    $(document).off('click', '#blai-group-sort-reset').on('click', '#blai-group-sort-reset', () => {
        rulesUiState.groupSortDraft = copyDraft(rulesUiState.groupSortBaseline);
        renderGroupSortModal();
    });
    $(document).off('click', '#blai-group-sort-close').on('click', '#blai-group-sort-close', closeSortDialog);
    $(document).off('click', '#blai-group-sort-modal').on('click', '#blai-group-sort-modal', function (e) {
        if (e.target === this) closeSortDialog();
    });
    $(document).off('click', '#blai-group-sort-save').on('click', '#blai-group-sort-save', saveSortDialog);
    $(document).off('keydown.blaiGroupSort').on('keydown.blaiGroupSort', (e) => {
        if (e.key !== 'Escape' || !isGroupSortModalOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        closeSortDialog();
    });

    // 顶栏下拉：排序与「更多」共用开合逻辑，菜单由 popover.js 挂到 body。
    // 返回关闭函数，供菜单项点击后统一收起。
    function bindTopbarMenu(toggleSel, wrapSel, menuSel) {
        const close = () => {
            const menu = document.querySelector(menuSel);
            if (menu) {
                closeMenuPopover(menu);
                menu.setAttribute('hidden', '');
            }
            $(toggleSel).attr('aria-expanded', 'false');
        };
        $(document).off('click', toggleSel).on('click', toggleSel, function openTopbarMenu(e) {
            e.preventDefault();
            e.stopPropagation();
            const menu = getPortalMenu(this, wrapSel, menuSel);
            if (!menu) return;
            const isOpen = !menu.hasAttribute('hidden');
            close();
            if (isOpen) return;
            menu.removeAttribute('hidden');
            $(this).attr('aria-expanded', 'true');
            openMenuPopover(this, menu);
        });
        return close;
    }

    const closeSortMenu = bindTopbarMenu('#blai-home-sort-toggle', '.blai-home-sort-wrap', '.blai-home-sort-menu');
    const closeMoreMenu = bindTopbarMenu('#blai-home-more-toggle', '.blai-home-more-wrap', '.blai-home-more-menu');

    // 菜单由 popover.js 挂到 body，委托选择器必须按菜单 ID 写；
    // 写成「#blai-purifier-popup 后代」会在菜单离位后全部失效。
    const SORT_ACTION_SEL = '#blai-home-sort-menu [data-sort-action], #blai-home-more-menu [data-sort-action]';
    $(document).off('click', SORT_ACTION_SEL)
        .on('click', SORT_ACTION_SEL, function runSortAction(e) {
            e.preventDefault();
            e.stopPropagation();
            const action = String($(this).attr('data-sort-action') || '');
            closeSortMenu();
            closeMoreMenu();
            if (action === 'reverse') reverseRuleOrder();
            if (action === 'mode') openSortDialog();
            if (action === 'batch') $('#blai-batch-toggle').click();
        });
}
