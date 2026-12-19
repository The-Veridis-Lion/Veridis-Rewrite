/**
 * 手改次数：按「关闭酒馆编辑消息」后的每次提交记 1 次，不按回车或差异段数计。
 * 存消息上的独立字段（与 diff 阶段文本元数据分开），按 Swipe 分支存放，
 * 因此改动 diff 元数据的规范校验与迁移逻辑都不受影响。
 */
import { getMessageDiffBranchKey } from '../chat/messageBranch.js';
import { isRecord as isObject } from '../utils/lite.js';

const sessionsKey = '__blai_diff_manual_edit_sessions';

function readSession(msg, branchKey) {
    const entry = msg?.[sessionsKey]?.[branchKey];
    if (!isObject(entry)
        || typeof entry.baseline !== 'string'
        || typeof entry.text !== 'string'
        || !Number.isInteger(entry.count)
        || entry.count < 0) return null;
    return entry;
}

/**
 * 读取当前正文对应的会话计数；正文或基线已变就返回 null，让调用方回退到兜底口径。
 * @returns {number|null}
 */
export function getManualEditSessionCount(msg, baseline, text) {
    const branchKey = getMessageDiffBranchKey(msg);
    if (!branchKey) return null;
    const entry = readSession(msg, branchKey);
    if (!entry || entry.baseline !== baseline || entry.text !== text) return null;
    return entry.count;
}

/**
 * 编辑消息关闭后记账：同一份正文重复回调不重复加；基线变化（重新净化/撤回）重新计数。
 * 正文回到插件产出时清掉记录，手改计数归零。
 * @returns {boolean} 是否改写了记录
 */
export function recordManualEditSession(msg, baseline, text) {
    if (!isObject(msg)) return false;
    const branchKey = getMessageDiffBranchKey(msg);
    if (!branchKey) return false;
    const previous = readSession(msg, branchKey);

    if (text === baseline) {
        if (!previous) return false;
        delete msg[sessionsKey][branchKey];
        if (Object.keys(msg[sessionsKey]).length === 0) delete msg[sessionsKey];
        return true;
    }
    if (previous && previous.baseline === baseline && previous.text === text) return false;

    const count = previous && previous.baseline === baseline ? previous.count + 1 : 1;
    if (!isObject(msg[sessionsKey])) msg[sessionsKey] = {};
    msg[sessionsKey][branchKey] = { baseline, text, count };
    return true;
}

/** 清理窗口外消息的会话记录。 */
export function clearMessageManualEditSessions(msg) {
    if (!isObject(msg) || !Object.hasOwn(msg, sessionsKey)) return false;
    delete msg[sessionsKey];
    return true;
}

/** 宿主删掉一个 Swipe 后，把后续分支记录序号整体前移。 */
export function shiftManualEditSessionsAfterSwipeDelete(msg, deletedIndex) {
    const container = msg?.[sessionsKey];
    if (!isObject(container) || !Number.isInteger(deletedIndex) || deletedIndex < 0) return false;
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
    if (Object.keys(container).length === 0) delete msg[sessionsKey];
    return changed;
}
