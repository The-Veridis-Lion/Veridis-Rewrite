/**
 * 整词改写合并：把字符级 diff 的「共存文本」改写成 Word 修订式的整词替换。
 *
 * 背景：Myers 字符级 diff 对「胯骨 → 胯部」只标「骨 → 部」，公共前缀「胯」
 * 留在 equal 里，视觉上出现只划掉中间一个字的诡异画面。用户要的是
 * 「~~胯骨~~ 胯部」——查找词整段删除线、替换词整段生成，不去原文找共存字符。
 *
 * 做法：以规则命中痕迹（matchedText / 原文坐标）为单元边界，在 compose 之前
 * 对 program 段 operations 做一次合并。文本与 diff 自带坐标同步扩展：
 *   - del 覆盖整词查找（old/new 起点都回退公共前缀长度）
 *   - ins 覆盖整词替换（含真实写入的前后缀，new 范围覆盖整词）
 * 这样下游 assignDiffRevertItemIds / computePickedRevert 无需改动，撤回按新坐标
 * 反向替换，得到的就是整词还原，不会串段。
 *
 * 边界：
 *   - 无命中痕迹（AI 段 / 旧消息 / 超 200 上限）原样返回，保留字符级。
 *   - 替换文本用 operations 里的真实写入片段，不用 hit.replacement 候选
 *     （随机替换的候选未必是本次写入值）。
 *   - 每组命中/每条命中只消费一次，链式命中不会重复折叠。
 */
const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
};
const charLength = value => Array.from(String(value ?? '')).length;

/**
 * 对一段 operations 按命中痕迹折叠整词。纯函数，不修改入参。两遍法：
 * 先标记要折叠的组与消费的 equal，再统一输出，避免前缀 equal 被输出两次。
 * @param {Array} operations program 段带坐标的字符级 operations
 * @param {Array} hits 命中痕迹（scopeStart + start 锚在 program 段 oldText 上）
 * @returns {Array} 折叠后的 operations
 */
export function refineProgramOperationsWithHits(operations, hits) {
    if (!Array.isArray(operations) || operations.length === 0) return operations;
    if (!Array.isArray(hits) || hits.length === 0) return operations.map(op => ({ ...op }));

    const ranges = hits.map((hit) => {
        const matched = String(hit.matchedText ?? '');
        const start = num(hit.scopeStart) + num(hit.start);
        return { start, end: start + charLength(matched), matched };
    }).filter(range => range.end > range.start)
        .sort((a, b) => a.start - b.start || b.end - a.end);
    if (ranges.length === 0) return operations.map(op => ({ ...op }));

    const consumed = new Set();
    const usedRanges = new Set();
    const plans = new Map(); // groupStartIndex -> 折叠后的 operations 片段

    for (let i = 0; i < operations.length; i++) {
        if (consumed.has(i) || operations[i].type === 'equal') continue;
        const op = operations[i];

        // 收集相邻同段落的 del/ins 组（equal 打断）。
        let endIndex = i;
        while (endIndex + 1 < operations.length
            && operations[endIndex + 1].type !== 'equal'
            && operations[endIndex + 1].section === op.section) {
            endIndex++;
        }
        const group = operations.slice(i, endIndex + 1);
        const del = group.find(item => item.type === 'delete');
        if (!del) continue;
        const groupOldStart = Math.min(...group.map(item => num(item.oldStart)));
        const groupOldEnd = Math.max(...group.map(item => num(item.oldEnd, num(item.oldStart))));

        // 找覆盖这段变化、且尚未被消费的命中。
        const rangeIndex = ranges.findIndex((r, idx) => !usedRanges.has(idx)
            && groupOldStart >= r.start - 1 && groupOldEnd <= r.end + 1);
        if (rangeIndex < 0) continue;
        const range = ranges[rangeIndex];

        const delText = String(del.text ?? '');
        if (!range.matched.includes(delText)) continue;
        const at = range.matched.indexOf(delText);
        const sharedPrefix = range.matched.slice(0, at);
        const sharedSuffix = range.matched.slice(at + delText.length);
        const prefixCut = charLength(sharedPrefix);
        const suffixCut = charLength(sharedSuffix);

        const eqBefore = i > 0 && operations[i - 1]?.type === 'equal' ? operations[i - 1] : null;
        const eqAfter = operations[endIndex + 1]?.type === 'equal' ? operations[endIndex + 1] : null;
        const beforeText = eqBefore ? String(eqBefore.text ?? '') : '';
        const afterText = eqAfter ? String(eqAfter.text ?? '') : '';
        const prefixOk = prefixCut === 0 || beforeText.endsWith(sharedPrefix);
        const suffixOk = suffixCut === 0 || afterText.startsWith(sharedSuffix);
        if (!prefixOk || !suffixOk) continue;

        const folded = [];
        // 前缀 equal 去掉尾部公共字（old/new 两侧都退）。
        if (eqBefore && prefixCut > 0) {
            const kept = Array.from(beforeText).slice(0, charLength(beforeText) - prefixCut).join('');
            if (kept) {
                folded.push({
                    ...eqBefore, text: kept,
                    oldEnd: num(eqBefore.oldEnd) - prefixCut,
                    newEnd: num(eqBefore.newEnd) - prefixCut,
                });
            }
        }

        // 整词删除：old 起点回退前缀，跨度=整词；new 侧零宽。
        const newDelOldStart = num(del.oldStart) - prefixCut;
        const newDelNewStart = num(del.newStart) - prefixCut;
        const wordEnd = newDelOldStart + charLength(range.matched);
        folded.push({
            type: 'delete', section: del.section,
            text: range.matched,
            oldStart: newDelOldStart, oldEnd: wordEnd,
            newStart: newDelNewStart, newEnd: newDelNewStart,
        });

        // 整词插入：真实写入 = 被吞的公共前缀 + 真实 insert 片段 + 公共后缀。
        const ins = group.find(item => item.type === 'insert');
        const realInsert = ins ? String(ins.text ?? '') : '';
        const insertText = `${sharedPrefix}${realInsert}${sharedSuffix}`;
        if (insertText) {
            const newInsNewStart = ins ? num(ins.newStart) - prefixCut : newDelNewStart;
            folded.push({
                type: 'insert', section: (ins || del).section,
                text: insertText,
                oldStart: wordEnd, oldEnd: wordEnd,
                newStart: newInsNewStart,
                newEnd: newInsNewStart + charLength(insertText),
            });
        }

        // 后缀 equal 去掉头部公共字（old/new 两侧都进）。
        if (eqAfter && suffixCut > 0) {
            const kept = Array.from(afterText).slice(suffixCut).join('');
            if (kept) {
                folded.push({
                    ...eqAfter, text: kept,
                    oldStart: num(eqAfter.oldStart) + suffixCut,
                    newStart: num(eqAfter.newStart) + suffixCut,
                });
            }
        }

        plans.set(i, folded);
        usedRanges.add(rangeIndex);
        for (let k = i; k <= endIndex; k++) consumed.add(k);
        if (eqBefore && prefixCut > 0) consumed.add(i - 1);
        if (eqAfter && suffixCut > 0) consumed.add(endIndex + 1);
    }

    const output = [];
    for (let i = 0; i < operations.length; i++) {
        if (plans.has(i)) output.push(...plans.get(i));
        else if (!consumed.has(i)) output.push({ ...operations[i] });
    }
    return output.filter(op => op && op.text !== '');
}
