import { getAppContext } from '../host/appContext.js';
import { extensionName, normalizeDiffTrackedMessageLimit } from '../settings/defaults.js';

function getDiffTrackedMessageLimit() {
    const settings = getAppContext().extension_settings?.[extensionName];
    return normalizeDiffTrackedMessageLimit(settings?.diffTrackedMessageLimit);
}

// 只推导当前聊天中哪些消息属于配置的 Diff 跟踪窗口。
export function isTrackableDiffMessage(msg) {
    return !!(msg && typeof msg === 'object' && msg.is_user !== true);
}

export function isAssistantMessage(msg) {
    return isTrackableDiffMessage(msg);
}

function isPending(message) {
    const text = typeof message?.mes === 'string' ? message.mes.trim() : '';
    return !text || text === '...';
}

// 占位回复不占用已完成回复的名额。裁剪时仍保留该楼层上其他 Swipe 的记录。
export function getLatestAssistantMessageIndices(chat, limit = getDiffTrackedMessageLimit(), pendingMode = 'count') {
    if (!Array.isArray(chat) || limit <= 0) return [];
    const picked = [];
    let latest = true;
    for (let i = chat.length - 1; i >= 0 && picked.length < limit; i--) {
        if (!isTrackableDiffMessage(chat[i])) continue;
        const pending = latest && pendingMode !== 'count' && isPending(chat[i]);
        latest = false;
        if (pending && pendingMode === 'skip') continue;
        if (pending) limit++;
        picked.push(i);
    }
    return picked.reverse();
}

export function getLatestTrackableDiffIndices(limit = getDiffTrackedMessageLimit()) {
    return getLatestAssistantMessageIndices(getAppContext().chat, limit, 'skip');
}

export function getRetainedDiffIndices() {
    return getLatestAssistantMessageIndices(getAppContext().chat, getDiffTrackedMessageLimit(), 'retain');
}

/**
 * 最新楼层是否处于「等待模型回复 / 生成失败」：此时不投影净化对比入口。
 * 只作用于最新一条可追踪消息；历史楼层维持独立行布局，不被这里影响。
 *
 * 判定只看这条消息自身的正文：空或占位文本（'...'）才算等待 / 失败，入口暂不投影。
 * 不能拿「正在生成」当判据——发送消息那一帧 chat 尾部还是刚发出的 user 消息，
 * 最后一条 assistant 是上一轮已完成的回复，正文完整，入口必须保留；若按生成状态
 * 一刀切撤掉，流式期间观察器又只放行定位类变化，上轮图标要到暂停 / 结束才回来。
 */
export function isLatestPendingOrFailedDiffIndex(index) {
    if (!Number.isInteger(index)) return false;
    const { chat } = getAppContext();
    const latest = getLatestAssistantMessageIndices(chat, 1);
    if (latest.length === 0 || latest[0] !== index) return false;
    return isPending(chat[index]);
}

/**
 * 净化对比入口是否投影的唯一判定：总开关、跟踪窗口、最新楼层等待/失败态都收在这里。
 * 视图只负责把结果投影成顶部按钮 / 尾部原位 / 独立行，不再重复拼条件。
 */
export function shouldShowDiffEntry(index) {
    const { extension_settings } = getAppContext();
    if (extension_settings?.[extensionName]?.enableVisualDiff === false) return false;
    return getLatestTrackableDiffIndices().includes(index);
}
