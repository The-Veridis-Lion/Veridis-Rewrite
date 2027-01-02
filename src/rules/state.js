import { markPresetsUiDirty } from '../presets/state.js';

// 在一个失效边界下负责最终 Program 与流式处理器集合。
// 持久化的规则仍在扩展设置中。
export const programRuntimeState = {
    activeProcessors: [],
    streamingProcessors: [],
    isRegexDirty: true,
};

// 独立于 Program 缓存，负责临时的规则 UI/编辑会话。
export const rulesUiState = {
    rulesUiDirty: true,
    ruleSearchKeyword: '',
    ruleSearchDraftKeyword: '',
    ruleSearchHasSearched: false,
    ruleSearchExpandedMenuKey: '',
    ruleSearchExpandedGroups: [],
    ruleSearchHistory: [],
    // 同一轮连续输入只保留最终词；这些字段只存活于当前会话，不写设置。
    ruleSearchHistorySessionOpen: false,
    ruleSearchLastInputAt: 0,
    searchEditFlow: {
        active: false,
        returnMode: '',
        ruleIndex: -1,
        subRuleIndex: -1,
    },
    currentEditingIndex: -1,
    currentEditingFilter: 'all',
    currentEditingSubrules: [],
    // 打开分组编辑弹窗时的原始快照（名称 + 规则），用于关闭前判断是否有未保存改动。
    editGroupBaseline: null,
    // 打开子规则弹窗时的表单快照，用于叉号关闭前判断是否动过内容。
    subruleFormBaseline: null,
    currentSubruleEditIndex: -1,
    batchSelectedRuleIds: [],
    currentTransferRuleIndexes: [],
    currentTransferSubruleIndex: -1,
    // 分组排序弹窗草稿：数组项为 { index, enabled }，只在保存时写回真实 rules。
    groupSortDraft: null,
    groupSortBaseline: null,
};

export function markRegexDirty(dirty = true) {
    programRuntimeState.isRegexDirty = dirty;
}

export function markRulesUiDirty(dirty = true) {
    rulesUiState.rulesUiDirty = dirty;
}

// 规则/AI 改动落盘后立即把当前工作区写回预设快照的钩子。
// 由入口层注入以避开 state.js ↔ presets/application.js 的循环依赖；
// 这样「保存分组」「开关 AI 改写」等操作即改即存，切换预设不再出现未保存确认。
let activePresetSyncHook = null;
export function setActivePresetSyncHook(fn) {
    activePresetSyncHook = typeof fn === 'function' ? fn : null;
}

export function markRulesDataDirty(options = {}) {
    const { rulesUi = true, presetsUi = false } = options;
    markRegexDirty(true);
    if (rulesUi) markRulesUiDirty(true);
    if (presetsUi) markPresetsUiDirty(true);
    // 同步写回当前预设快照：编辑弹窗里的草稿不经过这里，只有真实落盘的改动才触发。
    if (options.syncPreset !== false && activePresetSyncHook) activePresetSyncHook();
}

// 分组编辑弹窗的未保存改动检测：把名称与规则列表归一化成可比较的字符串。
// isEditing 是纯 UI 标记（打开时统一置 false、保存后重建对象时可能丢失），不参与比较，
// 否则「打开→原样关闭」也会被误判为改动。
function canonicalizeGroupValue(value) {
    if (Array.isArray(value)) return value.map(canonicalizeGroupValue);
    if (value && typeof value === 'object') {
        const out = {};
        Object.keys(value).filter(k => k !== 'isEditing').sort().forEach((k) => {
            out[k] = canonicalizeGroupValue(value[k]);
        });
        return out;
    }
    return value;
}

function readCurrentGroupSnapshot() {
    const name = typeof $ !== 'undefined' && $('#blai-edit-name').length
        ? String($('#blai-edit-name').val() || '')
        : '';
    return JSON.stringify(canonicalizeGroupValue({ name, subrules: rulesUiState.currentEditingSubrules }));
}

/** 打开分组编辑弹窗、名称与规则都就位后调用，记录基线。 */
export function captureEditGroupBaseline() {
    rulesUiState.editGroupBaseline = readCurrentGroupSnapshot();
}

/** 关闭弹窗前判断名称或规则是否相对基线发生变化。 */
export function hasUnsavedEditGroupChanges() {
    if (rulesUiState.editGroupBaseline === null) return false;
    return rulesUiState.editGroupBaseline !== readCurrentGroupSnapshot();
}

/** 关闭弹窗后清空基线，避免影响下一次打开。 */
export function clearEditGroupBaseline() {
    rulesUiState.editGroupBaseline = null;
}

function readSubruleFormSnapshot() {
    const mode = String($('#blai-modal-sub-mode').val() || '');
    const rewriteMode = String($('#blai-modal-sub-rewrite-mode').val() || '');
    const target = String($('#blai-modal-sub-target').val() || '');
    const remark = String($('#blai-modal-sub-remark').val() || '');
    const aiPrompt = String($('#blai-modal-sub-ai-prompt').val() || '');
    const replacements = mode === 'regex'
        ? $('#blai-modal-sub-regex-list').children('.blai-regex-replacement-chip').map(function () { return String($(this).data('value') ?? ''); }).get()
        : String($('#blai-modal-sub-rep').val() || '');
    return JSON.stringify({ mode, rewriteMode, target, remark, aiPrompt, replacements });
}

/** 打开子规则弹窗并填完表单后调用，记录关闭前对比用的基线。 */
export function captureSubruleFormBaseline() {
    rulesUiState.subruleFormBaseline = readSubruleFormSnapshot();
}

/** 子规则表单相对打开时是否改过。 */
export function hasUnsavedSubruleChanges() {
    if (rulesUiState.subruleFormBaseline === null) return false;
    return rulesUiState.subruleFormBaseline !== readSubruleFormSnapshot();
}

/** 关闭子规则弹窗后清空基线。 */
export function clearSubruleFormBaseline() {
    rulesUiState.subruleFormBaseline = null;
}
