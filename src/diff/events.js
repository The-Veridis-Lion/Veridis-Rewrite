/**
 * Owns on-demand Difference modal rendering, actions, and existing DOM bindings.
 */
import { extensionName, minTrackedDiffMessages, maxTrackedDiffMessages, normalizeDiffTrackedMessageLimit } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { openSingleRuleModal, openEditModal } from '../rules/editorView.js';
import {
    cleanseMessageDataAtIndex,
} from '../chat/cleanse.js';
import { refreshMessageDisplay } from '../chat/display.js';
import { queueIncrementalChatSave } from '../chat/persistence.js';
import { diffRuntimeState, getCurrentDiffIndex, getDiffComparisonForMessage, refreshDiffViewer } from './state.js';
import { injectDiffButtons } from './view.js';
import { maintainDiffRetention, previewDiffRetention } from './retention.js';
import { showRiskConfirmModal } from '../ui/notifications.js';
import { escapeHtml } from './compare.js';
import { omitVariableUpdates } from '../text/variableUpdates.js';
import { renderDiffDocumentInBackground } from './background.js';
import { collectAiXmlScopeSegments } from '../aiRewrite/matching.js';
import { clearMessageDisplayText, commitCurrentMessageText, getMessageDiffBranchKey, syncCurrentSwipeExtra } from '../chat/messageBranch.js';
import { getMessageDiffMeta, isMessageDiffReverted, setMessageDiffReverted } from './messageMeta.js';
import { findRelatedRulesForDiffChange } from './relatedRules.js';
import { requestManualAiRewriteForMessage } from '../aiRewrite/index.js';
import { closeModal, openModal } from '../ui/modal.js';
import { getCachedDiffRender, setCachedDiffRender } from './renderCache.js';
import { clearSearchState, findSearchHitMarks, syncSearchCount } from './search.js';
import { DIFF_SOURCE_SECTIONS, getVisibleDiffSections, sameVisibleSections, resetDiffSourceFilter } from './sourceFilter.js';

export function recleanseDiffMessageAtIndex(index) {
    const { chat } = getAppContext();
    const msg = Array.isArray(chat) && Number.isInteger(index) && index >= 0 && index < chat.length
        ? chat[index]
        : null;
    if (!isMessageDiffReverted(msg)) return false;

    const sourceMes = typeof msg.mes === 'string' ? msg.mes : '';
    return cleanseMessageDataAtIndex(index, {
        diffSourceMes: sourceMes,
        explicitRecleanse: true,
    });
}

export function bindDiffEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    let comparisonController = null;
    let searchHitMarks = [];
    const cancelComparison = () => {
        comparisonController?.abort();
        comparisonController = null;
    };
    const getDiffMessageByIndex = (index) => {
        const { chat } = getAppContext();
        return Array.isArray(chat) && Number.isInteger(index) && index >= 0 && index < chat.length ? chat[index] : null;
    };

    const closeDiffActionsMenu = () => {
        $('#blai-diff-actions-menu').prop('hidden', true);
        $('#blai-diff-menu-toggle').attr('aria-expanded', 'false');
    };

    const openDiffActionsMenu = () => {
        $('#blai-diff-actions-menu').prop('hidden', false);
        $('#blai-diff-menu-toggle').attr('aria-expanded', 'true');
    };

    const syncDiffSourceFilterUi = () => {
        document.querySelectorAll('[data-blai-diff-filter-source]').forEach(chip => {
            const selected = diffRuntimeState.diffSelectedSources.includes(chip.getAttribute('data-blai-diff-filter-source'));
            $(chip).attr('aria-pressed', String(selected)).toggleClass('is-active', selected);
        });
    };

    const getDiffEntryTarget = (item) => item?.closest?.('.blai-diff-entry') || item;
    const getChangeKey = item => {
        const group = item.getAttribute('data-blai-diff-group');
        return group == null ? item : item.getAttribute('data-blai-diff-section') + ':' + group;
    };

    const getVisibleNavigableItems = () => {
        const content = document.getElementById('blai-diff-modal-content');
        const items = content?.querySelectorAll('del.blai-diff-change, ins.blai-diff-change, mark.blai-diff-ai-unchanged') || [];
        const seen = new Set();
        return Array.from(items).filter(item => {
            if (item.closest?.('.blai-diff-entry')?.hidden) return false;
            const key = getChangeKey(item);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const syncDiffSourceStats = () => {
        const counts = { program: 0, ai: 0, manual: 0 };
        for (const item of getVisibleNavigableItems()) {
            const section = item.getAttribute('data-blai-diff-section');
            if (Object.hasOwn(counts, section)) counts[section]++;
        }
        for (const section of DIFF_SOURCE_SECTIONS) {
            $('#blai-diff-stat-' + section).text(String(counts[section]));
        }
    };

    const highlightDiffItem = (item) => {
        const content = document.getElementById('blai-diff-modal-content');
        const items = getVisibleNavigableItems();
        const key = getChangeKey(item);
        const index = items.findIndex(candidate => getChangeKey(candidate) === key);
        if (index < 0) return;
        diffRuntimeState.diffNavIndex = index;
        content.querySelectorAll('.blai-diff-nav-current').forEach(node => node.classList.remove('blai-diff-nav-current'));
        getDiffEntryTarget(item).classList.add('blai-diff-nav-current');
        syncDiffNavCount();
        scrollToDiffItem(item);
    };

    const syncDiffSearchUi = () => {
        const enabled = diffRuntimeState.diffSearchMode === true;
        $('#blai-diff-search-row').prop('hidden', !enabled);
        $('#blai-diff-search-toggle').attr('aria-expanded', String(enabled)).toggleClass('is-active', enabled);
        $('#blai-diff-only-matches').prop('checked', diffRuntimeState.diffOnlyMatches !== false);
        syncDiffNavCount();
        syncDiffSourceStats();
        syncDiffSourceFilterUi();
        $('#blai-diff-search-input').val(diffRuntimeState.diffSearchQuery);
        $('#blai-diff-search-prev, #blai-diff-search-next').prop('disabled', searchHitMarks.length === 0);
        syncSearchCount();
    };

    const syncDiffNavCount = () => {
        const count = getVisibleNavigableItems().length;
        const current = diffRuntimeState.diffNavIndex < 0 ? 0 : Math.min(diffRuntimeState.diffNavIndex + 1, count);
        $('#blai-diff-nav-count').text(`${current} / ${count}`);
        $('#blai-diff-nav-prev, #blai-diff-nav-next').prop('disabled', count === 0);
        $('#blai-diff-nav-summary').text(`${count} 处改动 · ${diffRuntimeState.diffViewModeHint || ''}`);
    };

    const scrollToDiffItem = (item) => {
        if (!item?.isConnected) return;
        const target = getDiffEntryTarget(item);
        target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
        if (target !== item) item.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    };

    const navigateDiffItems = (delta) => {
        const items = getVisibleNavigableItems();
        if (!items.length) return;
        const current = diffRuntimeState.diffNavIndex;
        const next = current < 0 ? (delta > 0 ? 0 : items.length - 1) : (current + delta + items.length) % items.length;
        diffRuntimeState.diffNavIndex = next;
        highlightDiffItem(items[next]);
    };

    const navigateSearchHits = (delta) => {
        if (!searchHitMarks.length) return;
        const current = diffRuntimeState.diffSearchIndex;
        const next = current < 0 ? (delta > 0 ? 0 : searchHitMarks.length - 1)
            : (current + delta + searchHitMarks.length) % searchHitMarks.length;
        diffRuntimeState.diffSearchIndex = next;
        syncSearchCount();
        $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
        searchHitMarks[next].classList.add('blai-diff-search-current');
        scrollToDiffItem(searchHitMarks[next]);
    };

    const getSearchBlocks = content => {
        const blocks = Array.from(content.querySelectorAll('.blai-diff-entry'));
        return blocks.length ? blocks : Array.from(content.children || []).filter(node => node.tagName !== 'HR');
    };

    const clearSearchFilter = (content) => {
        content?.querySelectorAll('.blai-diff-search-empty').forEach(node => node.remove());
        if (content) getSearchBlocks(content).forEach(block => { block.hidden = false; });
    };

    const filterSearchBlocks = (content, query) => {
        clearSearchFilter(content);
        if (!content) return;
        content.querySelectorAll('.blai-diff-nav-current').forEach(node => node.classList.remove('blai-diff-nav-current'));
        if (diffRuntimeState.diffOnlyMatches === false || !query.trim()) {
            syncDiffNavCount();
            syncDiffSourceStats();
            return;
        }
        const blocks = getSearchBlocks(content);
        let kept = 0;
        blocks.forEach(block => {
            if (block.querySelector('mark.blai-diff-search-hit')) kept++;
            else block.hidden = true;
        });
        syncDiffNavCount();
        syncDiffSourceStats();
        if (kept) return;
        const empty = document.createElement('div');
        empty.className = 'blai-diff-search-empty';
        empty.textContent = `没有找到“${String(query || '').trim()}”`;
        content.appendChild(empty);
    };

    const runDiffSearch = (query) => {
        const content = document.getElementById('blai-diff-modal-content');
        if (!content) return;
        diffRuntimeState.diffSearchQuery = String(query || '');
        diffRuntimeState.diffSearchIndex = -1;
        diffRuntimeState.diffNavIndex = -1;
        searchHitMarks = findSearchHitMarks(content, query);
        diffRuntimeState.diffSearchIndexes = searchHitMarks.map((_, index) => index);
        filterSearchBlocks(content, diffRuntimeState.diffSearchQuery);
        syncSearchCount();
        $('#blai-diff-modal-content .blai-diff-search-current').removeClass('blai-diff-search-current');
        if (searchHitMarks.length) navigateSearchHits(1);
    };

    const clearDiffSearch = () => {
        const content = document.getElementById('blai-diff-modal-content');
        clearSearchFilter(content);
        clearSearchState(content);
        searchHitMarks = [];
        diffRuntimeState.diffSearchIndexes = [];
        syncSearchCount();
    };

    const setDiffSearchMode = (enabled) => {
        if (enabled !== true) clearDiffSearch();
        diffRuntimeState.diffSearchMode = enabled === true;
        syncDiffSearchUi();
        if (diffRuntimeState.diffSearchMode) $('#blai-diff-search-input').trigger('focus');
    };

    const showDiffLimit = limit => {
        $('#blai-diff-limit-value').text(`最近 ${limit} 条`);
        $('#blai-diff-limit-description').text(`每个聊天保留最近 ${limit} 条可追踪回复的明细，不影响净化范围`);
    };

    const syncDiffLimitControlState = () => {
        const currentSettings = extension_settings[extensionName];
        const normalized = normalizeDiffTrackedMessageLimit(currentSettings.diffTrackedMessageLimit);
        currentSettings.diffTrackedMessageLimit = normalized;
        $('#blai-diff-limit-input')
            .attr('min', minTrackedDiffMessages)
            .attr('max', maxTrackedDiffMessages)
            .val(normalized);
        showDiffLimit(normalized);
    };

    let confirmingLimit = false;
    const applyDiffLimitDraft = async () => {
        if (confirmingLimit) return;
        const currentSettings = extension_settings[extensionName];
        const previous = normalizeDiffTrackedMessageLimit(currentSettings.diffTrackedMessageLimit);
        const next = normalizeDiffTrackedMessageLimit($('#blai-diff-limit-input').val());
        if (next === previous) return syncDiffLimitControlState();
        const preview = next < previous && previewDiffRetention(next);
        if (preview) {
            confirmingLimit = true;
            try {
                const confirmed = await showRiskConfirmModal(
                    `保留数量将从 ${previous} 条调为 ${next} 条。当前聊天将清理 ${preview.count} 份改动明细（含不同分支）。`
                    + '\n其他聊天会在打开时按新数量清理。\n\n清理后无法恢复这些明细或通过它们撤回净化。聊天正文不会被删除。',
                    { confirmLabel: '确认调整' });
                if (!confirmed || currentSettings !== getAppContext().extension_settings[extensionName]
                    || currentSettings.diffTrackedMessageLimit !== previous
                    || Number($('#blai-diff-limit-input').val()) !== next || !preview.isCurrent()) {
                    return syncDiffLimitControlState();
                }
            } finally {
                confirmingLimit = false;
            }
        }
        currentSettings.diffTrackedMessageLimit = next;
        syncDiffLimitControlState();

        saveSettingsDebounced();
        maintainDiffRetention();
        injectDiffButtons();
        refreshDiffViewer();
    };

    const closeDiffRelatedModal = ({ clearSelection = true } = {}) => {
        $('#blai-diff-related-body').empty();
        closeModal('#blai-diff-related-modal');
        if (clearSelection) $('#blai-diff-modal-content .blai-diff-change-selected').removeClass('blai-diff-change-selected');
    };

    const syncDiffRelatedModeState = () => {
        const enabled = diffRuntimeState.diffRelatedRuleMode === true;
        $('#blai-diff-modal').toggleClass('blai-diff-related-mode', enabled);
        $('#blai-diff-related-mode-icon').attr('class', enabled ? 'fa-solid fa-crosshairs blai-related-active-icon' : 'fa-solid fa-crosshairs');
        $('#blai-diff-related-mode-text').text(enabled ? '相关规则：开启' : '相关规则：关闭');
        $('#blai-diff-related-mode-toggle').attr('title', enabled ? '关闭相关规则模式' : '点击差异文本后推测相关规则');
        if (!enabled) closeDiffRelatedModal();
    };

    const readDiffChangeNumber = (element, name) => {
        const raw = element?.getAttribute?.(`data-blai-${name}`);
        const value = raw === null || raw === undefined ? NaN : Number(raw);
        return Number.isFinite(value) ? value : null;
    };

    const getAdjacentDiffChangeElement = (element, direction) => {
        const node = element?.[direction];
        return node?.nodeType === Node.ELEMENT_NODE
            && node.matches('del.blai-diff-change, ins.blai-diff-change')
            && node.getAttribute('data-blai-diff-section') === element.getAttribute('data-blai-diff-section') ? node : null;
    };

    const getContextWindow = (text = '', start = 0, end = start, radius = 160) => {
        const source = String(text || '');
        const safeStart = Math.max(0, Math.min(source.length, Number(start) || 0));
        const safeEnd = Math.max(safeStart, Math.min(source.length, Number(end) || safeStart));
        return source.slice(Math.max(0, safeStart - radius), Math.min(source.length, safeEnd + radius));
    };

    const buildDiffChangeFromElement = (element) => {
        const index = getCurrentDiffIndex();
        const section = element?.closest('[data-blai-diff-section]')?.getAttribute('data-blai-diff-section');
        const pair = getDiffComparisonForMessage(index, section);
        if (!pair || !element) return null;

        const clickedType = element.getAttribute('data-blai-diff-type') || (element.tagName === 'DEL' ? 'delete' : 'insert');
        const clickedText = String(element.textContent || '');
        const previousChange = getAdjacentDiffChangeElement(element, 'previousSibling');
        const nextChange = getAdjacentDiffChangeElement(element, 'nextSibling');
        const pairedDelete = clickedType === 'delete' ? element : (previousChange?.tagName === 'DEL' ? previousChange : null);
        const pairedInsert = clickedType === 'insert' ? element : (nextChange?.tagName === 'INS' ? nextChange : null);
        const oldStart = readDiffChangeNumber(pairedDelete || element, 'old-start') ?? readDiffChangeNumber(element, 'old-start') ?? 0;
        const oldEnd = readDiffChangeNumber(pairedDelete || element, 'old-end') ?? oldStart;
        const newStart = readDiffChangeNumber(pairedInsert || element, 'new-start') ?? readDiffChangeNumber(element, 'new-start') ?? 0;
        const newEnd = readDiffChangeNumber(pairedInsert || element, 'new-end') ?? newStart;
        const deletedText = pairedDelete ? String(pairedDelete.textContent || '') : (clickedType === 'delete' ? clickedText : '');
        const insertedText = pairedInsert ? String(pairedInsert.textContent || '') : (clickedType === 'insert' ? clickedText : '');

        return {
            clickedType,
            clickedText,
            deletedText,
            insertedText,
            beforeText: deletedText,
            afterText: insertedText,
            oldStart,
            oldEnd,
            newStart,
            newEnd,
            oldSourceText: pair.oldText || '',
            oldContext: getContextWindow(pair.oldText || '', oldStart, oldEnd),
            newContext: getContextWindow(pair.newText || '', newStart, newEnd),
        };
    };

    const summarizeCandidateTargets = (candidate) => {
        const targets = Array.isArray(candidate.targets) ? candidate.targets.filter(Boolean) : [];
        const replacements = Array.isArray(candidate.replacements) ? candidate.replacements.filter(Boolean) : [];
        const targetText = targets.length > 0 ? targets.join(' / ') : '（空查找词）';
        const replacementText = replacements.length > 0 ? replacements.join(' / ') : '删除';
        return `${targetText} -> ${replacementText}`;
    };

    const renderRelatedRulesModal = (change, candidates) => {
        const $modal = $('#blai-diff-related-modal');
        const $body = $('#blai-diff-related-body');
        if (!$modal.length || !$body.length) return;
        const showRelatedModal = () => openModal($modal, {
            focusSelector: '#blai-diff-related-close',
            onClose: () => closeDiffRelatedModal(),
        });
        const clickedText = change?.clickedText ? escapeHtml(change.clickedText).slice(0, 120) : '（空）';
        if (!Array.isArray(candidates) || candidates.length === 0) {
            $body.html(`
                <div class="blai-diff-related-head">
                    <strong><i class="fa-solid fa-crosshairs"></i> 未找到明显相关规则</strong>
                    <span>点击文本：${clickedText}</span>
                </div>
                <div class="blai-diff-related-note">这是相关规则推测，不保证为实际触发规则。</div>
            `);
            showRelatedModal();
            return;
        }

        const items = candidates.map((candidate) => {
            const reasons = Array.isArray(candidate.reasons) && candidate.reasons.length > 0
                ? candidate.reasons.slice(0, 2).join('，')
                : '相关文本命中';
            const remark = candidate.remark ? ` · ${candidate.remark}` : '';
            return `
                <button type="button" class="blai-diff-related-candidate" data-rule-index="${candidate.ruleIndex}" data-subrule-index="${candidate.subRuleIndex}">
                    <span class="blai-diff-related-candidate-main">
                        <span class="blai-tag blai-badge-compact">${escapeHtml(candidate.modeLabel || candidate.mode || '规则')}</span>
                        <strong>${escapeHtml(candidate.groupName || `合集 ${candidate.ruleIndex + 1}`)}</strong>
                    </span>
                    <span class="blai-diff-related-candidate-preview">${escapeHtml(summarizeCandidateTargets(candidate))}</span>
                    <span class="blai-diff-related-candidate-reason">${escapeHtml(`${reasons} · 分数 ${Math.round(candidate.score)}${remark}`)}</span>
                </button>
            `;
        }).join('');

        $body.html(`
            <div class="blai-diff-related-head"><span>点击文本：${clickedText}</span></div>
            <div class="blai-diff-related-note">相关规则推测，不保证为实际触发规则。最多显示 10 条。</div>
            <div class="blai-diff-related-list">${items}</div>
        `);
        showRelatedModal();
    };

    const showRelatedRulesForDiffElement = (element) => {
        const change = buildDiffChangeFromElement(element);
        if (!change) return;
        const rules = extension_settings[extensionName]?.rules || [];
        const candidates = findRelatedRulesForDiffChange(change, rules, { maxCount: 10 });
        renderRelatedRulesModal(change, candidates);
    };

    const syncDiffModeToggleState = (mode) => {
        const hints = {
            sentence: '仅看有改动的句子',
            snippet: '保留改动附近的上下文',
            full: '保留完整段落上下文',
        };
        document.querySelectorAll('[data-blai-diff-mode]').forEach(button => {
            const selected = button.getAttribute('data-blai-diff-mode') === mode;
            $(button).attr('aria-pressed', String(selected)).toggleClass('is-active', selected);
        });
        diffRuntimeState.diffViewModeHint = hints[mode] || hints.snippet;
        $('#blai-diff-nav-summary').text(`0 处改动 · ${diffRuntimeState.diffViewModeHint}`);
    };

    const syncDiffPositionMenuState = (settings) => {
        const shouldExposeTopButton = settings.diffButtonInExtraMenu === true;
        $('#blai-diff-menu-pos-icon').attr('class', shouldExposeTopButton ? 'fa-solid fa-thumbtack' : 'fa-solid fa-ellipsis');
        $('#blai-diff-menu-pos-text').text(shouldExposeTopButton ? '顶部按钮：外显' : '顶部按钮：收纳');
        $('#blai-diff-menu-pos-toggle').attr('title', shouldExposeTopButton ? '将顶部按钮恢复为外显' : '将顶部按钮收纳进菜单');
    };

    const syncDiffBottomMenuState = (settings) => {
        const isBottomVisible = settings.showBottomDiffButton !== false;
        $('#blai-diff-menu-bottom-icon').attr('class', isBottomVisible ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye');
        $('#blai-diff-menu-bottom-text').text(isBottomVisible ? '尾部按钮：隐藏' : '尾部按钮：显示');
        $('#blai-diff-menu-bottom-toggle').attr('title', isBottomVisible ? '隐藏消息尾部按钮' : '显示消息尾部按钮');
    };

    const syncDiffPreferenceMenuState = () => {
        const settings = extension_settings[extensionName];
        syncDiffLimitControlState();
        syncDiffRelatedModeState();
        syncDiffPositionMenuState(settings);
        syncDiffBottomMenuState(settings);
    };
    syncDiffLimitControlState();
    syncDiffSearchUi();

    const syncDiffRevertToggleState = (msg) => {
        const isReverted = isMessageDiffReverted(msg);
        const meta = getMessageDiffMeta(msg);
        const revertTitle = isReverted ? '重新净化文本' : '撤回净化并保护原文';
        $('#blai-diff-revert-icon').attr('class', isReverted ? 'fas fa-wand-magic-sparkles' : 'fas fa-rotate-left');
        $('#blai-diff-revert-text').text(isReverted ? '重新净化' : '撤回净化');
        $('#blai-diff-revert-toggle').attr('title', revertTitle).attr('aria-label', revertTitle).prop('disabled', !isReverted && (!meta || msg.mes !== meta.programMes));
        $('.blai-diff-mode-control').toggle(!isReverted);
    };

    const syncDiffAiRewriteButtonState = (msg) => {
        const isReverted = isMessageDiffReverted(msg);
        const rewriteTitle = isReverted ? '请先重新净化文本' : '对当前消息手动执行 AI 改写';
        $('#blai-diff-ai-rewrite').attr('title', rewriteTitle).attr('aria-label', rewriteTitle);
    };

    const refreshMessageAfterRevertToggle = (index, msg) => {
        const { chat } = getAppContext();
        if (!Number.isInteger(index) || index < 0 || !Array.isArray(chat) || !msg) return;
        refreshMessageDisplay(index, { allowReloadFallback: true, emitRenderedEvent: 'auto' });
        injectDiffButtons([index]);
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
            if (!diffMeta || msg.mes !== diffMeta.programMes) {
                return;
            }
            const commitResult = commitCurrentMessageText(msg, diffMeta.originalMes, branchKey);
            if (!commitResult.ok) {
                return;
            }
            clearMessageDisplayText(msg);
            syncCurrentSwipeExtra(msg);
            setMessageDiffReverted(msg, true, branchKey);
        }

        closeDiffActionsMenu();
        refreshMessageAfterRevertToggle(index, msg);
    };

    const triggerCurrentDiffAiRewrite = () => {
        const index = getCurrentDiffIndex();
        const msg = getDiffMessageByIndex(index);
        if (!Number.isInteger(index) || index < 0 || !msg || typeof msg !== 'object') {
            return;
        }
        if (isMessageDiffReverted(msg)) {
            return;
        }

        closeDiffActionsMenu();
        requestManualAiRewriteForMessage(index);
    };

    const closeDiffModal = () => {
        cancelComparison();
        closeDiffActionsMenu();
        closeDiffRelatedModal();
        clearDiffSearch();
        diffRuntimeState.diffFilterEnabled = false;
        diffRuntimeState.diffSelectedSources = [];
        diffRuntimeState.diffSearchMode = false;
        resetDiffSourceFilter();
        diffRuntimeState.diffRelatedRuleMode = false;
        syncDiffRelatedModeState();
        closeModal('#blai-diff-modal');
        diffRuntimeState.currentMessage = null;
    };

    async function renderDiffModalContent(index) {
        cancelComparison();
        if (diffRuntimeState.diffSearchMode) {
            clearDiffSearch();
            syncDiffSearchUi();
        }
        syncDiffModeToggleState(['sentence', 'snippet', 'full'].includes(extension_settings[extensionName].diffViewMode)
            ? extension_settings[extensionName].diffViewMode : 'snippet');
        const contentEl = $('#blai-diff-modal-content');
        const msg = getDiffMessageByIndex(index);
        if (!msg) { closeDiffModal(); return; }
        const meta = getMessageDiffMeta(msg);
        const mode = ['sentence', 'snippet', 'full'].includes(extension_settings[extensionName].diffViewMode)
            ? extension_settings[extensionName].diffViewMode : 'snippet';
        closeDiffRelatedModal();
        syncDiffPreferenceMenuState();
        syncDiffRevertToggleState(msg);
        syncDiffAiRewriteButtonState(msg);
        if (isMessageDiffReverted(msg)) {
            const current = !meta ? '历史对比文本已超出保留范围。' : msg.mes === meta.originalMes ? '当前显示为原始文本。' : '当前文本与保留原文不同。';
            contentEl.html(`<div class="blai-diff-empty"><i class="fas fa-shield-halved blai-diff-reverted-icon"></i>此消息已撤回并处于免净化保护状态，${current}点击 <i class="fas fa-wand-magic-sparkles blai-diff-inline-icon"></i> 重新净化文本。</div>`);
            return;
        }
        if (!meta) {
            contentEl.html('<div class="blai-diff-empty">当前消息未触发差异。</div>');
            return;
        }
        contentEl.html('<div class="blai-diff-empty"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i>正在比较文本…</div>');
        const buildPairs = () => ['ai', 'program', 'manual'].flatMap(section => {
            const visibleSections = getVisibleDiffSections();
            if (visibleSections && !visibleSections.includes(section)) return [];
            const pair = getDiffComparisonForMessage(index, section);
            if (!pair) return [];
            const aiSettings = extension_settings[extensionName].aiRewrite;
            return [{ ...pair, section, ...(mode === 'full' ? {} : {
                oldRanges: collectAiXmlScopeSegments(pair.oldText, aiSettings, { includeEmpty: true }),
                newRanges: collectAiXmlScopeSegments(pair.newText, aiSettings, { includeEmpty: true }),
            }) }];
        });
        const pairs = buildPairs();
        const visibleSections = getVisibleDiffSections();
        const branchKey = getMessageDiffBranchKey(msg);
        const isCurrent = (controller) => !controller.signal.aborted && diffRuntimeState.currentMessage === msg
            && getDiffMessageByIndex(index) === msg && getMessageDiffBranchKey(msg) === branchKey
            && extension_settings[extensionName].diffViewMode === mode;
        const paint = (rendered) => {
            const notice = omitVariableUpdates(msg.mes) !== omitVariableUpdates(meta.programMes)
                ? '<div class="blai-diff-empty">当前消息与记录的处理结果不同；下方展示记录的净化阶段。</div>' : '';
            const empty = visibleSections ? '<div class="blai-diff-empty">当前筛选下没有改写内容，请更换来源或清空筛选。</div>'
                : '<div class="blai-diff-empty">当前消息未触发差异。</div>';
            contentEl.html(rendered.length ? notice + rendered.join('') : empty);
            diffRuntimeState.diffNavIndex = -1;
            syncDiffNavCount();
            searchHitMarks = [];
            if (rendered.length && diffRuntimeState.diffSearchMode) runDiffSearch(diffRuntimeState.diffSearchQuery);
            syncDiffSearchUi();
        };
        const cached = getCachedDiffRender(msg, { branchKey, mode, visibleSections, pairs });
        if (cached) {
            paint(cached);
            return;
        }
        if (Array.isArray(visibleSections) && visibleSections.length === 0) {
            paint([]);
            return;
        }
        const controller = new AbortController();
        comparisonController = controller;
        contentEl.html('<div class="blai-diff-empty"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i>正在比较文本…</div>');
        let rendered;
        try {
            rendered = await renderDiffDocumentInBackground(pairs, mode, { signal: controller.signal, visibleSections });
        } catch (error) {
            if (controller.signal.aborted || !isCurrent(controller)) return;
            contentEl.html(`<div class="blai-diff-empty">文本比较失败：${escapeHtml(error.message)}</div>`);
            return;
        } finally {
            if (comparisonController === controller) comparisonController = null;
        }
        if (!isCurrent(controller)) return;
        if (JSON.stringify(buildPairs()) !== JSON.stringify(pairs)
            || !sameVisibleSections(getVisibleDiffSections(), visibleSections)
            || extension_settings[extensionName].diffViewMode !== mode) return;
        setCachedDiffRender(msg, { branchKey, mode, visibleSections, pairs }, rendered);
        paint(rendered);
    }

    diffRuntimeState.diffModalClose = closeDiffModal;
    diffRuntimeState.diffModalRefresh = (index) => {
        if ($('#blai-diff-modal').is(':visible')) renderDiffModalContent(index);
    };

    $(document).off('click', '.blai-diff-btn').on('click', '.blai-diff-btn', function() {
        const index = Number($(this).attr('data-index'));
        if (!Number.isInteger(index) || index < 0) return;
        const msg = getDiffMessageByIndex(index);
        if (!msg) return;
        diffRuntimeState.currentMessage = msg;
        closeDiffRelatedModal();
        clearDiffSearch();
        diffRuntimeState.diffFilterEnabled = false;
        diffRuntimeState.diffSelectedSources = [];
        diffRuntimeState.diffSearchMode = false;
        diffRuntimeState.diffNavIndex = -1;
        renderDiffModalContent(index);
        closeDiffActionsMenu();
        openModal('#blai-diff-modal', {
            focusSelector: '#blai-diff-modal-close',
            onClose: () => closeDiffModal(),
        });
    });

    $(document).off('click', '#blai-diff-menu-toggle').on('click', '#blai-diff-menu-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if ($('#blai-diff-actions-menu').prop('hidden')) openDiffActionsMenu();
        else closeDiffActionsMenu();
    });

    $(document).off('click', '#blai-diff-actions-menu').on('click', '#blai-diff-actions-menu', function(e) {
        e.stopPropagation();
    });

    $(document).off('click.blai-diff-menu').on('click.blai-diff-menu', function(e) {
        if ($(e.target).closest('#blai-diff-menu-toggle, #blai-diff-actions-menu').length === 0) closeDiffActionsMenu();
    });

    $(document).off('click', '#blai-diff-menu-pos-toggle').on('click', '#blai-diff-menu-pos-toggle', function() {
        const settings = extension_settings[extensionName];
        settings.diffButtonInExtraMenu = !settings.diffButtonInExtraMenu;
        saveSettingsDebounced();
        syncDiffPreferenceMenuState();
        closeDiffActionsMenu();
        injectDiffButtons();
    });

    $(document).off('click', '#blai-diff-menu-bottom-toggle').on('click', '#blai-diff-menu-bottom-toggle', function() {
        const settings = extension_settings[extensionName];
        settings.showBottomDiffButton = settings.showBottomDiffButton === false;
        saveSettingsDebounced();
        syncDiffPreferenceMenuState();
        closeDiffActionsMenu();
        injectDiffButtons();
    });

    $(document).off('click', '[data-blai-diff-mode]').on('click', '[data-blai-diff-mode]', function() {
        const mode = this.getAttribute('data-blai-diff-mode');
        const settings = extension_settings[extensionName];
        if (!['sentence', 'snippet', 'full'].includes(mode) || settings.diffViewMode === mode) return;
        settings.diffViewMode = mode;
        saveSettingsDebounced();
        refreshDiffViewer();
    });

    $(document).off('click', '[data-blai-diff-filter-source]').on('click', '[data-blai-diff-filter-source]', function() {
        const source = this.getAttribute('data-blai-diff-filter-source');
        if (!DIFF_SOURCE_SECTIONS.includes(source)) return;
        const selected = new Set(diffRuntimeState.diffSelectedSources);
        if (selected.has(source)) selected.delete(source);
        else selected.add(source);
        diffRuntimeState.diffSelectedSources = DIFF_SOURCE_SECTIONS.filter(section => selected.has(section));
        diffRuntimeState.diffFilterEnabled = true;
        syncDiffSourceFilterUi();
        refreshDiffViewer();
    });
    $(document).off('click', '#blai-diff-filter-clear').on('click', '#blai-diff-filter-clear', () => {
        diffRuntimeState.diffFilterEnabled = false;
        diffRuntimeState.diffSelectedSources = [];
        syncDiffSourceFilterUi();
        refreshDiffViewer();
    });

    $(document).off('click', '#blai-diff-nav-prev').on('click', '#blai-diff-nav-prev', () => navigateDiffItems(-1));
    $(document).off('click', '#blai-diff-nav-next').on('click', '#blai-diff-nav-next', () => navigateDiffItems(1));
    $(document).off('click', '#blai-diff-search-toggle').on('click', '#blai-diff-search-toggle', () => setDiffSearchMode(diffRuntimeState.diffSearchMode !== true));
    $(document).off('click', '#blai-diff-search-back').on('click', '#blai-diff-search-back', () => setDiffSearchMode(false));
    $(document).off('click', '[data-blai-diff-locate-entry]').on('click', '[data-blai-diff-locate-entry]', function() {
        const index = Number(this.getAttribute('data-blai-diff-locate-entry'));
        const entry = document.querySelector(`[data-blai-diff-entry-index="${index}"]`);
        const item = entry?.querySelector('del.blai-diff-change, ins.blai-diff-change, mark.blai-diff-ai-unchanged');
        if (item) highlightDiffItem(item);
    });
    $(document).off('input', '#blai-diff-search-input').on('input', '#blai-diff-search-input', function() { runDiffSearch(this.value); });
    $(document).off('click', '#blai-diff-search-prev').on('click', '#blai-diff-search-prev', () => navigateSearchHits(-1));
    $(document).off('click', '#blai-diff-search-next').on('click', '#blai-diff-search-next', () => navigateSearchHits(1));
    $(document).off('change', '#blai-diff-only-matches').on('change', '#blai-diff-only-matches', function() {
        diffRuntimeState.diffOnlyMatches = this.checked;
        runDiffSearch(diffRuntimeState.diffSearchQuery);
    });

    $(document).off('click', '#blai-diff-related-mode-toggle').on('click', '#blai-diff-related-mode-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        diffRuntimeState.diffRelatedRuleMode = diffRuntimeState.diffRelatedRuleMode !== true;
        syncDiffRelatedModeState();
        closeDiffActionsMenu();
    });

    $(document).off('input', '#blai-diff-limit-input').on('input', '#blai-diff-limit-input', function() {
        showDiffLimit($(this).val());
    });

    $(document).off('change', '#blai-diff-limit-input').on('change', '#blai-diff-limit-input', applyDiffLimitDraft);

    $('#blai-diff-limit-input').off('keydown.blaiDiffLimit').on('keydown.blaiDiffLimit', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            applyDiffLimitDraft();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            syncDiffLimitControlState();
        }
    });

    $(document).off('click', '#blai-diff-revert-toggle').on('click', '#blai-diff-revert-toggle', () => toggleCurrentDiffRevert());
    $(document).off('click', '#blai-diff-ai-rewrite').on('click', '#blai-diff-ai-rewrite', () => triggerCurrentDiffAiRewrite());

    $(document).off('click', '#blai-diff-modal-content del.blai-diff-change, #blai-diff-modal-content ins.blai-diff-change').on('click', '#blai-diff-modal-content del.blai-diff-change, #blai-diff-modal-content ins.blai-diff-change', function(e) {
        if (diffRuntimeState.diffRelatedRuleMode !== true
            || !['program', 'ai'].includes(this.getAttribute('data-blai-diff-section'))) return;
        e.preventDefault();
        e.stopPropagation();
        $('#blai-diff-modal-content .blai-diff-change').removeClass('blai-diff-change-selected');
        $(this).addClass('blai-diff-change-selected');
        showRelatedRulesForDiffElement(this);
    });

    $(document).off('click', '.blai-diff-related-candidate').on('click', '.blai-diff-related-candidate', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const ruleIndex = Number($(this).attr('data-rule-index'));
        const subRuleIndex = Number($(this).attr('data-subrule-index'));
        const rules = extension_settings[extensionName]?.rules || [];
        if (!Number.isInteger(ruleIndex) || ruleIndex < 0 || ruleIndex >= rules.length) return;
        if (!Number.isInteger(subRuleIndex) || subRuleIndex < 0 || subRuleIndex >= (rules[ruleIndex]?.subRules || []).length) return;
        closeDiffRelatedModal();
        openEditModal(ruleIndex, { source: 'search', returnMode: 'related', subRuleIndex });
        openSingleRuleModal(subRuleIndex, { hideEditModal: true });
    });

    $(document).off('click', '#blai-diff-related-close').on('click', '#blai-diff-related-close', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeDiffRelatedModal();
    });

    $(document).off('click', '#blai-diff-modal-close').on('click', '#blai-diff-modal-close', () => closeDiffModal());
}
