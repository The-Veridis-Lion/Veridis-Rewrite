/**
 * 负责规则/规则搜索/编辑器的 DOM 投影，以及临时编辑器展示状态。
 * 它不持久化规则变更。
 */

// 聚合出口：实现见同目录分块，接口不变。
export { clearRuleSearchEditFlow, syncRuleSearchInputUi, RULE_SEARCH_HISTORY_LIMIT, syncRuleEditFilterUi, closeRuleEditFilterMenu, toggleRuleEditFilterMenu, RULE_EDIT_FILTER_LABELS, focusLatestRuleCard, openTransferModal, closeTransferModal, closeRuleSearchPopover, resetRuleSearchState, normalizeRuleSearchHistory, hydrateRuleSearchHistory, pushRuleSearchHistory, removeRuleSearchHistoryItem, clearRuleSearchHistory } from './view/search.js';
export { renderRuleSearchModal, openRuleSearchModal, closeRuleSearchModal, removeRegexReplacementInput, startEditingRegexReplacementInput, recognizeRegexReplacementInput, hasPendingRegexReplacementInput, setSingleRuleReplacementEditor, getSingleRuleReplacementValues, renderTags } from './view/modal.js';
export { renderSubrulesToModal, openSingleRuleModal, openEditModal } from './view/panels.js';
export { openSubruleTransferModal, closeSubruleTransferModal, runSubruleTransfer, goSubruleTransferGroupStep, backSubruleTransferPresetStep } from './view/subrule-transfer.js';
export { setupSubruleModeSheet, syncSubruleModeSheetUi, openSubruleModeSheet, closeSubruleModeSheet } from './view/mode-sheet.js';
