// Owns the Deep Clean run from preflight to completion, stop or failure.
// Coordinates stage owners without implementing resource-specific persistence.
import { cancelDeepCleanInitialSelection, freezeDeepCleanInput, getDeepCleanInitialSelection } from './selection.js';
import {
    deepCleanRuntimeState,
    freezeDeepCleanValue,
    isCurrentDeepCleanRun,
    releaseDeepCleanRun,
    setDeepCleanPhase,
} from './state.js';
import { logger } from '../log.js';
import { getSillyTavernContextSnapshot } from '../host/context.js';
import { readDeepCleanContentItems } from './contentItems.js';
import { getDeepCleanAiTransportIssue } from './aiProcessing.js';
import {
    assertLateV1FitsOneApplyBatch,
    isDeepCleanDirectApply,
    planDeepCleanBatch,
    processDeepCleanBatch,
    reportBatchProgress,
} from './batches.js';
import { scanDeepCleanContentItems } from './scan.js';
import { persistDeepCleanProposedBatch, persistDeepCleanReview } from './apply/index.js';
import { createDeepCleanReviewSession, waitForDeepCleanReviewEdits, cancelDeepCleanReviewComparisons } from './review.js';
import {
    createDeepCleanSafeDiagnostic,
    recordDeepCleanFailure,
    recordDeepCleanSuccess,
} from './diagnostics.js';
import {
    deriveDeepCleanCompletionSummary, getDeepCleanUnitBatchStage, shouldAbortDeepCleanDirectApply, summarizeDeepCleanAiBatch,
} from './summary.js';

export { setDeepCleanPhase, deriveDeepCleanCompletionSummary, getDeepCleanUnitBatchStage, shouldAbortDeepCleanDirectApply };

export {
    startDeepCleanRun,
    getDeepCleanInitialSelection,
    cancelDeepCleanInitialSelection,
    setDeepCleanFinalSelection,
    setDeepCleanLocalOption,
} from './selection.js';

async function freezeDeepCleanRun(options = {}) {
    const selection = getDeepCleanInitialSelection();
    if (!selection) return null;
    if (selection.processingMode === 'program-ai') {
        const signal = deepCleanRuntimeState.deepCleanInitialController?.signal;
        let transportIssue;
        try {
            transportIssue = await getDeepCleanAiTransportIssue(signal);
        } catch (error) {
            if (signal?.aborted || getDeepCleanInitialSelection() !== selection) return null;
            throw error;
        }
        if (getDeepCleanInitialSelection() !== selection) return null;
        if (transportIssue) throw new Error(transportIssue);
    }
    const lifecycle = {
        run: null,
        nextAffectedItemCursor: 0,
        currentReviewSession: null,
        lookahead: null,
        stopRequested: false,
        applyResults: [],
        aiBatchSummaries: [],
        diagnosticStartedAt: Date.now(),
    };
    deepCleanRuntimeState.deepCleanInitialController = null;
    deepCleanRuntimeState.deepCleanPhase = 'frozen';
    deepCleanRuntimeState.deepCleanSelection = lifecycle;
    let input = null;
    try {
        input = freezeDeepCleanInput(selection);
        if (input.processingMode === 'program-ai' && input.messageAiScope === 'body') {
            // Keep only the editable choices and inventory, outside the frozen run.
            lifecycle.initialSelection = {
                ...selection,
                characterKeys: [...selection.characterKeys],
                chatKeys: [...selection.chatKeys],
                personaKeys: [...selection.personaKeys],
                worldBookKeys: [...selection.worldBookKeys],
            };
        }
        options.onProgress?.({ stage: 'read', current: 0, total: input.characterKeys.length + input.chats.length + input.personaKeys.length + input.worldBookKeys.length });
        const context = getSillyTavernContextSnapshot();
        const contentItems = await readDeepCleanContentItems(input, {
            context,
            fetchImpl: globalThis.fetch?.bind(globalThis),
            onProgress: ({ current, total }) => options.onProgress?.({ stage: 'read', current, total }),
            shouldStop: () => !isCurrentDeepCleanRun(lifecycle),
        });
        if (!isCurrentDeepCleanRun(lifecycle)) {
            markDeepCleanStopped(lifecycle);
            return null;
        }
        lifecycle.run = freezeDeepCleanValue({ input, contentItems });
        logger.info(`[深度清理] frozen content items=${contentItems.length}`);
        return lifecycle;
    } catch (error) {
        if (!isCurrentDeepCleanRun(lifecycle)) return null;
        throw finalizeDeepCleanFailure(lifecycle, error, 'read', 'read_failed', { input });
    }
}

export async function runDeepCleanScan(options = {}) {
    let lifecycle = null;
    let scanResult = null;
    try {
        options.onProgress?.({ stage: 'prepare' });
        lifecycle = await freezeDeepCleanRun(options);
        if (!isCurrentDeepCleanRun(lifecycle)) return null;
        const frozenRun = lifecycle.run;
        options.onProgress?.({ stage: 'analyze', current: 0, total: frozenRun.contentItems.length });
        scanResult = await scanDeepCleanContentItems(frozenRun.input, frozenRun.contentItems, {
            onProgress: ({ current, total }) => options.onProgress?.({ stage: 'analyze', current, total }),
            shouldStop: () => !isCurrentDeepCleanRun(lifecycle),
        });
        if (!scanResult || !isCurrentDeepCleanRun(lifecycle)) {
            lifecycle.run = null;
            markDeepCleanStopped(lifecycle);
            return null;
        }
        const scannedRun = { ...frozenRun, scanResult };
        assertLateV1FitsOneApplyBatch(scannedRun);
        options.onProgress?.({ stage: 'summarize' });
        lifecycle.run = freezeDeepCleanValue(scannedRun);
        if (!scanResult.missingBodyCount) lifecycle.initialSelection = null;
        if (!setDeepCleanPhase(lifecycle, 'scan-result')) return null;
        logger.info(`[深度清理] scan complete items=${scanResult.scannedItemCount} affected=${scanResult.affectedItemCount}`);
        return lifecycle.run;
    } catch (error) {
        if (!lifecycle) throw error;
        if (!isCurrentDeepCleanRun(lifecycle)) return null;
        throw finalizeDeepCleanFailure(lifecycle, error, 'scan', 'scan_failed', { scanResult });
    }
}

export function returnToDeepCleanSelection() {
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    if (deepCleanRuntimeState.deepCleanPhase !== 'scan-result' || !isCurrentDeepCleanRun(lifecycle)
        || !lifecycle.initialSelection || !lifecycle.run?.scanResult?.missingBodyCount) return null;
    // A new selection identity invalidates late preflight callbacks. Rescanning must read fresh content.
    const selection = lifecycle.initialSelection;
    deepCleanRuntimeState.deepCleanInitialController = new AbortController();
    deepCleanRuntimeState.deepCleanSelection = selection;
    deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
    return selection;
}

async function processNextDeepCleanBatch(lifecycle, onProgress) {
    while (isCurrentDeepCleanRun(lifecycle)) {
        const batch = planDeepCleanBatch(lifecycle.run, lifecycle.nextAffectedItemCursor);
        if (!batch) return null;
        lifecycle.nextAffectedItemCursor += batch.itemIndexes.length;
        const processed = await processDeepCleanBatch(lifecycle.run, batch, {
            onProgress,
            shouldStop: () => !isCurrentDeepCleanRun(lifecycle),
        });
        if (!processed || !isCurrentDeepCleanRun(lifecycle)) return null;
        if (processed.processedRun.aiRequestPlan) {
            lifecycle.aiBatchSummaries.push(summarizeDeepCleanAiBatch(processed.processedRun));
        }
        reportBatchProgress(onProgress, batch, 'proposed-ready');
        if (processed.reviewItemIndexes.length > 0) return processed;
        logger.info(`[深度清理] skipped unchanged Batch items=${batch.itemIndexes.length}`);
    }
    return null;
}

export function markDeepCleanStopped(lifecycle) {
    const owned = deepCleanRuntimeState.deepCleanSelection === lifecycle;
    try {
        const hasReceipts = lifecycle.applyResults?.length > 0;
        const hasPendingItems = lifecycle.run?.scanResult?.affectedItemCount > 0
            && deepCleanRuntimeState.deepCleanPhase !== 'scan-result';
        if (owned && (hasReceipts || hasPendingItems)) {
            const summary = deriveDeepCleanCompletionSummary(lifecycle, { stopped: true });
            lifecycle.stoppedSummary = summary;
            if (hasReceipts && summary.hasFailures) recordRunFailure(lifecycle, 'stopped', 'stopped_with_failures', { summary });
        }
    } finally {
        closeDeepCleanRun(lifecycle, 'stopped');
    }
    if (!owned) return;
    // Identify the last stopped run without retaining its frozen content.
    lifecycle.stopToken = Symbol();
    deepCleanRuntimeState.deepCleanStopToken = lifecycle.stopToken;
    lifecycle.onStopped?.(lifecycle.stoppedSummary);
}

// Stop blocks the next write immediately. Keep ownership until the current
// unit has verified its receipt, including partial writes and live conflicts.
async function persistApplyBatch(lifecycle, persist) {
    lifecycle.applying = true;
    try {
        const result = await persist();
        if (result.unitResults.length || isCurrentDeepCleanRun(lifecycle)) {
            lifecycle.applyResults.push({ unitResults: result.unitResults });
        }
        return result;
    } finally {
        lifecycle.applying = false;
        if (lifecycle.stopRequested && deepCleanRuntimeState.deepCleanSelection === lifecycle) {
            markDeepCleanStopped(lifecycle);
        }
    }
}

function closeDeepCleanRun(lifecycle, phase) {
    lifecycle.stopRequested = true;
    lifecycle.reviewController?.abort();
    cancelDeepCleanReviewComparisons(lifecycle.currentReviewSession);
    lifecycle.currentReviewSession = null;
    lifecycle.lookahead = null;
    lifecycle.diagnosticStartedAt = null;
    releaseDeepCleanRun(lifecycle, phase);
}

function startDeepCleanLookahead(lifecycle, onProgress) {
    if (!isCurrentDeepCleanRun(lifecycle)
        || !lifecycle.currentReviewSession
        || lifecycle.lookahead
        || lifecycle.nextAffectedItemCursor >= lifecycle.run.scanResult.affectedItemIndexes.length) {
        return null;
    }
    const lookahead = {
        progress: { stage: 'waiting' },
        batch: null,
        processedRun: null,
        promise: null,
    };
    lifecycle.lookahead = lookahead;
    const updateProgress = (progress) => {
        if (lifecycle.lookahead !== lookahead || !isCurrentDeepCleanRun(lifecycle)) return;
        lookahead.progress = progress;
        onProgress?.(progress);
    };
    lookahead.promise = processNextDeepCleanBatch(lifecycle, updateProgress)
        .then((processed) => {
            if (lifecycle.lookahead !== lookahead || !isCurrentDeepCleanRun(lifecycle) || !processed) {
                if (lifecycle.lookahead === lookahead) lifecycle.lookahead = null;
                return null;
            }
            lookahead.batch = processed.batch;
            lookahead.processedRun = processed.processedRun;
            lookahead.progress = {
                stage: 'prepared',
                itemIndexes: processed.batch.itemIndexes,
                itemCount: processed.batch.itemIndexes.length,
                sourceCharacterCount: processed.batch.sourceCharacterCount,
                reviewItemCount: processed.reviewItemIndexes.length,
            };
            onProgress?.(lookahead.progress);
            return lookahead;
        })
        .catch((error) => {
            if (lifecycle.lookahead === lookahead && isCurrentDeepCleanRun(lifecycle)) {
                lookahead.error = error;
                lookahead.progress = {
                    ...lookahead.progress,
                    stage: 'failed',
                    error: error instanceof Error ? error.message : String(error),
                };
                onProgress?.(lookahead.progress);
            }
            return null;
        });
    return lookahead.promise;
}

export async function runDeepCleanProgramProcessing(options = {}) {
    if (deepCleanRuntimeState.deepCleanPhase !== 'scan-result') return null;
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    if (!setDeepCleanPhase(lifecycle, 'batch-processing')) return null;
    lifecycle.initialSelection = null;
    let directFailureCode = '';
    try {
        if (isDeepCleanDirectApply(lifecycle.run.input)) {
            while (isCurrentDeepCleanRun(lifecycle)) {
                const processed = await processNextDeepCleanBatch(lifecycle, options.onProgress);
                if (!isCurrentDeepCleanRun(lifecycle)) break;
                if (!processed) {
                    return { complete: true, summary: completeDeepCleanRun(lifecycle) };
                }
                reportBatchProgress(options.onProgress, processed.batch, 'direct-applying', {
                    completedBatchCount: lifecycle.applyResults.length,
                });
                directFailureCode = 'direct_apply_failed';
                const result = await persistApplyBatch(lifecycle, () => persistDeepCleanProposedBatch(
                    processed.processedRun,
                    processed.batch.itemIndexes,
                    {
                        shouldStop: () => !isCurrentDeepCleanRun(lifecycle),
                        onProgress: ({ completed, total, ...progress }) => {
                            if (!isCurrentDeepCleanRun(lifecycle)) return;
                            reportBatchProgress(options.onProgress, processed.batch, 'direct-applying', {
                                ...progress,
                                current: completed,
                                total,
                                completedBatchCount: lifecycle.applyResults.length,
                            });
                        },
                    },
                ));
                directFailureCode = '';
                if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle, result);
                const applied = result.unitResults.filter((unit) => unit.status === 'applied').length;
                const failed = result.unitResults.length - applied;
                logger.info(`[深度清理] direct apply complete applied=${applied} failed=${failed}`);
                if (shouldAbortDeepCleanDirectApply(result.unitResults)) {
                    directFailureCode = 'direct_apply_all_failed';
                    const partial = result.unitResults.filter(unit => unit.partialWrite);
                    if (partial.length) throw new Error(partial.map(unit => `${unit.resourceKey}：${unit.error}`).join('\n'));
                    throw new Error('Deep Clean direct apply failed for every unit');
                }
                reportBatchProgress(options.onProgress, processed.batch, getDeepCleanUnitBatchStage(result.unitResults), {
                    completedBatchCount: lifecycle.applyResults.length,
                });
            }
            markDeepCleanStopped(lifecycle);
            return null;
        }
        const processed = await processNextDeepCleanBatch(lifecycle, options.onProgress);
        if (!isCurrentDeepCleanRun(lifecycle)) {
            markDeepCleanStopped(lifecycle);
            return null;
        }
        if (!processed) {
            return { complete: true, summary: completeDeepCleanRun(lifecycle) };
        }
        lifecycle.reviewController = new AbortController();
        const session = await createDeepCleanReviewSession(processed.processedRun, processed.batch.itemIndexes, {
            signal: lifecycle.reviewController.signal,
        });
        lifecycle.reviewController = null;
        if (!isCurrentDeepCleanRun(lifecycle)) return null;
        lifecycle.currentReviewSession = session;
        setDeepCleanPhase(lifecycle, 'review');
        logger.info(`[深度清理] Review Batch sourceChars=${processed.batch.sourceCharacterCount} reviewItems=${session.reviewItemIndexes.length}`);
        startDeepCleanLookahead(lifecycle, options.onLookaheadProgress);
        return session;
    } catch (error) {
        if (!isCurrentDeepCleanRun(lifecycle)) return null;
        throw finalizeDeepCleanFailure(lifecycle, error, directFailureCode ? 'direct-apply' : 'processing', directFailureCode || 'processing_failed');
    }
}

export function getDeepCleanReviewSession() {
    return deepCleanRuntimeState.deepCleanPhase === 'review'
        ? deepCleanRuntimeState.deepCleanSelection?.currentReviewSession || null
        : null;
}

export function getDeepCleanLookaheadProgress() {
    return deepCleanRuntimeState.deepCleanSelection?.lookahead?.progress || null;
}

function recordRunFailure(lifecycle, terminalStage, failureCode, values = {}) {
    const startedAt = lifecycle.diagnosticStartedAt;
    if (!Number.isFinite(startedAt)) return;
    recordDeepCleanFailure(createDeepCleanSafeDiagnostic({
        startedAt,
        outcome: 'failure',
        terminalStage,
        failureCode,
        input: values.input || lifecycle.run?.input,
        scanResult: values.scanResult || lifecycle.run?.scanResult,
        summary: values.summary,
    }));
}

function finalizeDeepCleanFailure(lifecycle, error, terminalStage, failureCode, values) {
    try {
        const summary = lifecycle.run?.scanResult ? deriveDeepCleanCompletionSummary(lifecycle, { stopped: true }) : null;
        recordRunFailure(lifecycle, terminalStage, failureCode, { ...values, summary });
        if (!summary || (!summary.appliedItemCount && !summary.failedUnitCount && !summary.unconfirmedItemCount)) return error;
        // Keep resource details local to the error view, without mutating the original exception.
        const failure = new Error(error?.message ?? String(error), { cause: error });
        Object.defineProperties(failure, {
            deepCleanFailureCode: { value: failureCode },
            deepCleanSummary: { value: summary },
        });
        return failure;
    } finally {
        closeDeepCleanRun(lifecycle, 'error');
    }
}

function completeDeepCleanRun(lifecycle) {
    const summary = deriveDeepCleanCompletionSummary(lifecycle);
    try {
        if (!Number.isFinite(lifecycle.diagnosticStartedAt)) return summary;
        const successful = !summary.hasFailures;
        const record = createDeepCleanSafeDiagnostic({
            startedAt: lifecycle.diagnosticStartedAt,
            outcome: successful ? 'success' : 'failure',
            terminalStage: 'complete',
            failureCode: successful ? undefined : 'completed_with_failures',
            input: lifecycle.run.input,
            scanResult: lifecycle.run.scanResult,
            summary,
        });
        lifecycle.diagnosticStartedAt = null;
        if (successful) recordDeepCleanSuccess(record);
        else recordDeepCleanFailure(record);
        return summary;
    } finally {
        releaseDeepCleanRun(lifecycle, 'complete');
    }
}

export function requestDeepCleanStop(onStopped) {
    if (cancelDeepCleanInitialSelection()) {
        deepCleanRuntimeState.deepCleanStopToken = null;
        deepCleanRuntimeState.deepCleanPhase = 'stopped';
        onStopped?.();
        return 'stopped';
    }
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    if (!isCurrentDeepCleanRun(lifecycle)) {
        return deepCleanRuntimeState.deepCleanPhase;
    }
    if (lifecycle.applying) setDeepCleanPhase(lifecycle, 'stopping');
    lifecycle.stopRequested = true;
    lifecycle.onStopped = onStopped;
    deepCleanRuntimeState.deepCleanAiController?.abort('deep-clean-stopped');
    if (!lifecycle.applying) markDeepCleanStopped(lifecycle);
    logger.info(`[深度清理] Stop requested phase=${deepCleanRuntimeState.deepCleanPhase}`);
    return deepCleanRuntimeState.deepCleanPhase;
}

function stoppedApplyResult(lifecycle, result) {
    // A superseded apply must not replace the new workspace with a stopped screen.
    if (deepCleanRuntimeState.deepCleanPhase !== 'stopped'
        || !lifecycle.stopToken || lifecycle.stopToken !== deepCleanRuntimeState.deepCleanStopToken) return null;
    const stopped = { ...result, stopped: true, nextSession: null };
    if (lifecycle.stoppedSummary) stopped.summary = lifecycle.stoppedSummary;
    return stopped;
}

export async function runDeepCleanApply(options = {}) {
    if (deepCleanRuntimeState.deepCleanPhase !== 'review') return null;
    const lifecycle = deepCleanRuntimeState.deepCleanSelection;
    const reviewSession = getDeepCleanReviewSession();
    if (!reviewSession) return null;
    if (!setDeepCleanPhase(lifecycle, 'apply')) return null;
    const lookaheadPromise = lifecycle.lookahead?.promise;
    try {
        await waitForDeepCleanReviewEdits(reviewSession);
        if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle);
        const result = await persistApplyBatch(lifecycle, () => persistDeepCleanReview(reviewSession, {
            shouldStop: () => !isCurrentDeepCleanRun(lifecycle),
            onProgress: options.onProgress,
        }));
        if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle, result);
        lifecycle.currentReviewSession = null;
        const applied = result.unitResults.filter((unit) => unit.status === 'applied').length;
        const failed = result.unitResults.length - applied;
        logger.info(`[深度清理] apply complete applied=${applied} failed=${failed}`);
        if (lookaheadPromise) await lookaheadPromise;
        if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle, result);
        if (lifecycle.lookahead?.error) throw lifecycle.lookahead.error;
        if (lifecycle.lookahead?.processedRun) {
            const prepared = lifecycle.lookahead;
            lifecycle.reviewController = new AbortController();
            const nextSession = await createDeepCleanReviewSession(prepared.processedRun, prepared.batch.itemIndexes, {
                signal: lifecycle.reviewController.signal,
            });
            lifecycle.reviewController = null;
            if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle, result);
            lifecycle.lookahead = null;
            lifecycle.currentReviewSession = nextSession;
            setDeepCleanPhase(lifecycle, 'review');
            startDeepCleanLookahead(lifecycle, options.onLookaheadProgress);
            return { ...result, nextSession, complete: false };
        }
        return { ...result, nextSession: null, complete: true, summary: completeDeepCleanRun(lifecycle) };
    } catch (error) {
        if (!isCurrentDeepCleanRun(lifecycle)) return stoppedApplyResult(lifecycle);
        if (lifecycle.lookahead?.error === error) {
            throw finalizeDeepCleanFailure(lifecycle, error, 'lookahead-processing', 'lookahead_processing_failed');
        }
        throw finalizeDeepCleanFailure(lifecycle, error, 'review-apply', 'review_apply_failed');
    }
}
