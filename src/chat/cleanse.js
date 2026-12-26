/**
 * 负责当前聊天消息的最终 Program 净化，包括消息/Swipe 改写
 * 与 Diff 元数据协同；宿主 DOM 渲染委托给 display.js。
 */
import { getAppContext, getCurrentChatMetadata } from '../host/appContext.js';
import { logger } from '../log.js';
import { isAssistantMessage } from '../diff/tracking.js';
import { refreshDiffViewer } from '../diff/state.js';
import { ensureMessageDiffButton, injectDiffButtons } from '../diff/view.js';
import { getMessageDomNode } from '../dom/message.js';
import { commitCurrentMessageText, getMessageDiffBranchKey, getMessageIndexFromEvent, syncCurrentSwipeExtra } from './messageBranch.js';
import { getMessageDiffMeta, isMessageDiffReverted, migrateChatDiffMetadata, setMessageDiffProgramMes, writeMessageDiffProgram } from '../diff/messageMeta.js';
import { maintainDiffRetention } from '../diff/retention.js';
import { markHostChatDirtyFromIndex } from '../integrations/tauriTavern.js';
import { applyScopedReplacements, buildProcessors } from '../rules/engine.js';
import { queueIncrementalChatSave } from './persistence.js';
import { markLatestMessageShujukuRewritePending } from '../storage/realtime.js';
import { recordAiRewriteDebug } from '../aiRewrite/debug.js';
import { refreshMessageDisplay } from './display.js';
import { recordRuleHitTrace } from '../diff/ruleHitTrace.js';

export { getMessageIndexFromEvent } from './messageBranch.js';

/**
 * 解析“可追踪非 user 消息”的最新索引。
 * @param {number|object} payload 事件载荷或消息索引。
 * @returns {number} 可追踪消息索引，失败返回 -1。
 */
export function resolveLatestTrackableMessageIndex(payload) {
    const { chat } = getAppContext();
    if (!Array.isArray(chat)) return -1;

    const explicit = getMessageIndexFromEvent(payload);

    if (explicit >= 0 && explicit < chat.length) {
        if (isAssistantMessage(chat[explicit])) return explicit;

        for (let i = explicit + 1; i < chat.length; i++) {
            if (isAssistantMessage(chat[i])) return i;
        }
    }

    for (let i = chat.length - 1; i >= 0; i--) {
        if (isAssistantMessage(chat[i])) return i;
    }

    return -1;
}

export function syncMessageDiffMetadata(msg, sourceMes, cleanedMes) {
    const normalizedCleanedMes = typeof cleanedMes === 'string' ? cleanedMes : '';
    const branchKey = getMessageDiffBranchKey(msg);
    const metadataChanged = writeMessageDiffProgram(msg, branchKey, sourceMes, normalizedCleanedMes);
    return { metadataChanged };
}

/**
 * 清理指定索引消息，记录阶段并刷新已打开的差异视图。
 * @param {number} index 消息索引。
 * @returns {boolean} 是否发生数据变更。
 */
export function cleanseMessageDataAtIndex(index, options = {}) {
    const { chat } = getAppContext();
    if (!Array.isArray(chat) || index < 0 || index >= chat.length) return false;
    const msg = chat[index];
    if (!msg || typeof msg.mes !== 'string') return false;
    if (!isAssistantMessage(msg)) return false;
    if (options.explicitRecleanse !== true && (getMessageDiffMeta(msg) || isMessageDiffReverted(msg))) {
        refreshDiffViewer(index);
        return false;
    }

    const currentMes = typeof msg.mes === 'string' ? msg.mes : '';
    const sourceMes = typeof options.diffSourceMes === 'string' ? options.diffSourceMes : currentMes;

    let changed = false;
    let changedTargets = 0;
    let changedSwipeCount = 0;
    let activeTextChanged = false;

    const streamingFrame = options.explicitRecleanse !== true
        && options.streamingFrame?.originalText === sourceMes
        ? options.streamingFrame
        : null;
    // 最终的流式 Program 已是完成阶段，即使结果没有变化。
    // 正文替换这一次顺便收集命中：弹窗痕迹直接复用，保证显示的替换词就是
    // 这次真正写进正文的词（随机替换只抽一次，不再单独重算一遍）。
    const programHits = [];
    const cleanedText = streamingFrame
        ? streamingFrame.programText
        : applyScopedReplacements(sourceMes, { onRuleHit: (hit) => programHits.push(hit) });

    if (typeof msg.mes === 'string') {
        const currentSwipeIndex = Array.isArray(msg.swipes) ? Number(msg.swipe_id) : -1;
        const currentSwipe = Array.isArray(msg.swipes) && Number.isInteger(currentSwipeIndex) && currentSwipeIndex >= 0
            ? msg.swipes[currentSwipeIndex]
            : null;
        const currentSwipeText = typeof currentSwipe === 'string' ? currentSwipe : currentSwipe?.mes;
        const textCommit = commitCurrentMessageText(msg, cleanedText, getMessageDiffBranchKey(msg));
        if (!textCommit.ok) return false;
        changed = textCommit.changed;
        if (textCommit.changed) {
            changedTargets++;
            activeTextChanged = true;
            if (textCommit.swipeIndex >= 0 && currentSwipeText !== cleanedText) {
                changedTargets++;
                changedSwipeCount++;
            }
        }
    }

    // 显式重新净化同步当前 swipe；display_text 交给宿主正则重写，插件不删第三方显示稿。
    if (options.explicitRecleanse === true) syncCurrentSwipeExtra(msg);

    // 显式重新净化默认只更新 programMes，保留最初的原文基线。
    // 如果当前正文已被手动编辑，就用手改后的当前正文建立本次对比基线，
    // 否则透视弹窗无法展示这次真正发生的文本变化。
    const explicit = options.explicitRecleanse === true;
    const previousMeta = explicit ? getMessageDiffMeta(msg) : null;
    const manualEditBaseline = explicit && previousMeta && currentMes !== previousMeta.originalMes;
    const metadataChanged = manualEditBaseline
        ? writeMessageDiffProgram(msg, getMessageDiffBranchKey(msg), currentMes, msg.mes)
        : explicit
            ? (setMessageDiffProgramMes(msg, msg.mes, getMessageDiffBranchKey(msg), { clearAiStage: options.clearAiStage === true })
                || syncMessageDiffMetadata(msg, sourceMes, msg.mes).metadataChanged)
            : syncMessageDiffMetadata(msg, sourceMes, msg.mes).metadataChanged;
    // 流式帧路径没有本地命中（替换发生在流式模块里），传 null 让痕迹层回退重算。
    const traceChanged = recordRuleHitTrace(msg, sourceMes, streamingFrame ? null : programHits);
    maintainDiffRetention();
    if (metadataChanged || traceChanged) changed = true;
    refreshDiffViewer(index);

    if (changed) markHostChatDirtyFromIndex(index);
    markLatestMessageShujukuRewritePending(index);
    if (changedTargets > 0) {
        const details = {
            source: options.explicitRecleanse === true ? 'manual-recleanse' : 'message-cleanse',
            messageId: index,
            changedTargets,
            changedSwipeCount,
        };
        if (activeTextChanged) {
            details.beforeLength = currentMes.length;
            details.afterLength = typeof msg.mes === 'string' ? msg.mes.length : 0;
        }
        recordAiRewriteDebug('program-commit', details);
    }
    return changed;
}

/**
 * 执行增量净化：处理单条消息并刷新对应 DOM。
 * @param {number|object} payload 事件载荷或消息索引。
 * @param {{visualOnly?: boolean, skipPurifyDom?: boolean, diffSourceMes?: string, streamingFrame?: {originalText:string, programText:string}}} [options={}] 控制选项。
 * @returns {{index:number, messageRef:object, beforeText:string, afterText:string, dataChanged:boolean, messageTextChanged:boolean, displayedContentChanged:boolean}|undefined}
 */
export function performIncrementalCleanse(payload, options = {}) {
    logger.debug(`[performIncrementalCleanse] payload=${JSON.stringify(payload)}, options=${JSON.stringify(options)}`);
    const { chat } = getAppContext();
    if (!options.skipPurifyDom) buildProcessors();
    const index = getMessageIndexFromEvent(payload);
    if (index < 0) return;

    const msg = Array.isArray(chat) ? chat[index] : null;
    const assistant = isAssistantMessage(msg);
    if (!assistant) return;
    const beforeText = typeof msg.mes === 'string' ? msg.mes : '';
    const beforeDisplayText = msg?.extra?.display_text ?? msg?.mes;
    if (getMessageDiffMeta(msg) || isMessageDiffReverted(msg)) {
        refreshDiffViewer(index);
        injectDiffButtons([index]);
        return {
            index, messageRef: msg, beforeText, afterText: beforeText,
            dataChanged: false, messageTextChanged: false, displayedContentChanged: false,
        };
    }

    const dataChanged = options.visualOnly ? false : cleanseMessageDataAtIndex(index, {
        diffSourceMes: options.diffSourceMes,
        streamingFrame: options.streamingFrame,
    });
    const afterCleanseText = typeof msg.mes === 'string' ? msg.mes : '';
    const displayedContentChanged = beforeDisplayText !== (msg?.extra?.display_text ?? msg?.mes);
    const messageNode = getMessageDomNode(index);
    if (messageNode) {
        ensureMessageDiffButton(index, messageNode);
    }

    if (displayedContentChanged) {
        refreshMessageDisplay(index, { emitRenderedEvent: 'auto' });
    }
    if (dataChanged) {
        queueIncrementalChatSave();
    }
    return {
        index,
        messageRef: msg,
        beforeText,
        afterText: afterCleanseText,
        dataChanged,
        messageTextChanged: beforeText !== afterCleanseText,
        displayedContentChanged,
    };
}

/**
 * 迁移当前聊天的旧差异元数据，并投影最近消息的差异控件。
 * 此路径不执行 Program Rules，也不重新处理历史消息。
 * @returns {void}
 */
export function performGlobalChatMaintenance() {
    logger.info(`[performGlobalChatMaintenance] 当前聊天维护开始`);
    const { chat } = getAppContext();
    if (migrateChatDiffMetadata(chat, getCurrentChatMetadata())) {
        markHostChatDirtyFromIndex(0);
        queueIncrementalChatSave();
    }
    maintainDiffRetention();
    injectDiffButtons();
}
