// Owns batch outcomes and completion counts. Does not change run state or write diagnostics.
import { recentAiFailureLimit } from './diagnostics.js';
import { deepCleanReceiptIdentity } from './itemIdentity.js';

export function getDeepCleanUnitBatchStage(unitResults) {
    const results = Array.isArray(unitResults) ? unitResults : [];
    if (results.length === 0) return 'batch-applied';
    const failedCount = results.filter((unit) => unit?.status === 'failed').length;
    if (failedCount === 0) return 'batch-applied';
    return failedCount === results.length ? 'batch-failed' : 'batch-partial';
}

export function shouldAbortDeepCleanDirectApply(unitResults) {
    return getDeepCleanUnitBatchStage(unitResults) === 'batch-failed';
}

export function summarizeDeepCleanAiBatch(processedRun) {
    return {
        requestCount: processedRun.aiRequestPlan.requests.length,
        partialRequestCount: processedRun.aiPartialRequestIndexes?.length ?? 0,
        failedRequestCount: processedRun.aiFailedRequestIndexes.length,
        failedItemIndexes: processedRun.aiFailedItemIndexes,
        oversizedItemIndexes: processedRun.aiRequestPlan.oversizedItemIndexes,
        ...(processedRun.aiRequestPlan.requests.length && {
            aiAttemptCount: processedRun.aiAttemptCount,
            aiRecoveryCount: processedRun.aiRecoveryCount,
            aiRecoveredRequestCount: processedRun.aiRecoveredRequestCount,
            aiChangedItemCount: processedRun.aiProposedResults?.length,
            aiUnchangedItemCount: processedRun.aiUnchangedItemCount,
            recentAiFailures: processedRun.recentAiFailures,
            aiRequestSettings: processedRun.aiRequestSettings,
            aiFailureCounts: processedRun.aiFailureCounts,
            aiRequestMax: processedRun.aiRequestMax,
        }),
    };
}

// Project only the labels required by this screen before the frozen run is released.
function groupReceipts(run, indexes, applied, failed, units, stopped) {
    const groups = new Map();
    const failedPositions = new Map();
    for (const index of indexes) {
        const item = run.contentItems?.[index];
        if (!item) continue;
        const { key, name, position } = deepCleanReceiptIdentity(item);
        const status = applied.has(index) ? 'saved' : failed.has(index) ? 'review' : stopped ? 'unconfirmed' : 'retained';
        if (!groups.has(key)) groups.set(key, { name, items: [], counts: {} });
        const group = groups.get(key);
        group.items.push({ position, status });
        group.counts[status] = (group.counts[status] || 0) + 1;
        if (status === 'review') failedPositions.set(index, item.kind === 'persona-description' ? name : position);
    }
    for (const unit of units) {
        unit.positions = unit.itemIndexes.map(index => failedPositions.get(index)).filter(Boolean);
    }
    return [...groups.values()];
}

export function deriveDeepCleanCompletionSummary(lifecycle, { stopped = false } = {}) {
    const run = lifecycle?.run;
    if (!run?.input || !run.scanResult || !Array.isArray(lifecycle.aiBatchSummaries)) {
        throw new Error('Deep Clean completion summary state is unavailable');
    }

    const appliedItemIndexes = new Set();
    const failedItemIndexes = new Set();
    const failedUnits = [];
    const writeFailureCounts = {};
    let partialWriteUnitCount = 0;
    for (const applyResult of lifecycle.applyResults) {
        for (const unitResult of applyResult.unitResults) {
            if (unitResult.status === 'applied') {
                unitResult.itemIndexes.forEach((itemIndex) => appliedItemIndexes.add(itemIndex));
            }
            if (unitResult.status === 'failed') {
                const reason = unitResult.failureReason || 'write_error';
                writeFailureCounts[reason] = (writeFailureCounts[reason] || 0) + 1;
                if (unitResult.partialWrite) partialWriteUnitCount++;
                unitResult.itemIndexes.forEach((itemIndex) => failedItemIndexes.add(itemIndex));
                failedUnits.push({
                    resourceType: String(unitResult.resourceType || ''),
                    resourceKey: String(unitResult.resourceKey || ''),
                    itemIndexes: Array.isArray(unitResult.itemIndexes) ? [...unitResult.itemIndexes] : [],
                    failureReason: reason,
                    partialWrite: unitResult.partialWrite === true,
                    error: String(unitResult.error || ''),
                });
            }
        }
    }

    // An AI failure can still lead to a reviewed program edit or no write at all.
    const exclusiveFailedItemIndexes = new Set(
        [...failedItemIndexes].filter((itemIndex) => !appliedItemIndexes.has(itemIndex)),
    );
    // A later successful receipt wins. Keep raw failure counts for diagnostics.
    for (const unit of failedUnits) {
        unit.itemIndexes = unit.itemIndexes.filter(index => exclusiveFailedItemIndexes.has(index));
    }
    const affected = new Set(run.scanResult.affectedItemIndexes);
    const retainedItemIndexes = stopped ? null : [...affected].filter((itemIndex) => (
        !appliedItemIndexes.has(itemIndex) && !exclusiveFailedItemIndexes.has(itemIndex)
    ));
    const summary = {
        characterResourceCount: run.input.characterKeys.length,
        chatBranchResourceCount: run.input.chats.length,
        personaResourceCount: run.input.personaKeys?.length ?? 0,
        worldBookResourceCount: run.input.worldBookKeys?.length ?? 0,
        affectedByType: { ...run.scanResult.affectedByType },
        saveGroups: groupReceipts(run, affected, appliedItemIndexes, exclusiveFailedItemIndexes, failedUnits, stopped),
        scannedItemCount: run.scanResult.scannedItemCount,
        affectedItemCount: run.scanResult.affectedItemCount,
        appliedItemCount: appliedItemIndexes.size,
        failedItemCount: exclusiveFailedItemIndexes.size,
        failedUnitCount: failedUnits.length,
        partialWriteUnitCount,
        writeFailureCounts,
        failedUnits,
    };
    if (retainedItemIndexes) summary.retainedOriginalItemCount = retainedItemIndexes.length;
    else summary.unconfirmedItemCount = summary.affectedItemCount - summary.appliedItemCount - summary.failedItemCount;

    if (run.input.processingMode === 'program-ai') {
        const aiFailedItemIndexes = new Set();
        const oversizedItemIndexes = new Set();
        const aiFailureCounts = {};
        const recentAiFailures = [];
        const counts = {
            aiAttemptCount: 0, aiRecoveryCount: 0, aiRecoveredRequestCount: 0,
            aiChangedItemCount: 0, aiUnchangedItemCount: 0,
        };
        const aiRequestMax = {};
        let totalAiRequestCount = 0;
        let partialAiRequestCount = 0;
        let failedAiRequestCount = 0;
        for (const batch of lifecycle.aiBatchSummaries) {
            if (batch.aiRequestSettings) summary.aiRequestSettings = batch.aiRequestSettings;
            totalAiRequestCount += batch.requestCount;
            for (const key of Object.keys(counts)) counts[key] += batch[key] ?? 0;
            if (batch.recentAiFailures?.length) {
                recentAiFailures.unshift(...batch.recentAiFailures);
                if (recentAiFailures.length > recentAiFailureLimit) recentAiFailures.length = recentAiFailureLimit;
            }
            partialAiRequestCount += batch.partialRequestCount;
            failedAiRequestCount += batch.failedRequestCount;
            for (const [reason, count] of Object.entries(batch.aiFailureCounts || {})) {
                aiFailureCounts[reason] = (aiFailureCounts[reason] || 0) + count;
            }
            for (const [key, value] of Object.entries(batch.aiRequestMax || {})) {
                aiRequestMax[key] = Math.max(aiRequestMax[key] || 0, value);
            }
            batch.failedItemIndexes.forEach(index => aiFailedItemIndexes.add(index));
            batch.oversizedItemIndexes.forEach(index => oversizedItemIndexes.add(index));
        }
        Object.assign(summary, {
            aiFailureCounts,
            ...counts,
            recentAiFailures,
            aiRequestMax,
            totalAiRequestCount,
            successfulAiRequestCount: totalAiRequestCount - partialAiRequestCount - failedAiRequestCount,
            partialAiRequestCount,
            failedAiRequestCount,
            aiFailedItemCount: aiFailedItemIndexes.size,
            aiFailedAppliedItemCount: [...aiFailedItemIndexes].filter(index => appliedItemIndexes.has(index)).length,
            oversizedAiItemCount: oversizedItemIndexes.size,
        });
        if (retainedItemIndexes) {
            summary.aiFailedOriginalItemCount = retainedItemIndexes.filter(index => aiFailedItemIndexes.has(index)).length;
            summary.aiFailedReviewItemCount = [...aiFailedItemIndexes].filter(index => exclusiveFailedItemIndexes.has(index)).length;
        }
    }

    summary.hasFailures = failedUnits.length > 0 || summary.failedAiRequestCount > 0 || summary.partialAiRequestCount > 0;
    return summary;
}
