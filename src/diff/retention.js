/** Applies the configured message window at data changes, never during DOM projection. */
import { getAppContext } from '../host/appContext.js';
import { getCurrentChatIdentity } from '../host/context.js';
import { getRetainedDiffIndices } from './tracking.js';
import { getDiffPruneTargets, pruneChatDiffMetadata } from './messageMeta.js';
import { queueIncrementalChatSave } from '../chat/persistence.js';
import { getCurrentDiffIndex, refreshDiffViewer } from './state.js';

export function previewDiffRetention(limit) {
    const { chat } = getAppContext();
    const targets = getDiffPruneTargets(chat, getRetainedDiffIndices(limit));
    if (!targets.length) return null;
    const identity = getCurrentChatIdentity();
    return {
        count: targets.length,
        isCurrent() {
            if (getAppContext().chat !== chat || getCurrentChatIdentity() !== identity) return false;
            const current = getDiffPruneTargets(chat, getRetainedDiffIndices(limit));
            return current.length === targets.length && current.every(({ msg, key, entry }, i) =>
                msg === targets[i].msg && key === targets[i].key && entry === targets[i].entry);
        },
    };
}

export function maintainDiffRetention({ queueSave = true } = {}) {
    const { chat } = getAppContext();
    const retainedIndices = getRetainedDiffIndices();
    const firstChanged = pruneChatDiffMetadata(chat, retainedIndices);
    if (firstChanged < 0) return false;
    if (queueSave) queueIncrementalChatSave();
    const selectedIndex = getCurrentDiffIndex();
    if (selectedIndex >= 0 && !retainedIndices.includes(selectedIndex)) refreshDiffViewer(selectedIndex);
    return true;
}
