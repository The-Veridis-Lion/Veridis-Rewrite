/** view 的分块：search。实现按依赖拓扑拆分，对外接口从同名 barrel 导出。 */
import { safeHtml } from '../../ui/html.js';
import { rulesUiState } from '../state.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { showAlertModal } from '../../ui/notifications.js';
import { closeMenuPopover, getPortalMenu, openMenuPopover } from '../../ui/popover.js';
import { fadeOutThen } from '../../ui/motion.js';
import { scrollIntoContainer } from '../../ui/scrollContainer.js';

export function formatReplacementCandidatePreview(value) {
    const normalized = String(value ?? '').replace(/\r/g, '');
    return normalized ? safeHtml(normalized).replace(/\n/g, ' ↵ ') : '【直接删除】';
}

export function getRewriteMode(sub) {
    return sub?.rewriteMode === 'ai' ? 'ai' : 'program';
}

export function normalizeReplacementList(replacements) {
    return Array.isArray(replacements) ? replacements.map((value) => String(value ?? '')) : [];
}

export function getRulePreviewTagText(mode = 'text') {
    if (mode === 'regex') return '正则';
    if (mode === 'simple') return '简易';
    return '文本';
}

export function getRuleSourcePreviewText(sub = {}) {
    const mode = sub.mode || 'text';
    return safeHtml((sub.targets || []).join(mode === 'text' ? ', ' : ' | ')) || '（空）';
}

function getRuleSearchMenuKey(ruleIndex, subRuleIndex) {
    return `${ruleIndex}:${subRuleIndex}`;
}

function buildRuleSearchHaystack(sub = {}) {
    const mode = sub.mode || 'text';
    const targets = Array.isArray(sub.targets) ? sub.targets.join(mode === 'text' ? ' ' : '\n') : '';
    const replacements = Array.isArray(sub.replacements) ? sub.replacements.join('\n') : '';
    const remark = String(sub.remark || '');
    const aiPrompt = String(sub.aiPromptTemplate || '');
    return `${targets}\n${replacements}\n${remark}\n${aiPrompt}`.toLowerCase();
}

export function getRegexReplacementEditIndex() {
    const rawIndex = Number($('#blai-modal-sub-rep').data('regex-edit-index'));
    return Number.isInteger(rawIndex) ? rawIndex : -1;
}

export function getRegexReplacementChipValues() {
    return $('#blai-modal-sub-regex-list').children('.blai-regex-replacement-chip').map(function() {
        return String($(this).data('value') ?? '');
    }).get();
}

export function clearRuleSearchEditFlow() {
    rulesUiState.searchEditFlow.active = false;
    rulesUiState.searchEditFlow.returnMode = '';
    rulesUiState.searchEditFlow.ruleIndex = -1;
    rulesUiState.searchEditFlow.subRuleIndex = -1;
}

export function syncRuleSearchInputUi(options = {}) {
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

export const RULE_SEARCH_HISTORY_LIMIT = 10;

const RULE_SEARCH_HISTORY_STORAGE_KEY = 'blai-rule-search-history';

export const RULE_EDIT_FILTER_LABELS = {
    all: '全部',
    enabled: '已启用',
    disabled: '未启用',
    ai: 'AI 改写',
    program: '程序改写',
};

// 菜单打开时会被移到 body（逃出卡片 overflow: hidden），此时 closest('.blai-edit-filter-wrap') 找不到它，
// 所以按 id 取 —— 元素本身没变，只是换了父节点。
function getRuleEditFilterMenuElement() {
    return document.getElementById('blai-edit-filter-menu');
}

export function syncRuleEditFilterUi() {
    const filter = rulesUiState.currentEditingFilter || 'all';
    const $trigger = $('#blai-edit-filter');
    if (!$trigger.length) return;
    $trigger.find('.blai-edit-filter-label').text(RULE_EDIT_FILTER_LABELS[filter] || RULE_EDIT_FILTER_LABELS.all);
    $trigger.toggleClass('is-filtered', filter !== 'all');
    const menu = getRuleEditFilterMenuElement();
    if (!menu) return;
    $(menu).find('.blai-edit-filter-item').each(function syncFilterItem() {
        const isActive = String($(this).attr('data-filter') || '') === filter;
        $(this).toggleClass('is-active', isActive).attr('aria-current', isActive ? 'true' : 'false');
    });
}

// 筛选菜单与「⋮」菜单共用 body 级浮层定位：modal 卡片有 overflow: hidden，原生下拉会被裁掉。
// 开关状态只认菜单自身的 hidden 属性 —— 浮层被外部点击关掉时 closeMenuPopover 会把它重新隐藏。
export function getRuleEditFilterMenu() {
    const $trigger = $('#blai-edit-filter');
    if (!$trigger.length) return null;
    const menu = getRuleEditFilterMenuElement();
    return menu ? { trigger: $trigger.get(0), menu } : null;
}

export function closeRuleEditFilterMenu() {
    const target = getRuleEditFilterMenu();
    if (!target) return;
    closeMenuPopover(target.menu);
    target.menu.setAttribute('hidden', '');
    $('#blai-edit-filter').attr('aria-expanded', 'false');
}

export function toggleRuleEditFilterMenu() {
    const target = getRuleEditFilterMenu();
    if (!target) return;
    if (!target.menu.hasAttribute('hidden')) {
        closeRuleEditFilterMenu();
        return;
    }
    target.menu.removeAttribute('hidden');
    $('#blai-edit-filter').attr('aria-expanded', 'true');
    openMenuPopover(target.trigger, target.menu);
}

export function focusLatestRuleCard() {
    const container = document.getElementById('blai-home-rule-grid');
    if (!container) return;

    const cards = container.querySelectorAll('.blai-home-card');
    const latestCard = cards[cards.length - 1];
    if (!latestCard) return;

    // 只滚规则列表所在的 .page-panel，不连带滚动祖先或手机 visualViewport。
    const scrollPane = container.closest('.page-panel') || container.parentElement;
    const paneRect = scrollPane.getBoundingClientRect();
    const cardRect = latestCard.getBoundingClientRect();
    const isVisible = cardRect.top >= paneRect.top && cardRect.bottom <= paneRect.bottom;

    if (!isVisible) scrollIntoContainer(latestCard, scrollPane);

    latestCard.classList.remove('blai-highlight-flash');
    void latestCard.offsetWidth;
    latestCard.classList.add('blai-highlight-flash');

    window.setTimeout(() => {
        latestCard.classList.remove('blai-highlight-flash');
    }, 1600);
}

/**
 * 打开规则分组转移弹窗。复制与移动已拆成两个入口，只留对应动作按钮。
 */
export function openTransferModal(ruleIndexOrIndexes, mode = 'move') {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const presets = settings?.presets || {};
    const currentPreset = settings?.activePreset || "";
    const targetNames = Object.keys(presets).filter(name => name !== currentPreset);
    if (targetNames.length === 0) {
        showAlertModal('没有可用的目标预设。请先创建至少一个其他预设。');
        return;
    }

    const indexes = Array.isArray(ruleIndexOrIndexes) ? ruleIndexOrIndexes : [ruleIndexOrIndexes];
    rulesUiState.currentTransferRuleIndexes = indexes
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v >= 0);
    const $select = $('#blai-transfer-target');
    $select.html(targetNames.map((name) => `<option value="${safeHtml(name)}">${safeHtml(name)}</option>`).join(''));
    const isCopy = mode === 'copy';
    $('#blai-transfer-title-text').text(isCopy ? '复制规则分组' : '移动规则分组');
    $('#blai-transfer-title-icon').attr('class', `blai-ico ${isCopy ? 'blai-ico-copy' : 'blai-ico-corner-up-right'}`);
    $('#blai-transfer-copy').toggle(isCopy);
    $('#blai-transfer-move').toggle(!isCopy);
    $('#blai-rule-transfer-modal').css('display', 'flex');
}

export function closeTransferModal() {
    rulesUiState.currentTransferRuleIndexes = [];
    const $modal = $('#blai-rule-transfer-modal');
    fadeOutThen($modal, () => $modal.hide());
}

let activeSearchMenu = null;

export function closeRuleSearchPopover() {
    if (!activeSearchMenu) return;
    closeMenuPopover(activeSearchMenu);
    activeSearchMenu = null;
}

export function mountRuleSearchMenu() {
    const expandedKey = String(rulesUiState.ruleSearchExpandedMenuKey || '');
    if (!expandedKey) return;
    const $toggle = $('#blai-rule-search-body .blai-rule-search-menu-toggle').filter(function filterByKey() {
        return String($(this).attr('data-key') || '') === expandedKey;
    });
    if (!$toggle.length) return;
    // 结果重渲染后这里是新 DOM，但统一走锚点引用，避免将来脱离重渲染路径时找不到菜单。
    const menu = getPortalMenu($toggle.get(0), '.blai-rule-search-menu-wrap', '.blai-rule-search-menu');
    if (!menu) return;
    activeSearchMenu = menu;
    openMenuPopover($toggle.get(0), activeSearchMenu);
}

export function formatReplacementPreview(replacements, mode = 'text') {
    if (!Array.isArray(replacements) || replacements.length === 0) return '【直接删除】';
    if (mode === 'regex') {
        return replacements.map((value) => `〔${formatReplacementCandidatePreview(value)}〕`).join(' / ');
    }
    return replacements.map(formatReplacementCandidatePreview).join(', ');
}

export const RULE_SEARCH_SNIPPET_MAX = 32;

/**
 * 左锚定 + 命中优先截取原始文本片段：
 * - 未命中时从开头保留，只在超出预算的右侧加省略号；
 * - 命中靠前（前缀 + 命中词能放进预算）时从 0 起完整保留开头与命中词，只裁右侧，
 *   绝不为了「居中窗口」把命中前的几个字砍掉；
 * - 命中太靠后放不下前缀时，才围绕命中词取窗口，并在真正裁掉的一侧标省略号。
 */
export function highlightSearchSnippet(rawText, keyword, maxLength = RULE_SEARCH_SNIPPET_MAX) {
    const text = String(rawText ?? '');
    const raw = String(keyword ?? '').trim();
    const needle = raw.toLowerCase();
    const budget = Math.max(Number(maxLength) || RULE_SEARCH_SNIPPET_MAX, needle.length);
    const hit = needle ? text.toLowerCase().indexOf(needle) : -1;
    if (hit < 0) {
        const clipped = text.length > budget;
        return safeHtml(clipped ? text.slice(0, budget) : text) + (clipped ? '…' : '');
    }
    const anchorEnd = hit + needle.length;
    const start = anchorEnd <= budget
        ? 0
        : Math.max(0, hit - Math.floor((budget - needle.length) / 2));
    const end = Math.min(text.length, Math.max(start + budget, anchorEnd));
    const finalStart = Math.max(0, end - budget);
    const prefix = finalStart > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    const windowText = text.slice(finalStart, end);
    const lower = windowText.toLowerCase();
    let out = '';
    let cursor = 0;
    let pos = lower.indexOf(needle, cursor);
    while (pos !== -1) {
        out += safeHtml(windowText.slice(cursor, pos))
            + '<mark class="blai-search-mark">' + safeHtml(windowText.slice(pos, pos + needle.length)) + '</mark>';
        cursor = pos + needle.length;
        pos = lower.indexOf(needle, cursor);
    }
    return prefix + out + safeHtml(windowText.slice(cursor)) + suffix;
}

function formatRawReplacementPreview(replacements, mode = 'text') {
    if (!Array.isArray(replacements) || replacements.length === 0) return '【直接删除】';
    const parts = replacements.map((value) => String(value ?? '').replace(/\r/g, '').replace(/\n/g, ' ↵ ') || '【直接删除】');
    return mode === 'regex'
        ? parts.map((value) => `〔${value}〕`).join(' / ')
        : parts.join(', ');
}

/** 在已转义的预览文本里高亮命中的关键词：先转义关键词再切分，避免破坏 HTML。 */
export function highlightSearchPreview(escapedText, keyword) {
    const raw = String(keyword || '').trim();
    if (!raw) return escapedText;
    const needle = safeHtml(raw).toLowerCase();
    const text = String(escapedText || '');
    if (!needle) return text;
    const lower = text.toLowerCase();
    let out = '';
    let cursor = 0;
    let hit = lower.indexOf(needle, cursor);
    while (hit !== -1) {
        out += text.slice(cursor, hit) + '<mark class="blai-search-mark">' + text.slice(hit, hit + needle.length) + '</mark>';
        cursor = hit + needle.length;
        hit = lower.indexOf(needle, cursor);
    }
    return out + text.slice(cursor);
}

// 条目命中：只匹配查找词、替换词、备注与单条 AI 改写要求；分组名在 buildRuleSearchView 中单独处理。
export function buildRuleSearchResults(keyword) {
    const rawKeyword = String(keyword || '').trim();
    const normalizedKeyword = rawKeyword.toLowerCase();
    if (!normalizedKeyword) return [];

    const { extension_settings } = getAppContext();
    const rules = extension_settings?.[extensionName]?.rules || [];
    const results = [];

    rules.forEach((rule, ruleIndex) => {
        const groupRaw = String(rule.name || `未命名规则分组 ${ruleIndex + 1}`);
        const subRules = rule.subRules || [];
        subRules.forEach((sub, subRuleIndex) => {
            if (!buildRuleSearchHaystack(sub).includes(normalizedKeyword)) return;
            const mode = sub.mode || 'text';
            const targetsRaw = (sub.targets || []).join(mode === 'text' ? ', ' : ' | ') || '（空）';
            const replacementsRaw = formatRawReplacementPreview(sub.replacements || [], mode);
            const remarkRaw = String(sub.remark || '');
            const inTargets = targetsRaw.toLowerCase().includes(normalizedKeyword);
            const inReplacements = replacementsRaw.toLowerCase().includes(normalizedKeyword);
            const inRemark = remarkRaw.toLowerCase().includes(normalizedKeyword);
            // 命中备注时明确标注来源，避免把备注片段误当成查找词。
            const sourceRaw = !inTargets && !inReplacements && inRemark ? `备注：${remarkRaw}` : targetsRaw;
            results.push({
                key: getRuleSearchMenuKey(ruleIndex, subRuleIndex),
                ruleIndex,
                subRuleIndex,
                groupRaw,
                groupName: highlightSearchSnippet(groupRaw, rawKeyword, groupRaw.length),
                tagText: getRulePreviewTagText(mode),
                sourceRaw,
                sourcePreview: highlightSearchSnippet(sourceRaw, rawKeyword),
                sourceTitle: sourceRaw,
                replacementRaw: replacementsRaw,
                replacementPreview: highlightSearchSnippet(replacementsRaw, rawKeyword),
                replacementTitle: replacementsRaw,
                isEnabled: rule.enabled !== false && sub.enabled !== false,
            });
        });
    });

    return results;
}

export const RULE_SEARCH_FLAT_LIMIT = 5;
export const RULE_SEARCH_GROUP_ITEM_LIMIT = 3;
export const RULE_SEARCH_GROUP_PREVIEW_LIMIT = 2;

function makeGroupItemPreview(sub, keyword) {
    const mode = sub.mode || 'text';
    const sourceRaw = (sub.targets || []).join(mode === 'text' ? ', ' : ' | ') || '（空）';
    const replacementRaw = formatRawReplacementPreview(sub.replacements || [], mode);
    return {
        sourceRaw,
        sourcePreview: highlightSearchSnippet(sourceRaw, keyword),
        replacementRaw,
        replacementPreview: highlightSearchSnippet(replacementRaw, keyword),
    };
}

/**
 * 渐进披露的搜索视图：
 * - 命中分组名只投影一张分组卡（含条目数、前两条查找词预览与打开分组入口），绝不展开整组条目；
 * - 未命中分组名时，条目命中 ≤5 条沿用 3.6 平铺卡片，超过阈值按分组聚合、默认每组前 3 条。
 */
export function buildRuleSearchView(keyword) {
    const rawKeyword = String(keyword || '').trim();
    const normalizedKeyword = rawKeyword.toLowerCase();
    const { extension_settings } = getAppContext();
    const rules = extension_settings?.[extensionName]?.rules || [];
    const groupCards = [];
    const matchedGroupIndexes = new Set();

    rules.forEach((rule, ruleIndex) => {
        const groupRaw = String(rule.name || `未命名规则分组 ${ruleIndex + 1}`);
        if (!groupRaw.toLowerCase().includes(normalizedKeyword)) return;
        matchedGroupIndexes.add(ruleIndex);
        const subRules = rule.subRules || [];
        groupCards.push({
            ruleIndex,
            groupRaw,
            groupName: highlightSearchSnippet(groupRaw, rawKeyword, groupRaw.length),
            count: subRules.length,
            previews: subRules.slice(0, RULE_SEARCH_GROUP_PREVIEW_LIMIT).map((sub) => makeGroupItemPreview(sub, rawKeyword)),
        });
    });

    const itemHits = buildRuleSearchResults(rawKeyword).filter((item) => !matchedGroupIndexes.has(item.ruleIndex));
    return {
        groupCards,
        itemHits,
        flat: groupCards.length === 0 && itemHits.length <= RULE_SEARCH_FLAT_LIMIT,
    };
}

function buildRegexReplacementChip(value = '') {
    const normalizedValue = String(value ?? '');
    const preview = formatReplacementCandidatePreview(normalizedValue);
    const $chip = $(`
        <div class="blai-regex-replacement-chip" data-index="0">
            <button type="button" class="blai-regex-replacement-chip-main" data-index="0" title="点击编辑替换项"></button>
            <button type="button" class="blai-regex-replacement-chip-remove" data-index="0" title="删除替换项">
                <i class="blai-ico blai-ico-x"></i>
            </button>
        </div>
    `);
    $chip.data('value', normalizedValue);
    $chip.find('.blai-regex-replacement-chip-main').html(preview).attr('title', normalizedValue || '点击编辑替换项');
    return $chip;
}

export function syncRegexReplacementInputState() {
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
                <i class="blai-ico blai-ico-eraser"></i>
                <span>未添加替换项，命中后将直接删除。</span>
            </div>
        `);
    }
    $container.prop('hidden', $items.length === 0 && !isRegexEditorVisible);
    $('#blai-modal-sub-regex-recognize').text(isEditing ? '更新替换项' : '识别为替换项');
    $textarea.attr('placeholder', isEditing ? editPlaceholder : defaultPlaceholder);
}

export function appendRegexReplacementInputs(values = [], options = {}) {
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

export function resetRuleSearchState() {
    rulesUiState.ruleSearchKeyword = '';
    rulesUiState.ruleSearchDraftKeyword = '';
    rulesUiState.ruleSearchHasSearched = false;
    rulesUiState.ruleSearchExpandedMenuKey = '';
    rulesUiState.ruleSearchExpandedGroups = [];
    rulesUiState.ruleSearchHistorySessionOpen = false;
    rulesUiState.ruleSearchLastInputAt = 0;
    clearRuleSearchEditFlow();
}

export function normalizeRuleSearchHistory(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const output = [];
    list.forEach((raw) => {
        const keyword = String(raw || '').trim();
        if (!keyword || seen.has(keyword)) return;
        seen.add(keyword);
        output.push(keyword);
    });
    return output.slice(0, RULE_SEARCH_HISTORY_LIMIT);
}

function readStoredRuleSearchHistory() {
    try {
        const raw = window.localStorage?.getItem(RULE_SEARCH_HISTORY_STORAGE_KEY);
        if (!raw) return [];
        return normalizeRuleSearchHistory(JSON.parse(raw));
    } catch {
        return [];
    }
}

function writeStoredRuleSearchHistory(list) {
    try {
        window.localStorage?.setItem(RULE_SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(normalizeRuleSearchHistory(list)));
    } catch {
        /* 隐私模式下写入失败时只保留内存态 */
    }
}

export function hydrateRuleSearchHistory() {
    rulesUiState.ruleSearchHistory = readStoredRuleSearchHistory();
    return rulesUiState.ruleSearchHistory;
}

export function pushRuleSearchHistory(keyword, options = {}) {
    const { replaceLatest = false } = options;
    const nextKeyword = String(keyword || '').trim();
    if (!nextKeyword) return;
    const current = normalizeRuleSearchHistory(rulesUiState.ruleSearchHistory);
    // 同一轮输入的中间态只替换刚写入的那条，不新增历史项。
    const base = replaceLatest ? current.slice(1) : current;
    rulesUiState.ruleSearchHistory = [nextKeyword, ...base.filter((item) => item !== nextKeyword)]
        .slice(0, RULE_SEARCH_HISTORY_LIMIT);
    writeStoredRuleSearchHistory(rulesUiState.ruleSearchHistory);
}

export function removeRuleSearchHistoryItem(keyword) {
    const target = String(keyword || '').trim();
    if (!target) return;
    rulesUiState.ruleSearchHistory = normalizeRuleSearchHistory(rulesUiState.ruleSearchHistory)
        .filter((item) => item !== target);
    writeStoredRuleSearchHistory(rulesUiState.ruleSearchHistory);
}

export function clearRuleSearchHistory() {
    rulesUiState.ruleSearchHistory = [];
    writeStoredRuleSearchHistory([]);
}

export function renderRuleSearchHistoryHtml() {
    const history = normalizeRuleSearchHistory(rulesUiState.ruleSearchHistory);
    if (history.length === 0) return '';
    const chips = history.map((keyword) => `
        <span class="blai-rule-search-history-chip">
            <button type="button" class="blai-rule-search-history-item" data-keyword="${safeHtml(keyword)}">${safeHtml(keyword)}</button>
            <button type="button" class="blai-rule-search-history-remove" data-keyword="${safeHtml(keyword)}" title="移除这条记录" aria-label="移除搜索记录"><i class="blai-ico blai-ico-x" aria-hidden="true"></i></button>
        </span>`).join('');
    return `
        <div class="blai-rule-search-history">
            <div class="blai-rule-search-history-head">
                <span>最近搜索</span>
                <button type="button" id="blai-rule-search-history-clear" class="blai-rule-search-history-clear">全部清除</button>
            </div>
            <div class="blai-rule-search-history-list">${chips}</div>
        </div>`;
}
