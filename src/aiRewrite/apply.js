import { getAppContext } from '../host/appContext.js';
import { rangesOverlap } from '../text/ranges.js';
import { settleMessageRerender } from '../chat/display.js';
import { queueIncrementalChatSave } from '../chat/persistence.js';
import { commitCurrentMessageText, getMessageDiffBranchKey, syncCurrentSwipeExtra } from '../chat/messageBranch.js';
import { applyScopedCompiledReplacements } from '../rules/engine.js';
import { refreshDiffViewer } from '../diff/state.js';
import { maintainDiffRetention } from '../diff/retention.js';
import { getMessageDiffMeta, writeMessageDiffAiStage, writeMessageDiffProgram } from '../diff/messageMeta.js';
import { recordRuleHitTrace } from '../diff/ruleHitTrace.js';
import { markHostChatDirtyFromIndex } from '../integrations/tauriTavern.js';
import { collectXmlCommentRanges } from './commentProtection.js';
import { collectVariableUpdateRanges } from '../text/variableUpdates.js';
import { getOccurrenceProgramFallbackText, resolveRewriteTrackedRanges } from './matching.js';
import { trimCopiedBoundaryDialogue } from './boundaryDialogue.js';
import { trimAddedNarrationCopies } from './narrationCopies.js';

import { getTaskFreshnessIssue, resolveManualProgramTail } from './task.js';
import { recordAiRewriteDebug } from './debug.js';
import { generationLifecycle } from '../host/generationLifecycle.js';

// 负责基于 Original 的 AI/回退组合、最后一次普通 Program 处理、
// 手动尾部保留，以及消息/Swipe 与分支归属的原子提交。

function applyResolvedReplacements(text, replacements) {
    let output = String(text ?? '');
    const appliedRanges = [];
    for (const replacement of [...replacements].sort((a, b) => b.start - a.start || b.end - a.end)) {
        if (!Number.isInteger(replacement?.start)
            || !Number.isInteger(replacement?.end)
            || replacement.start < 0
            || replacement.end < replacement.start
            || replacement.end > output.length
            || appliedRanges.some((range) => rangesOverlap(range, replacement))) {
            continue;
        }
        const rewritten = String(replacement.rewritten ?? '');
        output = output.slice(0, replacement.start) + rewritten + output.slice(replacement.end);
        appliedRanges.push({ start: replacement.start, end: replacement.end });
    }
    return { text: output };
}

function messageStagesEqual(left, right) {
    if (!left || !right) return left === right;
    return left.originalMes === right.originalMes
        && left.programMes === right.programMes
        && left.aiMes === right.aiMes
        && left.reverted === right.reverted
        && JSON.stringify(left.aiUnchanged || []) === JSON.stringify(right.aiUnchanged || []);
}

function commitRewriteText(taskLike, prepared, mode) {
    const { chat } = getAppContext();
    const index = Number(taskLike?.index);
    const msg = Array.isArray(chat) ? chat[index] : null;
    if (!msg || msg !== taskLike?.messageRef || typeof msg.mes !== 'string') {
        return { committed: false, reason: 'message-ref-changed' };
    }

    const currentText = String(prepared.currentText ?? '');
    const originalText = String(prepared.originalText ?? '');
    const programText = String(prepared.programText ?? '');
    const finalText = String(prepared.finalText ?? '');
    const aiText = mode === 'ai' ? String(prepared.aiText ?? '') : null;
    // 程序段命中痕迹：透视弹窗据此把字符级 diff 折叠成整词改写（删「身躯」写「身体」，
    // 不共享公共字）。必须在刷新差异视图之前落盘，否则弹窗读到旧痕迹退回字符级显示。
    const programHits = prepared.programHits ?? [];
    const programSourceText = mode === 'ai' ? aiText : originalText;
    const branchKey = String(taskLike.branchKey || getMessageDiffBranchKey(msg));
    if (msg.mes !== currentText) return { committed: false, reason: 'message-text-changed' };
    if (getMessageDiffBranchKey(msg) !== branchKey) return { committed: false, reason: 'message-branch-changed' };

    const previous = getMessageDiffMeta(msg, branchKey);
    if (!messageStagesEqual(previous, prepared.previousMeta || null)) {
        return { committed: false, reason: 'message-stage-changed' };
    }

    const textChanged = finalText !== currentText;
    const textCommit = commitCurrentMessageText(msg, finalText, branchKey);
    if (!textCommit.ok) {
        return { committed: false, reason: textCommit.reason };
    }
    // display_text 可能由宿主正则状态栏写入，插件不清理第三方显示稿。
    syncCurrentSwipeExtra(msg);

    const metadataChanged = mode === 'ai'
        ? writeMessageDiffAiStage(msg, branchKey, originalText, aiText, programText, prepared.aiUnchanged)
        : writeMessageDiffProgram(msg, branchKey, originalText, programText);
    // 坐标锚在程序段的输入文本（AI 模式为 aiText，程序模式为 originalText），
    // 与 getDiffComparisonForMessage 的 program.oldText 保持一致。
    const traceChanged = recordRuleHitTrace(msg, programSourceText, programHits);
    maintainDiffRetention();
    refreshDiffViewer(index);

    if (textChanged || metadataChanged || traceChanged) {
        markHostChatDirtyFromIndex(index);
        queueIncrementalChatSave();
    }
    if (textChanged) {
        // 快照、补渲染事件与按钮重定位统一交给收尾函数，避免正则状态栏画在隐藏节点上。
        void settleMessageRerender(index);
    }
    recordAiRewriteDebug('atomic-commit', {
        generationId: taskLike.generationId || '',
        index,
        beforeLength: currentText.length,
        afterLength: finalText.length,
        mode,
    });
    return { committed: true, reason: '' };
}

function applyRewritePlan(task, selectedReplacements, mode) {
    recordAiRewriteDebug('apply-start', {
        generationId: task.generationId || '',
        chatId: task.chatId || '',
        messageId: task.index,
        selectedCount: mode === 'ai' ? selectedReplacements.size : task.items?.length || 0,
    });
    const freshnessIssue = getTaskFreshnessIssue(task);
    if (freshnessIssue) {
        recordAiRewriteDebug('apply-skip', { reason: freshnessIssue, generationId: task.generationId || '' }, 'warn');
        return { appliedCount: 0, reason: freshnessIssue };
    }

    const { chat } = getAppContext();
    const msg = chat[task.index];
    const currentText = String(msg?.mes ?? '');
    const previous = getMessageDiffMeta(msg, task.branchKey);
    // 最终归属已占用该自动分支。只有显式
    // 手动请求才可以基于其保留的 Original 再发起一次改写。
    if (task.automatic === true && previous) {
        return { appliedCount: 0, reason: 'no-text-change' };
    }
    if (task.automatic !== true && !messageStagesEqual(previous, task.claimedMeta || null)) {
        return { appliedCount: 0, reason: 'message-stage-changed' };
    }
    // 自动组合读取实时文本；手动组合使用保留的 Original。
    const originalText = task.automatic === true ? currentText : task.originalText;
    const rebaseFromCurrentText = task.automatic !== true && task.rebaseFromCurrentText === true;
    if (rebaseFromCurrentText && (originalText !== currentText || task.claimedMessageText !== currentText)) {
        return { appliedCount: 0, reason: 'manual-source-changed' };
    }
    const tailState = task.automatic !== true && !task.recleanse && !rebaseFromCurrentText
        ? resolveManualProgramTail(currentText, previous)
        : { tail: '', trimProgramEnd: false };
    if (!tailState) return { appliedCount: 0, reason: 'message-program-stage-changed' };
    const preservedTail = tailState.tail;
    const trimProgramEnd = tailState.trimProgramEnd;
    const selectedItems = mode === 'ai'
        ? task.items.filter((item) => selectedReplacements.has(item.id))
        : task.items;
    const resolved = resolveRewriteTrackedRanges(originalText, task.items, task.aiSettings);
    if (!resolved.valid) return { appliedCount: 0, reason: 'item-locate-failed' };
    const replacements = resolved.ranges
        .filter((range) => mode === 'ai'
            ? range.rangeType === 'sentence' && selectedReplacements.has(range.itemId)
            : range.rangeType === 'occurrence')
        .map((range) => ({
            start: range.start,
            end: range.end,
            rewritten: mode === 'ai'
                ? String(selectedReplacements.get(range.itemId) ?? '')
                : getOccurrenceProgramFallbackText(
                    task.items.find((item) => item.id === range.itemId).matches[range.occurrenceIndex],
                    task.originalText,
                ),
            strategy: mode === 'ai' ? 'sentence' : 'raw-occurrence-fallback',
        }));
    const dialogueGuard = mode === 'ai' ? trimCopiedBoundaryDialogue(originalText, replacements)
        : { replacements, removedCount: 0 };
    if (dialogueGuard.removedCount) recordAiRewriteDebug('boundary-dialogue-trimmed', {
        generationId: task.generationId || '', index: task.index, removedCount: dialogueGuard.removedCount,
    });
    const rejectedCopies = dialogueGuard.replacements.filter(item => item.strategy === 'boundary-dialogue-rejected');
    if (rejectedCopies.length) recordAiRewriteDebug('boundary-dialogue-rejected', {
        generationId: task.generationId || '', index: task.index, count: rejectedCopies.length,
        reason: 'Interior source-quote copy; original target retained to preserve facts.',
    }, 'warn');
    const guarded = mode === 'ai' ? trimAddedNarrationCopies(originalText, dialogueGuard.replacements)
        : dialogueGuard;
    if (guarded.removedCount && mode === 'ai') recordAiRewriteDebug('added-narration-copy-trimmed', {
        generationId: task.generationId || '', index: task.index, removedCount: guarded.removedCount,
    });
    const aiUnchanged = mode === 'ai' ? guarded.replacements
        .filter(item => item.strategy === 'boundary-dialogue-rejected'
            || item.rewritten === originalText.slice(item.start, item.end))
        .map(item => ({ start: item.start, end: item.end,
            reason: item.strategy === 'boundary-dialogue-rejected' ? 'boundary-risk' : 'unchanged' })) : [];
    const unchangedCount = mode === 'ai' ? guarded.replacements.filter(item =>
        item.strategy !== 'boundary-dialogue-rejected'
        && item.rewritten === originalText.slice(item.start, item.end)).length : 0;
    const composition = applyResolvedReplacements(originalText, guarded.replacements);
    // 组合上只运行普通 Program 规则，绝不使用临时流式替换。
    // 同时收集真实命中痕迹：透视弹窗据此折叠整词，显示口径与不开 AI 的净化路径一致。
    const programHits = [];
    const programText = applyScopedCompiledReplacements(
        composition.text,
        task.programProcessors,
        task.settings,
        {
            protectedRanges: [
                ...collectVariableUpdateRanges(composition.text),
                ...(task.aiSettings?.protectXmlComments === true
                    ? collectXmlCommentRanges(composition.text) : []),
            ],
            onRuleHit: (hit) => programHits.push(hit),
        },
    );
    const desiredStage = {
        originalMes: originalText,
        aiMes: mode === 'ai' ? composition.text : null,
        programMes: programText,
        reverted: false,
        ...(aiUnchanged.length ? { aiUnchanged } : {}),
    };
    // 外部尾部文本只属于实时消息，绝不属于阶段链。
    const finalText = (trimProgramEnd ? programText.trimEnd() : programText) + preservedTail;
    if (finalText === currentText && messageStagesEqual(previous, desiredStage)) {
        if (task.automatic === true) generationLifecycle.clearStreamingProgram(task.generationId);
        recordAiRewriteDebug('apply-skip', { reason: 'no-text-change', generationId: task.generationId || '' }, 'warn');
        return { appliedCount: 0, reason: 'no-text-change' };
    }
    const commitResult = commitRewriteText(task, {
        currentText,
        originalText,
        aiText: mode === 'ai' ? composition.text : null,
        programText,
        finalText,
        previousMeta: previous,
        programHits,
        aiUnchanged,
    }, mode);
    if (!commitResult.committed) {
        recordAiRewriteDebug('apply-skip', { reason: commitResult.reason, generationId: task.generationId || '' }, 'warn');
        return { appliedCount: 0, reason: commitResult.reason };
    }

    if (task.automatic === true) generationLifecycle.clearStreamingProgram(task.generationId);

    recordAiRewriteDebug('apply-success', {
        generationId: task.generationId || '',
        index: task.index,
        appliedCount: selectedItems.length - rejectedCopies.length,
        rejectedCount: rejectedCopies.length,
        strategies: guarded.replacements.map((replacement) => replacement.strategy),
        beforeLength: currentText.length,
        afterLength: finalText.length,
    });
    return { appliedCount: selectedItems.length - rejectedCopies.length, rejectedCount: rejectedCopies.length, unchangedCount, committed: true, reason: '' };
}

export function applyAcceptedRewrites(task, accepted) {
    return applyRewritePlan(task, accepted, 'ai');
}

export function applyProgramFallbackRewrites(task) {
    return applyRewritePlan(task, new Map(), 'program');
}
