import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { getCurrentChatIdentity } from '../host/context.js';
import { generationLifecycle } from '../host/generationLifecycle.js';
import { getMessageDiffBranchKey, getMessageIndexFromEvent } from '../chat/messageBranch.js';
import { isMessageDiffReverted } from '../diff/messageMeta.js';
import { normalizeScopeTagMode } from '../scope/model.js';
import { isAssistantMessage } from '../diff/tracking.js';
import { compileProcessors } from '../rules/engine.js';
import { getZhVariantCompatOptions, isZhDictionaryReady } from '../zh/dictionary.js';
import { recordAiRewriteDebug } from './debug.js';
import { buildAdditionalApiParams } from './additionalParameters.js';
import { providerFields, providerIssue } from './providers.js';
import { getAiRewriteTransport, getTavernHelperGenerationApi } from './generation.js';

// 负责设置读取/快照、配置与消息 id 校验、任务身份、
// 自动生成/终结校验，以及任务新鲜度判定。

export function getSettings() {
    const { extension_settings } = getAppContext();
    return extension_settings?.[extensionName] || {};
}

export function getAiSettings() {
    return getSettings().aiRewrite || {};
}

/** 当前预设是否配置了至少一条启用的 AI 模式子规则。 */
export function hasConfiguredAiRewriteRules(settings = getSettings()) {
    const rules = Array.isArray(settings?.rules) ? settings.rules : [];
    return rules.some((rule) => Array.isArray(rule?.subRules)
        && rule.subRules.some((sub) => sub && sub.enabled !== false && sub.rewriteMode === 'ai'));
}

// A compatible live suffix belongs to the host, rather than to the retained AI source.
export function resolveManualProgramTail(currentText, previous) {
    if (!previous) return { tail: '', trimProgramEnd: false };
    // Empty history cannot prove that a populated current body is only a host suffix.
    if (currentText.trim() && (!previous.originalMes.trim() || !previous.programMes.trim())) return null;
    const trimmedProgram = previous.programMes.trimEnd();
    const trimProgramEnd = currentText !== previous.programMes
        && currentText.startsWith(trimmedProgram + '\n\n');
    const prefix = trimProgramEnd ? trimmedProgram : previous.programMes;
    if (!currentText.startsWith(prefix)) return null;
    return { tail: currentText.slice(prefix.length), trimProgramEnd };
}

export function snapshotAiRewriteTaskSettings(settings, aiSettings) {
    const frozenSettings = {
        scopeTagMode: normalizeScopeTagMode(settings?.scopeTagMode),
        scopeTags: Array.isArray(settings?.scopeTags)
            ? settings.scopeTags.map((scopeTag) => ({ ...scopeTag }))
            : [],
        scopeTagBuiltinDismissed: Array.isArray(settings?.scopeTagBuiltinDismissed)
            ? [...settings.scopeTagBuiltinDismissed]
            : [],
        // 分组开关独立影响净化：快照必须带上分组启用状态，否则 AI 异步改写会漏判。
        scopeTagGroups: Array.isArray(settings?.scopeTagGroups)
            ? settings.scopeTagGroups.map((group) => ({ ...group }))
            : [],
    };
    const programProcessors = compileProcessors(settings?.rules || [], {
        useZhVariantCompat: settings?.zhVariantCompatEnabled === true && isZhDictionaryReady(settings),
        zhVariantOptions: getZhVariantCompatOptions(settings),
    }).dataProcessors;
    return {
        settings: frozenSettings,
        programProcessors,
        aiSettings: {
            ...providerFields(aiSettings),
            xmlScopeTag: String(aiSettings?.xmlScopeTag || '').trim(),
            enabled: aiSettings?.enabled,
            baseUrl: aiSettings?.baseUrl,
            apiKey: aiSettings?.apiKey,
            model: aiSettings?.model,
            additionalParameters: String(aiSettings?.additionalParameters ?? aiSettings?.customIncludeBody ?? ''),
            excludedParameters: String(aiSettings?.excludedParameters ?? aiSettings?.customExcludeBody ?? ''),
            customIncludeHeaders: String(aiSettings?.customIncludeHeaders || ''),
            streamingEnabled: aiSettings?.streamingEnabled === true,
            temperature: aiSettings?.temperature,
            topP: aiSettings?.topP,
            topK: aiSettings?.topK,
            frequencyPenalty: aiSettings?.frequencyPenalty,
            presencePenalty: aiSettings?.presencePenalty,
            repetitionPenalty: aiSettings?.repetitionPenalty,
            maxTokens: aiSettings?.maxTokens,
            timeoutMs: aiSettings?.timeoutMs,
            maxRetries: aiSettings?.maxRetries,
            maxItemsPerRequest: aiSettings?.maxItemsPerRequest,
            maxContextChars: aiSettings?.maxContextChars,
            protectXmlComments: aiSettings?.protectXmlComments,
            promptTemplate: aiSettings?.promptTemplate,
        },
    };
}

export function validateAutomaticAiRewriteContent(taskLike, options = {}) {
    const generationId = String(taskLike?.generationId || '');
    const { chat } = getAppContext();
    const lifecycleValidation = generationLifecycle.validate(generationId, {
        chatId: getCurrentChatIdentity(),
        chat,
    });
    if (!lifecycleValidation.ok) return lifecycleValidation;

    const identity = lifecycleValidation.session.contentIdentity;
    if (!identity) return { ok: false, reason: 'content-identity-missing' };
    if (taskLike?.index !== undefined && Number(taskLike.index) !== lifecycleValidation.session.messageId) {
        return { ok: false, reason: 'generation-message-mismatch' };
    }
    if (String(taskLike?.chatId || lifecycleValidation.session.chatId) !== lifecycleValidation.session.chatId) {
        return { ok: false, reason: 'chat-changed' };
    }
    if (getMessageDiffBranchKey(lifecycleValidation.message) !== identity.branchKey) {
        return { ok: false, reason: 'branch-changed' };
    }
    recordAiRewriteDebug('pre-run-validation', {
        generationId,
        chatId: lifecycleValidation.session.chatId,
        messageId: lifecycleValidation.session.messageId,
        requestState: lifecycleValidation.session.requestState,
        validationMode: 'target-identity',
        validationReason: '',
        source: String(options.source || taskLike?.scheduleSource || ''),
    });
    return {
        ok: true,
        reason: '',
        session: lifecycleValidation.session,
        message: lifecycleValidation.message,
        contentIdentity: identity,
    };
}

export function getTaskFreshnessIssue(task) {
    const { chat } = getAppContext();
    const msg = Array.isArray(chat) ? chat[task.index] : null;
    if (task.automatic === true) {
        const validation = validateAutomaticAiRewriteContent(task, { source: 'task-freshness' });
        if (!validation.ok) return `generation-${validation.reason}`;
        if (validation.session.messageId !== task.index) return 'generation-message-changed';
    }
    if (msg !== task.messageRef) return 'message-ref-changed';
    if (!isAssistantMessage(msg)) return 'not-assistant-message';
    // 撤回态本就是「重新净化」的起点：显式 recleanse 任务必须放行 reverted，
    // 否则请求前/后的新鲜度检查会把任务判为过期，报「消息已变化，未写回」。
    // 普通任务仍禁止在撤回态写回，保留保护语义。
    if (isMessageDiffReverted(msg) && task.recleanse !== true) return 'message-reverted';
    if (getMessageDiffBranchKey(msg) !== task.branchKey) return 'branch-changed';
    if (task.automatic !== true && typeof task.claimedReverted === 'boolean'
        && isMessageDiffReverted(msg) !== task.claimedReverted) return 'message-revert-state-changed';
    if (typeof msg.mes !== 'string') return 'message-text-missing';
    if (task.automatic !== true
        && typeof task.claimedMessageText === 'string'
        && msg.mes !== task.claimedMessageText) {
        return 'message-text-changed';
    }
    return '';
}

export function isTaskStillFresh(task) {
    return !getTaskFreshnessIssue(task);
}

export function getAiRewriteMessageId(payload) {
    const index = getMessageIndexFromEvent(payload);
    return index >= 0 ? index : -1;
}

export function getAiConfigIssue(aiSettings) {
    if (aiSettings?.enabled !== true) {
        return {
            code: 'disabled',
            reason: 'AI 改写未启用',
        };
    }

    const missingConfig = [];
    if (!String(aiSettings.baseUrl || '').trim()) missingConfig.push('Base URL');
    if (!String(aiSettings.apiKey || '')) missingConfig.push('API Key');
    if (!String(aiSettings.model || '').trim()) missingConfig.push('模型');
    if (missingConfig.length > 0) {
        return {
            code: 'incomplete-config',
            reason: `AI API配置不完整：缺少 ${missingConfig.join('、')}`,
        };
    }

    const issue = providerIssue(aiSettings);
    if (issue) return { code: 'invalid-request-options', reason: issue };
    try { buildAdditionalApiParams(aiSettings); }
    catch (error) { return { code: 'invalid-request-options', reason: error.message }; }
    if (getAiRewriteTransport(aiSettings) === 'tavern-helper-custom-api' && !getTavernHelperGenerationApi()) {
        return {
            code: 'tavern-helper-unavailable',
            reason: 'TavernHelper.generateRaw 不可用',
        };
    }

    return null;
}

export function isSameAiRewriteTask(left, right) {
    if (!left || !right) return false;
    if (left.automatic === true || right.automatic === true) {
        return left.automatic === true
            && right.automatic === true
            && String(left.generationId || '') !== ''
            && String(left.generationId || '') === String(right.generationId || '');
    }
    return left.messageRef === right.messageRef
        && String(left.branchKey || '') === String(right.branchKey || '');
}

export function validateAiRewriteFinalization(payload) {
    const generationId = String(payload?.generationId || '');
    const session = generationLifecycle.getSession(generationId);
    if (!session?.contentIdentity) {
        return generationLifecycle.validate(generationId, {
            chatId: getCurrentChatIdentity(),
            chat: getAppContext().chat,
        });
    }
    return validateAutomaticAiRewriteContent({
        generationId,
        chatId: String(payload?.chatId || ''),
        index: getAiRewriteMessageId(payload),
        scheduleSource: String(payload?.source || 'finalization'),
    }, { source: 'finalization' });
}
