/**
 * 规则改写按命中事件生成差异 operations。
 *
 * 命中事件自带 matchedText / 原文坐标。以每条有效命中为锚点，输出整段
 * del(查找) + 整段 ins(该处实际写入的替换文本)，命中之间的间隙用字符级
 * diff 补齐：
 *   - 公共字不再留在 equal 里，「胯骨→胯部」整段删除线 + 整段强调色替换；
 *   - 替换文本取自字符级 diff 的原文→新文坐标映射，不用 hit.replacement
 *     去正文里搜（搜索会命中别处的同名词，随机替换候选也可能与实际写入不同）；
 *   - 逐条锚点局部自洽校验：单条失效只把该处退回字符级 diff，绝不拖垮整段；
 *   - 拼接后严格重建两侧文本，撤回坐标始终精确。
 *
 * 字符级 diff 只留给没有命中事件的段落：AI 改写、用户手改、旧消息。
 */
import { getTextDiffOperations } from './textDiff.js';

const num = (value, fallback = 0) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
};

/** 由精确字符级 diff 建立原文坐标 → 新文坐标的映射。 */
function buildOldToNewMap(oldText, newText) {
    const operations = getTextDiffOperations(oldText, newText);
    return (pos) => {
        let o = 0;
        let n = 0;
        for (let i = 0; i < operations.length; i++) {
            const op = operations[i];
            const len = op.text.length;
            if (op.type === 'equal') {
                if (pos <= o + len) return n + Math.max(0, pos - o);
                o += len; n += len;
            } else if (op.type === 'delete') {
                if (pos <= o + len) {
                    if (pos < o + len) return n;
                    // 命中右端正好落在删除段末尾：把紧随其后的同位置插入算进映射，
                    // 让替换词取到完整的新文本（如「胯骨→胯部」不漏掉「部」）。
                    let mapped = n;
                    for (let k = i + 1; k < operations.length && operations[k].type === 'insert'; k++) {
                        mapped += operations[k].text.length;
                    }
                    return mapped;
                }
                o += len;
            } else {
                n += len;
            }
        }
        return n;
    };
}

function createOperationBuilder(oldText, newText, section) {
    const operations = [];
    let oldCursor = 0;
    let newCursor = 0;

    /** 把 [oldCursor, oldEnd) 与 [newCursor, newEnd) 之间的间隙交给精确字符级 diff。 */
    const pushGap = (oldEnd, newEnd) => {
        const gapOld = oldText.slice(oldCursor, oldEnd);
        const gapNew = newText.slice(newCursor, newEnd);
        let o = oldCursor;
        let n = newCursor;
        for (const op of getTextDiffOperations(gapOld, gapNew)) {
            const len = op.text.length;
            if (!len) continue;
            if (op.type === 'equal') {
                operations.push({ type: 'equal', text: op.text, oldStart: o, oldEnd: o + len, newStart: n, newEnd: n + len });
                o += len; n += len;
            } else if (op.type === 'delete') {
                operations.push({ type: 'delete', section, text: op.text, oldStart: o, oldEnd: o + len, newStart: n, newEnd: n });
                o += len;
            } else {
                operations.push({ type: 'insert', section, text: op.text, oldStart: o, oldEnd: o, newStart: n, newEnd: n + len });
                n += len;
            }
        }
        oldCursor = oldEnd;
        newCursor = newEnd;
    };

    return {
        operations,
        pushGap,
        commit: (oldEnd, newEnd) => { oldCursor = oldEnd; newCursor = newEnd; },
        getOldCursor: () => oldCursor,
        getNewCursor: () => newCursor,
    };
}

function rebuildBothSides(operations) {
    return {
        old: operations.filter(op => op.type !== 'insert').map(op => op.text).join(''),
        new: operations.filter(op => op.type !== 'delete').map(op => op.text).join(''),
    };
}

/**
 * 按命中事件构造 program 段 operations。
 *
 * @param {string} originalText program 段 oldText（命中坐标的锚点）
 * @param {string} proposedText program 段 newText（只用于自洽校验）
 * @param {Array} hits 命中痕迹
 * @param {string} section 来源段名
 * @returns {Array|null} operations；无有效命中或整体校验失败时返回 null，由调用方回退字符级 diff
 */
export function buildOperationsFromHits(originalText, proposedText, hits, section = 'program') {
    const oldText = String(originalText ?? '');
    const newText = String(proposedText ?? '');
    if (!Array.isArray(hits) || hits.length === 0) return null;

    // 命中坐标存的是作用域段内偏移，加 scopeStart 才是原文偏移。
    // 旧痕迹没存 originalEnd，用查找词长度兜底。
    const ranges = hits.map((hit) => {
        const scopeStart = num(hit.scopeStart);
        const start = scopeStart + num(hit.start);
        const fallbackEnd = start + String(hit.matchedText ?? '').length;
        const end = hit.originalEnd === undefined || hit.originalEnd === null
            ? fallbackEnd
            : scopeStart + num(hit.originalEnd);
        return {
            start,
            end: Math.max(start, end),
            matchedText: String(hit.matchedText ?? ''),
            // 删除类规则的 replacement 为空串；undefined 视为旧痕迹未记录，走原映射口径。
            replacement: hit.replacement === undefined ? undefined : String(hit.replacement ?? ''),
        };
    }).filter(range => range.start >= 0 && range.end > range.start && range.end <= oldText.length)
        .sort((a, b) => a.start - b.start || b.end - a.end);
    if (ranges.length === 0) return null;

    // 重叠/链式命中合成一段：删除线取原文整段，各自成组的相邻命中保持独立撤回项。
    const merged = [];
    for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last && range.start < last.end) {
            last.end = Math.max(last.end, range.end);
            last.members.push(range);
        } else {
            merged.push({ ...range, members: [range] });
        }
    }

    // 逐条核对原文区间：坐标轻微漂移时按整段内最长的查找词就近重定位整簇；
    // 合并段也必须核对成员查找词，绝不把「一下」这类漂移前的相邻正文误算进删除线。
    let cursor = 0;
    const anchors = [];
    for (const range of merged) {
        const leader = range.members.reduce((best, item) =>
            item.matchedText.length > best.matchedText.length ? item : best, range.members[0]);
        if (!leader.matchedText) continue;
        const leaderOffset = leader.start - range.start;
        const expected = range.start + leaderOffset;
        const nearby = oldText.indexOf(leader.matchedText, Math.max(0, expected - 8));
        if (nearby < 0 || nearby > expected + 8 || nearby - leaderOffset < cursor) continue;
        const shift = nearby - expected;
        const start = range.start + shift;
        const end = range.end + shift;
        if (start < cursor || end > oldText.length) continue;
        const matchedText = oldText.slice(start, end);
        if (!matchedText) continue;
        if (range.members.length === 1) {
            if (matchedText !== leader.matchedText) continue;
        } else if (!range.members.every((item) => matchedText.includes(item.matchedText))) {
            continue;
        }
        anchors.push({
            start,
            end,
            matchedText,
            pureDelete: range.members.every(item => item.replacement === ''),
        });
        cursor = end;
    }
    if (anchors.length === 0) return null;

    const mapOldToNew = buildOldToNewMap(oldText, newText);
    const builder = createOperationBuilder(oldText, newText, section);
    const { operations, pushGap, commit, getOldCursor, getNewCursor } = builder;

    for (const anchor of anchors) {
        const oldStart = getOldCursor();
        const newStart = getNewCursor();
        const mappedOldStart = mapOldToNew(anchor.start);
        // 纯删除命中不借字符级 diff 反推替换词：diff 会把命中边界上的同字符
        // （如「，声音啦啦啦，“」的两个逗号）对齐成「一处保留、一处删除」，
        // 凭空给删除造出 <ins>，并把残留逗号划掉。删除锚点严格零宽，
        // 未对齐的尾巴交给 pushGap 的字符级 diff，两侧重建与撤回坐标仍严格自洽。
        const mappedOldEnd = anchor.pureDelete ? mappedOldStart : mapOldToNew(anchor.end);
        const replacement = anchor.pureDelete ? '' : newText.slice(mappedOldStart, mappedOldEnd);
        // 陈旧命中防护：纯删除命中的原文在 newText 对应位置仍完整存在，
        // 说明这处已被撤回；跳过锚点，避免造出「删除 X + 右侧新增 X」的幻影替换。
        if (anchor.pureDelete
            && newText.slice(mappedOldStart, mappedOldStart + anchor.matchedText.length) === anchor.matchedText) {
            continue;
        }

        // 该锚点必须严格单调落在当前光标之后；否则只把这一段退回字符级，
        // 后面的锚点仍按整词显示，不再出现「一处失效、整段退回」。
        const usable = anchor.start >= oldStart && mappedOldStart >= newStart
            && mappedOldEnd >= mappedOldStart && mappedOldEnd <= newText.length;
        if (usable) {
            const trial = [];
            let o = oldStart;
            let n = newStart;
            for (const op of getTextDiffOperations(oldText.slice(oldStart, anchor.start), newText.slice(newStart, mappedOldStart))) {
                const len = op.text.length;
                if (!len) continue;
                if (op.type === 'equal') {
                    trial.push({ type: 'equal', text: op.text, oldStart: o, oldEnd: o + len, newStart: n, newEnd: n + len });
                    o += len; n += len;
                } else if (op.type === 'delete') {
                    trial.push({ type: 'delete', section, text: op.text, oldStart: o, oldEnd: o + len, newStart: n, newEnd: n });
                    o += len;
                } else {
                    trial.push({ type: 'insert', section, text: op.text, oldStart: o, oldEnd: o, newStart: n, newEnd: n + len });
                    n += len;
                }
            }
            // 替换与原文本相同（如「紧紧→紧紧」）不画 del/ins，避免撤回项里出现冗余重写痕迹。
            if (replacement === anchor.matchedText) {
                trial.push({
                    type: 'equal',
                    text: anchor.matchedText,
                    oldStart: anchor.start, oldEnd: anchor.end,
                    newStart: n, newEnd: n + replacement.length,
                });
            } else {
                // del 的 new 侧零宽，ins 的 old 侧零宽；配对键 ins.oldStart === del.oldEnd 成立。
                trial.push({
                    type: 'delete', section,
                    text: anchor.matchedText,
                    oldStart: anchor.start, oldEnd: anchor.end,
                    newStart: n, newEnd: n,
                });
                if (replacement) {
                    trial.push({
                        type: 'insert', section,
                        text: replacement,
                        oldStart: anchor.end, oldEnd: anchor.end,
                        newStart: n, newEnd: n + replacement.length,
                    });
                }
            }
            const trialSides = rebuildBothSides(trial);
            if (trialSides.old === oldText.slice(oldStart, anchor.end)
                && trialSides.new === newText.slice(newStart, mappedOldEnd)) {
                operations.push(...trial);
                commit(anchor.end, mappedOldEnd);
                continue;
            }
        }
        // 局部回退：该锚点连同间隙用字符级 diff 兜底，不影响后续锚点。
        const fallbackNewEnd = Math.max(newStart, mappedOldEnd);
        pushGap(anchor.end, fallbackNewEnd);
    }
    pushGap(oldText.length, newText.length);

    // 最终自洽校验：两侧重建必须与真实 pair 完全一致，绝不把错位坐标喂给撤回。
    const sides = rebuildBothSides(operations);
    if (sides.old !== oldText || sides.new !== newText) return null;
    return operations;
}
