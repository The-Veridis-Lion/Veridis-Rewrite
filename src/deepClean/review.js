import { resolveFinalProposedText } from './aiProcessing.js';
import { buildDeepCleanProgramText } from './programProcessing.js';
import { collectDeepCleanAiMatches } from './scan.js';
import { compareTextPairsInBackground } from '../diff/background.js';
import { getTextDiffOperations } from '../diff/textDiff.js';
import { getAiProgramFallbackReplacement } from '../aiRewrite/matching/compile.js';
import { buildStagedOperations, normalizeRuleHits, withCoordinates } from './reviewHits.js';

// 同一处连续输入只比较末稿。切换、跳转和应用立即启动比较，不等待计时器。
const reviewEditDelayMs = 120;
const pendingEdits = new WeakMap();

export async function waitForDeepCleanReviewEdits(session) {
    const jobs = pendingEdits.get(session);
    while (jobs?.size) {
        await Promise.all([...jobs.values()].map(job => {
            job.flush();
            return job.promise;
        }));
    }
}

export function cancelDeepCleanReviewComparisons(session) {
    const jobs = pendingEdits.get(session);
    if (!jobs) return;
    for (const job of jobs.values()) job.cancel();
    jobs.clear();
}

function updateReviewBlock(session, itemIndex, blockIndex, block, property, editedText) {
    if (!block) return Promise.resolve(session);
    let jobs = pendingEdits.get(session);
    if (!jobs) { jobs = new Map(); pendingEdits.set(session, jobs); }
    const key = `${itemIndex}:${blockIndex}:${property}`;
    jobs.get(key)?.cancel();
    const job = {};
    const ready = new Promise(resolve => {
        const timer = setTimeout(resolve, reviewEditDelayMs);
        job.flush = () => { clearTimeout(timer); resolve(); };
        job.cancel = () => { job.controller?.abort(); job.flush(); };
    });
    job.promise = ready.then(async () => {
        if (jobs.get(key) !== job) return session;
        job.controller = new AbortController();
        try {
            const runs = await updateDeepCleanReviewRuns(block[property], editedText, job.controller.signal);
            if (jobs.get(key) === job) block[property] = runs;
        } catch (error) {
            if (!job.controller.signal.aborted) throw error;
        } finally {
            if (jobs.get(key) === job) jobs.delete(key);
        }
        return session;
    });
    jobs.set(key, job);
    return job.promise;
}

function getContentItem(run, itemIndex) {
    const item = run?.contentItems?.[itemIndex];
    return item && typeof item.originalText === 'string' ? item : null;
}

function getReviewEntry(session, itemIndex) {
    return Array.isArray(session?.reviewItems)
        ? session.reviewItems.find((entry) => entry.itemIndex === itemIndex) || null
        : null;
}

export function getDeepCleanReviewItemIndexes(processedRun, itemIndexes = null) {
    const reviewItemIndexes = [];
    const contentItems = Array.isArray(processedRun?.contentItems) ? processedRun.contentItems : [];
    const candidateItemIndexes = Array.isArray(itemIndexes)
        ? itemIndexes
        : contentItems.map((_, itemIndex) => itemIndex);
    candidateItemIndexes.forEach((itemIndex) => {
        const item = contentItems[itemIndex];
        if (typeof item?.originalText !== 'string') return;
        if (!item.protectionReason && resolveFinalProposedText(processedRun, itemIndex) === item.originalText) return;
        reviewItemIndexes.push(itemIndex);
    });
    return reviewItemIndexes;
}

function createDeepCleanReviewRuns(text, source) {
    const value = String(text ?? '');
    return value ? [{ source, text: value }] : [];
}

export function resolveReviewRunsText(runs = []) {
    return Array.isArray(runs)
        ? runs.reduce((text, run) => text + String(run?.text ?? ''), '')
        : '';
}

function pushDeepCleanReviewRun(runs, source, text) {
    const value = String(text ?? '');
    if (!value) return;
    const previous = runs[runs.length - 1];
    if (previous?.source === source) previous.text += value;
    else runs.push({ source, text: value });
}

function appendDeepCleanReviewRunRange(target, runs, start, length) {
    const end = start + length;
    let cursor = 0;
    for (const run of runs) {
        const value = String(run.text ?? '');
        const runEnd = cursor + value.length;
        const rangeStart = Math.max(start, cursor);
        const rangeEnd = Math.min(end, runEnd);
        if (rangeStart < rangeEnd) {
            pushDeepCleanReviewRun(target, run.source, value.slice(rangeStart - cursor, rangeEnd - cursor));
        }
        cursor = runEnd;
        if (cursor >= end) break;
    }
}

async function updateDeepCleanReviewRuns(runs, editedText, signal) {
    const previousRuns = Array.isArray(runs) ? runs : [];
    const previousText = resolveReviewRunsText(previousRuns);
    const nextText = String(editedText ?? '');
    if (previousText === nextText) return previousRuns;

    const nextRuns = [];
    let previousOffset = 0;
    const [operations] = await compareTextPairsInBackground([{ oldText: previousText, newText: nextText }], { signal });
    for (const operation of operations) {
        const length = String(operation.text ?? '').length;
        if (operation.type === 'equal') {
            appendDeepCleanReviewRunRange(nextRuns, previousRuns, previousOffset, length);
            previousOffset += length;
        } else if (operation.type === 'delete') {
            previousOffset += length;
        } else if (operation.type === 'insert') {
            pushDeepCleanReviewRun(nextRuns, 'manual', operation.text);
        }
    }
    return nextRuns;
}

function buildDeepCleanReviewBlocks(operations) {
    const blocks = [];
    let oldText = '';
    let newText = '';
    const flushChange = () => {
        if (oldText === '' && newText === '') return;
        blocks.push({
            type: 'diff',
            oldRuns: createDeepCleanReviewRuns(oldText, 'baseline'),
            newRuns: createDeepCleanReviewRuns(newText, 'baseline'),
            active: 'new',
        });
        oldText = '';
        newText = '';
    };

    for (const operation of operations) {
        if (operation.type === 'equal') {
            flushChange();
            if (operation.text !== '') blocks.push({ type: 'equal', runs: createDeepCleanReviewRuns(operation.text, 'original') });
        } else if (operation.type === 'delete') {
            oldText += operation.text;
        } else if (operation.type === 'insert') {
            newText += operation.text;
        }
    }
    flushChange();
    return blocks;
}

function getReviewDiffBlock(session, itemIndex, blockIndex) {
    const entry = getReviewEntry(session, itemIndex);
    const block = Number.isInteger(blockIndex) ? entry?.blocks?.[blockIndex] : null;
    return block?.type === 'diff' ? block : null;
}

function getReviewEqualBlock(session, itemIndex, blockIndex) {
    const entry = getReviewEntry(session, itemIndex);
    const block = Number.isInteger(blockIndex) ? entry?.blocks?.[blockIndex] : null;
    return block?.type === 'equal' ? block : null;
}

/**
 * 与 applyAiProgramFallbackMatches 同口径逐条应用 AI 规则回退，并顺带记录命中区间。
 * 倒序且跳过重叠，命中坐标直接落在内容项原文上。
 */
function collectAiFallbackHits(text, matches) {
    const sorted = [...matches]
        .filter(match => Number.isFinite(Number(match?.start)) && Number.isFinite(Number(match?.end)) && Number(match.end) > Number(match.start))
        .sort((a, b) => Number(b.start) - Number(a.start) || Number(b.end) - Number(a.end));
    const appliedRanges = [];
    let output = text;
    const hits = [];
    for (const match of sorted) {
        const start = Math.max(0, Math.min(output.length, Number(match.start)));
        const end = Math.max(start, Math.min(output.length, Number(match.end)));
        if (appliedRanges.some(range => start < range.end && range.start < end)) continue;
        if (output.slice(start, end) !== String(match.matchedText || '')) continue;
        const replacement = getAiProgramFallbackReplacement(match, text);
        output = output.slice(0, start) + replacement + output.slice(end);
        appliedRanges.push({ start, end });
        hits.push({ start, end, matchedText: text.slice(start, end), replacement });
    }
    return { text: output, hits };
}

/**
 * 程序改写段用启动时冻结的语义重放一次规则，拿真实命中直接生成整段 del + ins。
 * 重放基准必须与 resolveFinalProposedText 的实际链路一致：
 *   - program 模式 + AI 总开关开启：先应用 AI 规则程序回退，再跑程序规则；
 *   - program-ai 模式：AI 写回的文本作为程序规则源文本。
 * 前置阶段的命中与程序命中统一映射回内容项原文坐标；随机候选不一致或映射失败时
 * 由 hitOperations 的两侧自洽校验挡下并返回 null，退回字符级 diff。
 */
export function getProgramRewriteOperations(processedRun, itemIndex, oldText, newText) {
    const input = processedRun?.input;
    if (input?.processingMode !== 'program' && input?.processingMode !== 'program-ai') return null;
    const item = getContentItem(processedRun, itemIndex);
    const semantics = processedRun?.scanResult?.compiledSemantics;
    if (!item || !semantics?.programProcessors) return null;

    let sourceText = oldText;
    let baseOperations = null;
    let baseHits = [];

    if (input.processingMode === 'program') {
        if (input.processingSemantics?.aiRewriteEnabled === true) {
            const matches = collectDeepCleanAiMatches(input, item, semantics);
            if (matches.length > 0) {
                const fallback = collectAiFallbackHits(oldText, matches);
                sourceText = fallback.text;
                baseHits = fallback.hits;
            }
        }
    } else {
        // AI 发起/响应失败的内容项不进程序改写，保持原文。
        if (Array.isArray(processedRun.aiFailedItemIndexes) && processedRun.aiFailedItemIndexes.includes(itemIndex)) return null;
        const aiResult = processedRun.aiProposedResults?.find(entry => entry?.itemIndex === itemIndex);
        const aiSource = aiResult ? String(aiResult.aiCandidate ?? '') : oldText;
        if (aiSource !== oldText) {
            sourceText = aiSource;
            // AI 自由改写没有查找词，保留字符级；只把其 equal 段用作程序命中的坐标桥。
            baseOperations = withCoordinates(getTextDiffOperations(oldText, aiSource));
        }
    }

    const hits = [];
    try {
        buildDeepCleanProgramText(input, item, semantics, sourceText, {
            onRuleHit: (hit) => hits.push(hit),
        });
    } catch {
        return null;
    }
    return buildStagedOperations({
        baseText: oldText,
        sourceText,
        finalText: newText,
        baseHits,
        baseOperations,
        programHits: normalizeRuleHits(hits, sourceText),
    });
}

export async function createDeepCleanReviewSession(processedRun, itemIndexes = null, { signal } = {}) {
    const reviewItemIndexes = getDeepCleanReviewItemIndexes(processedRun, itemIndexes);
    const comparisons = await compareTextPairsInBackground(reviewItemIndexes.map(itemIndex => ({
        oldText: getContentItem(processedRun, itemIndex).originalText,
        newText: resolveFinalProposedText(processedRun, itemIndex),
    })), { signal });
    // 程序段命中可自洽时用整段 del/ins 替换字符级结果：一处规则改写合成一个 diff 块，
    // 复选框与撤回都按这一处走；AI 段与命中异常项保留字符级。
    reviewItemIndexes.forEach((itemIndex, position) => {
        const oldText = getContentItem(processedRun, itemIndex).originalText;
        const newText = resolveFinalProposedText(processedRun, itemIndex);
        const operations = getProgramRewriteOperations(processedRun, itemIndex, oldText, newText);
        if (operations) comparisons[position] = operations;
    });
    // 预览页撤销的改写项：对应块切回原文，正式写入时 resolveDeepCleanReviewedText 自然保留原文。
    const reverted = processedRun?.revertedBlocks instanceof Map ? processedRun.revertedBlocks : null;
    return {
        processedRun,
        reviewItemIndexes,
        reviewItems: reviewItemIndexes.map((itemIndex, position) => {
            const blocks = buildDeepCleanReviewBlocks(comparisons[position]);
            const revertedIndexes = reverted?.get(itemIndex);
            if (revertedIndexes) {
                // 键是 blocks 数组下标（与预览页复选框、撤销面板同一口径）。
                blocks.forEach((block, index) => {
                    if (block.type === 'diff' && revertedIndexes.has(index)) block.active = 'old';
                });
            }
            return { itemIndex, blocks };
        }),
        currentItemIndex: reviewItemIndexes[0] ?? null,
        viewMode: 'review',
    };
}

export function getDeepCleanReviewEntry(session, itemIndex) {
    return getReviewEntry(session, itemIndex);
}

export function setDeepCleanReviewCurrentItem(session, itemIndex) {
    if (!session?.reviewItemIndexes?.includes(itemIndex)) return session;
    session.currentItemIndex = itemIndex;
    return session;
}

export function setDeepCleanReviewViewMode(session, viewMode) {
    if (!session || !['review', 'original', 'cleaned', 'final'].includes(viewMode)) return session;
    session.viewMode = viewMode;
    return session;
}

export function selectDeepCleanReviewBlock(session, itemIndex, blockIndex, active) {
    const block = getReviewDiffBlock(session, itemIndex, blockIndex);
    if (!block || (active !== 'old' && active !== 'new')) return session;
    block.active = active;
    return session;
}

export function setDeepCleanReviewBlockText(session, itemIndex, blockIndex, editedText) {
    const block = getReviewDiffBlock(session, itemIndex, blockIndex);
    if (!block) return Promise.resolve(session);
    const property = block.active === 'old' ? 'oldRuns' : 'newRuns';
    return updateReviewBlock(session, itemIndex, blockIndex, block, property, editedText);
}

export function setDeepCleanReviewEqualText(session, itemIndex, blockIndex, editedText) {
    const block = getReviewEqualBlock(session, itemIndex, blockIndex);
    return updateReviewBlock(session, itemIndex, blockIndex, block, 'runs', editedText);
}

export function resolveDeepCleanReviewedText(session, itemIndex) {
    const entry = getReviewEntry(session, itemIndex);
    if (!entry) return null;
    return entry.blocks.reduce((text, block) => {
        if (block.type === 'equal') return text + resolveReviewRunsText(block.runs);
        return text + resolveReviewRunsText(block.active === 'old' ? block.oldRuns : block.newRuns);
    }, '');
}
