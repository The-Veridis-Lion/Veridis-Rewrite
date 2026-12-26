/** 规则事件：modalAction。实现从原 events.js 拆出，对外仍从 events.js 的 bindRuleEvents 进入。 */
import { isSearchGroupEditFlow, isSearchDirectSubruleFlow, isRelatedDirectSubruleFlow, saveCurrentEditingRule, formatRegexTargetError, clearRegexTargetValidationState, validateRegexTargetField, clearRegexTestArea } from './shared.js';
import { runRuleTransfer } from './ui.js';
import { refreshDiffViewer } from '../../diff/state.js';
import { rulesUiState, hasUnsavedEditGroupChanges, clearEditGroupBaseline, hasUnsavedSubruleChanges, clearSubruleFormBaseline } from '.././state.js';
import { parseInputToWords, normalizeTextSeparatorText } from '.././model.js';
import { showToast, showUnsavedChangesModal } from '../../ui/notifications.js';
import { getFadeDuration } from '../../ui/motion.js';
import { clearRuleSearchEditFlow, closeTransferModal, getSingleRuleReplacementValues, hasPendingRegexReplacementInput, openRuleSearchModal, renderSubrulesToModal, closeSubruleModeSheet } from '.././view.js';

/** 从子规则表单读取并校验规则；校验失败时已给出提示，返回 null。 */
function collectSubruleFromForm() {
    const mode = String($('#blai-modal-sub-mode').val() || 'simple');
    const rewriteMode = $('#blai-modal-sub-rewrite-mode').val() === 'ai' ? 'ai' : 'program';
    const tStr = String($('#blai-modal-sub-target').val() || '');
    const remarkStr = String($('#blai-modal-sub-remark').val() || '').trim();
    const aiPromptTemplate = String($('#blai-modal-sub-ai-prompt').val() || '').trim();

    if (mode === 'regex') {
        const validation = validateRegexTargetField();
        if (!validation.ok) {
            showToast(`正则表达式写法有误：${validation.uiMessage || formatRegexTargetError(validation.error)}`, undefined, 'error');
            $('#blai-modal-sub-target').trigger('focus');
            return null;
        }
    } else {
        clearRegexTargetValidationState();
    }

    if (mode === 'regex' && hasPendingRegexReplacementInput()) {
        showToast('请先识别替换内容', undefined, 'error');
        $('#blai-modal-sub-rep').trigger('focus');
        return null;
    }

    // 普通文本只认半角逗号+空格；保存时静默把输入框也回写成规范形式，不弹提示。
    if (mode === 'text') {
        const normalizedTarget = normalizeTextSeparatorText(tStr);
        const rawRep = String($('#blai-modal-sub-rep').val() ?? '');
        const normalizedRep = normalizeTextSeparatorText(rawRep);
        if (normalizedTarget !== tStr) $('#blai-modal-sub-target').val(normalizedTarget);
        if (normalizedRep !== rawRep) $('#blai-modal-sub-rep').val(normalizedRep);
    }

    const targets = parseInputToWords(tStr, mode, { isTarget: true });
    const replacements = getSingleRuleReplacementValues(mode);
    if (targets.length === 0) {
        showToast('请先填写查找内容。', undefined, 'error');
        $('#blai-modal-sub-target').trigger('focus');
        return null;
    }

    const previousSubRule = rulesUiState.currentSubruleEditIndex >= 0
        ? rulesUiState.currentEditingSubrules[rulesUiState.currentSubruleEditIndex]
        : null;
    return {
        targets,
        replacements,
        mode,
        rewriteMode,
        remark: remarkStr,
        aiPromptTemplate: rewriteMode === 'ai' ? aiPromptTemplate : '',
        enabled: previousSubRule?.enabled !== false,
    };
}

/** 把读到的子规则写回当前分组草稿，并清掉校验残留。 */
function writeSubruleToDraft(subRule) {
    if (rulesUiState.currentSubruleEditIndex === -1) {
        rulesUiState.currentEditingSubrules.push(subRule);
    } else {
        rulesUiState.currentEditingSubrules[rulesUiState.currentSubruleEditIndex] = subRule;
    }
    clearRegexTargetValidationState();
    clearRegexTestArea();
}

export function bindRuleModalActionEvents() {

    $(document).off('click', '#blai-modal-sub-save').on('click', '#blai-modal-sub-save', function() {
        closeSubruleModeSheet();
        const subRule = collectSubruleFromForm();
        if (!subRule) return;
        const isDirectSearchFlow = isSearchDirectSubruleFlow();
        const isRelatedFlow = isRelatedDirectSubruleFlow();
        writeSubruleToDraft(subRule);
        clearSubruleFormBaseline();
        if (isDirectSearchFlow || isRelatedFlow) {
            const saveResult = saveCurrentEditingRule({ toastMessage: '规则已保存', focusLatest: false });
            if (!saveResult.ok) return;
            $('#blai-subrule-edit-modal').fadeOut(150, () => {
                $('#blai-rule-edit-modal').hide();
                clearRuleSearchEditFlow();
                if (isDirectSearchFlow) openRuleSearchModal();
                else if (isRelatedFlow) refreshDiffViewer();
            });
            return;
        }

        $('#blai-subrule-edit-modal').fadeOut(getFadeDuration('out'));
        renderSubrulesToModal();
        // 普通编辑流程只把规则写进当前分组草稿，此前没有任何成功反馈；
        // 搜索直编/关联流程走上面的 saveCurrentEditingRule，已有吐司，不在此重复。
        showToast('规则已保存', undefined, 'success');

        if (rulesUiState.currentSubruleEditIndex === -1) {
            const container = $('#blai-edit-subrules-container');
            container.scrollTop(container[0].scrollHeight);
        }
    });

    // 返回箭头：只关子规则弹窗，回到编辑分组。搜索直编 / 关联流程原本就搭了一层临时分组壳，
    // 「上一级」实际是搜索页或对比页，仍沿用原分支整条链回退。
    $(document).off('click', '#blai-modal-sub-back').on('click', '#blai-modal-sub-back', () => {
        closeSubruleModeSheet();
        clearRegexTargetValidationState();
        clearRegexTestArea();
        clearSubruleFormBaseline();
        if (isSearchDirectSubruleFlow() || isRelatedDirectSubruleFlow()) {
            const shouldReturnSearch = isSearchDirectSubruleFlow();
            $('#blai-subrule-edit-modal').fadeOut(150, () => {
                $('#blai-rule-edit-modal').hide();
                clearRuleSearchEditFlow();
                if (shouldReturnSearch) openRuleSearchModal();
            });
            return;
        }
        $('#blai-subrule-edit-modal').fadeOut(getFadeDuration('out'));
    });

    // 叉号：关掉整条编辑链（子规则 + 编辑分组）。有改动时先走三选一提醒，没改动直接关。
    $(document).off('click', '#blai-modal-sub-cancel').on('click', '#blai-modal-sub-cancel', async () => {
        closeSubruleModeSheet();
        const hasChanges = hasUnsavedSubruleChanges() || hasUnsavedEditGroupChanges();
        if (hasChanges) {
            const choice = await showUnsavedChangesModal('规则或分组有未保存的改动。');
            if (choice === 'cancel') return;
            if (choice === 'save') {
                // 子规则表单的改动还没写回分组草稿，先提交再保存整个分组。
                if (hasUnsavedSubruleChanges()) {
                    const subRule = collectSubruleFromForm();
                    if (!subRule) return;
                    writeSubruleToDraft(subRule);
                }
                const saveResult = saveCurrentEditingRule({ toastMessage: '已保存规则分组', focusLatest: true });
                if (!saveResult.ok) return;
            }
        }
        clearRegexTargetValidationState();
        clearRegexTestArea();
        clearSubruleFormBaseline();
        const shouldReturnSearch = isSearchDirectSubruleFlow() || isSearchGroupEditFlow();
        const isRelatedFlow = isRelatedDirectSubruleFlow();
        $('#blai-subrule-edit-modal').fadeOut(150, () => {
            $('#blai-rule-edit-modal').hide();
            clearEditGroupBaseline();
            if (shouldReturnSearch || isRelatedFlow) {
                clearRuleSearchEditFlow();
                if (shouldReturnSearch) openRuleSearchModal();
            }
        });
    });

    const closeEditGroupModal = () => {
        $('#blai-rule-edit-modal').hide();
        clearEditGroupBaseline();
        if (isSearchGroupEditFlow()) {
            clearRuleSearchEditFlow();
            openRuleSearchModal();
        }
    };

    $(document).off('click', '#blai-edit-cancel-x').on('click', '#blai-edit-cancel-x', async () => {
        if (hasUnsavedEditGroupChanges()) {
            const choice = await showUnsavedChangesModal();
            if (choice === 'cancel') return; // 继续编辑
            if (choice === 'save') {
                const saveResult = saveCurrentEditingRule({ toastMessage: '已保存规则分组', focusLatest: true });
                if (!saveResult.ok) return; // 校验未通过，留在弹窗里改
            }
            // discard：直接关闭，不写回设置
        }
        closeEditGroupModal();
    });
    $(document).off('click', '#blai-transfer-cancel').on('click', '#blai-transfer-cancel', () => closeTransferModal());
    $(document).off('click', '#blai-transfer-copy').on('click', '#blai-transfer-copy', () => runRuleTransfer(false));
    $(document).off('click', '#blai-transfer-move').on('click', '#blai-transfer-move', () => runRuleTransfer(true));
    $(document).off('click', '#blai-rule-transfer-modal').on('click', '#blai-rule-transfer-modal', function(e) {
        if (e.target && e.target.id === 'blai-rule-transfer-modal') closeTransferModal();
    });

    $(document).off('click', '#blai-edit-save').on('click', '#blai-edit-save', () => {
        const saveResult = saveCurrentEditingRule({ toastMessage: '已保存规则分组', focusLatest: true });
        if (!saveResult.ok) return;
        clearEditGroupBaseline();
        $('#blai-rule-edit-modal').hide();
        if (isSearchGroupEditFlow()) {
            clearRuleSearchEditFlow();
            openRuleSearchModal();
        }
    });
}
