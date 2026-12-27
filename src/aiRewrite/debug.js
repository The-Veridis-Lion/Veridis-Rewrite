/**
 * Owns AI rewrite diagnostic storage, export, and logging.
 */
import { extensionName } from '../settings/defaults.js';
import { logger } from '../log.js';
import { renderLogGroups } from '../diagnostics/logView.js';
import { setDiagnosticCount } from '../diagnostics/records.js';
import { formatLocalLogTime } from './logTime.js';
import { formatAiFailureReason, safeDiagnosticModel, safeDiagnosticTime } from '../diagnostics/fields.js';

const debugLogStorageKey = `${extensionName}_ai_rewrite_debug_events`;
const criticalDebugLogStorageKey = `${extensionName}_ai_rewrite_critical_debug_events`;
const debugLogDomAttribute = 'data-veridis-ai-rewrite-debug-events';
const debugLogLimit = 60;
const criticalDebugLogLimit = 160;
const criticalDebugStages = new Set([
    'streaming-xml-end-detected',
    'content-snapshot-frozen',
    'task-built',
    'popup-preparing',
    'request-claimed',
    'pre-run-validation',
    'run-start',
    'fetch-start',
    'fetch-response',
    'parse-failed',
    'request-error',
    'retry',
    'run-error',
    'fallback-applied',
    'generation-created',
    'apply-deferred',
    'response-deferred',
    'final-cleanse-ready',
    'apply-start',
    'apply-success',
    'atomic-commit',
    'apply-skip',
    'task-cancelled',
    'popup-cleared',
]);
const debugDisplayLabels = {
    generationId: '生成 ID',
    messageId: '消息 ID',
    branchKey: '分支',
    requestState: '请求状态',
    source: '来源',
    chatId: '会话 ID',
    validationMode: '校验模式',
    validationReason: '校验原因',
    mode: '模式',
    phase: '阶段',
    reason: '原因',
    status: '状态',
    attempt: '尝试次数',
    nextAttempt: '下次尝试',
    maxAttempts: '最多尝试',
    group: '请求组',
    groupItemCount: '本组目标数',
    promptLength: '提示词长度',
    responseLength: '响应长度',
    rawLength: '原始响应长度',
    elapsedMs: '耗时（毫秒）',
    timeoutMs: '超时限制（毫秒）',
    transport: '请求通道',
    expectedCount: '预期项目',
    returnedCount: '返回项目',
    acceptedCount: '接受项目',
    rejectedCount: '拒绝项目',
    unchangedCount: '其中保持原文',
    task: '任务',
    itemCount: '项目数',
    matchedAiRuleCount: '匹配 AI 规则',
    rawAiMatchCount: 'AI 原始匹配',
    sentenceTargetCount: '句子目标',
    index: '消息 ID',
    changedTargets: '写回目标',
    changedSwipeCount: 'Swipe 修改',
    targetCount: '候选单元格',
    changedCount: '实际修改',
    persistenceTargetCount: '持久化目标',
    newEntryCount: '新增日志项',
    operationKindCounts: '操作类型计数',
    rowUpsertCount: '行写入操作',
    candidateCellCount: '结构候选单元格',
    beforeLength: '修改前长度',
    afterLength: '修改后长度',
    appliedCount: '应用项目',
    skippedCount: '跳过项目',
    result: '结果',
    hasPending: '有等待目标',
    active: '正在处理',
    outcome: '存盘结果',
    integrityChanged: 'Integrity 已变化',
};
const debugStageDisplayLabels = {
    'target-edited': '目标消息已编辑',
    'run-start': '开始改写',
    'program-commit': '程序替换完成',
    'apply-success': '改写写入完成',
    'request-group': '准备请求',
    'fetch-start': '开始请求',
    'fetch-response': '收到响应',
    'parse-failed': '响应校验失败',
    'request-error': '请求失败',
    'retry': '准备重试',
    'run-error': '改写失败',
    'fallback-applied': '已应用程序回退',
    'shujuku-program-commit': 'Shujuku 改写完成',
    'shujuku-program-check': 'Shujuku 改写检查',
    'shujuku-pending-armed': 'Shujuku 等待目标已建立',
    'shujuku-callback-received': 'Shujuku 更新回调',
    'incremental-save': '增量存盘',
    'v1-migration-applied-mutation-failed': 'V1 迁移后修改保存失败',
};
const debugSourceDisplayLabels = {
    'message-cleanse': '普通消息',
    'manual-recleanse': '手动重新改写',
    'ai-finalization': 'AI 终稿内程序替换',
    'ai-fallback': 'AI 回退程序替换',
    'shujuku-auto': '自动回调',
    'shujuku-direct': '直接改写',
};
const compactDebugStageFields = {
    'program-commit': ['source', 'messageId', 'changedTargets', 'changedSwipeCount', 'beforeLength', 'afterLength'],
    'apply-success': ['index', 'appliedCount', 'unchangedCount', 'rejectedCount', 'skippedCount', 'beforeLength', 'afterLength'],
    'shujuku-program-commit': ['source', 'messageId', 'targetCount', 'changedCount'],
    'shujuku-program-check': [
        'source',
        'messageId',
        'persistenceTargetCount',
        'newEntryCount',
        'operationKindCounts',
        'rowUpsertCount',
        'candidateCellCount',
        'targetCount',
        'changedCount',
        'result',
    ],
    'shujuku-pending-armed': ['source', 'messageId'],
    'shujuku-callback-received': ['hasPending', 'active', 'messageId'],
};
const debugResultDisplayLabels = {
    'no-targets': '未取得候选单元格',
    'no-changes': '候选无需修改',
};
const firstDebugDisplayFields = ['generationId', 'messageId', 'requestState', 'source'];
const validationDebugDisplayFields = ['validationMode', 'validationReason'];

// Transport errors can echo the full URL, headers or provider body.
export function safeAiRequestError(error) {
    if (error?.name === 'AbortError') return new DOMException('请求已取消', 'AbortError');
    const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
    if (Number.isInteger(status) && status >= 100 && status <= 599) {
        return Object.assign(new Error(`请求失败 (HTTP ${status})`), { status });
    }
    return new Error('请求失败，请检查连接和接口配置');
}

function sanitizeDebugValue(value, depth = 0) {
    if (depth > 3) return '[depth-limit]';
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.length > 600 ? `${value.slice(0, 600)}...` : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return value.slice(0, 20).map(item => sanitizeDebugValue(item, depth + 1));
    if (typeof value === 'object') {
        const output = {};
        Object.entries(value).forEach(([key, item]) => {
            if (key === 'model') {
                output.model = safeDiagnosticModel(item);
                return;
            }
            if (/^(prompt|promptTemplate|aiPromptTemplate|rewritten|originalMessage|messageText|text|preview|rawResponse)$/i.test(key)
                || /^(base_?url|apiurl|headers|customHeaders|custom_headers|custom_include_headers|custom_include_body|custom_url|custom_api)$/i.test(key)
                || /^(key|proxy_password|reverse_proxy|responses_url|reasoning_content|messages|ordered_prompts)$/i.test(key)
                || /api.?key|authorization/i.test(key)) {
                output[key] = '[redacted]';
                return;
            }
            output[key] = sanitizeDebugValue(item, depth + 1);
        });
        return output;
    }
    return String(value);
}

// Older versions copied provider exceptions into request errors and lifecycle receipts.
const failureStages = new Set([
    'parse-failed', 'request-error', 'retry', 'run-error', 'boundary-repair-failed',
    'fetch-failure', 'fetch-failure-ignored', 'manual-run-failed', 'schedule-callback-failed',
    'streaming-processor-install-failed', 'task-ended', 'task-cancelled', 'popup-cleared', 'request-aborted', 'run-cancelled',
]);
const safeFailureReasons = new Set([
    'host-api-error', 'not-json-object', 'json-parse-error', 'invalid-rewrite-map', 'invalid-rewrite-value', 'rewrite-count-mismatch',
    '请求已取消', '请求超时', '请求未完成', '请求失败，请检查连接和接口配置', 'API 返回未知改写 id',
    'request-cancelled', 'request-failed', 'user-dismissed', 'program-fallback', 'superseded-by-new-generation',
    'user-terminated', 'cancelled', 'status-info', 'status-success', 'status-error', 'status-warning',
    'chat-changed', 'branch-changed', 'message-reference-changed', 'message-text-changed', 'message-edited',
]);

function sanitizeDebugDetails(stage, details) {
    return failureStages.has(stage) ? safeRequestDetails(details) : sanitizeDebugValue(details);
}

function safeRequestDetails(details) {
    const safe = {};
    for (const key of ['index', 'messageId', 'attempt', 'nextAttempt', 'maxAttempts', 'groupItemCount',
        'rawLength', 'expectedCount', 'returnedCount', 'status', 'elapsedMs', 'timeoutMs']) {
        if (Number.isSafeInteger(details?.[key])) safe[key] = details[key];
    }
    if (typeof details?.generationId === 'string' && /^generation-\d+$/.test(details.generationId)) safe.generationId = details.generationId;
    if (typeof details?.group === 'string' && /^batch-\d+$/.test(details.group)) safe.group = details.group;
    const reason = details?.reason;
    if (safeFailureReasons.has(reason) || formatAiFailureReason(reason)
        || (typeof reason === 'string' && /^请求失败 \(HTTP [1-5]\d\d\)$/.test(reason))) {
        safe.reason = reason;
    }
    return safe;
}

// Sharing is stricter than local viewing. Do not serialize arbitrary historical keys or strings.
const shareableStages = new Set([
    ...criticalDebugStages, ...failureStages, ...Object.keys(debugStageDisplayLabels),
    'added-narration-copy-trimmed', 'apply-flush', 'apply-flush-skip', 'boundary-dialogue-rejected',
    'boundary-dialogue-trimmed', 'boundary-repair-result', 'boundary-repair-start', 'event-received',
    'fallback-skip', 'fetch-success', 'final-cleanse-deferred-to-ai', 'final-cleanse-no-ai-task',
    'final-cleanse-skip-request', 'finalization-deduped', 'generation-ended-observed', 'generation-start-ignored',
    'generation-start-observed', 'generation-started-cancelled-active', 'generation-stopped-observed',
    'internal-message-mutation-acknowledged', 'internal-message-mutation-rejected', 'manual-request',
    'message-bound', 'message-deleted-observed', 'message-deletion-ignored', 'message-deletion-target-invalidated',
    'message-id-rejected', 'message-received-observed', 'message-swipe-ignored', 'message-target-confirmed',
    'message-target-rejected', 'not-sent', 'parse-result', 'payload-rejected',
    'plugin-background-generation-stopped', 'popup-dismissed', 'prompt-built', 'request-group-skip',
    'request-stale-after-fetch', 'request-stale-before-fetch', 'response-content', 'run-apply-failed',
    'run-no-change', 'run-skip', 'run-stale', 'run-stale-before-apply', 'run-success', 'run-unchanged-targets',
    'stale-streaming-ui-end-skipped', 'target-edited', 'task-deduped', 'task-ready', 'task-scheduled',
    'task-source-empty', 'terminate-requested', 'v1-migration-applied-mutation-failed', 'xml-ready-request',
]);
const shareableMetrics = new Set([
    'count', 'messageLength', 'sourceLength', 'scopedLength', 'beforeLength', 'afterLength', 'changedTargets',
    'changedSwipeCount', 'itemCount', 'ruleCount', 'segmentCount', 'matchedAiRuleCount', 'rawAiMatchCount',
    'sentenceTargetCount', 'selectedCount', 'acceptedCount', 'appliedCount', 'rejectedCount', 'unchangedCount',
    'skippedCount', 'targetCount', 'changedCount', 'attemptedCount', 'batchCount', 'persistenceTargetCount',
    'newEntryCount', 'rowUpsertCount', 'candidateCellCount', 'promptLength', 'responseLength', 'templateLength',
    'annotatedSourceLength', 'rewriteRulesLength', 'contentLength', 'maxRetries', 'repairedCount', 'requestedCount',
    'removedCount', 'chatLength', 'tailSwipeId', 'tailSwipeCount', 'currentTextLength', 'retainedOriginalLength',
    'retainedProgramLength', 'manual', 'dryRun', 'hasPending', 'active', 'isStreaming', 'stopped', 'integrityChanged',
    'waitForFinalCleanse', 'automaticTrigger', 'currentHasText', 'rebaseFromCurrentText', 'ok',
]);
const shareableCodes = {
    source: [...Object.keys(debugSourceDisplayLabels), 'streaming', 'final', 'message-received', 'generation-ended',
        'edited-current', 'retained-original', 'host-original'],
    mode: ['ai', 'program', 'normal', 'swipe', 'regenerate', 'continue', 'accepted', 'fallback'],
    phase: ['active', 'finalizing', 'cancelled'],
    requestState: ['idle', 'scheduled', 'running', 'succeeded', 'failed', 'cancelled', 'superseded', 'stale'],
    scopeMode: ['xml', 'whole-message'],
    transport: ['sillytavern-chat-completions-proxy', 'tavern-helper-custom-api'],
    result: ['no-targets', 'no-changes', 'partial'],
    outcome: ['success', 'unconfirmed', 'unavailable', 'failed', 'swipe-target-changed', 'swipe-slot-timeout', 'discarded-chat-switch'],
    trigger: ['ai-failed', 'request-cancelled', 'user-terminated', 'apply-failed', 'disabled',
        'incomplete-config', 'invalid-request-options', 'tavern-helper-unavailable'],
    reason: ['no-text-change', 'dry-run', 'background-generation', 'already-completed', 'item-locate-failed',
        'invalid-message-id', 'message-not-bound', 'generation-inactive', 'generation-message-mismatch',
        'message-reverted', 'message-ref-changed', 'message-text-missing', 'message-stage-changed',
        'generation-message-changed', 'stale', 'row-validation-failed', 'row-write-failed', 'table-shape-changed'],
};

export function getShareableRuntimeEvents() {
    return getMergedAiRewriteDebugEvents().map(({ time, sequence, level, stage, details }) => {
        const safe = safeRequestDetails(details);
        for (const [key, value] of Object.entries(details || {})) {
            if (shareableMetrics.has(key) && (typeof value === 'boolean' || Number.isSafeInteger(value))) safe[key] = value;
            if (Object.hasOwn(shareableCodes, key) && shareableCodes[key].includes(value)) safe[key] = value;
        }
        return {
            time: safeDiagnosticTime(time),
            sequence: Number.isSafeInteger(sequence) ? sequence : undefined,
            level: typeof level === 'string' && Object.hasOwn(debugLevels, level) ? level : undefined,
            stage: shareableStages.has(stage) ? stage : 'unknown',
            details: safe,
        };
    });
}

let storedDebugEventsCache = null;
let storedCriticalDebugEventsCache = null;
let debugStorageFlushScheduled = false;
let debugStorageFlushing = false;
let debugStorageRevision = 0;

const debugLevels = { info: '信息', warn: '警告', error: '错误' };

function parseStoredEvents(raw, limit) {
    const events = JSON.parse(raw || '[]');
    if (!Array.isArray(events)) return [];
    return events.slice(-limit).filter(event => typeof event?.stage === 'string').map(({ time, sequence, level, stage, details }) => ({
        time: safeDiagnosticTime(time),
        ...(Number.isSafeInteger(sequence) && sequence >= 0 ? { sequence } : {}),
        ...(typeof level === 'string' && Object.hasOwn(debugLevels, level) ? { level } : {}),
        stage,
        details: sanitizeDebugDetails(stage, details),
    }));
}

function readStoredDebugEvents() {
    if (storedDebugEventsCache) return storedDebugEventsCache;
    try {
        const raw = localStorage.getItem(debugLogStorageKey);
        storedDebugEventsCache = parseStoredEvents(raw, debugLogLimit);
    } catch {
        storedDebugEventsCache = [];
    }
    return storedDebugEventsCache;
}

function readStoredCriticalDebugEvents() {
    if (storedCriticalDebugEventsCache) return storedCriticalDebugEventsCache;
    try {
        const raw = localStorage.getItem(criticalDebugLogStorageKey);
        storedCriticalDebugEventsCache = parseStoredEvents(raw, criticalDebugLogLimit);
    } catch {
        storedCriticalDebugEventsCache = [];
    }
    return storedCriticalDebugEventsCache;
}

function scheduleDebugStorageFlush() {
    if (debugStorageFlushScheduled || debugStorageFlushing) return;
    debugStorageFlushScheduled = true;
    const revision = debugStorageRevision;
    const run = () => {
        if (revision !== debugStorageRevision) return;
        debugStorageFlushScheduled = false;
        flushDebugStorage();
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else Promise.resolve().then(run);
}

function flushDebugStorage() {
    if (debugStorageFlushing) return;
    debugStorageFlushing = true;
    try {
        try {
            localStorage.setItem(debugLogStorageKey, JSON.stringify(readStoredDebugEvents().slice(-debugLogLimit)));
        } catch {
            // Ignore storage failures; console/runtime logs still work.
        }
        try {
            localStorage.setItem(
                criticalDebugLogStorageKey,
                JSON.stringify(readStoredCriticalDebugEvents().slice(-criticalDebugLogLimit)),
            );
        } catch {
            // Ignore storage failures; runtime logs still work.
        }
        const events = getMergedAiRewriteDebugEvents();
        try {
            document?.documentElement?.setAttribute?.(
                debugLogDomAttribute,
                JSON.stringify(events),
            );
        } catch {
            // Ignore DOM exposure failures; storage/console logs still work.
        }
        refreshMountedDebugDisplay(events);
    } finally {
        debugStorageFlushing = false;
    }
}

function getMergedAiRewriteDebugEvents() {
    // Critical events also occur in the ordinary log. Keep distinct calls within the same millisecond.
    const seen = new Set();
    return [...readStoredDebugEvents(), ...readStoredCriticalDebugEvents()].filter(event => {
        const key = event.sequence === undefined
            ? JSON.stringify([event.time, event.stage, event.details])
            : `${event.time}|${event.sequence}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')) || (a.sequence ?? -1) - (b.sequence ?? -1));
}

export function recordAiRewriteDebug(stage, details = {}, level = 'info') {
    const stored = readStoredDebugEvents();
    const previous = stored.at(-1);
    const time = new Date().toISOString();
    const sanitizedDetails = sanitizeDebugDetails(stage, details);
    const event = {
        time,
        sequence: previous?.time === time ? (previous.sequence ?? -1) + 1 : 0,
        level: Object.hasOwn(debugLevels, level) ? level : 'info',
        stage: String(stage || 'unknown'),
        details: sanitizedDetails,
    };
    storedDebugEventsCache = [...stored, event].slice(-debugLogLimit);
    if (criticalDebugStages.has(event.stage)) {
        storedCriticalDebugEventsCache = [...readStoredCriticalDebugEvents(), event].slice(-criticalDebugLogLimit);
    }
    scheduleDebugStorageFlush();
    try {
        globalThis.__veridisAiRewriteLog = getMergedAiRewriteDebugEvents();
    } catch {
        // Ignore global exposure failures.
    }
    let summary = '';
    try {
        summary = JSON.stringify(sanitizedDetails);
        if (summary.length > 700) summary = `${summary.slice(0, 700)}...`;
    } catch {
        summary = '';
    }
    const message = `[改写诊断] ${event.stage}${summary ? ` | ${summary}` : ''}`;
    if (level === 'warn') logger.warn(message, event.details);
    else if (level === 'error') logger.error(message, event.details);
    else logger.info(message, event.details);
    return event;
}

export function recordAiRewriteRuntimeDebug(stage, details = {}, level = 'info') {
    return recordAiRewriteDebug(stage, details, level);
}

function formatStageLabel(stage, details) {
    if (stage === 'apply-success') {
        if (details.mode === 'program') return '程序回退写入完成';
        if (details.rejectedCount || details.unchangedCount) return '写入结果含保留原文的目标';
        if (details.mode === 'ai') return 'AI 改写完成';
    }
    return Object.hasOwn(debugStageDisplayLabels, stage) ? debugStageDisplayLabels[stage] : '';
}

function formatDebugDisplayValue(value, field = '') {
    if (value === '') return '—';
    if (typeof value === 'string') {
        const labels = field === 'source' ? debugSourceDisplayLabels : field === 'result' ? debugResultDisplayLabels : null;
        const displayValue = labels && Object.hasOwn(labels, value) ? labels[value] : value;
        return displayValue.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
    }
    if (typeof value === 'object' && value !== null) return JSON.stringify(value);
    return String(value);
}

function formatDebugDisplayFields(details, fields) {
    return fields
        .filter(field => Object.hasOwn(details, field))
        .map(field => `${debugDisplayLabels[field]}=${formatDebugDisplayValue(details[field], field)}`)
        .join(' | ');
}

function formatDebugDisplayEvent(event) {
    const details = event?.details && typeof event.details === 'object' ? event.details : {};
    const stage = String(event?.stage || '');
    const label = formatStageLabel(stage, details);
    const level = event.level ? ` [${debugLevels[event.level]}]` : '';
    const lines = [`[${formatLocalLogTime(event?.time)}]${level} ${label ? `${label} (${stage})` : stage}`];
    const compactFields = compactDebugStageFields[stage];
    if (Array.isArray(compactFields)) {
        const compactLine = formatDebugDisplayFields(details, compactFields);
        if (compactLine) lines.push(`  ${compactLine}`);
        return lines.join('\n');
    }
    const renderedFields = [...firstDebugDisplayFields, 'chatId', ...validationDebugDisplayFields];
    const firstLine = formatDebugDisplayFields(details, firstDebugDisplayFields);
    const chatLine = formatDebugDisplayFields(details, ['chatId']);
    const validationLine = formatDebugDisplayFields(details, validationDebugDisplayFields);
    const remainingLine = Object.keys(details)
        .filter(field => !renderedFields.includes(field))
        .map(field => `${debugDisplayLabels[field] || field}=${formatDebugDisplayValue(details[field], field)}`)
        .join(' | ');
    [firstLine, chatLine, validationLine, remainingLine].filter(Boolean).forEach(line => lines.push(`  ${line}`));
    return lines.join('\n');
}

// Derive groups from existing lifecycle IDs; never change the stored events.
function groupDebugEvents(events) {
    const groups = [];
    const latest = new Map();
    let previous = null;
    let pending = [];
    let manual = null;
    const make = (id, chatId = '') => {
        const group = { id, chatId, events: [], order: 0 };
        groups.push(group);
        return group;
    };
    let other = null;
    let ignored = null;
    const addOther = (items) => {
        if (!items.length) return;
        other ||= make('');
        other.events.push(...items);
    };
    for (const [index, event] of (Array.isArray(events) ? events : []).entries()) {
        const d = event.details || {};
        const id = d.generationId;
        // Incremental saves can flush another task. Never attach them to a nearby generation.
        if (event.stage === 'incremental-save' || event.stage === 'v1-migration-applied-mutation-failed') {
            const save = make('');
            save.save = true;
            save.label = '聊天保存';
            save.events.push(event);
            continue;
        }
        if (event.stage === 'generation-start-ignored') {
            if (event.details?.dryRun === true || event.details?.reason === 'dry-run') {
                ignored ||= make('');
                ignored.label = '试运行已忽略';
                ignored.events.push(event);
            } else addOther([event]);
            continue;
        }
        if (!id) {
            const last = manual?.events.at(-1)?.stage;
            if (event.stage === 'task-built' || event.stage === 'task-ready'
                || (event.stage === 'manual-request' && last !== 'task-ready')
                || (event.stage === 'run-start' && !['task-built', 'task-ready', 'manual-request'].includes(last))) {
                addOther(pending); pending = [];
                manual = make('手动改写', d.chatId || '');
                previous = manual;
            }
            if (manual) {
                manual.events.push(event);
                const next = events[index + 1];
                const fallback = next?.stage === 'apply-start' && !next.details?.generationId;
                if (['run-success', 'task-cancelled', 'run-no-change', 'fallback-applied',
                    'run-unchanged-targets', 'run-stale', 'run-stale-before-apply', 'run-skip'].includes(event.stage)
                    || (!fallback && ['run-cancelled', 'run-error', 'run-apply-failed'].includes(event.stage))
                    || (event.stage === 'apply-success' && d.rejectedCount > 0)) manual = null;
            } else pending.push(event);
            continue;
        }
        manual = null;
        let group = latest.get(id);
        // IDs restart after page reload; a creation boundary must start a new group.
        if (!group || event.stage === 'generation-created' || d.chatId && group.chatId && d.chatId !== group.chatId) {
            group = make(id, d.chatId || '');
            latest.set(id, group);
        }
        if (d.chatId) group.chatId = d.chatId;
        for (const item of pending) {
            const start = item.stage === 'generation-start-observed' && event.stage === 'generation-created';
            const sameChat = !item.details?.chatId || item.details.chatId === group.chatId;
            if (sameChat && (previous === group || start)) group.events.push(item);
            else addOther([item]);
        }
        pending = [];
        group.events.push(event);
        previous = group;
    }
    addOther(pending);
    const positions = new Map((events || []).map((event, index) => [event, index]));
    return groups.filter(group => group.events.length).map(group => {
        group.events.sort((a, b) => positions.get(a) - positions.get(b));
        const first = group.events[0];
        const last = group.events.at(-1);
        return {
            title: `${group.id ? `改写记录 · ${group.id}` : (group.label || '历史记录缺少归属信息')} · ${formatLocalLogTime(first.time)}`,
            id: group.id, label: group.label, save: group.save,
            events: group.events,
            order: positions.get(last),
        };
    }).sort((a, b) => b.order - a.order);
}

export function groupDebugDisplayEvents(events) {
    return groupDebugEvents(events).map(({ title, events, order }) => ({
        title, text: events.map(formatDebugDisplayEvent).join('\n\n'), order,
    }));
}

function formatDebugDisplayEvents(events) {
    return groupDebugDisplayEvents(events)
        .map(group => `━━━━━━━━━━━━━━━━━━━━━━━━\n【${group.title}】\n\n${group.text}`)
        .join('\n\n');
}

export function renderRuntimeLog(output, events = getMergedAiRewriteDebugEvents()) {
    const groups = groupDebugEvents(events);
    const visible = renderLogGroups(output, groups, events, formatStageLabel, formatDebugDisplayEvent);
    const total = document.getElementById('blai-diagnostics-log-count');
    setDiagnosticCount(document, 'blai-diagnostics-log-count', events.length,
        ['blai-diagnostics-copy-log', 'blai-diagnostics-export-log', 'blai-diagnostics-clear-log']);
    if (total && visible !== events.length) total.textContent = visible + ' / ' + events.length;
    const date = document.getElementById('blai-diagnostics-log-date');
    if (date) {
        const stamp = formatLocalLogTime(events.at(-1)?.time);
        const first = formatLocalLogTime(events[0]?.time).slice(0, 10);
        const last = stamp.slice(0, 10);
        const days = first && first !== last ? first + ' 至 ' + last : last;
        date.textContent = stamp ? days + ' · ' + stamp.slice(24) : '';
    }
}

function refreshMountedDebugDisplay(events) {
    try {
        const element = document?.getElementById?.('blai-ai-debug-log');
        const workspace = element?.closest?.('#blai-diagnostics-workspace');
        if (workspace?.getAttribute?.('aria-hidden') === 'false') {
            renderRuntimeLog(element, events);
        }
    } catch {
        // Ignore absent or unavailable DOM; runtime/storage logging still works.
    }
}

export function getAiRewriteDebugDisplayText() {
    return formatDebugDisplayEvents(getMergedAiRewriteDebugEvents());
}

export function getAiRewriteDebugLogText() {
    return JSON.stringify(getShareableRuntimeEvents(), null, 2);
}

export function getAiRewriteRuntimeLog() {
    return getMergedAiRewriteDebugEvents();
}

export function clearAiRewriteDebugLog() {
    debugStorageRevision += 1;
    debugStorageFlushScheduled = false;
    debugStorageFlushing = false;
    let cleared = true;
    for (const key of [debugLogStorageKey, criticalDebugLogStorageKey]) {
        try {
            localStorage.removeItem(key);
        } catch {
            cleared = false;
        }
    }
    // Keep stale storage out of the current page if either removal was denied.
    storedDebugEventsCache = cleared ? null : [];
    storedCriticalDebugEventsCache = cleared ? null : [];
    try {
        globalThis.__veridisAiRewriteLog = [];
    } catch {
        // Ignore unavailable global exposure.
    }
    refreshMountedDebugDisplay([]);
    try {
        document?.documentElement?.removeAttribute?.(debugLogDomAttribute);
    } catch {
        // Ignore DOM exposure failures.
    }
    return cleared;
}
