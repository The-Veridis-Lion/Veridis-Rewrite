import { getAppContext } from '../host/appContext.js';
import { extensionName, normalizeDiffTrackedMessageLimit } from '../settings/defaults.js';

function getDiffTrackedMessageLimit() {
    const settings = getAppContext().extension_settings?.[extensionName];
    return normalizeDiffTrackedMessageLimit(settings?.diffTrackedMessageLimit);
}

// Derives only which current-chat messages belong to the configured Diff tracking window.
export function isTrackableDiffMessage(msg) {
    return !!(msg && typeof msg === 'object' && msg.is_user !== true);
}

export function isAssistantMessage(msg) {
    return isTrackableDiffMessage(msg);
}

export function getLatestAssistantMessageIndices(chat, limit = getDiffTrackedMessageLimit()) {
    if (!Array.isArray(chat) || limit <= 0) return [];
    const picked = [];
    for (let i = chat.length - 1; i >= 0 && picked.length < limit; i--) {
        if (isTrackableDiffMessage(chat[i])) picked.push(i);
    }
    return picked.reverse();
}

function getDiffWindow(limit, retainPending) {
    if (limit <= 0) return [];
    const { chat } = getAppContext();
    const indices = getLatestAssistantMessageIndices(chat, limit + 1);
    // A pending Swipe can still own other branches. Keep them without evicting a completed reply.
    if (isLatestPendingOrFailedDiffIndex(indices.at(-1))) {
        if (!retainPending) indices.pop();
    } else if (indices.length > limit) {
        indices.shift();
    }
    return indices;
}

export function getLatestTrackableDiffIndices(limit = getDiffTrackedMessageLimit()) {
    return getDiffWindow(limit, false);
}

export function getRetainedDiffIndices(limit = getDiffTrackedMessageLimit()) {
    return getDiffWindow(limit, true);
}

export function isLatestPendingOrFailedDiffIndex(index) {
    if (!Number.isInteger(index)) return false;
    const { chat } = getAppContext();
    const latest = getLatestAssistantMessageIndices(chat, 1);
    if (latest.length === 0 || latest[0] !== index) return false;
    const message = Array.isArray(chat) ? chat[index] : null;
    const text = typeof message?.mes === 'string' ? message.mes.trim() : '';
    return text === '' || text === '...';
}

export function shouldShowDiffEntry(index, trackedSet = null) {
    const { extension_settings } = getAppContext();
    if (extension_settings?.[extensionName]?.enableVisualDiff === false) return false;
    const tracked = trackedSet || getLatestTrackableDiffIndices();
    const inWindow = typeof tracked.has === 'function' ? tracked.has(index) : tracked.includes(index);
    return inWindow && !isLatestPendingOrFailedDiffIndex(index);
}
