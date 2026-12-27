// Owns Deep Clean user-action bindings and delegates lifecycle and review mutations to the existing Deep Clean owners.
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { deepCleanRuntimeState } from './state.js';
import { logger } from '../log.js';
import { showToast, showRiskConfirmModal, showRiskInfoModal } from '../ui/notifications.js';
import { formatDeepCleanError } from './workspaceView.js';
import {
    cancelDeepCleanInitialSelection,
    getDeepCleanInitialSelection,
    getDeepCleanLookaheadProgress,
    getDeepCleanReviewSession,
    requestDeepCleanStop,
    returnToDeepCleanSelection,
    setDeepCleanFinalSelection,
    setDeepCleanLocalOption,
    runDeepCleanProgramProcessing,
    runDeepCleanScan,
    runDeepCleanApply,
    startDeepCleanRun,
} from './lifecycle.js';
import {
    getDeepCleanReviewCounts,
    getDeepCleanReviewPosition,
    hasDeepCleanManualEdits,
    resetDeepCleanReviewItem,
    selectDeepCleanReviewBlock,
    setDeepCleanReviewBlockText,
    setDeepCleanReviewEqualText,
    setDeepCleanReviewCurrentItem,
    setDeepCleanReviewViewMode,
    waitForDeepCleanReviewEdits,
} from './review.js';
import {
    closeDeepCleanWorkspace,
    openDeepCleanInitialSelection,
    formatDeepCleanBatchHint,
    renderDeepCleanInitialSelection,
    updateDeepCleanMessageScope,
    updateDeepCleanSelectionProjection,
    renderDeepCleanScanProgress,
    renderDeepCleanScanResult,
    renderDeepCleanBatchProgress,
    renderDeepCleanLookaheadProgress,
    renderDeepCleanReview,
    renderDeepCleanApplyProgress,
    renderDeepCleanComplete,
    renderDeepCleanStopped,
    showDeepCleanInitialSelectionError,
} from './view.js';

const pendingReviewConfirmations = new WeakSet();

export function bindDeepCleanEvents({ confirmReview = showRiskConfirmModal } = {}) {
const confirmCurrentReview = async (session, message, confirmLabel) => {
    if (pendingReviewConfirmations.has(session)) return false;
    pendingReviewConfirmations.add(session);
    try {
        const confirmed = await confirmReview(message, { cancelLabel: '继续审核', confirmLabel });
        return confirmed && getDeepCleanReviewSession() === session;
    } finally {
        pendingReviewConfirmations.delete(session);
    }
};
const showReviewError = (error, session) => {
    if (getDeepCleanReviewSession() !== session) return;
    logger.error('[深度清理] Review comparison failed', error);
    requestDeepCleanStop(summary => showDeepCleanInitialSelectionError(error, summary));
};
const withReadyReview = async (action) => {
    const session = getDeepCleanReviewSession();
    if (!session || pendingReviewConfirmations.has(session)) return;
    const itemIndex = session.currentItemIndex;
    try {
        await waitForDeepCleanReviewEdits(session);
        if (getDeepCleanReviewSession() === session && session.currentItemIndex === itemIndex
            && !pendingReviewConfirmations.has(session)) await action(session);
    } catch (error) { showReviewError(error, session); }
};
const renderDeepCleanSelection = (selection = getDeepCleanInitialSelection()) => {
    renderDeepCleanInitialSelection(selection, getAppContext().extension_settings[extensionName]);
};
const updateDeepCleanFinalSelection = (kind, value, checked) => {
    const selection = getDeepCleanInitialSelection();
    if (!selection) return;
    const propertyByKind = {
        character: 'characterKeys',
        chat: 'chatKeys',
        persona: 'personaKeys',
        'world-book': 'worldBookKeys',
    };
    const current = selection[propertyByKind[kind]] || [];
    const next = checked
        ? (current.includes(value) ? current : [...current, value])
        : current.filter((item) => item !== value);
    updateDeepCleanSelectionProjection(setDeepCleanFinalSelection(kind, next), { kind });
};

$(document).off('click', '#blai-deep-clean-btn').on('click', '#blai-deep-clean-btn', async () => {
    const activeSession = getDeepCleanReviewSession();
    const activePhase = ['frozen', 'scan-result', 'batch-processing', 'review', 'apply', 'stopping'].includes(deepCleanRuntimeState.deepCleanPhase);
    openDeepCleanInitialSelection({
        preserveContent: activePhase || deepCleanRuntimeState.deepCleanPhase === 'initial-selection',
        onRequestClose: () => {
            cancelDeepCleanInitialSelection();
            closeDeepCleanWorkspace();
        },
    });
    if (activeSession) {
        await withReadyReview(session => renderDeepCleanReview(session, getDeepCleanLookaheadProgress()));
        return;
    }
    if (deepCleanRuntimeState.deepCleanPhase === 'initial-selection') {
        renderDeepCleanSelection();
        return;
    }
    if (activePhase) return;
    try {
        const selection = await startDeepCleanRun();
        if (selection && selection === getDeepCleanInitialSelection()) renderDeepCleanSelection(selection);
    } catch (error) {
        logger.error('[深度清理] 读取 Initial Selection 资源失败', error);
        showDeepCleanInitialSelectionError(error);
    }
});

const closeSelector = '#blai-deep-clean-close, #blai-deep-clean-cancel';
$(document).off('click', closeSelector).on('click', closeSelector, () => {
    cancelDeepCleanInitialSelection();
    closeDeepCleanWorkspace();
});

$(document).off('click', '#blai-deep-clean-scan').on('click', '#blai-deep-clean-scan', async () => {
    try {
        const run = await runDeepCleanScan({
            onProgress: renderDeepCleanScanProgress,
        });
        if (run?.scanResult) renderDeepCleanScanResult(run.scanResult);
    } catch (error) {
        if (getDeepCleanInitialSelection()) {
            renderDeepCleanSelection();
            showToast('深度清理未开始', formatDeepCleanError(error.message));
            return;
        }
        logger.error('[深度清理] scan failed', error);
        showDeepCleanInitialSelectionError(error);
    }
});

$(document).off('click', '#blai-deep-clean-dismiss-scan').on('click', '#blai-deep-clean-dismiss-scan', () => {
    if (deepCleanRuntimeState.deepCleanPhase === 'scan-result') requestDeepCleanStop(closeDeepCleanWorkspace);
});

$(document).off('click', '#blai-deep-clean-adjust-scope').on('click', '#blai-deep-clean-adjust-scope', () => {
    const selection = returnToDeepCleanSelection();
    if (!selection) return;
    renderDeepCleanSelection(selection);
    $('[data-deep-clean-option-value="body"]').trigger('focus');
});

$(document).off('click', '#blai-deep-clean-process-program').on('click', '#blai-deep-clean-process-program', async () => {
    try {
        const result = await runDeepCleanProgramProcessing({
            onProgress: renderDeepCleanBatchProgress,
            onLookaheadProgress: renderDeepCleanLookaheadProgress,
        });
        if (result?.complete) renderDeepCleanComplete(result.summary);
        else if (result && !result.stopped) renderDeepCleanReview(result, getDeepCleanLookaheadProgress());
    } catch (error) {
        logger.error('[深度清理] Batch processing failed', error);
        showDeepCleanInitialSelectionError(error);
    }
});

const focusDeepCleanReviewBlock = (blockIndex, branch) => {
    const target = document.querySelector(`[data-deep-clean-review-block-branch="${branch}"][data-deep-clean-review-block-index="${blockIndex}"]`);
    if (!(target instanceof HTMLElement)) return;
    target.focus();
    if (target.matches('[data-deep-clean-review-empty-branch]')) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
};
const chooseDeepCleanReviewBlock = (element) => {
    const blockIndex = Number($(element).attr('data-deep-clean-review-block-index'));
    const branch = String($(element).attr('data-deep-clean-review-block-branch') || '');
    const alreadyActive = element.classList.contains('is-active');
    if (alreadyActive) return;
    return withReadyReview(session => {
        selectDeepCleanReviewBlock(session, session.currentItemIndex, blockIndex, branch);
        renderDeepCleanReview(session, getDeepCleanLookaheadProgress());
        focusDeepCleanReviewBlock(blockIndex, branch);
    });
};

$(document).off('click', '[data-deep-clean-review-block-branch]').on('click', '[data-deep-clean-review-block-branch]', function() {
    chooseDeepCleanReviewBlock(this);
});

$(document).off('keydown', '[data-deep-clean-review-block-branch]').on('keydown', '[data-deep-clean-review-block-branch]', function(event) {
    if (this.classList.contains('is-active')) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    chooseDeepCleanReviewBlock(this);
});

$(document).off('input', '[data-deep-clean-review-block-branch].is-active').on('input', '[data-deep-clean-review-block-branch].is-active', function() {
    const session = getDeepCleanReviewSession();
    if (!session) return;
    const blockIndex = Number($(this).attr('data-deep-clean-review-block-index'));
    setDeepCleanReviewBlockText(session, session.currentItemIndex, blockIndex, this.innerText).catch(error => showReviewError(error, session));
});

$(document).off('input', '[data-deep-clean-review-equal-block-index]').on('input', '[data-deep-clean-review-equal-block-index]', function() {
    const session = getDeepCleanReviewSession();
    if (!session) return;
    const blockIndex = Number($(this).attr('data-deep-clean-review-equal-block-index'));
    setDeepCleanReviewEqualText(session, session.currentItemIndex, blockIndex, this.innerText).catch(error => showReviewError(error, session));
});

$(document).off('click', '[data-deep-clean-review-view]').on('click', '[data-deep-clean-review-view]', function() {
    const viewMode = String($(this).attr('data-deep-clean-review-view') || '');
    return withReadyReview(session => {
        if (session.viewMode === viewMode) return;
        setDeepCleanReviewViewMode(session, viewMode);
        renderDeepCleanReview(session, getDeepCleanLookaheadProgress());
        $('[data-deep-clean-review-view][aria-pressed="true"]').trigger('focus');
    });
});

$(document).off('click', '[data-deep-clean-review-nav]').on('click', '[data-deep-clean-review-nav]', function() {
    const direction = String($(this).attr('data-deep-clean-review-nav') || '');
    return withReadyReview(session => {
        const position = getDeepCleanReviewPosition(session, session.currentItemIndex);
        const nextPosition = direction === 'previous' ? position - 1 : position + 1;
        if (nextPosition < 0 || nextPosition >= session.reviewItemIndexes.length) return;
        setDeepCleanReviewCurrentItem(session, session.reviewItemIndexes[nextPosition]);
        renderDeepCleanReview(session, getDeepCleanLookaheadProgress());
    });
});

$(document).off('click', '#blai-deep-clean-review-more').on('click', '#blai-deep-clean-review-more', function() {
    $(this).attr('aria-expanded', String($(this).attr('aria-expanded') !== 'true'));
});

$(document).off('click', '[data-deep-clean-review-reset]').on('click', '[data-deep-clean-review-reset]', function() {
    const target = $(this).attr('data-deep-clean-review-reset');
    if (target !== 'original' && target !== 'cleaned') return;
    return withReadyReview(async session => {
        const itemIndex = session.currentItemIndex;
        if (session.viewMode !== 'review') return;
        if (hasDeepCleanManualEdits(session, itemIndex)) {
            const label = target === 'original' ? '保留原文' : '重新采用净化结果';
            const confirmed = await confirmCurrentReview(session,
                `本项有手动修改。选择「${label}」会清除本项的手动修改和逐处选择，其他项不受影响。是否继续？`, label);
            if (!confirmed || getDeepCleanReviewSession() !== session || session.currentItemIndex !== itemIndex) return;
        }
        if (!resetDeepCleanReviewItem(session, itemIndex, target)) return;
        renderDeepCleanReview(session, getDeepCleanLookaheadProgress());
        $('[data-deep-clean-review-view][aria-pressed="true"]').trigger('focus');
    });
});

$(document).off('click', '#blai-deep-clean-help').on('click', '#blai-deep-clean-help', () => {
    showRiskInfoModal('进度条显示当前步骤的进度。展开摘要可查看批次内容。停止会阻止后续保存，已保存的修改不会撤销。');
});

$(document).off('click', '#blai-deep-clean-stop').on('click', '#blai-deep-clean-stop', function() {
    $(this).prop('disabled', true);
    if (requestDeepCleanStop(renderDeepCleanStopped) === 'stopping') {
        $(this).text('正在停止，等待当前操作返回…');
    }
});

$(document).off('click', '#blai-deep-clean-apply').on('click', '#blai-deep-clean-apply', async function() {
    const session = getDeepCleanReviewSession();
    if (!session || pendingReviewConfirmations.has(session)) return;
    const { unviewed } = getDeepCleanReviewCounts(session);
    if (unviewed > 0) {
        const confirmed = await confirmCurrentReview(session,
            `还有 ${unviewed} 项尚未查看。未查看的内容将默认采用净化结果，是否保存本批所有修改？`, '确认保存');
        if (!confirmed || getDeepCleanReviewSession() !== session) return;
    }
    $(this).prop('disabled', true);
    $('#blai-deep-clean-content').find('[contenteditable="plaintext-only"]').attr('contenteditable', 'false');
    try {
        const result = await runDeepCleanApply({
            onProgress: renderDeepCleanApplyProgress,
            onLookaheadProgress: renderDeepCleanLookaheadProgress,
        });
        if (result?.nextSession) renderDeepCleanReview(result.nextSession, getDeepCleanLookaheadProgress());
        else if (result?.complete) renderDeepCleanComplete(result.summary);
    } catch (error) {
        logger.error('[深度清理] apply failed', error);
        showDeepCleanInitialSelectionError(error);
    }
});

$(document).off('click', '[data-deep-clean-resource-tab]').on('click', '[data-deep-clean-resource-tab]', function() {
    const activeTab = String($(this).attr('data-deep-clean-resource-tab') || 'character');
    $('#blai-deep-clean-workspace').attr('data-deep-clean-active-resource', activeTab);
    renderDeepCleanSelection();
    $('[data-deep-clean-resource-tab][aria-selected="true"]').trigger('focus');
});

$(document).off('change', '[data-deep-clean-resource]').on('change', '[data-deep-clean-resource]', function() {
    const kind = String($(this).attr('data-deep-clean-resource') || '');
    const value = decodeURIComponent(String($(this).attr('data-deep-clean-value') || ''));
    updateDeepCleanFinalSelection(kind, value, this.checked);
});

$(document).off('click', '[data-deep-clean-search-selection]').on('click', '[data-deep-clean-search-selection]', function() {
    const kind = String($(this).attr('data-deep-clean-search-selection') || '');
    const action = String($(this).attr('data-deep-clean-search-selection-action') || '');
    const selection = getDeepCleanInitialSelection();
    const propertyByKind = {
        chat: 'chatKeys',
        persona: 'personaKeys',
        'world-book': 'worldBookKeys',
    };
    const property = propertyByKind[kind];
    if (!selection || !property || (action !== 'select' && action !== 'deselect')) return;
    const currentSearchKeys = $(`[data-deep-clean-resource="${kind}"]`).map((_, input) => (
        decodeURIComponent(String($(input).attr('data-deep-clean-value') || ''))
    )).get();
    const searchKeys = new Set(currentSearchKeys);
    const next = action === 'select'
        ? [...new Set([...selection[property], ...currentSearchKeys])]
        : selection[property].filter((key) => !searchKeys.has(key));
    updateDeepCleanSelectionProjection(setDeepCleanFinalSelection(kind, next), { kind });
});

// A mouse preview lasts until pointer leave. An explicit click keeps the help
// open until the next click, focus change or Escape, including on touch screens.
for (const option of ['batch', 'scope', 'scan', 'review', 'outcome', 'ai-result']) {
    const help = '#blai-deep-clean-' + option + '-help';
    const toggle = help + '-toggle';
    const showHelp = (button, visible) => {
        $(button).attr('aria-expanded', String(visible));
        $(help).prop('hidden', !visible);
        if (!visible) $(button).removeAttr('data-blai-local-escape');
    };
    $(document).off('pointerenter', toggle).on('pointerenter', toggle, function(event) {
        if (event.pointerType === 'mouse') showHelp(this, true);
    });
    $(document).off('pointerleave', toggle).on('pointerleave', toggle, function() {
        if (this.getAttribute('data-blai-local-escape') === null) showHelp(this, false);
    });
    $(document).off('click', toggle).on('click', toggle, function() {
        const pin = this.getAttribute('data-blai-local-escape') === null;
        if (pin) {
            this.focus({ preventScroll: true });
            $(this).attr('data-blai-local-escape', '');
        }
        showHelp(this, pin);
    });
    $(document).off('focusout', toggle).on('focusout', toggle, function() {
        showHelp(this, false);
    });
    $(document).off('keydown', toggle).on('keydown', toggle, function(event) {
        if (event.key !== 'Escape' || this.getAttribute('aria-expanded') !== 'true') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        showHelp(this, false);
    });
}

$(document).off('change', '[data-deep-clean-option]').on('change', '[data-deep-clean-option]', function() {
    const option = String($(this).attr('data-deep-clean-option') || '');
    const selection = setDeepCleanLocalOption(option, $(this).val());
    if (!selection) return;
    if (option === 'aiBatchMode') {
        const settings = getAppContext().extension_settings[extensionName];
        $('#blai-deep-clean-batch-hint').text(formatDeepCleanBatchHint(selection, settings.aiRewrite));
    }
    if (option === 'processingMode' || option === 'programApplyPolicy') {
        renderDeepCleanSelection(selection);
        $(`[data-deep-clean-option="${option}"]:checked`).trigger('focus');
    }
});

$(document).off('click', '[data-deep-clean-option-choice]').on('click', '[data-deep-clean-option-choice]', function() {
    const selection = setDeepCleanLocalOption(
        String($(this).attr('data-deep-clean-option-choice') || ''),
        String($(this).attr('data-deep-clean-option-value') || ''),
    );
    if (!selection) return;
    updateDeepCleanMessageScope(selection, getAppContext().extension_settings[extensionName].aiRewrite);
});

$(document).off('input', '[data-deep-clean-search]').on('input', '[data-deep-clean-search]', function() {
    const searchName = String($(this).attr('data-deep-clean-search') || '');
    const selection = getDeepCleanInitialSelection();
    const kind = String($(this).closest('[data-deep-clean-resource-panel]').attr('data-deep-clean-resource-panel') || '');
    updateDeepCleanSelectionProjection(selection, { kind, searchName });
});

}
