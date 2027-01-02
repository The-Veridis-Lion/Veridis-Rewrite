/** view 的分块：modal。实现按依赖拓扑拆分，对外接口从同名 barrel 导出。 */
import { rulesUiState, markRulesUiDirty } from '../state.js';
import { closeMenuPopover, focusOnFinePointer } from '../../ui/popover.js';
import { getFadeDuration } from '../../ui/motion.js';
import { parseInputToWords, isRuleActivationWarningEnabled } from '../model.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { safeHtml } from '../../ui/html.js';
import { moveBoundaryAttr } from '../../ui/menuBoundary.js';
import { buildRuleSearchView, RULE_SEARCH_GROUP_ITEM_LIMIT, highlightSearchSnippet, syncRuleSearchInputUi, renderRuleSearchHistoryHtml, closeRuleSearchPopover, mountRuleSearchMenu, hydrateRuleSearchHistory, resetRuleSearchState, getRegexReplacementEditIndex, syncRegexReplacementInputState, getRegexReplacementChipValues, formatReplacementCandidatePreview, appendRegexReplacementInputs, normalizeReplacementList, formatReplacementPreview, getRewriteMode, getRulePreviewTagText, getRuleSourcePreviewText } from './search.js';
import { fitRuleSearchSnippets, observeRuleSearchSnippetFits, disconnectRuleSearchSnippetObserver } from './searchSnippetFit.js';

function renderSearchPreview(sourceRaw, sourcePreview, replacementRaw, replacementPreview, keyword) {
    return `
        <div class="blai-rule-search-result-preview">
            <span class="blai-source" title="${safeHtml(sourceRaw)}" data-blai-snippet-raw="${safeHtml(sourceRaw)}" data-blai-snippet-keyword="${safeHtml(keyword)}">${sourcePreview}</span>
            <i class="blai-ico blai-ico-arrow-right blai-arrow"></i>
            <span class="blai-target" title="${safeHtml(replacementRaw)}" data-blai-snippet-raw="${safeHtml(replacementRaw)}" data-blai-snippet-keyword="${safeHtml(keyword)}">${replacementPreview}</span>
        </div>`;
}

function renderSearchItemCard(item, keyword, { showGroup = true } = {}) {
    const menuHtml = rulesUiState.ruleSearchExpandedMenuKey === item.key
        ? `
            <div class="blai-rule-search-menu">
                <button type="button" class="blai-rule-search-menu-item" data-action="group" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
                    分组详情
                </button>
                <button type="button" class="blai-rule-search-menu-item" data-action="subrule" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
                    编辑条目
                </button>
            </div>
        `
        : '';
    const head = showGroup ? `
        <div class="blai-rule-search-result-head">
            <div class="blai-rule-search-result-group">
                <i class="blai-ico blai-ico-folder-open"></i>
                <span class="blai-rule-search-result-group-name" title="${safeHtml(item.groupRaw)}" data-blai-snippet-raw="${safeHtml(item.groupRaw)}" data-blai-snippet-keyword="${safeHtml(keyword)}">${item.groupName}</span>
                <span class="blai-tag">${item.tagText}</span>
            </div>
            <div class="blai-rule-search-menu-wrap">
                <button type="button" class="blai-icon-btn blai-rule-search-menu-toggle" data-key="${item.key}" title="更多操作">
                    <i class="blai-ico blai-ico-ellipsis-vertical"></i>
                </button>
                ${menuHtml}
            </div>
        </div>` : `
        <div class="blai-rule-search-result-head blai-rule-search-item-only-head">
            <span class="blai-tag">${item.tagText}</span>
            <div class="blai-rule-search-menu-wrap">
                <button type="button" class="blai-icon-btn blai-rule-search-menu-toggle" data-key="${item.key}" title="更多操作">
                    <i class="blai-ico blai-ico-ellipsis-vertical"></i>
                </button>
                ${menuHtml}
            </div>
        </div>`;
    return `
        <div class="blai-rule-search-result-card ${item.isEnabled ? '' : 'blai-is-disabled'}" data-rule-index="${item.ruleIndex}" data-subrule-index="${item.subRuleIndex}">
            ${head}
            ${renderSearchPreview(item.sourceRaw, item.sourcePreview, item.replacementRaw, item.replacementPreview, keyword)}
        </div>`;
}

function renderGroupHitCard(group, keyword) {
    const previewRows = group.previews.length
        ? `<div class="blai-rule-search-group-previews">${group.previews.map((preview) => renderSearchPreview(
            preview.sourceRaw, preview.sourcePreview, preview.replacementRaw, preview.replacementPreview, keyword)).join('')}</div>`
        : '';
    return `
        <div class="blai-rule-search-result-card blai-rule-search-group-card" data-rule-index="${group.ruleIndex}">
            <div class="blai-rule-search-result-head">
                <div class="blai-rule-search-result-group">
                    <i class="blai-ico blai-ico-folder-open"></i>
                    <span class="blai-rule-search-result-group-name" title="${safeHtml(group.groupRaw)}" data-blai-snippet-raw="${safeHtml(group.groupRaw)}" data-blai-snippet-keyword="${safeHtml(keyword)}">${group.groupName}</span>
                    <span class="blai-tag">分组 · ${group.count} 条</span>
                </div>
                <button type="button" class="blai-icon-btn blai-rule-search-open-group" data-action="group" data-rule-index="${group.ruleIndex}" data-subrule-index="-1" aria-label="打开分组详情" title="打开分组详情">
                    <i class="blai-ico blai-ico-chevron-right"></i>
                </button>
            </div>
            ${previewRows}
        </div>`;
}

function renderItemSections(items, keyword) {
    const sections = [];
    const byGroup = new Map();
    items.forEach((item) => {
        if (!byGroup.has(item.ruleIndex)) byGroup.set(item.ruleIndex, []);
        byGroup.get(item.ruleIndex).push(item);
    });
    byGroup.forEach((groupItems, ruleIndex) => {
        const groupRaw = groupItems[0].groupRaw;
        const expanded = rulesUiState.ruleSearchExpandedGroups.includes(ruleIndex);
        const visible = expanded ? groupItems : groupItems.slice(0, RULE_SEARCH_GROUP_ITEM_LIMIT);
        const rest = groupItems.length - visible.length;
        const action = rest > 0
            ? `<button type="button" class="blai-rule-search-expand-group" data-rule-index="${ruleIndex}" aria-expanded="false">展开剩余 ${rest} 条</button>`
            : expanded && groupItems.length > RULE_SEARCH_GROUP_ITEM_LIMIT
                ? `<button type="button" class="blai-rule-search-expand-group" data-rule-index="${ruleIndex}" aria-expanded="true">收起</button>`
                : '';
        sections.push(`
            <section class="blai-rule-search-section" data-rule-index="${ruleIndex}">
                <div class="blai-rule-search-section-head">
                    <i class="blai-ico blai-ico-folder-open" aria-hidden="true"></i>
                    <span class="blai-rule-search-section-name" title="${safeHtml(groupRaw)}" data-blai-snippet-raw="${safeHtml(groupRaw)}" data-blai-snippet-keyword="${safeHtml(keyword)}">${highlightSearchSnippet(groupRaw, keyword)}</span>
                    <span class="blai-rule-search-section-count">命中 ${groupItems.length} 条</span>
                    ${action}
                </div>
                <div class="blai-rule-search-section-items">${visible.map((item) => renderSearchItemCard(item, keyword, { showGroup: false })).join('')}</div>
            </section>`);
    });
    return sections.join('');
}

export function renderRuleSearchModal() {
    const $body = $('#blai-rule-search-body');
    if (!$body.length) return;
    disconnectRuleSearchSnippetObserver();
    closeRuleSearchPopover();

    const keyword = String(rulesUiState.ruleSearchKeyword || '').trim();
    syncRuleSearchInputUi();

    if (!rulesUiState.ruleSearchHasSearched || !keyword) {
        $body.html(`${renderRuleSearchHistoryHtml()}
            <div class="blai-rule-search-empty">
                <div class="blai-rule-search-empty-icon"><i class="blai-ico blai-ico-search"></i></div>
                <div class="blai-rule-search-empty-title">搜索规则</div>
                <div class="blai-rule-search-empty-text">可搜索分组名、查找词、替换词、备注和单条 AI 改写要求</div>
            </div>
        `);
        return;
    }

    const view = buildRuleSearchView(keyword);
    if (view.groupCards.length === 0 && view.itemHits.length === 0) {
        $body.html(`
            <div class="blai-rule-search-empty">
                <div class="blai-rule-search-empty-icon"><i class="blai-ico blai-ico-info"></i></div>
                <div class="blai-rule-search-empty-title">未找到匹配规则</div>
                <div class="blai-rule-search-empty-text">试试分组名、查找词、替换词、备注或单条 AI 改写要求</div>
            </div>
        `);
        return;
    }

    const groupCardsHtml = view.groupCards.map((group) => renderGroupHitCard(group, keyword)).join('');
    const itemsHtml = view.flat
        ? view.itemHits.map((item) => renderSearchItemCard(item, keyword)).join('')
        : renderItemSections(view.itemHits, keyword);

    $body.html(`<div class="blai-rule-search-results">${groupCardsHtml}${itemsHtml}</div>`);
    fitRuleSearchSnippets($body[0]);
    observeRuleSearchSnippetFits($body[0]);
    mountRuleSearchMenu();
}

export function openRuleSearchModal() {
    const activeCardMenu = document.getElementById('blai-rule-card-menu-active');
    if (activeCardMenu) {
        activeCardMenu.id = '';
        activeCardMenu.setAttribute('hidden', '');
        closeMenuPopover(activeCardMenu);
    }
    $('.blai-home-card-menu-toggle').attr('aria-expanded', 'false');
    hydrateRuleSearchHistory();
    rulesUiState.ruleSearchHistorySessionOpen = false;
    rulesUiState.ruleSearchLastInputAt = 0;
    syncRuleSearchInputUi({ syncValue: true });
    renderRuleSearchModal();
    $('#blai-rule-search-modal').css('display', 'flex').hide().fadeIn(getFadeDuration('in'));
    fitRuleSearchSnippets(document.getElementById('blai-rule-search-body'));
    window.setTimeout(() => {
        fitRuleSearchSnippets(document.getElementById('blai-rule-search-body'));
        focusOnFinePointer($('#blai-rule-search-input'));
    }, 20);
}

export function closeRuleSearchModal(options = {}) {
    disconnectRuleSearchSnippetObserver();
    closeRuleSearchPopover();
    const { reset = false } = options;
    if (reset) {
        resetRuleSearchState();
        syncRuleSearchInputUi({ syncValue: true });
        renderRuleSearchModal();
    }
    $('#blai-rule-search-modal').fadeOut(getFadeDuration('out'));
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

export function updateBatchSelectionControls(count) {
    $('#blai-batch-count').text(`已选 ${count} 组`);
    $('#blai-btn-batch-enable, #blai-btn-batch-disable').prop('disabled', count === 0);
}

export function renderTags({ preserveBatchSelection = false } = {}) {
    const container = $('#blai-home-rule-grid');
    if (!container.length) return;
    if (!rulesUiState.rulesUiDirty && container.children().length > 0) return;

    const { extension_settings } = getAppContext();
    const rules = extension_settings[extensionName]?.rules || [];
    const visibleEntries = rules.map((rule, index) => ({ rule, index }));
    const html = visibleEntries.map(({ rule: r, index: i }) => {
        const name = safeHtml(r.name) || `未命名规则分组 ${i + 1}`;
        const subRules = r.subRules || [];
        const maxPreview = 3;

        const subRulesHtml = subRules.slice(0, maxPreview).map((sub) => {
            const mode = sub.mode || 'text';
            const tagText = getRulePreviewTagText(mode);
            const tagMode = mode === 'regex' ? 'regex' : mode === 'simple' ? 'simple' : 'text';
            const tPreview = getRuleSourcePreviewText(sub);
            const rPreview = getRewriteMode(sub) === 'ai'
                ? 'AI 运行时生成'
                : formatReplacementPreview(sub.replacements || [], mode);
            const subEnabled = sub.enabled !== false;
            const rewriteBadge = getRewriteMode(sub) === 'ai'
                ? '<span class="blai-home-rule-badge">AI 改写</span>'
                : '';
            return `
                <div class="blai-home-rule-item ${subEnabled ? '' : 'blai-is-disabled'}">
                    <div class="blai-home-rule-source">
                        <div class="blai-home-rule-labels">
                            <span class="blai-home-rule-badge" data-blai-mode="${tagMode}">${tagText}</span>
                            ${rewriteBadge}
                        </div>
                        <span class="blai-home-source-text">${tPreview}</span>
                    </div>
                    <i class="blai-ico blai-ico-arrow-right blai-home-rule-arrow" aria-hidden="true"></i>
                    <div class="blai-home-rule-target">
                        <span class="blai-home-preview-label">改写预览</span>
                        <span class="blai-home-target-text">${rPreview}</span>
                    </div>
                </div>`;
        }).join('');

        const moreHtml = subRules.length > maxPreview
            ? `<div class="blai-home-more-text">… 以及其他 ${subRules.length - maxPreview} 条规则</div>`
            : '';
        const bodyHtml = subRules.length > 0
            ? `<div class="blai-home-card-body">${subRulesHtml}${moreHtml}</div>`
            : '<div class="blai-home-card-empty">这个分组还没有规则</div>';

        const isEnabled = r.enabled !== false;
        const riskIndicatorHtml = isRuleActivationWarningEnabled(r)
            ? `<i class="blai-ico blai-ico-circle-alert blai-rule-risk-indicator blai-home-card-risk"
                  data-index="${i}"
                  title="查看启用风险提示"
                  aria-label="查看高风险规则分组提示"
                  role="button"
                  tabindex="0"></i>`
            : '';
        const checkedAttr = isEnabled ? 'checked' : '';
        // 首页分组更多菜单专用：单列「上移/下移」、双列「前移/后移」只切文案。
        // 语义 ID 固定为 up/down，两端都按数组（从左到右、从上到下）提前/延后一位。
        const moveUpAttr = moveBoundaryAttr(i, rules.length, 'up');
        const moveDownAttr = moveBoundaryAttr(i, rules.length, 'down');
        const menuItems = `<button type="button" class="blai-rule-menu-item blai-rule-move-item" data-rule-action="up" data-index="${i}"${moveUpAttr}><i class="blai-ico blai-ico-arrow-up" aria-hidden="true"></i><span class="blai-rule-move-label blai-rule-move-label--single">上移</span><span class="blai-rule-move-label blai-rule-move-label--double">前移</span></button>
                                <button type="button" class="blai-rule-menu-item blai-rule-move-item" data-rule-action="down" data-index="${i}"${moveDownAttr}><i class="blai-ico blai-ico-arrow-down" aria-hidden="true"></i><span class="blai-rule-move-label blai-rule-move-label--single">下移</span><span class="blai-rule-move-label blai-rule-move-label--double">后移</span></button>
                                <button type="button" class="blai-rule-menu-item" data-rule-action="transfer" data-transfer-mode="copy" data-index="${i}"><i class="blai-ico blai-ico-copy" aria-hidden="true"></i>复制</button>
                                <button type="button" class="blai-rule-menu-item" data-rule-action="transfer" data-transfer-mode="move" data-index="${i}"><i class="blai-ico blai-ico-corner-up-right" aria-hidden="true"></i>移动</button>
                                <button type="button" class="blai-rule-menu-item blai-rule-menu-item--danger" data-rule-action="delete" data-index="${i}"><i class="blai-ico blai-ico-trash-2" aria-hidden="true"></i>删除</button>`;

        return `
            <article class="blai-home-card ${!isEnabled ? 'blai-is-disabled' : ''}" data-index="${i}">
                <header class="blai-home-card-header">
                    <div class="blai-home-card-heading">
                        <label class="blai-batch-checkbox-label blai-home-selection-control" title="选择此规则分组">
                            <input type="checkbox" class="batch-item-checkbox" data-index="${i}">
                            <span class="blai-home-selection-indicator" aria-hidden="true"></span>
                            <span class="blai-visually-hidden">选择 ${name}</span>
                        </label>
                        <label class="blai-home-enabled-control" title="${isEnabled ? '停用此规则分组' : '启用此规则分组'}">
                            <input type="checkbox" class="blai-rule-toggle" data-index="${i}" ${checkedAttr}>
                            <span class="blai-home-enabled-indicator" aria-hidden="true"></span>
                            <span class="blai-home-card-title">${name}</span>
                            <span class="blai-home-card-count">${subRules.length} 条</span>
                        </label>
                    </div>
                    <div class="blai-home-card-actions">
                        ${riskIndicatorHtml}
                        <button class="blai-rule-edit blai-home-card-pencil" type="button" data-index="${i}" title="编辑分组" aria-label="编辑分组"><i class="blai-ico blai-ico-pencil" aria-hidden="true"></i></button>
                        <div class="blai-home-card-menu-wrap">
                            <button class="blai-home-card-menu-toggle" type="button" data-index="${i}" title="更多操作" aria-label="更多操作" aria-haspopup="true" aria-expanded="false"><i class="blai-ico blai-ico-ellipsis-vertical" aria-hidden="true"></i></button>
                            <div class="blai-home-card-menu" hidden>${menuItems}
                            </div>
                        </div>
                    </div>
                </header>
                ${bodyHtml}
            </article>`;
    }).join('');

    const emptyHtml = '<div class="blai-home-empty-state"><i class="blai-ico blai-ico-folder-open" aria-hidden="true"></i><strong>当前没有规则分组</strong><span>点击「添加」创建第一个规则分组</span></div>';
    container.html(html || emptyHtml);
    if (!preserveBatchSelection) {
        rulesUiState.batchSelectedRuleIds = [];
        updateBatchSelectionControls(0);
    }
    markRulesUiDirty(false);
}
