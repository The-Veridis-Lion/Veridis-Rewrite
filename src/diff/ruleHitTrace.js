/**
 * 规则命中痕迹：在净化时记录「这条差异实际由哪条规则改写」，供透视弹窗精确回查。
 * 存在消息上的独立字段（与 diff 阶段文本元数据分开），按 Swipe 分支存放，
 * 因此改动 diff 元数据的规范校验与迁移逻辑都不受影响。
 */
import { getMessageDiffBranchKey } from '../chat/messageBranch.js';
import { collectRuleHits } from '../rules/engine.js';
import { escapeHtml } from './compare.js';
import { buildOffsetMap } from './revertMerge.js';
import { isRecord as isObject } from '../utils/lite.js';

const traceKey = '__blai_diff_rule_trace';
// 命中痕迹是整词显示的唯一依据；截断会让后半段消息退回字符级 diff 的「共用字」显示。
// 300 条覆盖常规长回复，同时避免聊天持久化体积失控。
const maxTracePerBranch = 300;

function normalizeHit(hit = {}) {
    const fingerprint = String(hit.fingerprint || '');
    if (!fingerprint) return null;
    return {
        fingerprint,
        ruleName: String(hit.ruleName || ''),
        remark: String(hit.remark || ''),
        mode: String(hit.mode || 'text'),
        matchedText: String(hit.matchedText || ''),
        replacement: String(hit.replacement ?? ''),
        scopeStart: Number(hit.scopeStart) || 0,
        // 统一存原文坐标：命中回查要对齐差异片段，不能用处理链里被前序替换挪动过的坐标。
        start: Number(hit.originalStart ?? hit.start) || 0,
        originalEnd: Number(hit.originalEnd ?? hit.start + String(hit.matchedText || '').length) || 0,
    };
}

/** 按规则身份+原文位置去重：同一处命中会被后续替换反复挪动坐标。 */
function dedupeHitsByRule(hits = []) {
    const seen = new Set();
    return hits.filter((hit) => {
        const key = `${hit.fingerprint}|${hit.scopeStart}|${hit.originalStart ?? hit.start}|${hit.matchedText}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * 计算并存下这条消息当前分支的规则命中痕迹。
 * externalHits 为正文替换那一次真实收集到的命中：传入时直接复用，保证弹窗
 * 显示的替换词 = 正文实际写入的词（随机替换只抽一次）。流式帧路径拿不到
 * 那次的命中，传 null 回退到 collectRuleHits 重算。
 */
export function recordRuleHitTrace(msg, sourceText, externalHits = null) {
    if (!isObject(msg)) return false;
    const branchKey = getMessageDiffBranchKey(msg);
    if (!branchKey) return false;
    const collected = Array.isArray(externalHits) ? externalHits : collectRuleHits(sourceText);
    const hits = dedupeHitsByRule(collected).slice(0, maxTracePerBranch).map(normalizeHit).filter(Boolean);
    if (!isObject(msg[traceKey])) msg[traceKey] = {};
    const previous = msg[traceKey][branchKey];
    if (JSON.stringify(previous) === JSON.stringify(hits)) return false;
    msg[traceKey][branchKey] = hits;
    return true;
}

/** 读取指定分支的命中痕迹；旧消息无痕迹时返回空数组。 */
export function getRuleHitTrace(msg, branchKey = getMessageDiffBranchKey(msg)) {
    if (!branchKey) return [];
    const hits = msg?.[traceKey]?.[branchKey];
    return Array.isArray(hits) ? hits : [];
}

/**
 * 部分撤回后清理已失效的规则命中痕迹。
 * 逐条把命中原文坐标映射到撤回后的 Program 文本：若该处原文已还原
 * （当前文本等于命中查找词，不再等于替换结果），说明这条改写被撤回，
 * 必须从痕迹里移除。否则整词显示会把陈旧命中重新套回已撤回区间，
 * 造出「删除 X + 右侧新增 X」的幻影反向替换，并让该处再次撤回失效。
 */
export function pruneRuleHitTraceForRevertedText(msg, oldText, revertedProgramText, branchKey = getMessageDiffBranchKey(msg)) {
    if (!isObject(msg) || !branchKey) return false;
    const container = msg[traceKey];
    const trace = container?.[branchKey];
    if (!Array.isArray(trace) || trace.length === 0) return false;
    const base = String(oldText ?? '');
    const nextProgram = String(revertedProgramText ?? '');
    const mapOldToProgram = buildOffsetMap(base, nextProgram);
    const kept = trace.filter((hit) => {
        const start = Number(hit.scopeStart) + Number(hit.start);
        const end = Number(hit.scopeStart) + Number(hit.originalEnd);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > base.length) return true;
        const matchedText = base.slice(start, end);
        const currentText = nextProgram.slice(mapOldToProgram(start), mapOldToProgram(end));
        const replacement = String(hit.replacement ?? '');
        if (replacement ? currentText === replacement : !currentText) return true;
        return currentText !== matchedText;
    });
    if (kept.length === trace.length) return false;
    if (kept.length === 0) delete container[branchKey];
    else container[branchKey] = kept;
    if (Object.keys(container).length === 0) delete msg[traceKey];
    return true;
}

/** 删除消息的全部痕迹（窗口外消息清理时调用）。 */
export function clearMessageRuleHitTrace(msg) {
    if (!isObject(msg) || !Object.hasOwn(msg, traceKey)) return false;
    delete msg[traceKey];
    return true;
}

/** 宿主删掉一个 Swipe 后，把后续分支痕迹的序号整体前移。 */
export function shiftRuleHitTraceAfterSwipeDelete(msg, deletedIndex) {
    const container = msg?.[traceKey];
    if (!isObject(container) || !Number.isInteger(deletedIndex) || deletedIndex < 0) return false;
    const keys = Object.keys(container).filter((key) => /^swipe:\d+$/.test(key))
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
    if (Object.keys(container).length === 0) delete msg[traceKey];
    return changed;
}

/**
 * 按差异片段找对应命中：文本为主、原文坐标为兼容兜底。
 * 第一级看文本（删除文本 = 命中查找词 / 插入文本 = 替换结果）；当原文与改写后
 * 共享字符时，diff 只留下最小差异（如「胯骨→胯部」实为删骨+插部），文本对不上，
 * 此时由第二级用冻结在净化输入上的原文坐标重叠兜底。两级都不中才返回空数组，由 UI 提示。
 * 注意坐标锚定在净化的原文快照，用户手改属于独立的 manual 段，不参与这套坐标。
 */
export function findHitsForChange(trace = [], change = {}) {
    const deleted = String(change.deletedText || change.beforeText || '').trim();
    const inserted = String(change.insertedText || change.afterText || '').trim();
    const oldStart = Number(change.oldStart);
    const oldEnd = Number(change.oldEnd);
    const hasRange = Number.isFinite(oldStart) && Number.isFinite(oldEnd);
    // 命中范围与差异片段必须实质重叠：端点相接（如命中 [4,5] 与差异 [3,4]）不算同一处，
    // 用半开区间避免把相邻规则串进当前片段。
    const hitRange = (hit) => {
        const start = Number(hit.scopeStart) + Number(hit.start);
        return { start, end: start + String(hit.matchedText || '').length };
    };
    const overlapsChange = (range) => Number.isFinite(range.start)
        && range.start < oldEnd && range.end > oldStart;

    // 判断命中是否属于这段差异：先文本、后坐标。
    // 只按替换结果相同会把「都删成空」的规则串成一组，所以先看命中词是否落在差异里。
    const belongsToChange = (hit) => {
        const matched = String(hit.matchedText || '').trim();
        const replacement = String(hit.replacement || '').trim();
        const textOk = (!deleted || !matched || deleted.includes(matched))
            && (!inserted || !replacement || inserted.includes(replacement));
        if (textOk) return true;
        // 第二级：文本对不上时的坐标兜底。公共字改写（胯骨→胯部，diff 实为「删骨+插部」）
        // 的差异片段不含完整查找词/替换词，文本包含会误杀合法命中；此时以原文坐标重叠为准。
        // diff 只保留最小差异、公共前后缀被 equal 吃掉，坐标锚定净化输入快照，不受手改影响。
        return hasRange && overlapsChange(hitRange(hit));
    };

    const exact = trace.filter((hit) => {
        const matched = String(hit.matchedText || '').trim();
        const replacement = String(hit.replacement || '').trim();
        const matchedDelete = deleted && matched === deleted;
        const matchedReplacement = inserted && !matchedDelete && replacement === inserted;
        return belongsToChange(hit) && (matchedDelete || matchedReplacement);
    });
    if (exact.length > 0) return dedupeHits(exact);

    if (hasRange) {
        const byRange = trace.filter((hit) => belongsToChange(hit) && overlapsChange(hitRange(hit)));
        if (byRange.length > 0) return dedupeHits(byRange);
    }
    return [];
}

function dedupeHits(hits) {
    const seen = new Set();
    return hits.filter((hit) => {
        if (seen.has(hit.fingerprint)) return false;
        seen.add(hit.fingerprint);
        return true;
    });
}

function describeMode(hit) {
    if (hit.mode === 'regex') return '正则';
    if (hit.mode === 'simple') return '简易';
    return '普通';
}

/** 把一条命中渲染成可点击候选；found 为 false 时置灰，点击不跳转。 */
export function renderHitCandidate(hit, found, ruleIndexHint, subRuleIndexHint) {
    const target = escapeHtml(hit.matchedText || '（空查找词）');
    const replacement = escapeHtml(hit.replacement || '删除');
    const heading = hit.ruleName || '未命名规则分组';
    const remark = hit.remark ? ` · ${escapeHtml(hit.remark)}` : '';
    const attrs = found && Number.isInteger(ruleIndexHint) && Number.isInteger(subRuleIndexHint)
        ? `data-rule-index="${ruleIndexHint}" data-subrule-index="${subRuleIndexHint}"`
        : 'data-missing="true"';
    const status = found
        ? `<span class="blai-tag blai-badge-compact">${describeMode(hit)}</span>`
        : '<span class="blai-tag blai-badge-compact blai-diff-rule-missing-tag">已删除</span>';
    const note = found ? '点击打开这条规则' : '原规则已删除或修改，无法定位';
    return `
        <button type="button" class="blai-diff-related-candidate${found ? '' : ' is-missing'}" ${attrs}>
            <span class="blai-diff-related-candidate-main">
                ${status}
                <strong>${escapeHtml(heading)}</strong>
            </span>
            <span class="blai-diff-related-candidate-preview"><code>${target}</code><span class="blai-diff-related-arrow" aria-hidden="true">→</span><code>${replacement}</code></span>
            <span class="blai-diff-related-candidate-reason">${escapeHtml(note + remark)}</span>
        </button>
    `;
}
