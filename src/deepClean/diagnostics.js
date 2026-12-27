// Owns privacy-safe Deep Clean diagnostic projection and its dedicated local retention slots.
import { formatAiFailureReason, projectAiRequestDiagnostics, projectAiRequestSettings, safeDiagnosticModel, safeDiagnosticTime } from '../diagnostics/fields.js';
import { isDeepCleanAiBatchMode, resolveDeepCleanAiBatchMode } from './aiPlanning.js';
import { getAiProtocol, getAiProvider } from '../aiRewrite/providers.js';
import { deepSeekThinkingModes } from '../aiRewrite/thinking.js';

export const deepCleanDiagnosticsStorageKey = 'ultimate_purifier_ai_rewrite_deep_clean_diagnostics_v1';
export const recentAiFailureLimit = 10;
const terminalStages = new Set(['read', 'scan', 'processing', 'lookahead-processing', 'direct-apply', 'review-apply', 'complete', 'stopped']);
const failureCodes = new Set([
    'read_failed',
    'scan_failed',
    'processing_failed',
    'lookahead_processing_failed',
    'direct_apply_failed',
    'direct_apply_all_failed',
    'review_apply_failed',
    'completed_with_failures',
    'stopped_with_failures',
]);
const scanCounts = ['scannedItemCount', 'affectedItemCount', 'programHitCount', 'aiHitCount'];
const completionCounts = [
    'appliedItemCount',
    'retainedOriginalItemCount',
    'failedItemCount',
    'failedUnitCount',
    'partialWriteUnitCount',
    'totalAiRequestCount',
    'aiAttemptCount',
    'aiRecoveryCount',
    'aiRecoveredRequestCount',
    'aiChangedItemCount',
    'aiUnchangedItemCount',
    'successfulAiRequestCount',
    'partialAiRequestCount',
    'failedAiRequestCount',
    'aiFailedItemCount',
    'aiFailedAppliedItemCount',
    'aiFailedOriginalItemCount',
    'oversizedAiItemCount',
];
const writeFailures = {
    conflict: '内容冲突',
    target_missing: '目标缺失或定位无效',
    missing_integrity: '缺少聊天版本标识',
    shujuku_validation: 'Shujuku 校验失败',
    unconfirmed: '保存未确认',
    verification_failed: '写后校验或同步失败',
    stopped_after_write: '写入后停止',
    write_error: '其他写入异常',
};

function formatWriteFailureReason(code) {
    if (Object.hasOwn(writeFailures, code)) return writeFailures[code];
    return /^http_[1-5]\d{2}$/.test(code) ? 'HTTP ' + code.slice(5) : '';
}

function safeFailureCounts(counts, label) {
    return Object.fromEntries(Object.entries(counts || {}).filter(([key, count]) =>
        label(key) && Number.isSafeInteger(count) && count > 0));
}

export function formatDeepCleanFailures(counts, source) {
    const label = source === 'ai' ? formatAiFailureReason : formatWriteFailureReason;
    return Object.entries(safeFailureCounts(counts, label))
        .map(([key, count]) => label(key) + ' × ' + count).join('、');
}

function projectCompletion(summary) {
    const result = copyExistingNumbers(summary, completionCounts);
    // Stops have no final retained count. Older records have neither of these optional counts.
    for (const key of ['unconfirmedItemCount', 'aiFailedReviewItemCount']) {
        if (Number.isSafeInteger(summary?.[key]) && summary[key] >= 0) result[key] = summary[key];
    }
    const settings = projectAiRequestSettings(summary?.aiRequestSettings);
    if (Object.keys(settings).length) result.aiRequestSettings = settings;
    const failures = safeFailureCounts(summary?.aiFailureCounts, formatAiFailureReason);
    if (Object.keys(failures).length) result.aiFailureCounts = failures;
    if (Array.isArray(summary?.recentAiFailures)) {
        const recent = summary.recentAiFailures.slice(0, recentAiFailureLimit)
            .map(projectAiRequestDiagnostics).filter(entry => entry.reason);
        if (recent.length) result.recentAiFailures = recent;
    }
    const writes = safeFailureCounts(summary?.writeFailureCounts, formatWriteFailureReason);
    if (Object.keys(writes).length) result.writeFailureCounts = writes;
    const peaks = copyExistingNumbers(summary?.aiRequestMax, ['itemCount', 'targetCount', 'promptLength', 'responseLength']);
    if (Object.keys(peaks).length) result.aiRequestMax = peaks;
    return result;
}

function emptyStore() {
    return { schemaVersion: 1, lastSuccess: null, recentFailures: [] };
}

function finiteNumber(value) {
    return Number.isFinite(value) ? Number(value) : null;
}

function copyExistingNumbers(source, keys) {
    const output = {};
    keys.forEach((key) => {
        const value = finiteNumber(source?.[key]);
        if (value !== null) output[key] = value;
    });
    return output;
}

export function projectDeepCleanSafeDiagnostic(record) {
    if (record?.schemaVersion !== 1 || !['success', 'failure'].includes(record.outcome)) return null;
    const projected = {
        schemaVersion: 1,
        startedAt: safeDiagnosticTime(record.startedAt),
        endedAt: safeDiagnosticTime(record.endedAt),
        durationMs: Math.max(0, finiteNumber(record.durationMs) ?? 0),
        outcome: record.outcome,
        terminalStage: terminalStages.has(record.terminalStage) ? record.terminalStage : '',
    };
    if (projected.outcome === 'failure' && failureCodes.has(record.failureCode)) {
        projected.failureCode = record.failureCode;
    }
    if (record.mode && typeof record.mode === 'object') {
        projected.mode = {
            processingMode: ['program', 'program-ai'].includes(record.mode.processingMode) ? record.mode.processingMode : '',
            programApplyPolicy: ['direct', 'review'].includes(record.mode.programApplyPolicy) ? record.mode.programApplyPolicy : '',
            messageAiScope: ['body', 'whole-message'].includes(record.mode.messageAiScope) ? record.mode.messageAiScope : '',
            model: safeDiagnosticModel(record.mode.model),
        };
        if (projected.mode.processingMode === 'program-ai' && isDeepCleanAiBatchMode(record.mode.aiBatchMode)) {
            projected.mode.aiBatchMode = record.mode.aiBatchMode;
        }
        if (projected.mode.processingMode === 'program-ai' && getAiProvider(record.mode.providerId).id === record.mode.providerId) {
            projected.mode.providerId = record.mode.providerId;
            if (['chat-completions', 'generateContent', 'messages'].includes(record.mode.protocol)) projected.mode.protocol = record.mode.protocol;
            if (record.mode.providerId === 'deepseek') {
                if (deepSeekThinkingModes.includes(record.mode.thinkingMode)) projected.mode.thinkingMode = record.mode.thinkingMode;
                if (['prompt', 'json_object'].includes(record.mode.jsonMode)) projected.mode.jsonMode = record.mode.jsonMode;
            }
        }
    }
    if (record.resources && typeof record.resources === 'object') {
        projected.resources = copyExistingNumbers(record.resources, [
            'characters',
            'chatBranches',
            'personas',
            'worldBooks',
        ]);
    }
    if (record.summary && typeof record.summary === 'object') {
        projected.summary = { ...copyExistingNumbers(record.summary, scanCounts), ...projectCompletion(record.summary) };
    }
    return projected;
}

export function createDeepCleanSafeDiagnostic({
    startedAt,
    endedAt = Date.now(),
    outcome,
    terminalStage,
    failureCode,
    input,
    scanResult,
    summary,
} = {}) {
    const startMs = finiteNumber(startedAt) ?? endedAt;
    const endMs = finiteNumber(endedAt) ?? Date.now();
    const record = {
        schemaVersion: 1,
        startedAt: new Date(startMs).toISOString(),
        endedAt: new Date(endMs).toISOString(),
        durationMs: Math.max(0, endMs - startMs),
        outcome: outcome === 'success' ? 'success' : 'failure',
        terminalStage: String(terminalStage || ''),
    };
    if (record.outcome === 'failure' && failureCode) record.failureCode = String(failureCode);
    if (input) {
        record.mode = {
            processingMode: String(input.processingMode || ''),
            programApplyPolicy: String(input.programApplyPolicy || ''),
            messageAiScope: String(input.messageAiScope || ''),
            providerId: input.aiConnection?.providerId,
            protocol: getAiProtocol(input.aiConnection?.providerId, input.aiConnection),
            thinkingMode: input.aiConnection?.thinkingMode,
            jsonMode: input.aiConnection?.jsonMode,
            model: input.aiConnection?.model,
        };
        if (input.processingMode === 'program-ai') record.mode.aiBatchMode = resolveDeepCleanAiBatchMode(input);
        record.resources = {
            characters: Array.isArray(input.characterKeys) ? input.characterKeys.length : 0,
            chatBranches: Array.isArray(input.chats) ? input.chats.length : 0,
            personas: Array.isArray(input.personaKeys) ? input.personaKeys.length : 0,
            worldBooks: Array.isArray(input.worldBookKeys) ? input.worldBookKeys.length : 0,
        };
    }
    const diagnosticSummary = {
        ...copyExistingNumbers(scanResult, scanCounts),
        ...projectCompletion(summary),
    };
    if (Object.keys(diagnosticSummary).length > 0) record.summary = diagnosticSummary;
    return projectDeepCleanSafeDiagnostic(record);
}

function resolveStorage(storage) {
    return storage === undefined ? globalThis.localStorage : storage;
}

export function readDeepCleanDiagnostics(storage) {
    try {
        const parsed = JSON.parse(resolveStorage(storage)?.getItem(deepCleanDiagnosticsStorageKey) || 'null');
        if (parsed?.schemaVersion !== 1) return emptyStore();
        return {
            schemaVersion: 1,
            lastSuccess: parsed.lastSuccess?.outcome === 'success' ? projectDeepCleanSafeDiagnostic(parsed.lastSuccess) : null,
            recentFailures: (Array.isArray(parsed.recentFailures) ? parsed.recentFailures : [])
                .map(projectDeepCleanSafeDiagnostic)
                .filter(record => record?.outcome === 'failure')
                .slice(0, 2),
        };
    } catch {
        return emptyStore();
    }
}

function writeStore(store, storage) {
    try {
        const target = resolveStorage(storage);
        if (!target) return null;
        target.setItem(deepCleanDiagnosticsStorageKey, JSON.stringify(store));
        return store;
    } catch {
        // Storage policy or quota must not change the outcome of a resource write.
        return null;
    }
}

export function recordDeepCleanSuccess(record, storage) {
    const safeRecord = projectDeepCleanSafeDiagnostic(record);
    if (!safeRecord || safeRecord.outcome !== 'success') throw new Error('A safe Deep Clean success diagnostic is required.');
    const store = readDeepCleanDiagnostics(storage);
    return writeStore({ ...store, lastSuccess: safeRecord }, storage);
}

export function recordDeepCleanFailure(record, storage) {
    const safeRecord = projectDeepCleanSafeDiagnostic(record);
    if (!safeRecord || safeRecord.outcome !== 'failure') throw new Error('A safe Deep Clean failure diagnostic is required.');
    const store = readDeepCleanDiagnostics(storage);
    return writeStore({
        ...store,
        recentFailures: [safeRecord, ...store.recentFailures].slice(0, 2),
    }, storage);
}

export function getDeepCleanDiagnosticSlots(storage) {
    const store = readDeepCleanDiagnostics(storage);
    return {
        latestFailure: store.recentFailures[0] || null,
        previousFailure: store.recentFailures[1] || null,
        lastSuccess: store.lastSuccess,
    };
}

export function clearDeepCleanDiagnostics(storage) {
    try {
        const target = resolveStorage(storage);
        if (!target) return false;
        target.removeItem(deepCleanDiagnosticsStorageKey);
        return true;
    } catch {
        return false;
    }
}
