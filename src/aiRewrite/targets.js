import { inspectProgramRules } from '../rules/inspection.js';
import { getAppContext } from '../host/appContext.js';
import { streamingRuntimeState } from '../host/streamingState.js';
import { getCurrentChatIdentity } from '../host/context.js';
import { generationLifecycle } from '../host/generationLifecycle.js';
import { getMessageDiffBranchKey } from '../chat/messageBranch.js';
import { getLatestAssistantMessageIndices, isAssistantMessage } from '../diff/tracking.js';
import { getMessageDiffMeta, isMessageDiffReverted } from '../diff/messageMeta.js';
import { aiRewriteState } from './state.js';
import { recordAiRewriteDebug } from './debug.js';
import {
    getAiSettings,
    getAiConfigIssue,
    getAiRewriteMessageId,
    getSettings,
    hasEditedAiRewriteTarget,
    snapshotAiRewriteTaskSettings,
    resolveManualProgramTail,
    validateAiRewriteFinalization,
} from './task.js';
import {
    buildRewriteItems,
    countMatchedAiRules,
    getMultiRuleTargets,
    extractCurrentAiRewriteScope,
    collectAiMatches,
    collectAiXmlScopeSegments,
    getAiXmlScopeTag,
} from './matching.js';

// Owns normal-message candidate selection, target binding and live target queries.
// Does not schedule requests or commit changes.

function freezeAiRewriteContentIdentity(payload, snapshotText, aiSettings) {
    const generationId = String(payload?.generationId || '');
    if (!generationId) return null;
    const session = generationLifecycle.getSession(generationId);
    if (!session || session.phase === 'cancelled') return null;
    if (session.contentIdentity) return session.contentIdentity;

    const { chat } = getAppContext();
    const messageId = getAiRewriteMessageId(payload);
    if (messageId < 0 || !Array.isArray(chat)) return null;
    const messageRef = chat[messageId];
    if (!isAssistantMessage(messageRef)
        || session.chatId !== String(payload?.chatId || '')
        || session.chatRef !== chat
        || session.messageId !== messageId
        || session.messageRef !== messageRef) {
        return null;
    }
    const scoped = extractCurrentAiRewriteScope(snapshotText, aiSettings);
    if (!scoped.ok) return null;
    const branchKey = getMessageDiffBranchKey(messageRef);
    const xmlTag = getAiXmlScopeTag(aiSettings).tagName;
    const identity = { branchKey, claimedMessageText: messageRef.mes };
    session.contentIdentity = identity;
    recordAiRewriteDebug('content-snapshot-frozen', {
        generationId,
        chatId: session.chatId,
        messageId: session.messageId,
        scopedLength: scoped.text.length,
        xmlTag,
    });
    return identity;
}

function getLiveAiRewriteTargets() {
    const state = aiRewriteState;
    const targets = [];
    if (state.runningTask?.messageRef) targets.push(state.runningTask);
    const session = generationLifecycle.getActive();
    if (session?.contentIdentity && session.messageRef) {
        targets.push({
            index: session.messageId,
            messageRef: session.messageRef,
            branchKey: session.contentIdentity.branchKey,
        });
    }
    if (state.pendingApply?.task?.messageRef) targets.push(state.pendingApply.task);
    return targets;
}

export function getActiveAiRewriteBranchKeyForMessage(messageRef) {
    const target = getLiveAiRewriteTargets().find(entry => entry.messageRef === messageRef);
    return String(target?.branchKey || '');
}

export function isLiveAiRewriteTargetMessage(messageRef) {
    return getLiveAiRewriteTargets().some(target => target.messageRef === messageRef);
}

export function hasInvalidAiRewriteTarget(chat) {
    if (!Array.isArray(chat)) return false;
    return getLiveAiRewriteTargets().some(target => chat[Number(target.index)] !== target.messageRef);
}

export function validateAiRewriteMessageTarget(payload, editBranch) {
    const validation = validateAiRewriteFinalization(payload);
    if (!validation.ok) return validation;
    const { session, message } = validation;
    // The request may already have finished or gone stale before the host receipt.
    if (session.requestState === 'stale') return { ok: false, reason: 'stale-request-target' };
    if (hasEditedAiRewriteTarget(session.messageId, message, session.contentIdentity?.claimedMessageText, editBranch)) {
        return { ok: false, reason: 'message-text-changed' };
    }
    recordAiRewriteDebug('message-target-confirmed', {
        generationId: session.generationId,
        chatId: session.chatId,
        messageId: session.messageId,
        messageLength: String(message.mes || '').length,
    });
    return {
        ok: true,
        changed: false,
        reason: '',
    };
}

function buildAiRewriteCandidate(payload, options = {}) {
    const settings = getSettings();
    const aiSettings = getAiSettings();
    const { chat } = getAppContext();
    const index = getAiRewriteMessageId(payload);
    if (index < 0) return { task: null, reason: '消息参数无效：invalid-message-id' };
    if (!Array.isArray(chat) || index >= chat.length) {
        return { task: null, reason: '未找到可改写的助手消息' };
    }

    const msg = chat[index];
    if (!isAssistantMessage(msg)) return { task: null, reason: '目标消息不是助手消息' };
    if (isMessageDiffReverted(msg)) return { task: null, reason: '目标消息已撤回改写' };
    const isAutomatic = payload?.automatic === true;
    if (isAutomatic) {
        if (aiSettings.autoTriggerEnabled !== true) return { task: null, reason: '自动 AI 改写未启用' };
        const validation = generationLifecycle.validate(payload.generationId, {
            chatId: getCurrentChatIdentity(),
            chat,
        });
        if (!validation.ok) return { task: null, reason: `生成事务已失效：${validation.reason}` };
        if (validation.session.messageId !== index || validation.session.messageRef !== msg) {
            return { task: null, reason: '生成事务目标消息不一致' };
        }
        if (String(payload.chatId || '') !== validation.session.chatId) {
            return { task: null, reason: '生成事务聊天身份不一致' };
        }
        if (hasEditedAiRewriteTarget(index, msg, validation.session.contentIdentity?.claimedMessageText)) {
            return { task: null, reason: '目标消息已编辑' };
        }
    } else if (options.manual !== true) {
        return { task: null, reason: '自动 AI 改写缺少生成事务身份' };
    }

    const currentText = typeof msg.mes === 'string' ? msg.mes : '';
    const branchKey = getMessageDiffBranchKey(msg);
    const previous = getMessageDiffMeta(msg, branchKey);
    const rebaseFromCurrentText = !isAutomatic && previous !== null
        && resolveManualProgramTail(currentText, previous) === null;
    const frozenSnapshot = isAutomatic && payload && typeof payload === 'object' && typeof payload.snapshotText === 'string'
        ? payload.snapshotText
        : '';
    const sourceText = isAutomatic
        ? (frozenSnapshot || currentText)
        : (rebaseFromCurrentText ? currentText : (previous?.originalMes ?? currentText));
    if (!sourceText.trim()) {
        if (!options.inspectOnly) recordAiRewriteDebug('task-source-empty', {
            index,
            branchKey,
            manual: !isAutomatic,
            messageTextType: typeof msg.mes,
            currentTextLength: currentText.length,
            currentHasText: currentText.trim().length > 0,
            retainedOriginalLength: previous?.originalMes.length ?? null,
            retainedProgramLength: previous?.programMes.length ?? null,
            rebaseFromCurrentText,
        }, 'warn');
        return { task: null, reason: '目标消息为空' };
    }

    if (options.inspectOnly && options.report) {
        if (sourceText.trim() === '...') return { task: null, reason: '最近回复仍在生成' };
        options.report.retained = Boolean(previous && !rebaseFromCurrentText);
        options.report.program = inspectProgramRules(sourceText, settings);
    }
    const taskSettings = snapshotAiRewriteTaskSettings(settings, aiSettings);
    const { wholeMessage, tagName } = getAiXmlScopeTag(taskSettings.aiSettings);
    const segments = collectAiXmlScopeSegments(sourceText, taskSettings.aiSettings);
    if (segments.length === 0) {
        return { task: null, reason: `未找到完整 <${tagName}>...</${tagName}>`, missingScope: true };
    }

    const matches = collectAiMatches(sourceText, settings, taskSettings.aiSettings);
    if (matches.length === 0) {
        return { task: null, reason: wholeMessage ? '整条消息内未命中 AI 改写规则' : `<${tagName}> 内未命中 AI 改写规则` };
    }
    const originalItems = buildRewriteItems(
        sourceText,
        matches,
        taskSettings.settings,
        taskSettings.aiSettings,
        { includeProgramFallback: !isAutomatic && !options.inspectOnly },
    );
    if (originalItems.length === 0) {
        return { task: null, reason: '命中内容没有可改写句子' };
    }

    const contentIdentity = isAutomatic
        ? freezeAiRewriteContentIdentity(payload, sourceText, taskSettings.aiSettings)
        : null;
    if (isAutomatic && !contentIdentity) {
        return { task: null, reason: '无法冻结自动 AI 改写 content identity' };
    }
    if (options.logTask === true) {
        recordAiRewriteDebug('task-ready', {
            index,
            branchKey,
            scopeMode: wholeMessage ? 'whole-message' : 'xml',
            xmlTag: tagName,
            segmentCount: segments.length,
            rawAiMatchCount: matches.length,
            matchedAiRuleCount: countMatchedAiRules(matches),
            sentenceTargetCount: originalItems.length,
            itemLengths: originalItems.map((item) => item.text.length),
            isStreaming: streamingRuntimeState.isStreamingGeneration === true,
            source: rebaseFromCurrentText ? 'edited-current' : (!isAutomatic && previous ? 'retained-original' : 'host-original'),
            rawSourceLength: currentText.length,
            sourceLength: sourceText.length,
            generationId: isAutomatic ? String(payload.generationId || '') : '',
            chatId: isAutomatic ? String(payload.chatId || '') : '',
        });
    }
    return {
        task: {
            settings: taskSettings.settings,
            aiSettings: taskSettings.aiSettings,
            programProcessors: taskSettings.programProcessors,
            index,
            messageRef: msg,
            branchKey,
            originalText: sourceText,
            snapshotText: sourceText,
            items: originalItems,
            rawAiMatchCount: matches.length,
            matchedAiRuleCount: countMatchedAiRules(matches),
            claimedMessageText: currentText,
            claimedMeta: previous,
            rebaseFromCurrentText,
            automatic: isAutomatic,
            generationId: isAutomatic ? String(payload.generationId || '') : '',
            chatId: isAutomatic ? String(payload.chatId || '') : '',
            scheduleSource: isAutomatic ? String(payload.source || '') : 'manual',
        },
        reason: '',
    };
}

// Inspect the same source and scope as a manual rewrite. Never expose a runnable
// task, source text, credentials or fallback choices to the rules panel.
export function inspectLatestAiRuleHits() {
    const [index] = getLatestAssistantMessageIndices(getAppContext().chat, 1);
    if (index === undefined) return { reason: '当前聊天暂无助手回复' };
    const report = {};
    const { task, reason, missingScope } = buildAiRewriteCandidate(index, { manual: true, inspectOnly: true, report });
    if (!task) return { ...report, reason, missingScope };
    const matches = task.items.flatMap(item => item.matches);
    return {
        ...report,
        aiHits: [...new Map(matches.map(({ ruleIndex, subRuleIndex }) => [
            ruleIndex + ':' + subRuleIndex, { group: ruleIndex, index: subRuleIndex },
        ])).values()],
        issue: getAiConfigIssue(task.aiSettings)?.code,
        ruleCount: countMatchedAiRules(matches),
        blankCount: countMatchedAiRules(matches.filter(match => !match.aiPromptTemplate.trim())),
        targetCount: task.items.length,
        multiple: getMultiRuleTargets(task.items),
    };
}

export function buildAiRewriteTaskCheck(payload, options = {}) {
    const candidate = buildAiRewriteCandidate(payload, options);
    if (!candidate.task) return candidate;

    const configIssue = getAiConfigIssue(candidate.task.aiSettings);
    if (configIssue) {
        return {
            task: null,
            reason: configIssue.reason,
            fallbackTask: candidate.task,
            fallbackCode: configIssue.code,
        };
    }

    return candidate;
}
