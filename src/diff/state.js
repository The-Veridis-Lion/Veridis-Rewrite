/** 只是查看器的临时交互。比较结果由所选分支推导。 */
import { getAppContext } from '../host/appContext.js';
import { getMessageDiffMeta } from './messageMeta.js';

export const diffRuntimeState = {
    currentMessage: null,
    diffModalRefresh: null,
    diffModalClose: null,
    diffRelatedRuleMode: false,
    diffPickMode: false,
    // 改写来源筛选与逐条定位：会话内状态，不持久化（跟随每次打开弹窗重建）。
    // 筛选口径见 sourceFilter.js：enabled＝有无选中分类（决定渲染与漏斗高亮），
    // panelOpen 只管浮层开合，两者解耦；收起浮层不清空选中。
    diffFilterEnabled: false,
    diffFilterPanelOpen: false,
    diffSelectedSources: [],
    diffNavIndex: -1,
    // 搜索态：只切换第二行常态/搜索槽；与撤回、筛选互不排斥。query 只在会话内有效，重开弹窗清空。
    diffSearchMode: false,
    diffSearchQuery: '',
    diffSearchIndexes: [],
    diffSearchIndex: -1,
    // 仅显示匹配：开（默认）时隐藏无命中块，关时只加高亮、保留全部正文。会话内状态。
    diffOnlyMatches: true,
};

export function getCurrentDiffIndex() {
    if (!diffRuntimeState.currentMessage) return -1;
    const chat = getAppContext().chat;
    return Array.isArray(chat) ? chat.indexOf(diffRuntimeState.currentMessage) : -1;
}

export function refreshDiffViewer(index) {
    const selectedIndex = getCurrentDiffIndex();
    if (selectedIndex < 0) {
        if (diffRuntimeState.currentMessage) resetDiffRuntimeState();
        return;
    }
    if (index === undefined || index === selectedIndex) diffRuntimeState.diffModalRefresh?.(selectedIndex);
}

export function resetDiffRuntimeState() {
    diffRuntimeState.diffModalClose?.();
    diffRuntimeState.currentMessage = null;
    diffRuntimeState.diffRelatedRuleMode = false;
    diffRuntimeState.diffPickMode = false;
    diffRuntimeState.diffFilterEnabled = false;
    diffRuntimeState.diffFilterPanelOpen = false;
    diffRuntimeState.diffSelectedSources = [];
    diffRuntimeState.diffNavIndex = -1;
    diffRuntimeState.diffSearchMode = false;
    diffRuntimeState.diffSearchQuery = '';
    diffRuntimeState.diffSearchIndexes = [];
    diffRuntimeState.diffSearchIndex = -1;
    diffRuntimeState.diffOnlyMatches = true;
}

export function getDiffComparisonForMessage(index, section) {
    const msg = getAppContext().chat?.[index];
    const meta = getMessageDiffMeta(msg);
    if (!meta) return null;
    if (section === 'ai') {
        return meta.aiMes === null ? null : { oldText: meta.originalMes, newText: meta.aiMes, aiUnchanged: meta.aiUnchanged };
    }
    if (section === 'program') {
        return { oldText: meta.aiMes ?? meta.originalMes, newText: meta.programMes };
    }
    // 手改只展示「插件结果 → 当前正文」的差异，不参与撤回。
    return section === 'manual'
        ? { oldText: meta.programMes, newText: String(msg?.mes ?? '') }
        : null;
}
