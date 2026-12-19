/**
 * 差异弹窗的勾选、筛选、定位与撤回交互。
 * 从 core.js 拆出；弹窗自身的比较控制器与菜单开关仍留在核心。
 */
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { settleMessageRerender } from '../../chat/display.js';
import { markHostChatDirtyFromIndex } from '../../integrations/tauriTavern.js';
import { queueIncrementalChatSave } from '../../chat/persistence.js';
import { diffRuntimeState, getCurrentDiffIndex } from '../state.js';
import { DIFF_SOURCE_SECTIONS, getVisibleDiffSections, sameVisibleSections } from '../sourceFilter.js';
import { commitCurrentMessageText, getMessageDiffBranchKey, syncCurrentSwipeExtra } from '../../chat/messageBranch.js';
import {
    getMessageDiffMeta,
    isMessageDiffReverted,
    setMessageDiffReverted,
    writeMessageDiffAiStage,
    writeMessageDiffProgram,
} from '../messageMeta.js';
import { collectDiffStats } from '../diffStats.js';
import { computeRevertedText } from '../revertMerge.js';
import { collectPickedDiffItems, computePickedRevert } from '../pickRevert.js';
import { DIFF_PICK_HINT } from '../diffCopy.js';
import { findSearchHitMarks, syncSearchCount, clearSearchState } from '../search.js';
import { scrollIntoContainer } from '../../ui/scrollContainer.js';

export function createDiffInteractions({
    getDiffMessageByIndex,
    syncDiffRelatedModeState,
    closeDiffActionsMenu,
    renderDiffModalContent,
    recleanseDiffMessageAtIndex,
}) {
    const { extension_settings, saveSettingsDebounced } = getAppContext();

    // 工具行只回显程序/AI 两个数字：其和等于逐条定位的改写项总数。
    // 原文与手改不计数，作为文字图例展示；口径实现在 diff/diffStats.js。
    const syncDiffStats = (msg) => {
        const stats = collectDiffStats(msg, document.getElementById('blai-diff-modal-content'));
        $('#blai-diff-stat-program').text(String(stats.program));
        $('#blai-diff-stat-ai').text(String(stats.ai));
    };


    const syncDiffPickConfirmState = (countOverride) => {
        // 点击勾选走增量缓存；全量重算按 revert-item id 去重——一处改写的 del/ins
        // 是同一项（一个复选框），数节点会把一处算成两处。
        const count = Number.isInteger(countOverride)
            ? countOverride
            : getVisibleRevertItems().filter(item => item.nodes.some(node => node.classList.contains('blai-diff-change-picked'))).length;
        $('#blai-diff-pick-confirm').prop('disabled', count === 0);
        $('#blai-diff-pick-hint').text(count > 0
            ? `已勾选 ${count} 个改写项`
            : '点击改写项勾选要撤回的内容');
    };


    // 改写项已由 assignDiffRevertItemIds 按 del/ins 配对编号。
    // 筛选发生在渲染阶段，正文里不会残留被筛掉的来源，所以这里直接按 DOM 顺序收集即可。
    const getVisibleRevertItems = () => {
        const content = document.getElementById('blai-diff-modal-content');
        if (!content) return [];
        const grouped = new Map();
        content.querySelectorAll('[data-blai-revert-item]').forEach((node) => {
            const id = node.getAttribute('data-blai-revert-item');
            if (!id) return;
            let group = grouped.get(id);
            if (!group) { group = []; grouped.set(id, group); }
            group.push(node);
        });
        return Array.from(grouped.values()).map(nodes => ({
            id: nodes[0].getAttribute('data-blai-revert-item'),
            nodes,
        }));
    };


    const syncDiffNavState = () => {
        const items = getVisibleRevertItems();
        const total = items.length;
        const raw = diffRuntimeState.diffNavIndex;
        const index = total === 0 ? -1 : Math.min(Math.max(raw, -1), total - 1);
        diffRuntimeState.diffNavIndex = index;
        $('#blai-diff-nav-count').text(`${index < 0 ? 0 : index + 1} / ${total}`);
        $('#blai-diff-nav-prev').prop('disabled', total === 0);
        $('#blai-diff-nav-next').prop('disabled', total === 0);
        return items;
    };


    const clearNavHighlight = () => {
        $('#blai-diff-modal-content .blai-diff-nav-current').removeClass('blai-diff-nav-current');
    };


    // 只回显面板与 chip 的选中态；正文由 renderDiffModalContent 按可见来源重渲染。
    // 一项都没选＝不筛选；关闭开关会清空选择。
    const syncDiffFilterControls = () => {
        const enabled = diffRuntimeState.diffFilterEnabled === true;
        const selected = diffRuntimeState.diffSelectedSources;
        const panel = document.getElementById('blai-diff-filter-panel');
        if (panel) panel.hidden = !enabled;
        $('#blai-diff-filter-toggle')
            .toggleClass('is-active', enabled)
            .attr('aria-pressed', enabled ? 'true' : 'false')
            .attr('aria-expanded', enabled ? 'true' : 'false');
        $('#blai-diff-filter-panel [data-blai-diff-filter-source]').each((_, chip) => {
            const active = selected.includes(chip.getAttribute('data-blai-diff-filter-source'));
            chip.classList.toggle('is-active', active);
            chip.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    };

    // 筛选变化后重新比较：正文、逐条定位与撤回勾选都只基于选中的来源生成。
    // 单纯展开/收起面板不改变可见来源，不需要比较。
    const rerenderForFilter = (before) => {
        syncDiffFilterControls();
        if (sameVisibleSections(before, getVisibleDiffSections())) return;
        diffRuntimeState.diffNavIndex = -1;
        renderDiffModalContent(getCurrentDiffIndex());
    };

    const setDiffFilterEnabled = (enabled) => {
        const before = getVisibleDiffSections();
        diffRuntimeState.diffFilterEnabled = enabled === true;
        if (!diffRuntimeState.diffFilterEnabled) diffRuntimeState.diffSelectedSources = [];
        rerenderForFilter(before);
    };

    const toggleDiffSourceFilter = (source) => {
        if (!diffRuntimeState.diffFilterEnabled || !DIFF_SOURCE_SECTIONS.includes(source)) return;
        const before = getVisibleDiffSections();
        const selected = diffRuntimeState.diffSelectedSources.includes(source)
            ? diffRuntimeState.diffSelectedSources.filter(item => item !== source)
            : [...diffRuntimeState.diffSelectedSources, source];
        diffRuntimeState.diffSelectedSources = DIFF_SOURCE_SECTIONS.filter(item => selected.includes(item));
        rerenderForFilter(before);
    };


    const navigateDiffItems = (delta) => {
        const items = syncDiffNavState();
        if (!items.length) return;
        const current = diffRuntimeState.diffNavIndex;
        // 未定位时：向下取第一项、向上取最后一项；到两端后回绕，形成循环浏览。
        const next = current < 0
            ? (delta > 0 ? 0 : items.length - 1)
            : (current + delta + items.length) % items.length;
        diffRuntimeState.diffNavIndex = next;
        clearNavHighlight();
        const target = items[next];
        // 一处改写（del + ins）是一个整体：只给外层 group 加背景块，不分别标记 del / ins。
        const group = target.nodes[0]?.closest?.('.blai-diff-change-group') || target.nodes[0];
        group?.classList.add('blai-diff-nav-current');
        // 只滚正文容器；scrollIntoContainer 不会连带滚动祖先与手机 visualViewport。
        scrollIntoContainer(target.nodes[0], document.getElementById('blai-diff-modal-content'));
        syncDiffNavState();
    };


    // 第二行两态互斥：搜索态优先（正在找内容），其次常态/撤回态。
    // 撤回所选独立成第三行（工具行的兄弟节点），第二行计数/导航箭头始终保留。
    const syncDiffToolbarMode = () => {
        const search = diffRuntimeState.diffSearchMode === true;
        const pick = !search && diffRuntimeState.diffPickMode === true;
        const mode = search ? 'search' : (pick ? 'pick' : 'normal');
        $('#blai-diff-toolbar').attr('data-blai-diff-mode', mode);
        return mode;
    };

    // 搜索命中项共用「改写项」节点，因此定位/滚动直接复用既有逻辑：
    // 把命中项的序号映射到 getVisibleRevertItems 的顺序，再滚动到该项。
    const scrollToItem = (item) => {
        if (!item || !item.nodes?.length) return;
        scrollIntoContainer(item.nodes[0], document.getElementById('blai-diff-modal-content'));
    };

    // 命中的 mark 节点缓存在闭包里，与 state 的命中序号数组按下标一一对应。
    // 正文重渲染时 runDiffSearch 会重新填充，旧节点随正文一起销毁。
    let searchHitMarks = [];
    let searchBaseHtml = '';
    let searchBaseCaptured = false;

    /** 搜索开始前留一份完整正文：每次输入都从这份原文重算，避免 mark / 隐藏态层层叠加。 */
    const captureDiffSearchBase = (content) => {
        if (!content || content.dataset.blaiSearchFiltered === '1') return;
        searchBaseHtml = content.innerHTML;
        searchBaseCaptured = true;
    };

    const restoreDiffSearchBase = (content) => {
        if (!content || !searchBaseCaptured) return;
        content.innerHTML = searchBaseHtml;
        delete content.dataset.blaiSearchFiltered;
        searchHitMarks = [];
    };

    const resetDiffSearchBase = () => {
        searchBaseHtml = '';
        searchBaseCaptured = false;
        searchHitMarks = [];
    };

    /** 退出搜索或关闭弹窗：先还原完整正文，再清高亮与计数。 */
    const clearDiffSearchUi = (content) => {
        restoreDiffSearchBase(content);
        clearSearchState(content);
    };

    /** 片段全文两种模式都按改写块过滤；无块结构时退回顶层子节点。 */
    const getDiffSearchFilterBlocks = (content) => {
        const blocks = Array.from(content.querySelectorAll('.blai-diff-snippet, .blai-diff-full-modified, .blai-diff-full-normal'));
        if (blocks.length) return blocks;
        return Array.from(content.children).filter((node) => node.tagName !== 'HR');
    };

    /** 搜索态下只保留含命中的块；一条都没有时给空状态，不让无关正文继续占着内容区。 */
    const filterDiffSearchContent = (content, query) => {
        const blocks = getDiffSearchFilterBlocks(content);
        let kept = 0;
        blocks.forEach((block) => {
            if (block.querySelector('mark.blai-diff-search-hit')) {
                kept += 1;
            } else {
                block.hidden = true;
            }
        });
        if (kept) {
            content.dataset.blaiSearchFiltered = '1';
            return;
        }
        content.replaceChildren();
        const empty = document.createElement('div');
        empty.className = 'blai-diff-search-empty';
        empty.textContent = `没有找到“${String(query || '').trim()}”`;
        content.appendChild(empty);
        content.dataset.blaiSearchFiltered = '1';
    };

    /** 输入查询词时重算命中：过滤无关正文 + 字符级高亮 + 计数 + 定位首条。 */
    const runDiffSearch = (query) => {
        const content = document.getElementById('blai-diff-modal-content');
        if (!content) return;
        const keyword = String(query || '');
        diffRuntimeState.diffSearchQuery = keyword;
        captureDiffSearchBase(content);
        restoreDiffSearchBase(content);

        if (!keyword.trim()) {
            searchHitMarks = [];
            diffRuntimeState.diffSearchIndexes = [];
            diffRuntimeState.diffSearchIndex = -1;
            syncSearchCount();
            $('#blai-diff-modal-content .blai-diff-nav-current').removeClass('blai-diff-nav-current');
            return;
        }

        searchHitMarks = findSearchHitMarks(content, keyword);
        filterDiffSearchContent(content, keyword);
        diffRuntimeState.diffSearchIndexes = searchHitMarks.map((_, index) => index);
        diffRuntimeState.diffSearchIndex = -1;
        syncSearchCount();
        $('#blai-diff-modal-content .blai-diff-nav-current').removeClass('blai-diff-nav-current');
        if (searchHitMarks.length) navigateSearchHits(1);
    };

    /** 搜索态下在命中处之间循环定位，沿用当前项高亮与居中滚动。 */
    const navigateSearchHits = (delta) => {
        const hits = diffRuntimeState.diffSearchIndexes;
        const index = syncSearchCount();
        if (!hits.length) return;
        const next = index < 0
            ? (delta > 0 ? 0 : hits.length - 1)
            : (index + delta + hits.length) % hits.length;
        diffRuntimeState.diffSearchIndex = next;
        syncSearchCount();
        $('#blai-diff-modal-content .blai-diff-nav-current').removeClass('blai-diff-nav-current');
        const target = searchHitMarks[next];
        if (target?.isConnected) {
            target.classList.add('blai-diff-nav-current');
            scrollToItem({ nodes: [target] });
        }
    };

    /** 进入/退出搜索态；进入时与撤回态互斥，退出时清空查询与高亮。 */
    const setDiffSearchMode = (enabled, msg) => {
        const next = enabled === true;
        if (next && diffRuntimeState.diffPickMode) setDiffPickMode(false, msg);
        diffRuntimeState.diffSearchMode = next;
        syncDiffToolbarMode();
        if (next) {
            captureDiffSearchBase(document.getElementById('blai-diff-modal-content'));
            const input = document.getElementById('blai-diff-search-input');
            if (input) requestAnimationFrame(() => { input.focus({ preventScroll: true }); input.select(); });
        } else {
            const content = document.getElementById('blai-diff-modal-content');
            clearDiffSearchUi(content);
            resetDiffSearchBase();
            $('#blai-diff-modal-content .blai-diff-nav-current').removeClass('blai-diff-nav-current');
        }
    };

    /** 正文重渲染后如需保持搜索，按当前查询重建命中与高亮。 */
    const reapplyDiffSearch = () => {
        if (diffRuntimeState.diffSearchMode && diffRuntimeState.diffSearchQuery) runDiffSearch(diffRuntimeState.diffSearchQuery);
    };

    const syncDiffPickModeState = (msg) => {
        const enabled = diffRuntimeState.diffPickMode === true;
        const canPick = enabled && !!msg && typeof msg === 'object' && !isMessageDiffReverted(msg);
        $('#blai-diff-modal').toggleClass('blai-diff-pick-mode', canPick);
        $('#blai-diff-pick-hint').text(DIFF_PICK_HINT);
        $('#blai-diff-pick-toggle').attr('title', canPick ? '退出撤回所选' : '勾选改写项后撤回所选');
        $('#blai-diff-pick-icon').attr('class', canPick ? 'blai-ico blai-ico-list-check blai-related-active-icon' : 'blai-ico blai-ico-list-check');
        $('#blai-diff-pick-text').text(canPick ? '退出勾选' : '撤回所选');
        if (!canPick) $('#blai-diff-modal-content .blai-diff-change-picked').removeClass('blai-diff-change-picked');
        syncDiffPickConfirmState();
        syncDiffToolbarMode();
    };


    const setDiffPickMode = (enabled, msg) => {
        const next = enabled === true;
        if (next && diffRuntimeState.diffSearchMode) setDiffSearchMode(false, msg);
        if (next && diffRuntimeState.diffRelatedRuleMode) {
            // 相关规则与撤回所选互斥；偏好已持久化，关掉时一并写回设置。
            extension_settings[extensionName].diffRelatedRuleEnabled = false;
            diffRuntimeState.diffRelatedRuleMode = false;
            saveSettingsDebounced();
            syncDiffRelatedModeState();
        }
        diffRuntimeState.diffPickMode = next;
        syncDiffPickModeState(msg);
    };


    const applySelectedDiffReverts = () => {
        const index = getCurrentDiffIndex();
        const msg = getDiffMessageByIndex(index);
        if (!Number.isInteger(index) || index < 0 || !msg || typeof msg !== 'object') return;
        if (diffRuntimeState.diffPickMode !== true || isMessageDiffReverted(msg)) return;
        const branchKey = getMessageDiffBranchKey(msg);
        const meta = getMessageDiffMeta(msg, branchKey);
        if (!meta) return;

        const items = collectPickedDiffItems($('#blai-diff-modal-content').get(0));
        const reverted = computePickedRevert(items, meta, msg.mes);
        if (!reverted) return;

        const commitResult = commitCurrentMessageText(msg, reverted.finalText, branchKey);
        if (!commitResult.ok) return;
        syncCurrentSwipeExtra(msg);
        if (meta.aiMes === null) {
            writeMessageDiffProgram(msg, branchKey, reverted.original, reverted.programText);
        } else {
            writeMessageDiffAiStage(msg, branchKey, reverted.original, reverted.aiText, reverted.programText);
        }
        markHostChatDirtyFromIndex(index);
        setDiffPickMode(false, msg);
        refreshMessageAfterRevertToggle(index, msg);
    };


    const refreshMessageAfterRevertToggle = (index, msg) => {
        const { chat } = getAppContext();
        if (!Number.isInteger(index) || index < 0 || !Array.isArray(chat) || !msg) return;
        // 统一收尾：快照释放后补渲染事件，再等锚点稳定重算按钮位置。
        void settleMessageRerender(index);
        renderDiffModalContent(index);
        queueIncrementalChatSave();
    };


    const toggleCurrentDiffRevert = () => {
        const index = getCurrentDiffIndex();
        const msg = getDiffMessageByIndex(index);
        if (!Number.isInteger(index) || index < 0 || !msg || typeof msg !== 'object') return;

        if (isMessageDiffReverted(msg)) {
            recleanseDiffMessageAtIndex(index);
        } else {
            const branchKey = getMessageDiffBranchKey(msg);
            const diffMeta = getMessageDiffMeta(msg, branchKey);
            if (!diffMeta) {
                return;
            }
            const revertedText = computeRevertedText(msg.mes, diffMeta.programMes, diffMeta.originalMes);
            const commitResult = commitCurrentMessageText(msg, revertedText, branchKey);
            if (!commitResult.ok) {
                return;
            }
            syncCurrentSwipeExtra(msg);
            setMessageDiffReverted(msg, true, branchKey);
            markHostChatDirtyFromIndex(index);
        }

        closeDiffActionsMenu();
        refreshMessageAfterRevertToggle(index, msg);
    };


    return {
        syncDiffStats,
        syncDiffNavState,
        syncDiffPickModeState,
        syncDiffFilterControls,
        setDiffFilterEnabled,
        toggleDiffSourceFilter,
        navigateDiffItems,
        toggleCurrentDiffRevert,
        setDiffPickMode,
        syncDiffPickConfirmState,
        applySelectedDiffReverts,
        clearNavHighlight,
        runDiffSearch,
        navigateSearchHits,
        setDiffSearchMode,
        reapplyDiffSearch,
        resetDiffSearchBase,
        clearDiffSearchUi,
        syncDiffToolbarMode,
    };
}
