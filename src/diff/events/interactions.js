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
import { pruneRuleHitTraceForRevertedText } from '../ruleHitTrace.js';
import { collectDiffStats } from '../diffStats.js';
import { computeRevertedText } from '../revertMerge.js';
import { collectPickedDiffItems, computePickedRevert } from '../pickRevert.js';
import { DIFF_PICK_HINT } from '../diffCopy.js';
import { findSearchHitMarks, syncSearchCount, clearSearchState, clearSearchMarks } from '../search.js';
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
    // 手改不计数，作为文字图例展示；原文不列图例；口径实现在 diff/diffStats.js。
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
    // 搜索态会把不含命中的块设为 hidden；隐藏块里的勾选项不计入导航与勾选数，
    // 否则会出现「看不见却被撤回」。
    const getVisibleRevertItems = () => {
        const content = document.getElementById('blai-diff-modal-content');
        if (!content) return [];
        const grouped = new Map();
        content.querySelectorAll('[data-blai-revert-item]').forEach((node) => {
            const id = node.getAttribute('data-blai-revert-item');
            if (!id || node.closest('[hidden]')) return;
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


    // 漏斗高亮＝有选中分类（筛选生效中，浮层收起也保持）；浮层开合另算。
    // aria-pressed 跟高亮、aria-expanded 跟浮层开合，两者不再共用 enabled。
    const syncDiffFilterControls = () => {
        const selected = diffRuntimeState.diffSelectedSources;
        const hasSelection = selected.length > 0;
        const panelOpen = diffRuntimeState.diffFilterPanelOpen === true;
        const panel = document.getElementById('blai-diff-filter-panel');
        if (panel) panel.hidden = !panelOpen;
        $('#blai-diff-filter-toggle')
            .toggleClass('is-active', hasSelection)
            .attr('aria-pressed', hasSelection ? 'true' : 'false')
            .attr('aria-expanded', panelOpen ? 'true' : 'false');
        $('#blai-diff-filter-panel [data-blai-diff-filter-source]').each((_, chip) => {
            const active = selected.includes(chip.getAttribute('data-blai-diff-filter-source'));
            chip.classList.toggle('is-active', active);
            chip.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const clearBtn = document.getElementById('blai-diff-filter-clear');
        if (clearBtn) clearBtn.disabled = !hasSelection;
    };

    // 筛选变化后重新比较：正文、逐条定位与撤回勾选都只基于选中的来源生成。
    // 单纯展开/收起面板不改变可见来源，不需要比较。
    const rerenderForFilter = (before) => {
        syncDiffFilterControls();
        if (sameVisibleSections(before, getVisibleDiffSections())) return;
        diffRuntimeState.diffNavIndex = -1;
        renderDiffModalContent(getCurrentDiffIndex());
    };

    // 漏斗点击只切浮层开合，不碰选中分类；筛选是否生效完全由有无选中分类决定。
    const setDiffFilterPanelOpen = (open) => {
        diffRuntimeState.diffFilterPanelOpen = open === true;
        syncDiffFilterControls();
    };

    // 切换某个来源分类；生效标记随选中集合派生，清空即失效。
    const toggleDiffSourceFilter = (source) => {
        if (!DIFF_SOURCE_SECTIONS.includes(source)) return;
        const before = getVisibleDiffSections();
        const selected = diffRuntimeState.diffSelectedSources.includes(source)
            ? diffRuntimeState.diffSelectedSources.filter(item => item !== source)
            : [...diffRuntimeState.diffSelectedSources, source];
        diffRuntimeState.diffSelectedSources = DIFF_SOURCE_SECTIONS.filter(item => selected.includes(item));
        diffRuntimeState.diffFilterEnabled = diffRuntimeState.diffSelectedSources.length > 0;
        rerenderForFilter(before);
    };

    // 清空全部选中分类：筛选失效、漏斗高亮熄灭；浮层保持当前开合不变。
    const clearDiffSourceFilters = () => {
        const before = getVisibleDiffSections();
        diffRuntimeState.diffSelectedSources = [];
        diffRuntimeState.diffFilterEnabled = false;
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


    // 第二行常态控件不随模式切换；搜索框独占第三行，撤回所选是底部固定条，
    // 筛选是浮层，三者互不排斥，顶栏最多三行。
    const syncDiffToolbarMode = () => {
        const mode = diffRuntimeState.diffSearchMode === true ? 'search' : 'normal';
        $('#blai-diff-toolbar').attr('data-blai-diff-mode', mode);
        // 搜索框是吸顶组第三行的常规行，显隐与搜索态同步；不再浮在正文上。
        const searchRow = document.getElementById('blai-diff-search-popover');
        if (searchRow) searchRow.hidden = mode !== 'search';
        // 第二行搜索入口常驻、搜索态持续态高亮（不隐藏）；退出只靠行内返回箭头。
        const searchToggle = document.getElementById('blai-diff-search-toggle');
        if (searchToggle) {
            searchToggle.classList.toggle('is-active', mode === 'search');
            searchToggle.setAttribute('aria-expanded', mode === 'search' ? 'true' : 'false');
        }
        // 仅显示匹配开关与会话状态对齐（关弹窗复位后重开时也同步）。
        const onlyMatches = document.getElementById('blai-diff-only-matches');
        if (onlyMatches) onlyMatches.checked = diffRuntimeState.diffOnlyMatches !== false;
        // 撤回条只看 diffPickMode，与搜索态解耦，和搜索/筛选可同时开。
        const pickMode = diffRuntimeState.diffPickMode === true;
        $('#blai-diff-modal').toggleClass('blai-diff-pick-bar-open', pickMode);
        // 第三行只服务搜索；撤回条沉底，不再占吸顶行。
        const thirdRow = document.getElementById('blai-diff-third-row');
        if (thirdRow) thirdRow.hidden = mode !== 'search';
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
    // 搜索过滤只翻块可见性、不重建 innerHTML，因此勾选 class 不会被回滚掉。
    let searchHitMarks = [];

    /** 片段全文两种模式都按改写块过滤；无块结构时退回顶层子节点。 */
    const getDiffSearchFilterBlocks = (content) => {
        const blocks = Array.from(content.querySelectorAll('.blai-diff-snippet, .blai-diff-full-modified, .blai-diff-full-normal'));
        if (blocks.length) return blocks;
        return Array.from(content.children).filter((node) => node.tagName !== 'HR');
    };

    /** 撤销搜索过滤：移除空状态、把块恢复可见；与过滤用同一套块口径，避免无块结构时残留 hidden。 */
    const unhideDiffSearchBlocks = (content) => {
        content.querySelectorAll('.blai-diff-search-empty').forEach(node => node.remove());
        getDiffSearchFilterBlocks(content).forEach(block => { block.hidden = false; });
    };

    /** 搜索态过滤：默认隐藏无命中块；「仅显示匹配」关掉时只靠 mark 高亮，保留全部正文。 */
    const filterDiffSearchContent = (content, query) => {
        // 每次输入前先撤销上一轮的隐藏与空状态，否则命中块会残留 hidden。
        unhideDiffSearchBlocks(content);
        if (diffRuntimeState.diffOnlyMatches === false) return;
        const blocks = getDiffSearchFilterBlocks(content);
        let kept = 0;
        blocks.forEach((block) => {
            if (block.querySelector('mark.blai-diff-search-hit')) {
                kept += 1;
            } else {
                block.hidden = true;
            }
        });
        if (kept) return;
        const empty = document.createElement('div');
        empty.className = 'blai-diff-search-empty';
        empty.textContent = `没有找到“${String(query || '').trim()}”`;
        content.appendChild(empty);
    };

    /** 退出搜索/关弹窗时撤销隐藏与空状态、清 mark；不重建 DOM，勾选状态自然保留。 */
    const clearDiffSearchUi = (content) => {
        if (!content) return;
        unhideDiffSearchBlocks(content);
        clearSearchState(content);
    };

    /** 打开新消息/关弹窗时复位缓存；正文会被重渲染，这里只清闭包与残留隐藏态。 */
    const resetDiffSearchBase = () => {
        searchHitMarks = [];
    };

    /** 输入查询词时重算命中：过滤无关正文 + 字符级高亮 + 计数 + 定位首条。 */
    const runDiffSearch = (query) => {
        const content = document.getElementById('blai-diff-modal-content');
        if (!content) return;
        const keyword = String(query || '');
        diffRuntimeState.diffSearchQuery = keyword;

        if (!keyword.trim()) {
            // 清空查询：撤销隐藏与 mark，回到完整正文；勾选状态保持。
            unhideDiffSearchBlocks(content);
            clearSearchMarks(content);
            searchHitMarks = [];
            diffRuntimeState.diffSearchIndexes = [];
            diffRuntimeState.diffSearchIndex = -1;
            syncSearchCount();
            $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
            return;
        }

        searchHitMarks = findSearchHitMarks(content, keyword);
        filterDiffSearchContent(content, keyword);
        diffRuntimeState.diffSearchIndexes = searchHitMarks.map((_, index) => index);
        diffRuntimeState.diffSearchIndex = -1;
        syncSearchCount();
        $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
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
        $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
        const target = searchHitMarks[next];
        if (target?.isConnected) {
            target.classList.add('blai-diff-search-current');
            scrollToItem({ nodes: [target] });
        }
    };

    /** 进入/退出搜索态；与撤回/筛选互不排斥，退出时清空查询与高亮。 */
    const setDiffSearchMode = (enabled) => {
        const next = enabled === true;
        diffRuntimeState.diffSearchMode = next;
        syncDiffToolbarMode();
        if (next) {
            const input = document.getElementById('blai-diff-search-input');
            if (input) requestAnimationFrame(() => { input.focus({ preventScroll: true }); input.select(); });
        } else {
            clearDiffSearchUi(document.getElementById('blai-diff-modal-content'));
            resetDiffSearchBase();
            $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
            syncDiffNavState();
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
        if (!canPick) $('#blai-diff-modal-content .blai-diff-change-picked').removeClass('blai-diff-change-picked');
        syncDiffPickConfirmState();
        syncDiffToolbarMode();
    };


    const setDiffPickMode = (enabled, msg) => {
        const next = enabled === true;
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
        // 规则命中痕迹锚定在净化输入上，必须同步剔除已撤回的命中，
        // 否则整词渲染会把旧命中套回还原的正文，生成幻影反向替换。
        pruneRuleHitTraceForRevertedText(msg, meta.aiMes ?? meta.originalMes, reverted.programText, branchKey);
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
        setDiffFilterPanelOpen,
        clearDiffSourceFilters,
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
