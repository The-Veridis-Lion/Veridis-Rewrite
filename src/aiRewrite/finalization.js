import { getAppContext } from '../host/appContext.js';
import { generationLifecycle } from '../host/generationLifecycle.js';
import { performIncrementalCleanse } from '../chat/cleanse.js';
import { getMessageDiffBranchKey } from '../chat/messageBranch.js';
import { isAssistantMessage } from '../diff/tracking.js';
import { isMessageDiffReverted } from '../diff/messageMeta.js';
import { logger } from '../log.js';
import { aiRewriteState } from './state.js';
import { recordAiRewriteDebug } from './debug.js';
import {
    getAiRewriteMessageKey,
    getAiRewriteMessageId,
    getTaskFreshnessIssue,
    isSameAiRewriteTask,
    isTaskStillFresh,
    validateAiRewriteFinalization,
    validateAutomaticAiRewriteContent,
} from './task.js';
import { buildAiRewriteTaskCheck } from './targets.js';
import { applyAcceptedRewrites, applyProgramFallbackRewrites } from './apply.js';
import { clearAiRewriteStatusToast, notifyAiRewriteStatus } from './status.js';

// Owns final-source sequencing, deferred responses and Program fallback.
// The scheduler claims new work and apply.js owns the actual message commit.

const finalCleanseByMessageKey = new Map();

export function clearPendingAiRewrite(task = null) {
    if (!task || isSameAiRewriteTask(aiRewriteState.pendingApply?.task, task)) aiRewriteState.pendingApply = null;
}

export function resetAiRewriteFinalization() {
    clearPendingAiRewrite();
    aiRewriteState.finalCleanseSequence = 0;
    finalCleanseByMessageKey.clear();
}

function isLatestTrackableMessageIndex(index) {
    const { chat } = getAppContext();
    if (!Array.isArray(chat) || !Number.isInteger(index) || index < 0) return false;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!isAssistantMessage(chat[i])) continue;
        return i === index;
    }
    return false;
}

function getTaskMessageKey(task) {
    return getAiRewriteMessageKey(task.index, task.branchKey);
}

function hasFinalCleanseAfterTaskStart(task) {
    if (task.waitForFinalCleanse !== true) return true;
    const readySequence = Number(finalCleanseByMessageKey.get(getTaskMessageKey(task))) || 0;
    return readySequence > (Number(task.finalCleanseSequence) || 0);
}

export function applyAiProgramFallback(taskLike, reason = '') {
    const { chat } = getAppContext();
    const index = Number(taskLike?.index);
    if (!Array.isArray(chat) || !Number.isInteger(index) || index < 0 || index >= chat.length) {
        return { applied: false, reason: 'invalid-index' };
    }
    if (!isLatestTrackableMessageIndex(index)) {
        recordAiRewriteDebug('fallback-skip', {
            reason: 'not-latest-trackable-message',
            index,
        }, 'warn');
        return { applied: false, reason: 'not-latest-trackable-message' };
    }

    const msg = chat[index];
    if (!isAssistantMessage(msg)) return { applied: false, reason: 'not-assistant-message' };
    if (isMessageDiffReverted(msg)) return { applied: false, reason: 'message-reverted' };
    if (taskLike?.messageRef && msg !== taskLike.messageRef) return { applied: false, reason: 'message-ref-changed' };
    if (taskLike?.automatic === true) {
        const validation = validateAutomaticAiRewriteContent(taskLike, { source: 'program-fallback' });
        if (!validation.ok || validation.session.messageId !== index) {
            return { applied: false, reason: validation.reason || 'generation-message-mismatch' };
        }
        clearAiRewriteStatusToast('program-fallback', taskLike.generationId);
    }
    const applyResult = applyProgramFallbackRewrites({ ...taskLike, messageRef: msg });
    // A late response has no host listener left to reclaim the final. Discard
    // obsolete AI ranges and run only normal Program rules on the live source.
    if (taskLike.automatic === true && applyResult.reason === 'item-locate-failed') {
        const session = generationLifecycle.getSession(taskLike.generationId);
        if (session?.finalCleanseDeferredToAi) {
            session.finalCleanseDeferredToAi = false;
            generationLifecycle.clearStreamingProgram(taskLike.generationId);
            if (performIncrementalCleanse(index)?.dataChanged) return { applied: true, reason: '' };
        }
    }
    if (applyResult.committed !== true) return { applied: false, reason: applyResult.reason };

    recordAiRewriteDebug('program-commit', {
        generationId: taskLike.generationId || '',
        source: 'ai-fallback',
        messageId: index,
        beforeLength: String(taskLike.snapshotText || '').length,
        afterLength: String(msg.mes || '').length,
    });

    recordAiRewriteDebug('fallback-applied', {
        generationId: taskLike.generationId || '',
        index,
        branchKey: getMessageDiffBranchKey(msg),
        trigger: String(reason || ''),
        sentenceTargetCount: taskLike.items?.length || 0,
        matchedAiRuleCount: taskLike.matchedAiRuleCount || 0,
        rawAiMatchCount: taskLike.rawAiMatchCount || 0,
        beforeLength: String(taskLike.snapshotText || '').length,
        afterLength: String(msg.mes || '').length,
    }, 'warn');

    return {
        applied: true,
        reason: '',
        sentenceTargetCount: taskLike.items?.length || 0,
        matchedAiRuleCount: taskLike.matchedAiRuleCount || 0,
        rawAiMatchCount: taskLike.rawAiMatchCount || 0,
    };
}

function formatAiRewriteCompletionMessage(task, message) {
    const elapsedSeconds = Math.max(0, Date.now() - task.startedAtMs) / 1000;
    return `${message} · 用时 ${elapsedSeconds.toFixed(1)} 秒`;
}

function finishAiRewriteApply(task, accepted) {
    clearPendingAiRewrite(task);

    if (!isTaskStillFresh(task)) {
        const freshnessIssue = getTaskFreshnessIssue(task) || 'stale';
        recordAiRewriteDebug('run-stale-before-apply', {
            generationId: task.generationId || '',
            reason: freshnessIssue,
        }, 'warn');
        notifyAiRewriteStatus('error', 'AI 改写失败', '消息状态已变化，未写回', { timeOut: 8000, extendedTimeOut: 16000 });
        if (task.automatic === true) generationLifecycle.clearStreamingProgram(task.generationId);
        return { status: 'stale' };
    }

    const applyResult = applyAcceptedRewrites(task, accepted);
    const appliedCount = applyResult.appliedCount || 0;
    if (applyResult.rejectedCount > 0) {
        notifyAiRewriteStatus('warning', '部分目标未完成清理', `已应用 ${appliedCount} 项；${applyResult.rejectedCount} 项仍有回抄风险，保留原文。`, { timeOut: 8000 });
        return { status: 'partial', applyResult };
    }
    if (applyResult.unchangedCount > 0) {
        recordAiRewriteDebug('run-unchanged-targets', {
            generationId: task.generationId || '',
            unchangedCount: applyResult.unchangedCount,
        }, 'warn');
        notifyAiRewriteStatus('warning', '部分目标未产生修改',
            `有 ${applyResult.unchangedCount} 项保持原文；请检查是否属于规则例外，不能据此确认清理完成。`, { timeOut: 8000 });
        return { status: 'unchanged-targets', applyResult };
    }
    if (appliedCount > 0) {
        recordAiRewriteDebug('run-success', {
            generationId: task.generationId || '',
            appliedCount,
        });
        notifyAiRewriteStatus('success', 'AI 改写成功', formatAiRewriteCompletionMessage(task, `已应用 ${appliedCount} 个句子改写`), { timeOut: 5000 });
        return { status: 'applied', applyResult };
    }
    if (applyResult.reason !== 'no-text-change') {
        recordAiRewriteDebug('run-apply-failed', {
            generationId: task.generationId || '',
            reason: applyResult.reason,
        }, 'warn');
        const fallbackResult = applyAiProgramFallback(task, applyResult.reason || 'apply-failed');
        if (fallbackResult.applied) return { status: 'fallback-applied', applyResult, fallbackResult };
        if (task.automatic === true) generationLifecycle.clearStreamingProgram(task.generationId);
        notifyAiRewriteStatus('error', 'AI 改写未写入', `改写结果未覆盖聊天数据：${applyResult.reason || fallbackResult.reason || 'apply-failed'}`, {
            timeOut: 8000,
            extendedTimeOut: 16000,
        });
        return { status: 'apply-failed', applyResult, fallbackResult };
    }

    recordAiRewriteDebug('run-no-change', {
        generationId: task.generationId || '',
        acceptedCount: accepted.size,
        reason: 'no-text-change',
    });
    notifyAiRewriteStatus('success', 'AI 改写成功', formatAiRewriteCompletionMessage(task, '没有新的文本变更需要写入'), { timeOut: 5000 });
    return { status: 'no-change', applyResult };
}

function deferAiRewriteApplyUntilFinalCleanse(task, accepted) {
    const rewriteState = aiRewriteState;
    rewriteState.pendingApply = {
        mode: 'accepted',
        task,
        accepted: new Map(accepted),
    };
    recordAiRewriteDebug('apply-deferred', {
        generationId: task.generationId || '',
        index: task.index,
        finalCleanseSequence: task.finalCleanseSequence,
        pendingApplyCount: 1,
    });
    recordAiRewriteDebug('response-deferred', {
        generationId: task.generationId || '',
        chatId: task.chatId || '',
        messageId: task.index,
        finalCleanseSequence: task.finalCleanseSequence,
    });
    return { status: 'deferred' };
}

function deferAiRewriteFallbackUntilFinalCleanse(task, reason) {
    aiRewriteState.pendingApply = {
        mode: 'fallback',
        task,
        reason: String(reason || ''),
    };
    recordAiRewriteDebug('apply-deferred', {
        generationId: task.generationId || '',
        index: task.index,
        finalCleanseSequence: task.finalCleanseSequence,
        mode: 'fallback',
    });
    return { status: 'deferred-fallback' };
}

function finishOrDeferAiRewriteApply(task, accepted) {
    if (!hasFinalCleanseAfterTaskStart(task)) {
        return deferAiRewriteApplyUntilFinalCleanse(task, accepted);
    }
    return finishAiRewriteApply(task, accepted);
}

function getPendingApplyCountForMessageKey(messageKey) {
    return aiRewriteState.pendingApply
        && getTaskMessageKey(aiRewriteState.pendingApply.task) === messageKey
        ? 1
        : 0;
}

function flushPendingAiRewriteApplyForMessageKey(messageKey) {
    const rewriteState = aiRewriteState;
    const entry = rewriteState.pendingApply;
    if (!entry || getTaskMessageKey(entry.task) !== messageKey) return 0;
    rewriteState.pendingApply = null;
    const freshnessIssue = getTaskFreshnessIssue(entry.task);
    if (freshnessIssue) {
        recordAiRewriteDebug('apply-flush-skip', {
            generationId: entry.task.generationId || '',
            index: entry.task.index,
            reason: freshnessIssue,
        }, 'warn');
        return 0;
    }
    recordAiRewriteDebug('apply-flush', {
        generationId: entry.task.generationId || '',
        index: entry.task.index,
        finalCleanseSequence: rewriteState.finalCleanseSequence,
    });
    const result = entry.mode === 'fallback'
        ? applyAiProgramFallback(entry.task, entry.reason)
        : finishAiRewriteApply(entry.task, entry.accepted);
    return entry.mode === 'fallback'
        ? Number(result?.applied === true)
        : Number(result.applyResult?.committed === true || result.fallbackResult?.applied === true);
}

export function resolveAiRewriteFinalCleanse(payload, schedule) {
    const { chat } = getAppContext();
    const index = getAiRewriteMessageId(payload);
    if (index < 0) {
        recordAiRewriteDebug('payload-rejected', { source: 'final', reason: 'invalid-message-id' }, 'warn');
        return false;
    }
    if (!Array.isArray(chat) || index < 0 || !isAssistantMessage(chat[index])) return false;
    const validation = validateAiRewriteFinalization(payload);
    if (!validation.ok || validation.session.messageId !== index) {
        recordAiRewriteDebug('run-skip', {
            generationId: String(payload?.generationId || ''),
            index,
            reason: validation.reason || 'generation-message-mismatch',
        }, 'warn');
        return false;
    }

    const msg = chat[index];
    const branchKey = getMessageDiffBranchKey(msg);
    const messageKey = getAiRewriteMessageKey(index, branchKey);
    const rewriteState = aiRewriteState;
    rewriteState.finalCleanseSequence = (Number(rewriteState.finalCleanseSequence) || 0) + 1;
    finalCleanseByMessageKey.set(messageKey, rewriteState.finalCleanseSequence);

    const pendingApplyCount = getPendingApplyCountForMessageKey(messageKey);
    recordAiRewriteDebug('final-cleanse-ready', {
        index,
        branchKey,
        sequence: rewriteState.finalCleanseSequence,
        pendingApplyCount,
        generationId: validation.session.generationId,
        chatId: validation.session.chatId,
    });
    if (pendingApplyCount) return flushPendingAiRewriteApplyForMessageKey(messageKey) > 0;

    if (validation.session.requestState !== 'idle') {
        if (['scheduled', 'running', 'succeeded'].includes(validation.session.requestState)) {
            validation.session.finalCleanseDeferredToAi = true;
            recordAiRewriteDebug('final-cleanse-skip-request', {
                index,
                branchKey,
                reason: 'generation-request-already-owned',
                requestState: validation.session.requestState,
            });
            return true;
        }
        return false;
    }

    const taskCheck = buildAiRewriteTaskCheck(payload);
    if (taskCheck.fallbackTask) {
        const fallbackResult = applyAiProgramFallback(taskCheck.fallbackTask, taskCheck.fallbackCode || 'not-sent');
        if (!fallbackResult.applied) {
            clearAiRewriteStatusToast();
        }
        return fallbackResult.applied === true;
    }
    const readyTask = taskCheck.task;
    if (!readyTask) {
        recordAiRewriteDebug('final-cleanse-no-ai-task', {
            index,
            branchKey,
            reason: taskCheck.reason || 'not-ready',
        });
        return false;
    }
    const scheduled = schedule(payload, { delayMs: 0, preparedTask: readyTask });
    if (scheduled) validation.session.finalCleanseDeferredToAi = true;
    return scheduled;
}

export function finishAiRewriteRequest(task, result) {
    if (result?.cancelled) {
        if (task.automatic === true) generationLifecycle.markRequestFailed(task.generationId, 'request-cancelled');
        recordAiRewriteDebug('run-cancelled', {
            generationId: task.generationId || '',
            reason: result.cancelReason || 'request-cancelled',
        }, 'warn');
        const session = generationLifecycle.getSession(task.generationId);
        if (task.automatic === true
            && session?.phase === 'finalizing'
            && session.finalCleanseDeferredToAi === true) {
            const fallbackResult = applyAiProgramFallback(task, result.cancelReason || 'request-cancelled');
            session.finalCleanseDeferredToAi = false;
            if (fallbackResult.applied) {
                notifyAiRewriteStatus('warning', 'AI 改写已取消', '已通过程序回退完成终稿改写。', { timeOut: 6000 });
            } else {
                recordAiRewriteDebug('fallback-skip', {
                    generationId: task.generationId || '',
                    index: task.index,
                    reason: fallbackResult.reason || 'fallback-not-applied',
                }, 'warn');
            }
        }
        return;
    }
    if (result?.stale) {
        const freshnessIssue = getTaskFreshnessIssue(task) || 'stale';
        if (task.automatic === true) generationLifecycle.markRequestFailed(task.generationId, freshnessIssue);
        recordAiRewriteDebug('run-stale', { generationId: task.generationId || '', reason: freshnessIssue }, 'warn');
        notifyAiRewriteStatus('error', 'AI 改写失败', '消息已变化，未写回', { timeOut: 8000, extendedTimeOut: 16000 });
        return;
    }

    if (task.automatic === true) generationLifecycle.markRequestSucceeded(task.generationId);
    return finishOrDeferAiRewriteApply(task, result.accepted);
}

export function failAiRewriteRequest(task, err) {
    if (task.automatic === true) generationLifecycle.markRequestFailed(task.generationId, err?.message || 'request-failed');
    logger.warn('AI 改写失败', err);
    recordAiRewriteDebug('run-error', { generationId: task.generationId || '', reason: err?.message || '请求未完成' }, 'warn');
    if (isTaskStillFresh(task)) {
        if (!hasFinalCleanseAfterTaskStart(task)) {
            deferAiRewriteFallbackUntilFinalCleanse(task, 'ai-failed');
            return;
        }
        const fallbackResult = applyAiProgramFallback(task, 'ai-failed');
        if (fallbackResult.applied) return { status: 'fallback-applied', fallbackResult };
    }
    notifyAiRewriteStatus('error', 'AI 改写失败', err?.message || '请求未完成', { timeOut: 8000, extendedTimeOut: 16000 });
}
