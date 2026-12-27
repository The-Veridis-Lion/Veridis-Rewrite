/** Owns rule search queries, results and routing to the selected editor. */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { repeatedTargets, ruleRisk } from './model.js';
import { rulesUiState } from './state.js';
import { getRulePreviewTagText, getRuleReplacementPreviewText, getRuleSourcePreviewText } from './view.js';
import { safeHtml } from '../ui/html.js';
import { closeModal, openModal } from '../ui/modal.js';

function getRuleSearchMenuKey(ruleIndex, subRuleIndex) {
    return `${ruleIndex}:${subRuleIndex}`;
}

function filters() {
    return ['kind', 'state', 'risk'].map(key => $('#blai-rule-filter-' + key).val() || '');
}

function matchSource(group, sub, keyword) {
    if (!keyword) return '';
    const fields = [['规则组', group.name], ['规则备注', sub.remark], ['查找内容', sub.targets?.join('\n')],
        [sub.rewriteMode === 'ai' ? '本地替换候选' : '替换内容', sub.replacements?.join('\n')],
        ['改写要求', sub.aiPromptTemplate]];
    return fields.find(([, text]) => String(text || '').toLowerCase().includes(keyword))?.[0];
}

function buildRuleSearchResults(keyword) {
    const normalizedKeyword = String(keyword || '').trim().toLowerCase();
    const [kind, state, risk] = filters();

    const { extension_settings } = getAppContext();
    const rules = extension_settings?.[extensionName]?.rules || [];
    const results = [];
    const repeated = risk === 'repeat' ? repeatedTargets(rules) : null;

    rules.forEach((rule, ruleIndex) => {
        (rule.subRules || []).forEach((sub, subRuleIndex) => {
            const ai = sub.rewriteMode === 'ai';
            const enabled = rule.enabled !== false && sub.enabled !== false;
            if (kind && kind !== (ai ? 'ai' : 'program')) return;
            if (state && (state === 'enabled') !== enabled) return;
            const warning = ruleRisk(rule, sub);
            if ((risk === 'risk' && !warning) || (repeated && !repeated.has(sub))) return;
            const source = matchSource(rule, sub, normalizedKeyword);
            if (normalizedKeyword && !source) return;
            const mode = sub.mode || 'text';
            results.push({
                key: getRuleSearchMenuKey(ruleIndex, subRuleIndex),
                ruleIndex,
                subRuleIndex,
                source, warning, remark: safeHtml(sub.remark || ''), kind: ai ? 'AI 改写' : '程序替换',
                groupName: safeHtml(rule.name || `规则组 ${ruleIndex + 1}`),
                tagText: getRulePreviewTagText(mode),
                sourcePreview: getRuleSourcePreviewText(sub),
                replacementPreview: getRuleReplacementPreviewText(sub),
                isEnabled: enabled,
            });
        });
    });

    return results;
}

export function clearRuleSearchEditFlow() {
    rulesUiState.searchEditFlow.active = false;
    rulesUiState.searchEditFlow.returnMode = '';
    rulesUiState.searchEditFlow.ruleIndex = -1;
    rulesUiState.searchEditFlow.subRuleIndex = -1;
}

function resetRuleSearchState() {
    for (const key of ['kind', 'state', 'risk']) $('#blai-rule-filter-' + key).val('');
    rulesUiState.ruleSearchKeyword = '';
    rulesUiState.ruleSearchDraftKeyword = '';
    rulesUiState.ruleSearchHasSearched = false;
    rulesUiState.ruleSearchExpandedMenuKey = '';
    clearRuleSearchEditFlow();
}

function syncRuleSearchInputUi(options = {}) {
    const { syncValue = false } = options;
    const draftKeyword = String(rulesUiState.ruleSearchDraftKeyword || '');
    const $input = $('#blai-rule-search-input');
    const $field = $input.closest('.blai-rule-search-field');
    const $clear = $('#blai-rule-search-clear');
    if (syncValue && $input.length) $input.val(draftKeyword);
    const hasValue = draftKeyword.length > 0;
    $field.toggleClass('has-value', hasValue);
    $clear.prop('hidden', !hasValue).toggleClass('is-visible', hasValue);
}

export function renderRuleSearchModal() {
    const $body = $('#blai-rule-search-body');
    if (!$body.length) return;

    const keyword = String(rulesUiState.ruleSearchKeyword || '').trim();
    syncRuleSearchInputUi();

    if (!keyword && !filters().some(Boolean)) {
        $body.html(`
            <div class="blai-rule-search-empty">
                <div class="blai-rule-search-empty-icon"><i class="fas fa-magnifying-glass"></i></div>
                <div class="blai-rule-search-empty-title">输入关键词或选择筛选条件</div>
                <div class="blai-rule-search-empty-text">可查规则组、备注、查找内容、替换候选及单条改写要求</div>
            </div>
        `);
        return;
    }

    const results = buildRuleSearchResults(keyword);
    if (results.length === 0) {
        $body.html(`
            <div class="blai-rule-search-empty">
                <div class="blai-rule-search-empty-icon"><i class="fas fa-circle-info"></i></div>
                <div class="blai-rule-search-empty-title">未找到匹配规则</div>
                <div class="blai-rule-search-empty-text">请检查关键词和筛选条件，或重置筛选</div>
            </div>
        `);
        return;
    }

    const html = results.map((item) => {
        const menuHtml = rulesUiState.ruleSearchExpandedMenuKey === item.key
            ? `
                <div class="blai-rule-search-menu">
                    <button type="button" class="blai-rule-search-menu-item" data-action="group" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
                        编辑规则组
                    </button>
                    <button type="button" class="blai-rule-search-menu-item" data-action="subrule" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
                        编辑规则
                    </button>
                </div>
            `
            : '';

        return `
            <div class="blai-rule-search-result-card ${item.isEnabled ? '' : 'blai-is-disabled'}" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
                <div class="blai-rule-search-result-head">
                    <div class="blai-rule-search-result-group">
                        <i class="fas fa-folder-open"></i>
                        ${item.groupName} · 第 ${item.subRuleIndex + 1} 条
                    </div>
                    <div class="blai-rule-search-menu-wrap">
                        <button type="button" class="blai-icon-btn blai-rule-search-menu-toggle" data-key="${item.key}" title="更多操作" aria-label="第 ${item.subRuleIndex + 1} 条规则操作" aria-expanded="${rulesUiState.ruleSearchExpandedMenuKey === item.key}">
                            <i class="fas fa-ellipsis"></i>
                        </button>
                        ${menuHtml}
                    </div>
                </div>
                <div class="blai-rule-result-meta">
                    <b>${item.remark}</b> ${item.kind} · ${item.isEnabled ? '已开启' : '已停用'}
                    ${item.source ? ' · 匹配' + item.source : ''} ${item.warning}
                </div>
                <div class="blai-rule-search-result-preview">
                    <span class="blai-tag">${item.tagText}</span>
                    <span class="blai-source">${item.sourcePreview}</span>
                    <i class="fas fa-arrow-right blai-arrow"></i>
                    <span class="blai-target">${item.replacementPreview}</span>
                </div>
            </div>
        `;
    }).join('');

    const hint = filters()[2] === 'repeat' ? ' · 已开启规则中相同语法与查找内容重复，请核对意图' : '';
    $body.html(`<div class="blai-rule-search-results"><small>共 ${results.length} 条${hint}</small>${html}</div>`);
}

export function openRuleSearchModal() {
    syncRuleSearchInputUi({ syncValue: true });
    renderRuleSearchModal();
    openModal('#blai-rule-search-modal', {
        focusSelector: '#blai-rule-search-input',
        onClose: () => closeRuleSearchModal({ reset: true }),
    });
}

export function closeRuleSearchModal(options = {}) {
    const { reset = false } = options;
    if (reset) {
        resetRuleSearchState();
        syncRuleSearchInputUi({ syncValue: true });
        renderRuleSearchModal();
    }
    closeModal('#blai-rule-search-modal');
}

function submitRuleSearch() {
    rulesUiState.ruleSearchDraftKeyword = String($('#blai-rule-search-input').val() || '');
    rulesUiState.ruleSearchKeyword = rulesUiState.ruleSearchDraftKeyword.trim();
    rulesUiState.ruleSearchHasSearched = rulesUiState.ruleSearchKeyword.length > 0;
    rulesUiState.ruleSearchExpandedMenuKey = '';
    renderRuleSearchModal();
}

export function bindRuleSearchEvents(openRuleEditTarget) {
    const { extension_settings } = getAppContext();

    for (const key of ['kind', 'state', 'risk']) {
        const selector = '#blai-rule-filter-' + key;
        $(document).off('change', selector).on('change', selector, submitRuleSearch);
    }
    $(document).off('click', '#blai-rule-filter-reset').on('click', '#blai-rule-filter-reset', () => {
        resetRuleSearchState();
        syncRuleSearchInputUi({ syncValue: true });
        renderRuleSearchModal();
    });
    $(document).off('click', '#blai-show-risk-rules').on('click', '#blai-show-risk-rules', () => {
        resetRuleSearchState();
        $('#blai-rule-filter-risk').val('risk');
        $('#blai-rule-filter-state').val('enabled');
        openRuleSearchModal();
    });
    $(document).off('click', '#blai-preset-search').on('click', '#blai-preset-search', () => {
        openRuleSearchModal();
    });

    $(document).off('click', '#blai-rule-search-back').on('click', '#blai-rule-search-back', () => {
        closeRuleSearchModal({ reset: true });
    });

    $(document).off('input', '#blai-rule-search-input').on('input', '#blai-rule-search-input', function() {
        rulesUiState.ruleSearchDraftKeyword = String($(this).val() || '');
        syncRuleSearchInputUi();
        if (rulesUiState.ruleSearchDraftKeyword.trim() !== '') return;
        rulesUiState.ruleSearchKeyword = '';
        rulesUiState.ruleSearchHasSearched = false;
        rulesUiState.ruleSearchExpandedMenuKey = '';
        renderRuleSearchModal();
    });

    $(document).off('keydown', '#blai-rule-search-input').on('keydown', '#blai-rule-search-input', function(e) {
        if (e.isComposing || e.originalEvent?.isComposing || e.key !== 'Enter') return;
        e.preventDefault();
        submitRuleSearch();
    });

    $(document).off('click', '#blai-rule-search-submit').on('click', '#blai-rule-search-submit', () => {
        submitRuleSearch();
    });

    $(document).off('click', '#blai-rule-search-clear').on('click', '#blai-rule-search-clear', () => {
        $('#blai-rule-search-input').val('');
        submitRuleSearch();
        $('#blai-rule-search-input').trigger('focus');
    });

    $(document).off('click', '.blai-rule-search-menu-toggle').on('click', '.blai-rule-search-menu-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const nextKey = String($(this).data('key') || '');
        rulesUiState.ruleSearchExpandedMenuKey = rulesUiState.ruleSearchExpandedMenuKey === nextKey ? '' : nextKey;
        renderRuleSearchModal();
    });

    $(document).off('click', '#blai-rule-search-modal .blai-rule-search-menu-item').on('click', '#blai-rule-search-modal .blai-rule-search-menu-item', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const action = String($(this).data('action') || '');
        const ruleIndex = Number($(this).attr('data-rule-index'));
        const subRuleIndex = Number($(this).attr('data-subrule-index'));
        const rules = extension_settings[extensionName].rules || [];
        if (!Number.isInteger(ruleIndex) || ruleIndex < 0 || ruleIndex >= rules.length) return;
        if (!Number.isInteger(subRuleIndex) || subRuleIndex < 0 || subRuleIndex >= (rules[ruleIndex]?.subRules || []).length) return;

        rulesUiState.ruleSearchExpandedMenuKey = '';
        closeRuleSearchModal();

        if (action === 'group') {
            openRuleEditTarget(ruleIndex, subRuleIndex, 'group');
            return;
        }

        if (action === 'subrule') {
            openRuleEditTarget(ruleIndex, subRuleIndex, 'subrule');
        }
    });

    $(document).off('click', '#blai-rule-search-modal').on('click', '#blai-rule-search-modal', function(e) {
        if ($(e.target).closest('.blai-rule-search-menu-wrap').length > 0) return;
        if (!rulesUiState.ruleSearchExpandedMenuKey) return;
        rulesUiState.ruleSearchExpandedMenuKey = '';
        renderRuleSearchModal();
    });
}
