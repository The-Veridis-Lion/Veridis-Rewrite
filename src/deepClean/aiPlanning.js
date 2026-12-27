import { collectPromptProtectedRanges, renderMultiItemPromptPure } from '../aiRewrite/planning.js';
import { collectAiXmlScopeSegments } from '../aiRewrite/matching.js';
import { buildAiRequestParameters } from '../aiRewrite/generation.js';
import { getAiRequestLimits } from '../aiRewrite/requestOptions.js';
import { defaultAiRewriteSettings } from '../settings/defaults.js';
import { getPresetAiRewriteSettings } from '../presets/model.js';
import { getDeepCleanItemAiScopeSettings } from './scan.js';

const normalSourceLimit = 40_000;
const completePromptLimit = 50_000;
// Keep the existing 'preset' ID for diagnostics. Only this mode reads the AI target limit.
export const deepCleanAiBatchLimits = Object.freeze({
    conservative: Object.freeze({ maxItems: 5, maxTargets: 10 }),
    stable: Object.freeze({ maxItems: 10, maxTargets: 20 }),
    balanced: Object.freeze({ maxItems: 20, maxTargets: 40 }),
    preset: null,
});
const frozenCandidateIndexes = new WeakMap();

export function isDeepCleanAiBatchMode(value) {
    return typeof value === 'string' && Object.hasOwn(deepCleanAiBatchLimits, value);
}

export function resolveDeepCleanAiBatchMode(input = {}) {
    return isDeepCleanAiBatchMode(input.aiBatchMode) ? input.aiBatchMode : 'stable';
}

// Only lifecycle snapshots can be reused across planning, execution and review.
export function indexDeepCleanCandidates(results = []) {
    const cached = frozenCandidateIndexes.get(results);
    if (cached) return cached;
    const index = new Map();
    for (const entry of results) index.set(entry.itemIndex, entry);
    if (Object.isFrozen(results)) frozenCandidateIndexes.set(results, index);
    return index;
}

function isMessageItem(item) {
    return item?.kind === 'user-message' || item?.kind === 'assistant-swipe';
}

function getFrozenPromptSettings(input) {
    const aiSettings = getPresetAiRewriteSettings(input.preset);
    if (!aiSettings) throw new Error('Deep Clean frozen preset has no AI Prompt settings');
    return {
        ...aiSettings,
        maxContextChars: input.aiConnection?.maxContextChars,
        protectXmlComments: input.processingSemantics?.aiProtectXmlComments === true,
    };
}

function getPromptScopeSettings(input) {
    const semantics = input.processingSemantics || {};
    return {
        scopeTags: semantics.scopeTags || [],
        scopeTagBuiltinDismissed: semantics.scopeTagBuiltinDismissed || [],
        scopeTagMode: semantics.scopeTagMode === 'cleanse-inside' ? 'cleanse-inside' : 'protect',
    };
}

function getItemAiSettings(input, item, promptSettings) {
    return {
        ...promptSettings,
        ...getDeepCleanItemAiScopeSettings(input, item),
    };
}

function projectBodyRequestSource(source, rewriteItems, aiSettings, scopeSettings) {
    const segments = collectAiXmlScopeSegments(source, aiSettings);
    if (segments.length === 0) return null;

    let requestSource = '';
    const projectedItems = [];
    // A scope can start or end outside the XML bodies retained in the prompt.
    const protectedRanges = collectPromptProtectedRanges(source, scopeSettings, aiSettings);
    const projectedProtectedRanges = [];
    let firstRange = 0;
    segments.forEach((segment, segmentIndex) => {
        if (segmentIndex > 0) requestSource += '\n';
        const projectedOuterStart = requestSource.length;
        requestSource += source.slice(segment.outerStart, segment.outerEnd);
        const offset = projectedOuterStart - segment.outerStart;
        while (firstRange < protectedRanges.length && protectedRanges[firstRange].bodyEnd <= segment.outerStart) firstRange++;
        for (let i = firstRange; i < protectedRanges.length; i++) {
            const range = protectedRanges[i];
            if (range.bodyStart >= segment.outerEnd) break;
            if (range.bodyEnd <= segment.outerStart) continue;
            projectedProtectedRanges.push({
                bodyStart: Math.max(range.bodyStart, segment.outerStart) + offset,
                bodyEnd: Math.min(range.bodyEnd, segment.outerEnd) + offset,
                omit: range.omit,
            });
        }
        rewriteItems.forEach((item) => {
            if (item.start < segment.start || item.end > segment.end) return;
            projectedItems.push({
                ...item,
                segmentIndex,
                relativeStart: item.start - segment.start,
                start: item.start + offset,
                end: item.end + offset,
            });
        });
    });

    if (projectedItems.length !== rewriteItems.length) return null;
    return { requestSource, rewriteItems: projectedItems, sourceSegments: segments, projectedProtectedRanges };
}

function createPlanningContext(run) {
    return {
        input: run.input,
        contentItems: run.contentItems,
        promptSettings: getFrozenPromptSettings(run.input),
        promptScopeSettings: getPromptScopeSettings(run.input),
    };
}

function buildRequestItem(context, itemIndex, programResult) {
    const item = context.contentItems[itemIndex];
    if (!item || item.aiEligible !== true || item.protectionReason) return null;

    const effectiveSource = String(programResult?.programCandidate ?? item.originalText ?? '');
    const programRewriteItems = Array.isArray(programResult?.rewriteItems) ? programResult.rewriteItems : [];
    if (programRewriteItems.length === 0) return null;

    const itemAiSettings = getItemAiSettings(context.input, item, context.promptSettings);
    const bodyScoped = isMessageItem(item) && context.input.messageAiScope !== 'whole-message';
    const projection = bodyScoped
        ? projectBodyRequestSource(effectiveSource, programRewriteItems, itemAiSettings, context.promptScopeSettings)
        : {
            requestSource: effectiveSource,
            rewriteItems: programRewriteItems.map((rewriteItem) => ({
                ...rewriteItem,
                segmentIndex: 0,
                relativeStart: rewriteItem.start,
            })),
            sourceSegments: [{ start: 0, end: effectiveSource.length }],
        };
    if (!projection || projection.rewriteItems.length === 0) return null;

    return { itemIndex, ...projection };
}

function renderRequestItems(context, requestItems) {
    return renderMultiItemPromptPure(
        requestItems,
        context.promptScopeSettings,
        context.promptSettings,
        context.promptSettings.promptTemplate,
    );
}

export function renderDeepCleanAiRequest(run, request) {
    const context = createPlanningContext(run);
    const requestItems = Array.isArray(request?.requestItems) ? request.requestItems : [];
    return {
        prompt: renderRequestItems(context, requestItems),
        requestItems,
    };
}

function getOutputLimit(context) {
    try {
        const api = buildAiRequestParameters(context.input.aiConnection);
        const { requestMaxTokens, requestMaxCompletionTokens } = getAiRequestLimits(api);
        return Math.min(...[requestMaxTokens, requestMaxCompletionTokens].filter(limit => Number.isFinite(limit) && limit > 0));
    } catch {
        // Execution owns configuration failures, diagnostics and Program fallback.
        return Infinity;
    }
}

function estimateOutputCost(item) {
    // Estimate a compact JSON echo at one UTF-16 unit per token. Each entry
    // includes a trailing comma; the whole object needs one extra unit.
    return item.rewriteItems.reduce((sum, { id, text }) => sum + JSON.stringify({ [id]: text }).length - 1, 0);
}

function findBatchEnd(context, items, start, outputLimit, outputCosts) {
    const batch = deepCleanAiBatchLimits[resolveDeepCleanAiBatchMode(context.input)];
    const maxTargets = batch?.maxTargets ?? context.input.aiConnection?.maxItemsPerRequest ?? defaultAiRewriteSettings.maxItemsPerRequest;
    const last = batch ? Math.min(start + batch.maxItems, items.length) : items.length;

    // A single item may exceed grouping limits, but always fits the prompt.
    // Double the prefix, then bisect only the last interval if needed.
    const fits = end => renderRequestItems(context, items.slice(start, end)).length <= completePromptLimit;
    let accepted = start + 1;
    let sourceLength = items[start].requestSource.length;
    let targetCount = items[start].rewriteItems.length;
    let outputLength = 1 + outputCosts[start];
    while (accepted < last) {
        const target = Math.min(last, start + 2 * (accepted - start));
        let end = accepted;
        while (end < target) {
            const item = items[end];
            if (sourceLength + item.requestSource.length > normalSourceLimit
                || targetCount + item.rewriteItems.length > maxTargets
                || outputLength + outputCosts[end] > outputLimit) break;
            sourceLength += item.requestSource.length;
            targetCount += item.rewriteItems.length;
            outputLength += outputCosts[end];
            end++;
        }
        if (end === accepted) break;
        if (fits(end)) {
            accepted = end;
            continue;
        }
        while (end - accepted > 1) {
            const middle = Math.floor((accepted + end) / 2);
            if (fits(middle)) accepted = middle;
            else end = middle;
        }
        break;
    }
    return accepted;
}

export function planDeepCleanAiRequests(run, itemIndexes = null) {
    if (run.input?.processingMode !== 'program-ai') {
        throw new Error('Deep Clean AI planning requires Program + AI mode');
    }

    const context = createPlanningContext(run);
    const requests = [];
    const oversizedItemIndexes = [];
    const oversizedRequestItems = [];
    const requestItems = [];
    const candidates = indexDeepCleanCandidates(run.programProposedResults);

    const planningItemIndexes = Array.isArray(itemIndexes)
        ? itemIndexes
        : context.contentItems.map((_, itemIndex) => itemIndex);
    for (const itemIndex of planningItemIndexes) {
        const requestItem = buildRequestItem(context, itemIndex, candidates.get(itemIndex));
        if (!requestItem) continue;

        const singlePrompt = renderRequestItems(context, [requestItem]);
        if (singlePrompt.length > completePromptLimit) {
            oversizedItemIndexes.push(itemIndex);
            oversizedRequestItems.push(requestItem);
            continue;
        }
        requestItems.push(requestItem);
    }

    const outputLimit = getOutputLimit(context);
    const outputCosts = requestItems.map(item => outputLimit === Infinity ? 0 : estimateOutputCost(item));
    let cursor = 0;
    while (cursor < requestItems.length) {
        const end = findBatchEnd(context, requestItems, cursor, outputLimit, outputCosts);
        const currentItems = requestItems.slice(cursor, end);
        requests.push({
            itemIndexes: currentItems.map((item) => item.itemIndex),
            requestItems: currentItems,
        });
        cursor = end;
    }

    return { requests, oversizedItemIndexes, oversizedRequestItems };
}
