/** 深度清理预览的数据层：按条目生成程序/AI 预览，缓存结果，并筛选可执行的命中条目。 */

import { processDeepCleanProgramCandidates } from './programProcessing.js';
import { planDeepCleanAiRequests } from './aiPlanning.js';
import { executeDeepCleanAiRequests, resolveFinalProposedText } from './aiProcessing.js';
import { createDeepCleanReviewSession, resolveReviewRunsText } from './review.js';
import { renderDiffChangeTag } from '../diff/compare.js';
import { splitTextRangeIntoSentences } from '../text/sentences.js';

export function createDeepCleanPreviewSession(lifecycle) {
    const run = lifecycle?.run;
    if (!run?.scanResult) return null;
    const itemIndexes = [...run.scanResult.affectedItemIndexes];
    return {
        lifecycle,
        run,
        itemIndexes,
        filter: 'all',
        currentItemIndex: itemIndexes[0] ?? null,
        mode: run.input?.processingMode === 'program-ai' ? 'program' : 'program',
        view: 'diff',
        included: new Set(itemIndexes),
        skipped: new Set(),
        aiCache: new Map(),
        diffCache: new Map(),
        abortController: null,
        prewarmController: null,
        prewarmInflight: new Map(),
        loadingKey: null,
        loadingKind: null,
        loadingSnapshot: null,
        renderToken: 0,
        listOpen: false,
        revealActiveRow: false,
        listScrollTop: 0,
        documentScrollTop: 0,
        changeIndex: 0,
        // 改写项级撤销：itemIndex -> Set<blockIndex>；被撤销的块保留原文写入。
        revertedBlocks: new Map(),
        revertedPanelOpen: false,
    };
}

export function getRevertedBlockSet(preview, itemIndex, { create = false } = {}) {
    if (!preview || !Number.isInteger(itemIndex)) return null;
    let set = preview.revertedBlocks?.get(itemIndex);
    if (!set && create) {
        set = new Set();
        preview.revertedBlocks.set(itemIndex, set);
    }
    return set || null;
}

/** 切换某个改写项的撤销状态；返回是否处于撤销态。 */
export function toggleDeepCleanPreviewBlock(preview, itemIndex, blockIndex) {
    if (!Number.isInteger(blockIndex)) return false;
    const set = getRevertedBlockSet(preview, itemIndex, { create: true });
    if (!set) return false;
    if (set.has(blockIndex)) set.delete(blockIndex);
    else set.add(blockIndex);
    if (set.size === 0) preview.revertedBlocks.delete(itemIndex);
    return set.has(blockIndex);
}

export function revertedBlockCount(preview) {
    if (!preview?.revertedBlocks) return 0;
    let total = 0;
    for (const set of preview.revertedBlocks.values()) total += set.size;
    return total;
}

/** 逐句上下文：取改写项前/后的相邻一句，避免整段铺开。 */
function revertedSentenceContext(text, { last = false } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    const sentences = splitTextRangeIntoSentences(clean, { start: 0, end: clean.length });
    if (sentences.length === 0) return clean;
    const target = last ? sentences[sentences.length - 1] : sentences[0];
    return clean.slice(target.start, target.end).trim();
}

function escapeHtml(value = '') {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** 把改写块渲染成与预览页未撤回态同一套 del/ins 样式：删除线原文 + 替换文本。 */
function rewriteHtml(original, preview, section) {
    // 替换与原文本相同（如「紧紧→紧紧」）不是改写，不画删除线 + 右侧再生。
    if (original === preview) return escapeHtml(original);
    const deleted = original ? renderDiffChangeTag('delete', escapeHtml(original), section) : '';
    const inserted = preview ? renderDiffChangeTag('insert', escapeHtml(preview), section) : '';
    return `${deleted}${inserted}`;
}

/** 列出全部撤销项，带上来源与带样式的改写片段，供左下角面板与已撤回弹窗展示。 */
export function listRevertedBlocks(preview) {
    if (!preview?.revertedBlocks) return [];
    const result = [];
    const section = preview.mode === 'ai' ? 'ai' : 'program';
    for (const [itemIndex, set] of preview.revertedBlocks.entries()) {
        if (!set || set.size === 0) continue;
        const item = preview.run?.contentItems?.[itemIndex];
        const entry = preview.diffCache.get(`${preview.mode}:${itemIndex}`);
        const blocks = entry?.session?.reviewItems?.[0]?.blocks || [];
        for (const blockIndex of set) {
            const block = blocks[blockIndex];
            if (!block || block.type !== 'diff') continue;
            const beforeBlock = blocks[blockIndex - 1];
            const afterBlock = blocks[blockIndex + 1];
            const before = beforeBlock?.type === 'equal'
                ? revertedSentenceContext(resolveReviewRunsText(beforeBlock.runs), { last: true }) : '';
            const after = afterBlock?.type === 'equal'
                ? revertedSentenceContext(resolveReviewRunsText(afterBlock.runs)) : '';
            const original = resolveReviewRunsText(block.oldRuns);
            const proposed = resolveReviewRunsText(block.newRuns);
            result.push({
                itemIndex,
                blockIndex,
                source: sourceLabelForItem(item),
                preview: proposed,
                original,
                // 撤回项本体：与预览未撤回态一致的删除线原文 + 替换文本。
                rewriteHtml: rewriteHtml(original, proposed, section),
                // 展开片段：逐句档口径——含改写的句子带前后各一句上下文，改写处带样式。
                snippetHtml: `${before ? `<span class="blai-deep-clean-reverted-ctx">${escapeHtml(before)}</span>` : ''}`
                    + rewriteHtml(original, proposed, section)
                    + `${after ? `<span class="blai-deep-clean-reverted-ctx">${escapeHtml(after)}</span>` : ''}`,
            });
        }
    }
    return result;
}

function sourceLabelForItem(item) {
    const locator = item?.locator || {};
    if (item?.kind === 'user-message') {
        return `聊天消息 ${Number.isInteger(locator.messageIndex) ? locator.messageIndex + 1 : '?'} · 用户`;
    }
    if (item?.kind === 'assistant-swipe') {
        const swipe = Number.isInteger(locator.swipeIndex) ? ` · Swipe ${locator.swipeIndex + 1}` : '';
        return `聊天消息 ${Number.isInteger(locator.messageIndex) ? locator.messageIndex + 1 : '?'}${swipe}`;
    }
    if (item?.kind === 'embedded-world-book-entry' || item?.kind === 'external-world-book-entry') {
        const world = item.kind === 'embedded-world-book-entry' ? '内嵌世界书' : '世界书';
        return `${world} · ${item.displayName || locator.worldBookKey || '条目'}`;
    }
    return item?.displayName || '内容项';
}

export function getPreviewItemModes(run, itemIndex) {
    const recorded = run?.scanResult?.affectedItemModes?.[itemIndex];
    if (Array.isArray(recorded) && recorded.length > 0) return [...recorded];
    const item = run?.contentItems?.[itemIndex];
    const modes = [];
    if (item?.programEligible === true) modes.push('program');
    if (item?.aiEligible === true) modes.push('ai');
    return modes.length > 0 ? modes : ['program'];
}

export function isProgramPreviewRelevant(run, itemIndex) {
    const modes = getPreviewItemModes(run, itemIndex);
    return modes.includes('program') || (run?.input?.processingMode === 'program' && modes.includes('ai'));
}

export function isAiPreviewRelevant(run, itemIndex) {
    return run?.input?.processingMode === 'program-ai'
        && getPreviewItemModes(run, itemIndex).includes('ai');
}

export function filterDeepCleanPreviewItems(preview) {
    if (!preview) return [];
    if (preview.filter === 'program') {
        return preview.itemIndexes.filter((itemIndex) => isProgramPreviewRelevant(preview.run, itemIndex));
    }
    if (preview.filter === 'ai') {
        return preview.itemIndexes.filter((itemIndex) => isAiPreviewRelevant(preview.run, itemIndex));
    }
    if (preview.filter === 'included') {
        return preview.itemIndexes.filter((itemIndex) => preview.included.has(itemIndex));
    }
    if (preview.filter === 'excluded' || preview.filter === 'skipped') {
        return preview.itemIndexes.filter((itemIndex) => preview.skipped.has(itemIndex));
    }
    return [...preview.itemIndexes];
}

export function setDeepCleanPreviewFilter(preview, filter) {
    if (!preview || !['all', 'program', 'ai', 'included', 'excluded', 'skipped'].includes(filter)) return preview;
    preview.filter = filter;
    const items = filterDeepCleanPreviewItems(preview);
    if (!items.includes(preview.currentItemIndex)) preview.currentItemIndex = items[0] ?? null;
    return preview;
}

export function stepDeepCleanPreview(preview, direction) {
    const items = filterDeepCleanPreviewItems(preview);
    if (items.length === 0) return preview;
    const position = items.indexOf(preview.currentItemIndex);
    const next = Math.min(Math.max((position < 0 ? 0 : position) + direction, 0), items.length - 1);
    preview.currentItemIndex = items[next];
    return preview;
}

export function setDeepCleanPreviewIncluded(preview, itemIndex, included) {
    if (!preview || !preview.itemIndexes.includes(itemIndex)) return preview;
    if (included) {
        preview.included.add(itemIndex);
        preview.skipped.delete(itemIndex);
    } else {
        preview.included.delete(itemIndex);
        preview.skipped.add(itemIndex);
    }
    return preview;
}

function buildPreviewRun(run, itemIndex) {
    const programProposedResults = processDeepCleanProgramCandidates(
        run.input,
        run.contentItems,
        run.scanResult,
        [itemIndex],
    );
    return {
        input: run.input,
        contentItems: run.contentItems,
        scanResult: run.scanResult,
        reviewBatch: { itemIndexes: [itemIndex] },
        programProposedResults,
    };
}

function cacheKey(mode, itemIndex) {
    return `${mode}:${itemIndex}`;
}

function cacheAiCandidates(preview, baseRun, plan, result) {
    const requestItems = [
        ...(plan?.requests || []).flatMap((request) => request.requestItems || []),
        ...(plan?.oversizedRequestItems || []),
    ];
    for (const aiResult of result.aiProposedResults || []) {
        const requestItem = requestItems.find((entry) => entry.itemIndex === aiResult.itemIndex);
        const sourceText = String(requestItem?.requestSource
            ?? baseRun.contentItems?.[aiResult.itemIndex]?.originalText ?? '');
        preview.aiCache.set(aiResult.itemIndex, {
            itemIndex: aiResult.itemIndex,
            sourceText,
            aiCandidate: String(aiResult.aiCandidate ?? ''),
        });
    }
}

export async function ensureDeepCleanPreviewEntry(preview, itemIndex, mode, { signal, retry = false } = {}) {
    if (!preview || itemIndex === null || !preview.itemIndexes.includes(itemIndex)) return null;
    const key = cacheKey(mode, itemIndex);
    if (retry) preview.diffCache.delete(key);
    const cachedEntry = preview.diffCache.get(key);
    if (cachedEntry) return cachedEntry;
    if (signal?.aborted) return null;

    const baseRun = buildPreviewRun(preview.run, itemIndex);
    const entry = { mode, itemIndex, text: '', status: 'ready', session: null };

    if (mode === 'program') {
        entry.text = resolveFinalProposedText(baseRun, itemIndex);
    } else {
        if (!isAiPreviewRelevant(preview.run, itemIndex)) {
            entry.status = 'unavailable';
            return entry;
        }
        const plan = planDeepCleanAiRequests(baseRun, [itemIndex]);
        if (plan.requests.length === 0 && plan.oversizedItemIndexes.includes(itemIndex)) {
            entry.status = 'oversized';
            entry.text = resolveFinalProposedText({ ...baseRun, aiFailedItemIndexes: [itemIndex] }, itemIndex);
            preview.diffCache.set(key, entry);
            return entry;
        }
        const result = await executeDeepCleanAiRequests(
            { ...baseRun, aiRequestPlan: plan },
            { shouldStop: () => signal?.aborted === true },
        );
        if (signal?.aborted) return null;
        if (result.aiFailedItemIndexes.includes(itemIndex)) {
            entry.status = 'failed';
            entry.text = resolveFinalProposedText(
                { ...baseRun, aiFailedItemIndexes: [itemIndex] },
                itemIndex,
            );
        } else {
            cacheAiCandidates(preview, baseRun, plan, result);
            const finalRun = { ...baseRun, ...result };
            entry.text = resolveFinalProposedText(finalRun, itemIndex);
        }
    }

    const finalRunForDiff = mode === 'program'
        ? baseRun
        : entry.status === 'failed' || entry.status === 'oversized'
            ? { ...baseRun, aiFailedItemIndexes: [itemIndex] }
            : { ...baseRun, aiProposedResults: [...preview.aiCache.values()]
                .filter((value) => value.aiCandidate !== value.sourceText)
                .map((value) => ({ itemIndex: value.itemIndex, aiCandidate: value.aiCandidate })) };
    const session = await createDeepCleanReviewSession(finalRunForDiff, [itemIndex], { signal });
    if (signal?.aborted) return null;
    entry.session = session;
    preview.diffCache.set(key, entry);
    return entry;
}

export function cancelDeepCleanPreviewRequest(preview) {
    if (!preview) return;
    // 作废所有在途的 then/catch：只 abort 请求还不够，已 resolve 的 Promise 仍会
    // 用旧 token 重绘预览，把刚返回的扫描结果/处理进度盖掉，按钮看起来就"点不动"。
    preview.renderToken = Number(preview.renderToken || 0) + 1;
    if (!preview.abortController) return;
    preview.abortController.abort();
    preview.abortController = null;
}

/** 后台预热 program 预览：只填 diffCache，不触碰当前条目、loading 与渲染状态。 */
export function warmProgramPreviewEntries(preview, { signal } = {}) {
    if (!preview || preview.prewarmController) return Promise.resolve();
    if (!Array.isArray(preview.itemIndexes)) return Promise.resolve();

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', onExternalAbort, { once: true });
    preview.prewarmController = controller;

    // 当前条目由 loadPreviewEntry 负责，避免同一条目重复开 worker。
    const targets = preview.itemIndexes.filter((itemIndex) =>
        itemIndex !== preview.currentItemIndex
        && isProgramPreviewRelevant(preview.run, itemIndex)
        && !preview.diffCache.has(`program:${itemIndex}`));

    const run = async () => {
        try {
            for (const itemIndex of targets) {
                if (controller.signal.aborted) break;
                const key = `program:${itemIndex}`;
                if (preview.diffCache.has(key) || preview.prewarmInflight.has(key)) continue;
                const task = ensureDeepCleanPreviewEntry(preview, itemIndex, 'program', { signal: controller.signal })
                    .catch(() => null)
                    .finally(() => preview.prewarmInflight.delete(key));
                preview.prewarmInflight.set(key, task);
                await task;
            }
        } finally {
            signal?.removeEventListener('abort', onExternalAbort);
            if (preview.prewarmController === controller) preview.prewarmController = null;
        }
    };
    return run();
}

/** 离开预览 / 提交 / 关闭工作区时取消后台预热；切条目不影响它。 */
export function cancelDeepCleanPreviewWarmup(preview) {
    if (!preview) return;
    if (preview.prewarmController) {
        preview.prewarmController.abort();
        preview.prewarmController = null;
    }
    preview.prewarmInflight?.clear();
}
