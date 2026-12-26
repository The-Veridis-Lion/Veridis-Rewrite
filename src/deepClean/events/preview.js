// 深度净化的预览区交互：入口、筛选、逐条定位、差异勾选与提交。
// 从 events.js 拆出；主流程通过 startDeepCleanProcessing 回调接回执行阶段。
import { logger } from '../../log.js';
import { showAlertModal, showConfirmModal, showToast } from '../../ui/notifications.js';
import { openMenuPopover, closeMenuPopover, closeAllMenuPopovers, getPortalMenu } from '../../ui/popover.js';
import { deepCleanRuntimeState } from '../state.js';
import { applyDeepCleanPreviewSelection } from '../lifecycle.js';
import { cancelDeepCleanReviewComparisons } from '../review.js';
import { renderDeepCleanPreview, refreshDeepCleanPreviewDocument, renderDeepCleanScanResult, closeDeepCleanInitialSelection } from '../view.js';
import { getAppContext } from '../../host/appContext.js';
import { cycleDiffPreference } from '../../diff/preferences.js';
import { syncDeepCleanPreviewTypography } from '../previewTypography.js';
import { openDeepCleanRevertedModal, closeDeepCleanRevertedModal } from '../view/reverted-modal.js';
import {
    createDeepCleanPreviewSession,
    ensureDeepCleanPreviewEntry,
    warmProgramPreviewEntries,
    cancelDeepCleanPreviewWarmup,
    setDeepCleanPreviewFilter,
    setDeepCleanPreviewIncluded,
    stepDeepCleanPreview,
    cancelDeepCleanPreviewRequest,
    toggleDeepCleanPreviewBlock,
    listRevertedBlocks,
} from '../preview.js';

export function bindDeepCleanPreviewEvents({ startDeepCleanProcessing }) {
const currentPreviewSession = () => deepCleanRuntimeState.deepCleanSelection?.previewSession || null;

const loadPreviewEntry = (preview, { retry = false } = {}) => {
    if (!preview || preview.currentItemIndex === null) return;
    clearLocatedDiffNodes();
    const key = `${preview.mode}:${preview.currentItemIndex}`;
    if (!retry && preview.diffCache.has(key)) {
        preview.loadingKey = null;
        preview.loadingKind = null;
        preview.loadingSnapshot = null;
        renderDeepCleanPreview(preview);
        return;
    }
    cancelDeepCleanPreviewRequest(preview);
    preview.changeIndex = 0;
    // 重试前先留住旧 entry：ensure 内部会删 cache，否则「保留旧正文」拿不到内容。
    const previousEntry = preview.diffCache.get(key) || null;
    preview.loadingKind = previousEntry ? 'refresh' : 'initial';
    preview.loadingSnapshot = previousEntry;
    const token = ++preview.renderToken;
    // 正在后台预热的同一条目直接复用在途 Promise，不重复开 worker。
    const inflight = !retry && preview.mode === 'program' ? preview.prewarmInflight?.get(key) : null;
    let ownsController = false;
    let ensurePromise;
    if (inflight) {
        ensurePromise = inflight;
    } else {
        const controller = new AbortController();
        preview.abortController = controller;
        ownsController = true;
        ensurePromise = ensureDeepCleanPreviewEntry(preview, preview.currentItemIndex, preview.mode, {
            signal: controller.signal,
            retry,
        });
    }
    preview.loadingKey = key;
    renderDeepCleanPreview(preview);
    const settle = (error) => {
        if (token !== preview.renderToken) return;
        preview.loadingKey = null;
        preview.loadingKind = null;
        preview.loadingSnapshot = null;
        if (ownsController) preview.abortController = null;
        renderDeepCleanPreview(preview);
        if (error) logger.error('[深度清理] preview failed', error);
    };
    ensurePromise.then(() => settle(null)).catch(settle);
};

const commitPreviewAndRun = async (preview, runAll) => {
    if (!preview) return;
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    if (!lifecycle) return;
    if (runAll) {
        preview.skipped.clear();
        preview.included = new Set(preview.itemIndexes);
    }
    if (preview.included.size === 0) return;
    // 先关掉可能残留的下拉菜单：portal 菜单层级高，会盖住确认框的执行按钮导致点不到。
    closeAllMenuPopovers();
    if (!await showConfirmModal(`本次将对 ${preview.included.size} 个内容项执行清理并写回正式数据，操作不可撤销。确定执行吗？`, { okText: '执行' })) return;
    try {
        applyDeepCleanPreviewSelection(lifecycle, preview.skipped, preview.aiCache, preview.revertedBlocks);
        // 执行前取消在途预览与后台预热：否则回调会在处理进度页上重绘预览。
        cancelDeepCleanPreviewRequest(preview);
        cancelDeepCleanPreviewWarmup(preview);
        lifecycle.previewSession = null;
        startDeepCleanProcessing();
    } catch (error) {
        logger.error('[深度清理] preview commit failed', error);
        showToast('清理启动失败，请重试', String(error?.message || error || ''), 'error');
    }
};

$(document).off('click', '#blai-deep-clean-preview').on('click', '#blai-deep-clean-preview', () => {
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    if (!lifecycle?.run?.scanResult) return;
    const itemIndexes = lifecycle.run.scanResult.affectedItemIndexes;
    if (!Array.isArray(itemIndexes) || itemIndexes.length === 0) {
        showAlertModal('本次扫描没有命中内容项，无法进入预览。请调整规则或处理范围后重新扫描。');
        return;
    }
    cancelDeepCleanReviewComparisons(lifecycle.currentReviewSession);
    const preview = createDeepCleanPreviewSession(lifecycle);
    if (!preview) return;
    preview.view = 'diff';
    lifecycle.previewSession = preview;
    loadPreviewEntry(preview);
    // 当前条目由 loadPreviewEntry 负责；其余 program 条目串行预热，不打断当前正文。
    warmProgramPreviewEntries(preview);
});

$(document).off('click', '[data-deep-clean-preview-filter-trigger]').on('click', '[data-deep-clean-preview-filter-trigger]', function(event) {
    event.preventDefault();
    // 菜单首次打开会被 portal 到 body，改从锚点引用取回，否则第二次点击找不到菜单。
    const menu = getPortalMenu(this, '.blai-deep-clean-preview-filter-wrap', '.blai-deep-clean-preview-filter-menu');
    if (!menu) return;
    // 以菜单自身 hidden 为唯一真源：浮层被外部点击静默关闭后，第二次点击应重新展开。
    if (!menu.hidden) {
        closeMenuPopover(menu);
        return;
    }
    openMenuPopover(this, menu);
    this.setAttribute('aria-expanded', 'true');
});

// 预览设置 ⋮：四项偏好与净化对比同款文案，但读写独立的 deepCleanPreview* 键。
$(document).off('click', '[data-deep-clean-preview-settings-toggle]').on('click', '[data-deep-clean-preview-settings-toggle]', function(event) {
    event.preventDefault();
    const menu = getPortalMenu(this, '.blai-deep-clean-preview-settings-wrap', '.blai-deep-clean-preview-settings-menu');
    if (!menu) return;
    if (!menu.hidden) {
        closeMenuPopover(menu);
        return;
    }
    openMenuPopover(this, menu);
    this.setAttribute('aria-expanded', 'true');
    syncDeepCleanPreviewTypography();
});

$(document).off('click', '[data-deep-clean-preview-pref]').on('click', '[data-deep-clean-preview-pref]', function(event) {
    event.preventDefault();
    event.stopPropagation();
    const key = String($(this).attr('data-deep-clean-preview-pref') || '');
    const preview = currentPreviewSession();
    if (!preview) return;
    const value = cycleDiffPreference(key);
    if (value === null) return;
    getAppContext().saveSettingsDebounced?.();
    // 菜单 portal 到 body 后仍是被点项的祖先；只关当前这一份，
    // 不误关页面重渲染后残留的旧菜单。
    const menu = this.closest('.blai-deep-clean-preview-settings-menu');
    if (menu) closeMenuPopover(menu);
    if (key === 'deepCleanPreviewViewMode') {
        preview.displayMode = value;
        // 只换正文：顶栏、筛选状态与滚动位置都不动，不重新计算 diff。
        refreshDeepCleanPreviewDocument(preview);
        relocateLocatedDiffNodes();
    } else {
        syncDeepCleanPreviewTypography();
    }
});

$(document).off('click', '[data-deep-clean-preview-filter]').on('click', '[data-deep-clean-preview-filter]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    const menu = $(this).closest('.blai-deep-clean-preview-filter-menu')[0];
    if (menu) closeMenuPopover(menu);
    preview.listOpen = false;
    preview.listScrollTop = 0;
    preview.changeIndex = 0;
    setDeepCleanPreviewFilter(preview, String($(this).attr('data-deep-clean-preview-filter') || 'all'));
    loadPreviewEntry(preview);
});

$(document).off('click', '[data-deep-clean-preview-list-toggle]').on('click', '[data-deep-clean-preview-list-toggle]', () => {
    const preview = currentPreviewSession();
    if (!preview) return;
    preview.listOpen = preview.listOpen !== true;
    preview.revealActiveRow = preview.listOpen;
    renderDeepCleanPreview(preview);
    relocateLocatedDiffNodes();
});

$(document).off('click', '[data-deep-clean-preview-item]').on('click', '[data-deep-clean-preview-item]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    preview.currentItemIndex = Number($(this).attr('data-deep-clean-preview-item'));
    // 点条目只切换高亮与正文，列表保持展开；收起只由列表入口按钮负责。
    preview.changeIndex = 0;
    loadPreviewEntry(preview);
});

$(document).off('click', '[data-deep-clean-preview-nav]').on('click', '[data-deep-clean-preview-nav]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    preview.listOpen = false;
    stepDeepCleanPreview(preview, String($(this).attr('data-deep-clean-preview-nav')) === 'previous' ? -1 : 1);
    loadPreviewEntry(preview);
});

$(document).off('click', '[data-deep-clean-preview-mode]').on('click', '[data-deep-clean-preview-mode]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    const mode = String($(this).attr('data-deep-clean-preview-mode') || 'program');
    if (preview.mode === mode) return;
    preview.mode = mode;
    loadPreviewEntry(preview);
});

$(document).off('click', '[data-deep-clean-preview-view]').on('click', '[data-deep-clean-preview-view]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    preview.view = String($(this).attr('data-deep-clean-preview-view') || 'diff');
    renderDeepCleanPreview(preview);
    relocateLocatedDiffNodes();
});

$(document).off('change', '[data-deep-clean-preview-include]').on('change', '[data-deep-clean-preview-include]', function() {
    const preview = currentPreviewSession();
    if (!preview || preview.currentItemIndex === null) return;
    setDeepCleanPreviewIncluded(preview, preview.currentItemIndex, this.checked === true);
    const row = document.querySelector(`[data-deep-clean-preview-item="${preview.currentItemIndex}"]`);
    if (row) {
        row.classList.toggle('is-skipped', !this.checked);
        const icon = row.querySelector('i');
        if (icon) {
            icon.classList.toggle('blai-ico-circle-check', this.checked);
            icon.classList.toggle('blai-ico-circle-minus', !this.checked);
        }
    }
    $('[data-deep-clean-preview-run]')
        .text(`清理所选 ${preview.included.size}`)
        .attr('aria-label', `清理所选 ${preview.included.size}`)
        .attr('title', `清理所选 ${preview.included.size}`)
        .prop('disabled', preview.included.size === 0);
    // 菜单项是 `<span>标签</span><span>数量</span>`：只改数量，不能把标签写成数字。
    const setFilterCount = (value, count) => {
        const target = document.querySelector(`.blai-deep-clean-preview-filter-option[data-deep-clean-preview-filter="${value}"] .blai-deep-clean-preview-filter-option-count`);
        if (target) target.textContent = String(count);
    };
    setFilterCount('included', preview.included.size);
    setFilterCount('excluded', preview.skipped.size);
    if (preview.filter === 'included' || preview.filter === 'excluded') {
        renderDeepCleanPreview(preview);
        relocateLocatedDiffNodes();
    }
});

$(document).off('click', '[data-deep-clean-preview-generate-ai]').on('click', '[data-deep-clean-preview-generate-ai]', () => {
    const preview = currentPreviewSession();
    if (!preview) return;
    preview.mode = 'ai';
    loadPreviewEntry(preview, { retry: true });
});

let locatedDiffNodes = [];
let locatedDiffBlockIndex = null;

const clearLocatedDiffNodes = () => {
    locatedDiffNodes.forEach(node => node.classList.remove('blai-diff-nav-current'));
    locatedDiffNodes = [];
    locatedDiffBlockIndex = null;
};

const paintLocatedDiffNodes = (blockIndex) => {
    if (blockIndex === null || blockIndex === undefined) return false;
    const target = document.querySelector(`[data-blai-preview-change-block="${blockIndex}"]`);
    if (!(target instanceof HTMLElement)) return false;
    locatedDiffNodes = Array.from(target.querySelectorAll('.blai-diff-change'));
    locatedDiffNodes.forEach(node => node.classList.add('blai-diff-nav-current'));
    locatedDiffBlockIndex = blockIndex;
    return true;
};

// 重渲染正文时把当前定位重新画回去：高亮只在下一次定位 / 换条目 / 换筛选时消失。
const relocateLocatedDiffNodes = () => {
    if (locatedDiffBlockIndex === null) return;
    if (!paintLocatedDiffNodes(locatedDiffBlockIndex)) clearLocatedDiffNodes();
};

const locateDeepCleanPreviewChange = (preview, blockIndex) => {
    const target = document.querySelector(`[data-blai-preview-change-block="${blockIndex}"]`);
    if (!(target instanceof HTMLElement)) return;
    const documentPane = document.querySelector('.blai-deep-clean-preview-document');
    if (documentPane) {
        const offset = target.offsetTop - documentPane.offsetTop;
        documentPane.scrollTop = Math.max(0, offset - documentPane.clientHeight / 2);
        preview.documentScrollTop = documentPane.scrollTop;
    }
    // 与净化对比逐条定位同款：高亮只落在 del/ins 节点上，不描整段容器、不碰复选框。
    // 不做定时清除：导航定位是持续状态，直到下一次定位或正文来源变化。
    const active = document.activeElement;
    if (active instanceof HTMLElement && target.contains(active)) active.blur();
    clearLocatedDiffNodes();
    paintLocatedDiffNodes(blockIndex);
};

$(document).off('click', '[data-deep-clean-preview-change]').on('click', '[data-deep-clean-preview-change]', function() {
    const preview = currentPreviewSession();
    if (!preview) return;
    const entry = preview.diffCache.get(`${preview.mode}:${preview.currentItemIndex}`);
    const blockIndexes = (entry?.session?.reviewItems?.[0]?.blocks || [])
        .map((block, index) => (block.type === 'diff' ? index : -1))
        .filter(index => index >= 0);
    if (blockIndexes.length === 0) return;
    const direction = String($(this).attr('data-deep-clean-preview-change')) === 'previous' ? -1 : 1;
    preview.changeIndex = (preview.changeIndex + direction + blockIndexes.length) % blockIndexes.length;
    renderDeepCleanPreview(preview);
    locateDeepCleanPreviewChange(preview, blockIndexes[preview.changeIndex]);
});

$(document).off('change', '[data-deep-clean-preview-change-check]').on('change', '[data-deep-clean-preview-change-check]', function() {
    const preview = currentPreviewSession();
    if (!preview || preview.currentItemIndex === null) return;
    const blockIndex = Number($(this).attr('data-deep-clean-preview-change-check'));
    toggleDeepCleanPreviewBlock(preview, preview.currentItemIndex, blockIndex);
    renderDeepCleanPreview(preview);
    relocateLocatedDiffNodes();
});

$(document).off('click', '[data-deep-clean-preview-reverted-open]').on('click', '[data-deep-clean-preview-reverted-open]', () => {
    const preview = currentPreviewSession();
    if (!preview) return;
    const entries = listRevertedBlocks(preview);
    // 取消撤回：就地翻回该块的改写态并重绘预览，不切条目、不滚动定位。
    // renderDeepCleanPreview 内部会保留 list/document 的 scrollTop，12/123 进度不被打乱。
    openDeepCleanRevertedModal(entries, (entry) => {
        const active = currentPreviewSession();
        if (!active) return false;
        const itemIndex = Number(entry.itemIndex);
        const blockIndex = Number(entry.blockIndex);
        toggleDeepCleanPreviewBlock(active, itemIndex, blockIndex);
        renderDeepCleanPreview(active);
        return true;
    }, async () => {
        // 叉号：关整个深度清理工作区；文案与顶栏叉号的丢弃确认保持一致。
        const phase = deepCleanRuntimeState.deepCleanPhase;
        const inProgress = ['frozen', 'scan-result', 'batch-processing', 'review', 'apply', 'stopping'].includes(phase);
        const confirmed = await showConfirmModal(
            inProgress
                ? '深度清理尚未完成，关闭后会丢失本次扫描、预览与审核结果。确定关闭吗？'
                : '确定关闭深度清理吗？',
            { okText: '关闭' },
        );
        if (!confirmed) return;
        const active = currentPreviewSession();
        if (active) {
            cancelDeepCleanPreviewRequest(active);
            cancelDeepCleanPreviewWarmup(active);
        }
        closeDeepCleanRevertedModal();
        closeDeepCleanInitialSelection();
    });
});

$(document).off('click', '[data-deep-clean-preview-back]').on('click', '[data-deep-clean-preview-back]', () => {
    const preview = currentPreviewSession();
    if (!preview) return;
    closeDeepCleanRevertedModal();
    cancelDeepCleanPreviewRequest(preview);
    cancelDeepCleanPreviewWarmup(preview);
    deepCleanRuntimeState.deepCleanSelection.previewSession = null;
    renderDeepCleanScanResult(preview.run.scanResult);
});

$(document).off('click', '[data-deep-clean-preview-run]').on('click', '[data-deep-clean-preview-run]', () => {
    commitPreviewAndRun(currentPreviewSession(), false);
});

$(document).off('click', '[data-deep-clean-preview-run-all]').on('click', '[data-deep-clean-preview-run-all]', () => {
    commitPreviewAndRun(currentPreviewSession(), true);
});

}
