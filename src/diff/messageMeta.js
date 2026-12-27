/** Owns each branch's replaceable stage record and text-free revert protection after eviction. */
import { getMessageDiffBranchKey } from '../chat/messageBranch.js';
import { extensionName } from '../settings/defaults.js';
import { isRecord } from '../util/primitives.js';
import { clearDiffRenderCache } from './renderCache.js';

const branchMetaKey = '__blai_diff_branch_meta';
const messageProtectionKey = 'message';

function isProtectionOnly(entry) {
    return isRecord(entry) && entry.reverted === true && Object.keys(entry).length === 1;
}

function normalizeAiUnchanged(value, originalMes) {
    if (!Array.isArray(value)) return [];
    return value
        .filter(item => isRecord(item)
            && Number.isInteger(item.start)
            && Number.isInteger(item.end)
            && item.start >= 0
            && item.end > item.start
            && item.end <= originalMes.length
            && (item.reason === 'boundary-risk' || item.reason === 'unchanged'))
        .map(item => ({ start: item.start, end: item.end, reason: item.reason }));
}

function isCanonical(entry) {
    if (!isRecord(entry)
        || typeof entry.originalMes !== 'string'
        || (entry.aiMes !== null && typeof entry.aiMes !== 'string')
        || typeof entry.programMes !== 'string'
        || typeof entry.reverted !== 'boolean'
        || Object.hasOwn(entry, 'hasAiTrace')
        || Object.hasOwn(entry, 'finalSource')) return false;
    if (entry.aiUnchanged !== undefined
        && (!Array.isArray(entry.aiUnchanged)
            || normalizeAiUnchanged(entry.aiUnchanged, entry.originalMes).length !== entry.aiUnchanged.length)) return false;
    return true;
}

export function getMessageDiffMeta(msg, branchKey = getMessageDiffBranchKey(msg)) {
    if (!branchKey) return null;
    const entry = msg?.[branchMetaKey]?.[branchKey];
    if (!isCanonical(entry)) return null;
    const aiUnchanged = normalizeAiUnchanged(entry.aiUnchanged, entry.originalMes);
    return {
        originalMes: entry.originalMes,
        aiMes: entry.aiMes,
        programMes: entry.programMes,
        reverted: entry.reverted,
        ...(aiUnchanged.length ? { aiUnchanged } : {}),
    };
}

function writeBranchMeta(msg, branchKey, next) {
    if (!isRecord(msg) || !branchKey) return false;
    if (!isCanonical(next)) throw new TypeError('Difference requires canonical stage texts and revert state');
    const previous = getMessageDiffMeta(msg, branchKey);
    const clearsMessageProtection = !next.reverted && isProtectionOnly(msg[branchMetaKey]?.[messageProtectionKey]);
    if (!clearsMessageProtection && previous && JSON.stringify(previous) === JSON.stringify(next)) return false;
    if (!isRecord(msg[branchMetaKey])) msg[branchMetaKey] = {};
    msg[branchMetaKey][branchKey] = next;
    // Explicit recleanse releases the legacy message-wide choice after a successful commit.
    if (clearsMessageProtection) delete msg[branchMetaKey][messageProtectionKey];
    clearDiffRenderCache(msg);
    return true;
}

export function writeMessageDiffProgram(msg, branchKey, originalMes, programMes) {
    return writeBranchMeta(msg, branchKey, { originalMes, aiMes: null, programMes, reverted: false });
}

export function writeMessageDiffAiStage(msg, branchKey, originalMes, aiMes, programMes, aiUnchanged = []) {
    return writeBranchMeta(msg, branchKey, {
        originalMes,
        aiMes,
        programMes,
        reverted: false,
        ...(aiUnchanged.length ? { aiUnchanged } : {}),
    });
}

export function setMessageDiffReverted(msg, reverted, branchKey = getMessageDiffBranchKey(msg)) {
    const entry = getMessageDiffMeta(msg, branchKey);
    return entry ? writeBranchMeta(msg, branchKey, { ...entry, reverted }) : false;
}

export function isMessageDiffReverted(msg) {
    const container = msg?.[branchMetaKey];
    return isProtectionOnly(container?.[messageProtectionKey])
        || container?.[getMessageDiffBranchKey(msg)]?.reverted === true;
}

function* outsideDiffWindow(chat, retainedIndices) {
    if (!Array.isArray(chat)) return;
    const retained = new Set(retainedIndices);
    for (let index = 0; index < chat.length; index++) {
        const msg = chat[index];
        const container = msg?.[branchMetaKey];
        if (retained.has(index) || msg?.is_user === true || !isRecord(container)) continue;
        yield { index, msg, container };
    }
}

// Branch records are replaced on write. Compare references, never copy texts into the dialog.
export function getDiffPruneTargets(chat, retainedIndices) {
    const targets = [];
    for (const { msg, container } of outsideDiffWindow(chat, retainedIndices)) {
        for (const [key, entry] of Object.entries(container)) {
            if (!isProtectionOnly(entry)) targets.push({ msg, key, entry });
        }
    }
    return targets;
}

/** Evict stage texts outside the window, retaining only explicit revert protection. */
export function pruneChatDiffMetadata(chat, retainedIndices) {
    let firstChanged = -1;
    for (const { index, msg, container } of outsideDiffWindow(chat, retainedIndices)) {
        let messageChanged = false;
        for (const [key, entry] of Object.entries(container)) {
            if (isProtectionOnly(entry)) continue;
            if (entry?.reverted === true) container[key] = { reverted: true };
            else delete container[key];
            messageChanged = true;
            if (firstChanged < 0) firstChanged = index;
        }
        if (Object.keys(container).length === 0) {
            delete msg[branchMetaKey];
            messageChanged = true;
            if (firstChanged < 0) firstChanged = index;
        }
        if (messageChanged) clearDiffRenderCache(msg);
    }
    return firstChanged;
}

export function clearMessageDiffMeta(msg, branchKey = getMessageDiffBranchKey(msg)) {
    const container = msg?.[branchMetaKey];
    if (!isRecord(container) || !Object.hasOwn(container, branchKey)) return false;
    delete container[branchKey];
    if (Object.keys(container).length === 0) delete msg[branchMetaKey];
    clearDiffRenderCache(msg);
    return true;
}

// Called by the existing host deletion listener after the host splices its Swipe arrays.
export function deleteMessageDiffSwipe(msg, deletedIndex) {
    const container = msg?.[branchMetaKey];
    if (!isRecord(container) || !Number.isInteger(deletedIndex) || deletedIndex < 0) return false;
    const keys = Object.keys(container).filter(key => /^swipe:\d+$/.test(key))
        .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)));
    let changed = false;
    for (const key of keys) {
        const index = Number(key.slice(6));
        if (index < deletedIndex) continue;
        const entry = container[key];
        delete container[key];
        if (index > deletedIndex) container[`swipe:${index - 1}`] = entry;
        changed = true;
    }
    if (Object.keys(container).length === 0) delete msg[branchMetaKey];
    if (changed) clearDiffRenderCache(msg);
    return changed;
}

/** Destructive one-time conversion at chat load; readers accept only canonical records. */
export function migrateChatDiffMetadata(chat, chatMetadata) {
    let changed = false;
    for (const msg of Array.isArray(chat) ? chat : []) {
        if (!isRecord(msg)) continue;
        let messageChanged = false;
        const container = msg[branchMetaKey];
        if (isRecord(container)) {
            for (const [key, entry] of Object.entries(container)) {
                if (isCanonical(entry) || isProtectionOnly(entry)) continue;
                const hasAi = entry?.hasAiTrace === true;
                const compatible = isRecord(entry)
                    && (Object.hasOwn(entry, 'hasAiTrace') || Object.hasOwn(entry, 'finalSource'))
                    && typeof entry.originalMes === 'string' && typeof entry.programMes === 'string'
                    && (!hasAi || (entry.finalSource === 'program' && typeof entry.aiMes === 'string'));
                if (compatible) {
                    container[key] = {
                        originalMes: entry.originalMes,
                        aiMes: hasAi ? entry.aiMes : null,
                        programMes: entry.programMes,
                        reverted: false,
                    };
                } else delete container[key];
                messageChanged = true;
            }
            if (Object.keys(container).length === 0) {
                delete msg[branchMetaKey];
                messageChanged = true;
            }
        }
        // The legacy gate applied to the message, across all Swipes, until recleanse.
        // Transfer that scope without requiring or reconstructing comparison texts.
        if (msg.__blai_is_reverted === true) {
            if (!isRecord(msg[branchMetaKey])) msg[branchMetaKey] = {};
            msg[branchMetaKey][messageProtectionKey] = { reverted: true };
            messageChanged = true;
        }
        for (const key of [
            '__blai_is_reverted', '__blai_original_mes', '__blai_diff_source_signature',
            '__blai_diff_last_cleaned_mes', '__blai_diff_ai_program_mes', '__blai_diff_ai_final_mes',
            '__blai_diff_has_ai_trace', '__blai_diff_final_source', '__blai_diff_swipe_key',
        ]) {
            if (!Object.hasOwn(msg, key)) continue;
            delete msg[key];
            messageChanged = true;
        }
        if (messageChanged) {
            clearDiffRenderCache(msg);
            changed = true;
        }
    }
    const cacheKey = `${extensionName}_diff_state_v3`;
    if (isRecord(chatMetadata) && Object.hasOwn(chatMetadata, cacheKey)) {
        delete chatMetadata[cacheKey];
        changed = true;
    }
    return changed;
}
