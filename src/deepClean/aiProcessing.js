import { buildAiRewriteGenerateRawConfig, callAiRewriteGenerateRaw, getAiRewriteTransport } from '../aiRewrite/generation.js';
import { AiProxyResponseError } from '../aiRewrite/isolatedRequest.js';
import { getAiConnectionIssue } from '../aiRewrite/providers.js';
import { getAiSettings } from '../aiRewrite/task.js';
import { safeAiRequestError } from '../aiRewrite/debug.js';
import { beginAiCommunication, snapshotAiCommunicationRequest } from '../aiRewrite/communicationMonitor.js';
import { waitForTavernHelperGenerationApi } from '../integrations/tavernHelper.js';
import { AiRewriteResponseFormatError, parseAiRewriteResponseObject, validateAiRewriteEntries } from '../aiRewrite/response.js';
import { normalizeAiGenerationSettings } from '../settings/defaults.js';
import { deepCleanRuntimeState } from './state.js';
import { indexDeepCleanCandidates, renderDeepCleanAiRequest } from './aiPlanning.js';
import { recentAiFailureLimit } from './diagnostics.js';
import { snapshotAiRequestSettings } from '../diagnostics/fields.js';

let deepCleanGenerationSequence = 0;

// Review and lookahead batches share one frozen input and one request state.
const requestStates = new WeakMap();
const recoverableFailures = new Set(['empty_response', 'whitespace_response', 'invalid_json', 'id_mismatch', 'invalid_value']);

function recoveryGroups({ reason, contentType, failedItems, invalidTargets }, remaining) {
    if (!remaining || !failedItems.length || ['refusal', 'reasoning_only', 'non_string'].includes(contentType)) return [];
    if (invalidTargets?.size) {
        // Other item-level failures are JSON value or ID errors. A local range error cannot be fixed by the model.
        const retryable = failedItems.filter(item => !invalidTargets.has(item));
        return retryable.length ? [retryable] : [];
    }
    if (reason === 'output_truncated') {
        if (remaining < 2 || failedItems.length < 2) return [];
        const middle = Math.ceil(failedItems.length / 2);
        return [failedItems.slice(0, middle), failedItems.slice(middle)];
    }
    return recoverableFailures.has(reason) ? [failedItems] : [];
}

function waitForRateLimit(ms, signal) {
    return new Promise(resolve => {
        const timer = setTimeout(finish, ms);
        function finish() {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
        if (signal.aborted) finish();
    });
}

export async function getDeepCleanAiTransportIssue(signal) {
    const hasTransport = getAiRewriteTransport() !== 'tavern-helper-custom-api' || await waitForTavernHelperGenerationApi({ signal });
    const providerIssue = getAiConnectionIssue(getAiSettings());
    if (providerIssue) return providerIssue;
    if (hasTransport) return null;
    return '普通 SillyTavern 的程序 + AI 深度清理需要酒馆助手提供 generateRaw 和 stopGenerationById。请启用或更新酒馆助手，或改用“仅程序”模式。';
}

function hasCompleteConnection(aiSettings) {
    return Boolean(aiSettings.baseUrl && aiSettings.apiKey?.trim() && aiSettings.model);
}

function classifyRequestFailure(error, fallback) {
    if (error instanceof AiProxyResponseError) return error.reason;
    if (error instanceof AiRewriteResponseFormatError && error.diagnostic?.reason === 'host-api-error') return 'provider_error';
    if (fallback !== 'request_error') return fallback;
    const { status } = safeAiRequestError(error);
    return status ? `http_${status}` : fallback;
}

function partitionResponseEntries(parsed, requestItems) {
    const entriesByItemIndex = new Map(requestItems.map((item) => [item.itemIndex, []]));
    for (const entry of Object.entries(parsed)) {
        const id = String(entry[0] || '');
        const ownerMatch = id.match(/^item-(\d+)(?:-|$)/);
        const itemIndex = ownerMatch ? Number(ownerMatch[1]) : -1;
        const ownedEntries = entriesByItemIndex.get(itemIndex);
        if (!ownedEntries) return null;
        ownedEntries.push(entry);
    }
    return entriesByItemIndex;
}

function getRewriteRange(requestItem, rewriteItem) {
    const sourceSegment = requestItem.sourceSegments?.[rewriteItem.segmentIndex];
    if (!sourceSegment) throw new Error(`Deep Clean AI target has no source segment: ${rewriteItem.id}`);
    const start = sourceSegment.start + rewriteItem.relativeStart;
    return { start, end: start + String(rewriteItem.text || '').length };
}

function applyAcceptedItemRewrites(effectiveSource, requestItem, accepted) {
    const replacements = requestItem.rewriteItems.map((rewriteItem) => {
        const range = getRewriteRange(requestItem, rewriteItem);
        if (effectiveSource.slice(range.start, range.end) !== String(rewriteItem.text || '')) {
            throw new Error(`Deep Clean AI target no longer matches source: ${rewriteItem.id}`);
        }
        return { ...range, rewritten: accepted.get(rewriteItem.id) };
    }).sort((left, right) => right.start - left.start);

    let candidate = effectiveSource;
    for (const replacement of replacements) {
        candidate = candidate.slice(0, replacement.start)
            + replacement.rewritten
            + candidate.slice(replacement.end);
    }
    return candidate;
}

function candidateAt(results, itemIndex) {
    if (!results?.length) return;
    return Object.isFrozen(results)
        ? indexDeepCleanCandidates(results).get(itemIndex)
        : results.find(entry => entry.itemIndex === itemIndex);
}

export function resolveDeepCleanFinalProposedText(run, itemIndex) {
    const aiResult = candidateAt(run.aiProposedResults, itemIndex);
    if (aiResult) return String(aiResult.aiCandidate || '');
    const programResult = candidateAt(run.programProposedResults, itemIndex);
    if (programResult) return String(programResult.programCandidate || '');
    return String(run.contentItems?.[itemIndex]?.originalText || '');
}

function buildProgramFallback(programCandidate, requestItem) {
    const projectedMatches = requestItem.rewriteItems
        .flatMap((rewriteItem) => Array.isArray(rewriteItem.matches) ? rewriteItem.matches : [])
        .filter((match) => Number.isInteger(match?.projectedStart)
            && Number.isInteger(match?.projectedEnd))
        .sort((left, right) => right.projectedStart - left.projectedStart
            || right.projectedEnd - left.projectedEnd);
    const appliedRanges = [];
    let fallbackCandidate = programCandidate;
    for (const match of projectedMatches) {
        const start = match.projectedStart;
        const end = match.projectedEnd;
        if (start < 0 || end < start || end > fallbackCandidate.length
            || appliedRanges.some((range) => start < range.end && range.start < end)) continue;
        fallbackCandidate = fallbackCandidate.slice(0, start)
            + String(match.programFallbackText ?? '')
            + fallbackCandidate.slice(end);
        appliedRanges.push({ start, end });
    }
    return fallbackCandidate;
}

export async function executeDeepCleanAiRequests(run, { onProgress, shouldStop } = {}) {
    const requests = Array.isArray(run.aiRequestPlan?.requests) ? run.aiRequestPlan.requests : [];
    const aiSettings = { ...run.input.aiConnection, ...normalizeAiGenerationSettings(run.input.aiConnection) };
    if (!requestStates.has(run.input)) requestStates.set(run.input, { remainingRecoveries: aiSettings.maxRetries > 0 ? 2 : 0 });
    const state = requestStates.get(run.input);
    const connected = hasCompleteConnection(aiSettings);
    const aiProposedResults = [];
    let aiUnchangedItemCount = 0;
    const programResults = run.programProposedResults ?? [];
    const candidates = indexDeepCleanCandidates(programResults);
    let fallbackResults;
    const programSource = index => String(candidates.get(index)?.programCandidate ?? run.contentItems[index].originalText);
    const failedItemIndexes = new Set();
    const failedRequestIndexes = [];
    const partialRequestIndexes = [];
    const aiFailureCounts = {};
    const recentAiFailures = [];
    let aiRequestSettings;
    let aiAttemptCount = 0;
    let aiRecoveryCount = 0;
    let aiRecoveredRequestCount = 0;
    const aiRequestMax = { itemCount: 0, targetCount: 0, promptLength: 0, responseLength: 0 };
    const countFailure = reason => { aiFailureCounts[reason] = (aiFailureCounts[reason] || 0) + 1; };
    const result = () => ({
        aiProposedResults,
        aiUnchangedItemCount,
        aiFailureCounts,
        aiRequestSettings,
        aiAttemptCount,
        aiRecoveryCount,
        aiRecoveredRequestCount,
        recentAiFailures,
        aiRequestMax,
        programProposedResults: fallbackResults ? [...fallbackResults.values()] : programResults,
        aiFailedItemIndexes: [...failedItemIndexes].sort((left, right) => left - right),
        aiFailedRequestIndexes: failedRequestIndexes,
        aiPartialRequestIndexes: partialRequestIndexes,
    });
    const applyFallback = (requestItem) => {
        const { itemIndex } = requestItem;
        const programCandidate = buildProgramFallback(programSource(itemIndex), requestItem);
        // Preserve the previous remove-then-append order without filtering the whole batch.
        fallbackResults ??= new Map(candidates);
        fallbackResults.delete(itemIndex);
        if (programCandidate !== run.contentItems[itemIndex].originalText) {
            fallbackResults.set(itemIndex, { itemIndex, programCandidate });
        }
    };
    const failItem = (requestItem) => {
        failedItemIndexes.add(requestItem.itemIndex);
        applyFallback(requestItem);
    };
    for (const requestItem of run.aiRequestPlan?.oversizedRequestItems || []) {
        applyFallback(requestItem);
    }
    onProgress?.({ completed: 0, planned: requests.length });

    async function attempt(request, requestIndex, recovery = false) {
        if (shouldStop?.()) return null;
        if (state.authBlocked) {
            countFailure('auth_blocked');
            return { reason: 'auth_blocked', failedItems: request.requestItems };
        }
        const { prompt, requestItems } = renderDeepCleanAiRequest(run, request);
        aiRequestMax.itemCount = Math.max(aiRequestMax.itemCount, requestItems.length);
        const targetCount = requestItems.reduce((sum, item) => sum + item.rewriteItems.length, 0);
        aiRequestMax.targetCount = Math.max(aiRequestMax.targetCount, targetCount);
        aiRequestMax.promptLength = Math.max(aiRequestMax.promptLength, prompt.length);
        const diagnostics = { itemCount: requestItems.length, targetCount, promptLength: prompt.length };
        let finishCommunication, response, requestError;
        let entriesByItemIndex = null;
        let failure = 'missing_connection';
        if (connected) {
            const controller = new AbortController();
            const { signal } = controller;
            const limit = state.limit;
            let timeoutId;
            deepCleanRuntimeState.deepCleanAiController = controller;
            try {
                const waitMs = limit ? limit.until - Date.now() : 0;
                if (waitMs > 0) {
                    onProgress?.({ completed: requestIndex, planned: requests.length, rateLimitWaitMs: waitMs });
                    await waitForRateLimit(waitMs, signal);
                    if (signal.aborted || shouldStop?.()) return null;
                    onProgress?.({ completed: requestIndex, planned: requests.length });
                }
                state.limit = null;
                timeoutId = setTimeout(() => controller.abort('timeout'), aiSettings.timeoutMs);
                const generationId = `veridis-deep-clean-${Date.now()}-${++deepCleanGenerationSequence}`;
                failure = 'configuration';
                const requestConfig = buildAiRewriteGenerateRawConfig(prompt, aiSettings, generationId);
                aiRequestSettings = snapshotAiRequestSettings(requestConfig.custom_api, aiSettings.maxTokens);
                Object.assign(diagnostics, aiRequestSettings);
                failure = 'request_error';
                // Keep the prompt in the private monitor only. Never attach the connection to the run summary.
                const snapshot = snapshotAiCommunicationRequest({ ordered_prompts: requestConfig.ordered_prompts });
                finishCommunication = beginAiCommunication(snapshot, '深度清理', 'deep-clean', signal);
                aiAttemptCount++;
                if (recovery) {
                    state.remainingRecoveries--;
                    aiRecoveryCount++;
                    diagnostics.recovery = true;
                }
                response = await callAiRewriteGenerateRaw(requestConfig, signal, getAiRewriteTransport(), null, diagnostics);
                signal.throwIfAborted();
                const text = typeof response === 'string' ? response : '';
                aiRequestMax.responseLength = Math.max(aiRequestMax.responseLength, text.length);
                failure = text ? 'invalid_json' : 'empty_response';
                if (diagnostics.contentType === 'non_string') failure = 'unsupported_response';
                if (diagnostics.contentType === 'whitespace') failure = 'whitespace_response';
                const parsed = parseAiRewriteResponseObject(text);
                failure = 'id_mismatch';
                entriesByItemIndex = partitionResponseEntries(parsed, requestItems);
            } catch (error) {
                if (signal.aborted && signal.reason !== 'timeout') return null;
                // Progress and stop callbacks during a wait are outside the AI request.
                if (timeoutId === undefined) throw error;
                failure = signal.aborted ? 'timeout' : classifyRequestFailure(error, failure);
                requestError = safeAiRequestError(error);
                if (failure === 'http_401' || failure === 'http_403') state.authBlocked = true;
                if (failure === 'http_429') {
                    const backoff = limit ? Math.min(limit.backoff * 2, 8000) : 1000;
                    const delay = Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0
                        ? Math.min(error.retryAfterMs, 60_000) : backoff;
                    state.limit = { until: Date.now() + delay, backoff };
                }
            } finally {
                clearTimeout(timeoutId);
                if (deepCleanRuntimeState.deepCleanAiController === controller) deepCleanRuntimeState.deepCleanAiController = null;
            }
        }
        if (shouldStop?.()) {
            finishCommunication?.();
            return null;
        }
        const failedItems = [];
        const invalidTargets = new Set();
        if (!entriesByItemIndex) {
            diagnostics.reason = failure;
            countFailure(failure);
        } else {
            const reasons = new Set();
            for (const requestItem of requestItems) {
                try {
                    const itemById = new Map(requestItem.rewriteItems.map((item) => [item.id, item]));
                    const accepted = validateAiRewriteEntries(entriesByItemIndex.get(requestItem.itemIndex) || [], itemById);
                    const source = programSource(requestItem.itemIndex);
                    const aiCandidate = applyAcceptedItemRewrites(source, requestItem, accepted);
                    if (aiCandidate !== source) aiProposedResults.push({ itemIndex: requestItem.itemIndex, aiCandidate });
                    else aiUnchangedItemCount++;
                } catch (error) {
                    if (!(error instanceof AiRewriteResponseFormatError)) {
                        reasons.add('target_mismatch');
                        invalidTargets.add(requestItem);
                    } else reasons.add(error.diagnostic?.reason === 'invalid-rewrite-value' ? 'invalid_value' : 'id_mismatch');
                    failedItems.push(requestItem);
                }
            }
            if (failedItems.length > 0) {
                // One request may fail for several reasons. Count each reason only once.
                diagnostics.reason = reasons.values().next().value;
                diagnostics.partial = failedItems.length < requestItems.length;
                reasons.forEach(countFailure);
            }
        }
        if (finishCommunication) {
            if (diagnostics.reason) {
                recentAiFailures.unshift(diagnostics);
                if (recentAiFailures.length > recentAiFailureLimit) recentAiFailures.pop();
                finishCommunication({ error: requestError ?? safeAiRequestError(), diagnostics });
            } else {
                finishCommunication({ response, diagnostics });
            }
        }
        return { reason: diagnostics.reason, contentType: diagnostics.contentType, invalidTargets,
            failedItems: entriesByItemIndex ? failedItems : requestItems };
    }

    // Only the final outcome of the original group can trigger fallback or advance progress.
    for (const [requestIndex, request] of requests.entries()) {
        const outcome = await attempt(request, requestIndex);
        if (!outcome) return { ...result(), stopped: true };
        if (outcome.reason) {
            const groups = recoveryGroups(outcome, state.remainingRecoveries);
            const failed = groups.length ? [...outcome.invalidTargets] : outcome.failedItems;
            for (const requestItems of groups) {
                const retry = await attempt({ requestItems }, requestIndex, true);
                if (!retry) return { ...result(), stopped: true };
                failed.push(...retry.failedItems);
            }
            failed.forEach(failItem);
            if (groups.length && !failed.length) aiRecoveredRequestCount++;
            else if (failed.length === request.requestItems.length) failedRequestIndexes.push(requestIndex);
            else partialRequestIndexes.push(requestIndex);
        }
        onProgress?.({ completed: requestIndex + 1, planned: requests.length });
    }

    return result();
}
