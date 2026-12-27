/** Owns rule editor actions and saving draft groups and mappings. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { inspectLatestAiRuleHits } from '../aiRewrite/targets.js';
import { refreshDiffViewer } from '../diff/state.js';
import { markRulesDataDirty, rulesUiState } from './state.js';
import { getRuleActivationWarning, isRuleActivationWarningEnabled, normalizeRuleActivationSafety, parseInputToWords } from './model.js';
import { validateSimpleTargetInputs } from './engine.js';
import { validateRegexTargetInput } from './regex.js';
import { confirmAction, showRiskInfoModal, showToast } from '../ui/notifications.js';
import { closeModal } from '../ui/modal.js';
import { bindRuleBatchEvents } from './batch.js';
import { bindRuleSearchEvents, clearRuleSearchEditFlow, openRuleSearchModal, renderRuleSearchModal } from './search.js';
import { safeHtml } from '../ui/html.js';
import { testRuleSample } from './inspection.js';
import { focusLatestRuleCard, showRuleReport, applyRuleDisplaySort, renderTags, toggleRulePreview } from './view.js';
import {
    applySubruleEnabledStateToDom,
    clearSample,
    refreshReplacementRisk,
    closeEditModal,
    closeSingleRuleModal,
    getSingleRuleReplacementValues,
    hasPendingRegexReplacementInput,
    openEditModal,
    openSingleRuleModal,
    recognizeRegexReplacementInput,
    removeRegexReplacementInput,
    renderSubrulesToModal,
    setSingleRuleReplacementEditor,
    startEditingRegexReplacementInput,
} from './editorView.js';

function isSearchGroupEditFlow() {
    return rulesUiState.searchEditFlow.active === true && rulesUiState.searchEditFlow.returnMode === 'group';
}

function isSearchDirectSubruleFlow() {
    return rulesUiState.searchEditFlow.active === true && rulesUiState.searchEditFlow.returnMode === 'subrule';
}

function isRelatedDirectSubruleFlow() {
    return rulesUiState.searchEditFlow.active === true && rulesUiState.searchEditFlow.returnMode === 'related';
}

function openRuleEditTarget(ruleIndex, subRuleIndex, returnMode) {
    openEditModal(ruleIndex, { source: 'search', returnMode, subRuleIndex });
    if (subRuleIndex >= 0 && returnMode !== 'group') {
        openSingleRuleModal(subRuleIndex, { hideEditModal: true });
    }
}

function saveCurrentEditingRule(options = {}) {
    const {
        toastMessage = '修改已生效，记得更新或另存规则集',
        focusLatest = true,
    } = options;
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const rules = settings.rules || [];
    const source = rulesUiState.editingSource;
    if (source?.rules !== rules || source.preset !== settings.activePreset
        || source.original !== JSON.stringify(rules[rulesUiState.currentEditingIndex])) {
        showToast('当前规则集或规则组已变化，请复制需要保留的内容后重新打开编辑');
        return { ok: false };
    }
    const isCreatingNewRule = rulesUiState.currentEditingIndex === -1;
    const nameVal = String($('#blai-edit-name').val() || '').trim();
    const validSubrules = rulesUiState.currentEditingSubrules.filter(sub => sub.targets && sub.targets.length > 0);

    if (validSubrules.length === 0) {
        showToast('请至少添加一条含查找内容的规则');
        return { ok: false };
    }

    const previousRule = rulesUiState.currentEditingIndex !== -1 ? rules[rulesUiState.currentEditingIndex] : null;
    const isEnabled = previousRule?.enabled !== false;
    const activationWarning = getRuleActivationWarning(previousRule);
    const activationWarningEnabled = isRuleActivationWarningEnabled(previousRule);

    const fallbackName = rulesUiState.currentEditingIndex !== -1
        ? (rules[rulesUiState.currentEditingIndex]?.name || `规则组 ${rulesUiState.currentEditingIndex + 1}`)
        : `规则组 ${rules.length + 1}`;
    const newRule = normalizeRuleActivationSafety({
        name: nameVal || fallbackName,
        subRules: validSubrules,
        activationWarning,
        activationWarningEnabled,
        enabled: activationWarningEnabled ? false : isEnabled,
    });

    if (rulesUiState.currentEditingIndex === -1) rules.push(newRule);
    else rules[rulesUiState.currentEditingIndex] = newRule;

    markRulesDataDirty();
    saveSettingsDebounced();
    renderTags();
    if (isCreatingNewRule && focusLatest) {
        window.setTimeout(() => {
            focusLatestRuleCard();
        }, 50);
    }
    renderRuleSearchModal();
    if (activationWarningEnabled) showToast('已应用修改，高风险组已停用。请确认风险后重新启用并保存规则集');
    else if (toastMessage) showToast(toastMessage);
    return { ok: true, isCreatingNewRule, rule: newRule };
}

function formatRegexTargetError(error) {
    return `第 ${error.line} 行：${error.message}`;
}

function clearRegexTargetValidationState() {
    $('#blai-modal-sub-target').removeClass('blai-invalid').removeAttr('aria-invalid');
    $('#blai-modal-sub-target-error').removeClass('is-visible').text('');
}

function applyRegexTargetValidationError(error) {
    const message = formatRegexTargetError(error);
    $('#blai-modal-sub-target').addClass('blai-invalid').attr('aria-invalid', 'true');
    $('#blai-modal-sub-target-error').addClass('is-visible').text(message);
    return message;
}

const subruleModeUIMap = {
    simple: {
        hint: '适合批量覆盖相近表达，支持 {} 组合和 * 通配',
        targetPlaceholder: "简易语法 (每行一条)\n? 让前一个字符可选\n例如：{宛若,如同}{神明,恶魔}?",
        replacementPlaceholder: '替换项（每行一条）',
    },
    text: {
        hint: '按普通词组逐项替换，适合稳定短语，长词会优先处理',
        targetPlaceholder: "被替换词汇 (逗号/空格分隔)\n例如：嘴角勾起, 并不存在",
        replacementPlaceholder: '替换项（逗号、顿号或换行分隔，保留词内空格）',
    },
    regex: {
        hint: '适合复杂匹配，可在本地替换模板中引用捕获组',
        targetPlaceholder: "正则匹配规则 (每行一条)\n支持裸模式 foo|bar 或 /foo|bar/gmu",
        replacementPlaceholder: '替换模板（每行一条，可用 $1、\\n）\n点“按行识别”后加入下方替换项',
        regexEditPlaceholder: "正在编辑替换项；可用 $1、\\n\n点“更新替换项”保存修改",
    },
};

function validateRegexTargetField(options = {}) {
    const mode = String($('#blai-modal-sub-mode').val() || '');
    if (mode !== 'regex') {
        clearRegexTargetValidationState();
        return { ok: true, parsed: [] };
    }

    const result = validateRegexTargetInput($('#blai-modal-sub-target').val());
    if (result.ok) {
        clearRegexTargetValidationState();
        return result;
    }

    const uiMessage = applyRegexTargetValidationError(result.error);
    if (options.focus === true) $('#blai-modal-sub-target').trigger('focus');
    if (options.toast === true) showToast(`正则规则有误：${uiMessage}`);
    return { ...result, uiMessage };
}

function validateSimpleTargetField(options = {}) {
    const targets = parseInputToWords($('#blai-modal-sub-target').val(), 'simple', { isTarget: true });
    const result = validateSimpleTargetInputs(targets);
    if (result.ok) {
        clearRegexTargetValidationState();
        return result;
    }

    const uiMessage = applyRegexTargetValidationError(result.error);
    if (options.focus === true) $('#blai-modal-sub-target').trigger('focus');
    if (options.toast === true) showToast(`简易规则有误：${uiMessage}`);
    return { ...result, uiMessage };
}

function applySubruleModeUI(rawMode) {
    const mode = subruleModeUIMap[rawMode] ? rawMode : 'simple';
    const config = subruleModeUIMap[mode];
    const previousMode = String($('#blai-modal-sub-mode').data('current-mode') || '');
    if (previousMode && previousMode !== mode) {
        const previousReplacements = getSingleRuleReplacementValues(previousMode);
        setSingleRuleReplacementEditor(mode, previousReplacements);
    }
    $('#blai-modal-sub-mode').data('current-mode', mode);
    $('#blai-modal-sub-target').attr('placeholder', config.targetPlaceholder);
    $('#blai-modal-sub-rep').attr('placeholder', config.replacementPlaceholder);
    if (mode === 'regex') {
        $('#blai-modal-sub-rep')
            .data('regex-default-placeholder', config.replacementPlaceholder)
            .data('regex-edit-placeholder', config.regexEditPlaceholder || config.replacementPlaceholder);
        const activeEditIndex = Number($('#blai-modal-sub-rep').data('regex-edit-index'));
        $('#blai-modal-sub-regex-recognize').text(activeEditIndex >= 0 ? '更新替换项' : '按行识别');
        $('#blai-modal-sub-rep').attr('placeholder', activeEditIndex >= 0
            ? (config.regexEditPlaceholder || config.replacementPlaceholder)
            : config.replacementPlaceholder);
    } else {
        $('#blai-modal-sub-rep')
            .removeData('regex-default-placeholder')
            .removeData('regex-edit-placeholder');
    }
    $('#blai-modal-sub-mode-hint').text(config.hint);
    validateRegexTargetField();
}

function applySubruleRewriteModeUI() {
    const rewriteMode = $('#blai-modal-sub-rewrite-mode').val() === 'ai' ? 'ai' : 'program';
    const isAiMode = rewriteMode === 'ai';
    $('#blai-modal-sub-rep-label').text(isAiMode ? '本地替换候选' : '替换为');
    $('#blai-modal-sub-rep-hint').text(isAiMode
        ? '不会把候选列表发送给 AI。多项时本地随机选一项。留空时，流式预览和程序回退会删除命中的文字'
        : '有多项时，每次命中随机选一项。留空会删除命中的文字');
    $('#blai-modal-sub-rewrite-hint').text(isAiMode
        ? '命中片段、上下文和改写要求会发给选定的 AI 接口。流式预览只用于临时显示'
        : '在本地替换命中文字，不调用 AI');
    $('#blai-modal-sub-ai-prompt-field').prop('hidden', !isAiMode);
    $('#blai-modal-sub-ai-prompt').prop('disabled', !isAiMode);
    $('#blai-modal-sub-ai-prompt-hint').text('通用风格由规则集提示词控制。若同一目标命中的所有规则都留空，内置提示词会要求 AI 保留原文');
}

function previewSample() {
    const source = String($('#blai-match-sample').val() || '');
    const mode = $('#blai-modal-sub-mode').val();
    const targets = parseInputToWords($('#blai-modal-sub-target').val(), mode, { isTarget: true });
    const ai = $('#blai-modal-sub-rewrite-mode').val() === 'ai';
    const replacements = getSingleRuleReplacementValues(mode);
    const status = $('#blai-match-count');
    clearSample();
    if (!source || !targets.length) return status.text('请填写查找内容和测试文本');
    if (mode === 'regex' && hasPendingRegexReplacementInput()) return status.text('请先按行识别或更新替换项');
    if (mode === 'regex' && !validateRegexTargetField().ok || mode === 'simple' && !validateSimpleTargetField().ok) {
        return status.text('请先修正查找内容');
    }
    try {
        const { ranges, preview } = testRuleSample(source, { targets, mode, replacements });
        let cursor = 0;
        const html = ranges.map(({ start, end }) => {
            const item = safeHtml(source.slice(cursor, start)) + '<mark>' + safeHtml(source.slice(start, end)) + '</mark>';
            cursor = end;
            return item;
        }).join('');
        $('#blai-match-highlight').html(html + safeHtml(source.slice(cursor)));
        const action = ai ? '程序回退示例' : '程序替换示例';
        const hint = !replacements.length || !replacements[0] ? ' · 删除命中文字' : replacements.length > 1 ? ' · 示例使用第一项' : '';
        status.text(`命中 ${ranges.length} 次 · ${action}${hint}`);
        $('#blai-match-preview').text(preview || '（替换后为空）');
    } catch (error) {
        status.text(error.message);
    }
}

export function bindRuleEvents() {
    const { extension_settings } = getAppContext();
    bindRuleBatchEvents();
    bindRuleSearchEvents(openRuleEditTarget);

    $(document).off('change', '#blai-rule-display-sort').on('change', '#blai-rule-display-sort', applyRuleDisplaySort);
    $(document).off('click', '#blai-rule-report-close').on('click', '#blai-rule-report-close', () => {
        $('#blai-rule-report').prop('hidden', true);
    });
    $(document).off('click', '.blai-report-locate').on('click', '.blai-report-locate', function() {
        const index = Number($(this).data('index'));
        const sub = Number($(this).data('sub-index'));
        if (!extension_settings[extensionName].rules[index]?.subRules?.[sub]) return;
        openEditModal(index);
        openSingleRuleModal(sub);
    });
    $(document).off('click', '#blai-test-rule').on('click', '#blai-test-rule', previewSample);
    $(document).off('click', '#blai-check-ai-rules').on('click', '#blai-check-ai-rules', () => {
        showRuleReport(inspectLatestAiRuleHits(), extension_settings[extensionName]);
    });
    $(document).off('click', '#blai-open-new-rule-btn').on('click', '#blai-open-new-rule-btn', () => openEditModal(-1));
    $(document).off('click keydown', '.blai-rule-risk-indicator').on('click keydown', '.blai-rule-risk-indicator', function(event) {
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();

        const rules = extension_settings[extensionName].rules || [];
        const index = Number($(this).data('index'));
        if (!Number.isInteger(index) || index < 0 || index >= rules.length) return;
        const rule = rules[index];
        const warning = getRuleActivationWarning(rule);
        if (!isRuleActivationWarningEnabled(rule) || !warning) return;
        showRiskInfoModal(warning);
    });
    $(document).off('click', 'button.blai-home-card-count').on('click', 'button.blai-home-card-count', function() {
        toggleRulePreview(this);
    });
    $(document).off('click', '.blai-home-rule-item').on('click', '.blai-home-rule-item', function() {
        if ($('#blai-purifier-popup').hasClass('blai-is-batch-mode')) {
            this.closest('.blai-home-card').querySelector('.batch-item-checkbox').click();
            return;
        }
        openEditModal($(this).data('index'));
        openSingleRuleModal($(this).data('sub-index'));
    });
    $(document).off('click', '.blai-rule-edit').on('click', '.blai-rule-edit', function() { openEditModal($(this).data('index')); });

    $(document).off('click', '#blai-add-subrule-btn').on('click', '#blai-add-subrule-btn', () => openSingleRuleModal(-1));

    $(document).off('change', '.blai-subrule-toggle').on('change', '.blai-subrule-toggle', function() {
        const index = Number($(this).data('index'));
        if (!Number.isInteger(index) || index < 0 || index >= rulesUiState.currentEditingSubrules.length) return;
        rulesUiState.currentEditingSubrules[index].enabled = this.checked;
        applySubruleEnabledStateToDom(this);
    });

    $(document).off('click', '.blai-move-subrule-up-btn').on('click', '.blai-move-subrule-up-btn', function() {
        const index = Number($(this).data('index'));
        if (index <= 0 || index >= rulesUiState.currentEditingSubrules.length) return;
        [rulesUiState.currentEditingSubrules[index - 1], rulesUiState.currentEditingSubrules[index]] = [rulesUiState.currentEditingSubrules[index], rulesUiState.currentEditingSubrules[index - 1]];
        renderSubrulesToModal();
    });

    $(document).off('click', '.blai-move-subrule-down-btn').on('click', '.blai-move-subrule-down-btn', function() {
        const index = Number($(this).data('index'));
        if (index < 0 || index >= rulesUiState.currentEditingSubrules.length - 1) return;
        [rulesUiState.currentEditingSubrules[index], rulesUiState.currentEditingSubrules[index + 1]] = [rulesUiState.currentEditingSubrules[index + 1], rulesUiState.currentEditingSubrules[index]];
        renderSubrulesToModal();
    });

    $(document).off('click', '.blai-del-subrule-btn').on('click', '.blai-del-subrule-btn', async function() {
        const index = Number($(this).data('index'));
        if (!Number.isInteger(index) || index < 0 || index >= rulesUiState.currentEditingSubrules.length) return;
        if (!await confirmAction('确定要从本组删除这条规则吗？')) return;
        rulesUiState.currentEditingSubrules.splice(index, 1);
        renderSubrulesToModal();
        showToast('词条删除成功');
    });

    $(document).off('click', '.blai-edit-subrule-btn').on('click', '.blai-edit-subrule-btn', function() {
        openSingleRuleModal($(this).data('index'));
    });

    $(document).off('click', '.blai-remark-subrule-btn').on('click', '.blai-remark-subrule-btn', function(e) {
        e.preventDefault();
        const index = $(this).data('index');
        const sub = rulesUiState.currentEditingSubrules[index];
        const newRemark = prompt("📝 快捷修改规则备注：\n(若不需要备注，请直接清空并点击确定)", sub.remark || '');

        if (newRemark !== null) {
            sub.remark = newRemark.trim();
            renderSubrulesToModal();
        }
    });

    $(document).off('input', '#blai-match-sample').on('input', '#blai-match-sample', () => clearSample());
    $(document).off('input', '#blai-modal-sub-rep').on('input', '#blai-modal-sub-rep', refreshReplacementRisk);
    $(document).off('change', '#blai-modal-sub-mode').on('change', '#blai-modal-sub-mode', function() {
        applySubruleModeUI(String($(this).val() || 'simple'));
        refreshReplacementRisk();
    });

    $(document).off('change', '#blai-modal-sub-rewrite-mode').on('change', '#blai-modal-sub-rewrite-mode', function() {
        applySubruleRewriteModeUI();
        refreshReplacementRisk();
    });

    $(document).off('input', '#blai-modal-sub-target').on('input', '#blai-modal-sub-target', () => {
        clearSample();
        if ($('#blai-modal-sub-mode').val() === 'regex') validateRegexTargetField();
    });

    $(document).off('click', '#blai-modal-sub-regex-recognize').on('click', '#blai-modal-sub-regex-recognize', () => {
        const result = recognizeRegexReplacementInput();
        refreshReplacementRisk();
        if (!result.ok) {
            $('#blai-modal-sub-rep').trigger('focus');
            return;
        }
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
        refreshReplacementRisk();
    });

    $(document).off('click', '#blai-modal-sub-save').on('click', '#blai-modal-sub-save', function() {
        const mode = String($('#blai-modal-sub-mode').val() || 'simple');
        const rewriteMode = $('#blai-modal-sub-rewrite-mode').val() === 'ai' ? 'ai' : 'program';
        const tStr = String($('#blai-modal-sub-target').val() || '');
        const remarkStr = String($('#blai-modal-sub-remark').val() || '').trim();
        const aiPromptTemplate = String($('#blai-modal-sub-ai-prompt').val() || '').trim();
        const isDirectSearchFlow = isSearchDirectSubruleFlow();
        const isRelatedFlow = isRelatedDirectSubruleFlow();

        if (mode === 'regex') {
            const validation = validateRegexTargetField();
            if (!validation.ok) {
                showToast(`正则规则有误：${validation.uiMessage || formatRegexTargetError(validation.error)}`);
                $('#blai-modal-sub-target').trigger('focus');
                return;
            }
        } else if (mode === 'simple') {
            const validation = validateSimpleTargetField();
            if (!validation.ok) {
                showToast(`简易规则有误：${validation.uiMessage || formatRegexTargetError(validation.error)}`);
                $('#blai-modal-sub-target').trigger('focus');
                return;
            }
        } else {
            clearRegexTargetValidationState();
        }

        if (mode === 'regex' && hasPendingRegexReplacementInput()) {
            showToast('替换框里还有未处理的内容，请先点右侧按钮。');
            $('#blai-modal-sub-rep').trigger('focus');
            return;
        }

        const targets = parseInputToWords(tStr, mode, { isTarget: true });
        const replacements = getSingleRuleReplacementValues(mode);

        if (targets.length === 0) {
            showToast("查找内容不能为空！");
            $('#blai-modal-sub-target').trigger('focus');
            return;
        }

        const previousSubRule = rulesUiState.currentSubruleEditIndex >= 0
            ? rulesUiState.currentEditingSubrules[rulesUiState.currentSubruleEditIndex]
            : null;
        const subRule = {
            targets,
            replacements,
            mode,
            rewriteMode,
            remark: remarkStr,
            aiPromptTemplate: rewriteMode === 'ai' ? aiPromptTemplate : '',
            enabled: previousSubRule?.enabled !== false,
        };

        if (rulesUiState.currentSubruleEditIndex === -1) {
            rulesUiState.currentEditingSubrules.push(subRule);
        } else {
            rulesUiState.currentEditingSubrules[rulesUiState.currentSubruleEditIndex] = subRule;
        }

        clearRegexTargetValidationState();
        if (isDirectSearchFlow || isRelatedFlow) {
            const saveResult = saveCurrentEditingRule({ toastMessage: '修改已生效，记得更新或另存规则集', focusLatest: false });
            if (!saveResult.ok) return;

            closeModal('#blai-subrule-edit-modal', { restoreFocus: false });
            closeModal('#blai-rule-edit-modal', { restoreFocus: false });
            clearRuleSearchEditFlow();
            if (isDirectSearchFlow) openRuleSearchModal();
            else if (isRelatedFlow) refreshDiffViewer();
            return;
        }

        closeModal('#blai-subrule-edit-modal');
        renderSubrulesToModal();

        if (rulesUiState.currentSubruleEditIndex === -1) {
            const container = $('#blai-edit-subrules-container');
            container.scrollTop(container[0].scrollHeight);
        }
    });

    $(document).off('click', '#blai-modal-sub-cancel').on('click', '#blai-modal-sub-cancel', () => {
        clearRegexTargetValidationState();
        closeSingleRuleModal();
    });

    $(document).off('click', '#blai-edit-cancel-x').on('click', '#blai-edit-cancel-x', () => {
        closeEditModal();
    });

    $(document).off('click', '#blai-edit-save').on('click', '#blai-edit-save', () => {
        const saveResult = saveCurrentEditingRule({ toastMessage: '修改已生效，记得更新或另存规则集', focusLatest: true });
        if (!saveResult.ok) return;
        closeModal('#blai-rule-edit-modal');
        if (isSearchGroupEditFlow()) {
            clearRuleSearchEditFlow();
            openRuleSearchModal();
        }
    });
}
