/** Owns the rule group and mapping editors and their transient drafts. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { rulesUiState } from './state.js';
import { showRiskConfirmModal } from '../ui/notifications.js';
import { parseInputToWords, ruleRisk } from './model.js';
import { clearRuleSearchEditFlow, openRuleSearchModal } from './search.js';
import { formatReplacementCandidatePreview, getRewriteMode, getRulePreviewTagText, getRuleReplacementPreviewText, getRuleSourcePreviewText } from './view.js';
import { safeHtml } from '../ui/html.js';
import { closeModal, openModal } from '../ui/modal.js';
import { cloneJson } from '../util/primitives.js';

function normalizeReplacementList(replacements) {
    return Array.isArray(replacements) ? replacements.map((value) => String(value ?? '')) : [];
}

function getRegexReplacementEditIndex() {
    const rawIndex = Number($('#blai-modal-sub-rep').data('regex-edit-index'));
    return Number.isInteger(rawIndex) ? rawIndex : -1;
}

function getRegexReplacementChipValues() {
    const chips = $('#blai-modal-sub-regex-list').children('.blai-regex-replacement-chip');
    return Array.from(chips, chip => String($(chip).data('value') ?? ''));
}

function buildRegexReplacementChip(value = '') {
    const normalizedValue = String(value ?? '');
    const preview = formatReplacementCandidatePreview(normalizedValue);
    const $chip = $(`
        <div class="blai-regex-replacement-chip" data-index="0">
            <button type="button" class="blai-regex-replacement-chip-main" data-index="0" title="点击编辑替换项"></button>
            <button type="button" class="blai-regex-replacement-chip-remove" data-index="0" title="删除替换项">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `);
    $chip.data('value', normalizedValue);
    $chip.find('.blai-regex-replacement-chip-main').html(preview).attr('title', normalizedValue || '点击编辑替换项');
    return $chip;
}

function appendRegexReplacementInputs(values = [], options = {}) {
    const normalizedValues = normalizeReplacementList(values);
    const { sync = true } = options;
    if (normalizedValues.length === 0) return $();

    const $container = $('#blai-modal-sub-regex-list');
    const fragment = document.createDocumentFragment();
    const nodes = [];
    normalizedValues.forEach((value) => {
        const node = buildRegexReplacementChip(value)[0];
        nodes.push(node);
        fragment.appendChild(node);
    });
    $container.append(fragment);
    if (sync) syncRegexReplacementInputState();
    return $(nodes);
}

function syncRegexReplacementInputState() {
    const $container = $('#blai-modal-sub-regex-list');
    const $textarea = $('#blai-modal-sub-rep');
    $container.children('.blai-regex-replacement-empty').remove();
    const $items = $container.children('.blai-regex-replacement-chip');
    let editIndex = getRegexReplacementEditIndex();
    if (editIndex >= $items.length) {
        editIndex = -1;
        $textarea.data('regex-edit-index', -1);
    }
    $items.each((index, element) => {
        const $element = $(element);
        $element.attr('data-index', index);
        $element.toggleClass('is-active', index === editIndex);
        $element.find('.blai-regex-replacement-chip-main').attr('data-index', index);
        $element.find('.blai-regex-replacement-chip-remove').attr('data-index', index);
    });
    const isEditing = editIndex >= 0;
    const defaultPlaceholder = String($textarea.data('regex-default-placeholder') || '');
    const editPlaceholder = String($textarea.data('regex-edit-placeholder') || defaultPlaceholder);
    const isRegexEditorVisible = !$('#blai-modal-sub-regex-actions').prop('hidden');
    if ($items.length === 0 && isRegexEditorVisible) {
        $container.append(`
            <div class="blai-regex-replacement-empty" aria-live="polite">
                <i class="fas fa-eraser"></i>
                <span>未添加替换项。</span>
            </div>
        `);
    }
    $container.prop('hidden', $items.length === 0 && !isRegexEditorVisible);
    $('#blai-modal-sub-regex-recognize').text(isEditing ? '更新替换项' : '按行识别');
    $textarea.attr('placeholder', isEditing ? editPlaceholder : defaultPlaceholder);
}

export function removeRegexReplacementInput(index) {
    const normalizedIndex = Number(index);
    const $items = $('#blai-modal-sub-regex-list').children('.blai-regex-replacement-chip');
    if (!Number.isInteger(normalizedIndex) || normalizedIndex < 0 || normalizedIndex >= $items.length) return;
    const currentEditIndex = getRegexReplacementEditIndex();
    $items.eq(normalizedIndex).remove();
    if (currentEditIndex === normalizedIndex) {
        $('#blai-modal-sub-rep').data('regex-edit-index', -1);
    } else if (currentEditIndex > normalizedIndex) {
        $('#blai-modal-sub-rep').data('regex-edit-index', currentEditIndex - 1);
    }
    syncRegexReplacementInputState();
}

export function startEditingRegexReplacementInput(index) {
    const normalizedIndex = Number(index);
    const values = getRegexReplacementChipValues();
    if (!Number.isInteger(normalizedIndex) || normalizedIndex < 0 || normalizedIndex >= values.length) return false;
    $('#blai-modal-sub-rep').val(values[normalizedIndex]).data('regex-edit-index', normalizedIndex);
    syncRegexReplacementInputState();
    return true;
}

export function recognizeRegexReplacementInput() {
    const $textarea = $('#blai-modal-sub-rep');
    const draft = String($textarea.val() ?? '');
    if (draft.trim() === '') return { ok: false, reason: 'empty' };

    const editIndex = getRegexReplacementEditIndex();
    const $items = $('#blai-modal-sub-regex-list').children('.blai-regex-replacement-chip');
    if (editIndex >= 0 && editIndex < $items.length) {
        const $item = $items.eq(editIndex);
        $item.data('value', draft);
        $item.find('.blai-regex-replacement-chip-main')
            .html(formatReplacementCandidatePreview(draft))
            .attr('title', draft || '点击编辑替换项');
        $textarea.val('').data('regex-edit-index', -1);
        syncRegexReplacementInputState();
        return { ok: true, mode: 'update' };
    }

    const lines = draft.replace(/\r/g, '').split('\n').map((line) => (line.trim() === '' ? '' : line));
    if (lines.length === 0) return { ok: false, reason: 'empty' };
    appendRegexReplacementInputs(lines, { sync: false });
    $textarea.val('').data('regex-edit-index', -1);
    syncRegexReplacementInputState();
    return { ok: true, mode: 'append', count: lines.length };
}

export function hasPendingRegexReplacementInput() {
    const draft = String($('#blai-modal-sub-rep').val() ?? '');
    if (draft.trim() === '') return false;
    const editIndex = getRegexReplacementEditIndex();
    const values = getRegexReplacementChipValues();
    return editIndex < 0 || editIndex >= values.length || draft !== values[editIndex];
}

export function setSingleRuleReplacementEditor(mode, replacements = []) {
    const normalized = normalizeReplacementList(replacements);
    const isRegexMode = mode === 'regex';
    const $textarea = $('#blai-modal-sub-rep');
    const $actions = $('#blai-modal-sub-regex-actions');
    const $list = $('#blai-modal-sub-regex-list');
    $textarea.data('regex-edit-index', -1);

    if (isRegexMode) {
        $textarea.val('');
        $list.empty();
        appendRegexReplacementInputs(normalized, { sync: false });
        $actions.prop('hidden', false);
        syncRegexReplacementInputState();
        return;
    }

    $list.empty().prop('hidden', true);
    $actions.prop('hidden', true);
    $textarea
        .val(normalized.join(mode === 'text' ? ', ' : '\n'))
        .removeData('regex-default-placeholder')
        .removeData('regex-edit-placeholder');
}

export function getSingleRuleReplacementValues(mode) {
    if (mode === 'regex') {
        return getRegexReplacementChipValues();
    }

    const rawValue = String($('#blai-modal-sub-rep').val() ?? '');
    return parseInputToWords(rawValue, mode === 'text' ? 'text' : 'regex', { isTarget: false });
}

function subruleToggleTitle(enabled) {
    return enabled ? '停用此条规则' : '启用此条规则';
}

export function applySubruleEnabledStateToDom(toggle) {
    toggle.closest('.blai-subrule-card').classList.toggle('blai-is-disabled', !toggle.checked);
    toggle.closest('label').title = subruleToggleTitle(toggle.checked);
}

export function renderSubrulesToModal() {
    const container = $('#blai-edit-subrules-container');
    if (!container.length) return;
    if (rulesUiState.currentEditingSubrules.length === 0) {
        container.html('<div class="blai-subrule-empty">组内暂无规则，请点击下方“添加规则”</div>');
        return;
    }

    const html = rulesUiState.currentEditingSubrules.map((sub, i) => {
        const mode = sub.mode || 'text';
        const remark = String(sub.remark || '').trim();
        const subEnabled = sub.enabled !== false;
        const checkedAttr = subEnabled ? 'checked' : '';
        const moveUpDisabled = i === 0 ? 'disabled' : '';
        const moveDownDisabled = i === rulesUiState.currentEditingSubrules.length - 1 ? 'disabled' : '';

        const badgeText = getRulePreviewTagText(mode);
        const badgeHTML = `<span class="blai-mapping-badge blai-mode-${mode}">${badgeText}</span>`;

        const tPreview = getRuleSourcePreviewText(sub);
        const rPreview = getRuleReplacementPreviewText(sub);
        const rewriteBadge = getRewriteMode(sub) === 'ai'
            ? '<span class="blai-mapping-badge blai-mode-ai">AI 改写</span>'
            : '';

        let remarkHTML = '';
        if (remark) {
            remarkHTML = `
                <div class="blai-subrule-remark" style="margin-top: 8px; padding-top: 10px; border-top: 1px dotted color-mix(in srgb, var(--text-main) 35%, color-mix(in srgb, var(--bg-base) 12%, transparent)); font-size: calc(12px * var(--blai-ui-font-scale, 1)); color: var(--text-secondary); font-style: italic;">
                    <i class="fas fa-info-circle" style="margin-right: 4px;"></i>${safeHtml(remark)}
                </div>
            `;
        }

        return `
            <div class="blai-subrule-card ${subEnabled ? '' : 'blai-is-disabled'}">
                <div class="blai-subrule-header">
                    <div class="blai-subrule-badges">
                        <label class="blai-checkbox-label blai-subrule-enable-label" title="${subruleToggleTitle(subEnabled)}">
                            <input type="checkbox" class="blai-subrule-toggle" data-index="${i}" aria-label="启用第 ${i + 1} 条规则" ${checkedAttr}>
                            <span class="blai-custom-checkbox" aria-hidden="true"></span>
                        </label>
                        <span>第 ${i + 1} 条</span> ${badgeHTML}
                        ${rewriteBadge}
                    </div>
                    <div class="blai-subrule-btn-group">
                        <button class="blai-move-subrule-up-btn blai-icon-btn" data-index="${i}" title="上移" ${moveUpDisabled}><i class="fas fa-arrow-up"></i></button>
                        <button class="blai-move-subrule-down-btn blai-icon-btn" data-index="${i}" title="下移" ${moveDownDisabled}><i class="fas fa-arrow-down"></i></button>
                        <button class="blai-edit-subrule-btn blai-icon-btn" data-index="${i}" title="独立编辑"><i class="fas fa-pen"></i></button>
                        <button class="blai-del-subrule-btn blai-icon-btn blai-danger-btn" data-index="${i}" title="删除"><i class="fas fa-trash"></i></button>
                        <button class="blai-remark-subrule-btn blai-icon-btn" data-index="${i}" title="快捷修改备注"><i class="fas fa-comment-dots"></i></button>
                    </div>
                </div>
                <div class="blai-subrule-preview">
                    <span class="blai-subrule-preview-source">${tPreview}</span>
                    <i class="fas fa-arrow-right" style="color: var(--text-secondary); font-size: calc(12px * var(--blai-ui-font-scale, 1)); margin: 0 6px;"></i>
                    <span class="blai-subrule-preview-replacement">${rPreview}</span>
                </div>
                ${remarkHTML}
            </div>
        `;
    }).join('');

    container.html(html);
}

function groupSnapshot() {
    return JSON.stringify([$('#blai-edit-name').val(), rulesUiState.currentEditingSubrules]);
}

function ruleSnapshot() {
    const values = ['mode', 'rewrite-mode', 'target', 'rep', 'remark', 'ai-prompt']
        .map(id => $('#blai-modal-sub-' + id).val());
    return JSON.stringify([...values, getSingleRuleReplacementValues(values[0])]);
}

export function clearSample(reset = false) {
    if (reset) {
        $('#blai-match-sample').val('');
        $('#blai-rule-sample').prop('open', false);
    }
    $('#blai-match-highlight').html('');
    $('#blai-match-preview').text('');
    $('#blai-match-count').text('');
}

export function refreshReplacementRisk() {
    clearSample();
    const mode = $('#blai-modal-sub-mode').val();
    const rewriteMode = $('#blai-modal-sub-rewrite-mode').val();
    const replacements = getSingleRuleReplacementValues(mode);
    const risk = ruleRisk(null, { replacements, rewriteMode });
    const message = mode === 'regex' && hasPendingRegexReplacementInput()
        ? '有候选尚未识别或更新，请先处理输入框里的内容'
        : risk ? (rewriteMode === 'ai' ? '当前候选可能在程序回退时删除命中的文字' : '当前替换可能删除命中的文字')
            : replacements.length > 1 ? '已设置 ' + replacements.length + ' 项候选，每次随机选一项' : '';
    $('#blai-modal-sub-risk').text(message).prop('hidden', !message);
}

function discardDraft(item) {
    return showRiskConfirmModal('“' + item + '”有尚未应用的修改，确定放弃吗？',
        { cancelLabel: '继续编辑', confirmLabel: '放弃修改' });
}

export async function closeSingleRuleModal() {
    const before = ruleSnapshot();
    if (before !== rulesUiState.initialRule && (!await discardDraft('当前规则') || before !== ruleSnapshot())) return;
    if (!rulesUiState.searchEditFlow.active) {
        closeModal('#blai-subrule-edit-modal');
        return;
    }
    const returnMode = rulesUiState.searchEditFlow.returnMode;
    closeModal('#blai-subrule-edit-modal', { restoreFocus: false });
    if (returnMode === 'subrule' || returnMode === 'related') {
        closeModal('#blai-rule-edit-modal', { restoreFocus: false });
        clearRuleSearchEditFlow();
        if (returnMode === 'subrule') openRuleSearchModal();
        else $('#blai-diff-modal-close').trigger('focus');
        return;
    }
    // A nested editor opened from a group search also returns to that group.
}

export function openSingleRuleModal(index, options = {}) {
    rulesUiState.currentSubruleEditIndex = index;
    let mode = 'simple';
    let tStr = '';
    let replacements = [];
    let remark = '';
    let rewriteMode = 'program';
    let aiPromptTemplate = '';

    if (index >= 0 && rulesUiState.currentEditingSubrules[index]) {
        const sub = rulesUiState.currentEditingSubrules[index];
        mode = sub.mode || 'simple';
        tStr = (sub.targets || []).join(mode === 'text' ? ', ' : '\n');
        replacements = Array.isArray(sub.replacements) ? sub.replacements : [];
        remark = sub.remark || '';
        rewriteMode = getRewriteMode(sub);
        aiPromptTemplate = String(sub.aiPromptTemplate || '');
    }

    $('#blai-modal-sub-mode').val(mode).data('current-mode', mode);
    $('#blai-modal-sub-rewrite-mode').val(rewriteMode);
    $('#blai-modal-sub-target').val(tStr);
    setSingleRuleReplacementEditor(mode, replacements);
    $('#blai-modal-sub-remark').val(remark);
    $('#blai-modal-sub-ai-prompt').val(aiPromptTemplate);

    $('#blai-modal-sub-mode').trigger('change');
    $('#blai-modal-sub-rewrite-mode').trigger('change');
    clearSample(true);
    refreshReplacementRisk();
    $('#blai-modal-sub-save').text(options.hideEditModal ? '应用到当前规则集' : '应用到规则组');
    rulesUiState.initialRule = ruleSnapshot();
    if (options.hideEditModal === true) closeModal('#blai-rule-edit-modal', { restoreFocus: false });
    openModal('#blai-subrule-edit-modal', {
        focusSelector: '#blai-modal-sub-target',
        guardClose: true,
        onRequestClose: closeSingleRuleModal,
        onDispose: () => {
            clearSample(true);
            rulesUiState.initialRule = '';
        },
    });
}

export async function closeEditModal() {
    const before = groupSnapshot();
    if (before !== rulesUiState.initialGroup && (!await discardDraft('当前规则组') || before !== groupSnapshot())) return;
    const shouldReturnToSearch = rulesUiState.searchEditFlow.active
        && rulesUiState.searchEditFlow.returnMode === 'group';
    closeModal('#blai-rule-edit-modal', { restoreFocus: !shouldReturnToSearch });
    if (shouldReturnToSearch) {
        clearRuleSearchEditFlow();
        openRuleSearchModal();
    }
}

export function openEditModal(index = -1, options = {}) {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const { source = 'main', returnMode = 'group', subRuleIndex = -1 } = options;
    rulesUiState.currentEditingIndex = index;
    rulesUiState.editingSource = {
        preset: settings.activePreset, rules: settings.rules, original: JSON.stringify(settings.rules[index]),
    };
    if (source === 'search') {
        rulesUiState.searchEditFlow.active = true;
        rulesUiState.searchEditFlow.returnMode = returnMode;
        rulesUiState.searchEditFlow.ruleIndex = index;
        rulesUiState.searchEditFlow.subRuleIndex = subRuleIndex;
    } else {
        clearRuleSearchEditFlow();
    }
    const modal = $('#blai-rule-edit-modal');

    if (index === -1) {
        $('#blai-edit-modal-title').html('<i class="fas fa-folder-plus"></i> 新建规则组');
        $('#blai-edit-name').val('');
        rulesUiState.currentEditingSubrules = [{ targets: [], replacements: [], mode: 'simple', enabled: true, isEditing: false }];
    } else {
        const rule = settings.rules[index];
        $('#blai-edit-modal-title').html('<i class="fas fa-pen"></i> 编辑规则组');
        $('#blai-edit-name').val(rule.name || '');
        rulesUiState.currentEditingSubrules = cloneJson(rule.subRules || []);
        rulesUiState.currentEditingSubrules.forEach((sub) => {
            if (sub.enabled === undefined) sub.enabled = true;
            sub.isEditing = false;
        });
    }

    renderSubrulesToModal();
    rulesUiState.initialGroup = groupSnapshot();
    openModal(modal, { focusSelector: '#blai-edit-name', guardClose: true, onRequestClose: closeEditModal });
}
