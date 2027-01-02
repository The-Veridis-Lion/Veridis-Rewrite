/**
 * 深度清理整词显示的命中映射工具。
 *
 * 深度清理的一条内容项可能跨多个阶段：
 *   - program 模式：AI 规则回退预替换 → 程序规则替换；
 *   - program-ai 模式：AI 写回 → 程序规则替换。
 * 程序规则的 onRuleHit 坐标锚在「实际重放源文本」上，而预览 diff 的原文侧是
 * 内容项原文。这里把前置阶段的命中与程序命中统一映射回原文坐标，再交给
 * buildOperationsFromHits 生成整段 del + ins；只有完整落在前置 equal 段内的
 * 程序命中才能安全映射，其余局部回退字符级 diff，坐标自洽始终由护栏保证。
 */
import { buildOperationsFromHits } from '../diff/hitOperations.js';
import { getTextDiffOperations } from '../diff/textDiff.js';

/** 把替换引擎的原始命中统一成 { start, end, matchedText }（源文本坐标）。 */
export function normalizeRuleHits(hits, sourceText = '') {
    if (!Array.isArray(hits)) return [];
    const text = String(sourceText ?? '');
    const result = [];
    for (const hit of hits) {
        const scopeStart = Number(hit?.scopeStart) || 0;
        const start = scopeStart + (Number(hit?.originalStart ?? hit?.start) || 0);
        const end = hit?.originalEnd === undefined || hit?.originalEnd === null
            ? start + String(hit?.matchedText ?? '').length
            : scopeStart + (Number(hit.originalEnd) || 0);
        if (start < 0 || end <= start || end > text.length) continue;
        const matchedText = text.slice(start, end);
        if (matchedText !== String(hit?.matchedText ?? matchedText)) continue;
        result.push({ start, end, matchedText, replacement: hit?.replacement });
    }
    return result;
}

/** 给字符级 diff 补 old/new 坐标，供阶段映射使用。 */
export function withCoordinates(operations) {
    let oldCursor = 0;
    let newCursor = 0;
    return operations.map((op) => {
        const length = String(op.text ?? '').length;
        const result = {
            ...op,
            oldStart: oldCursor,
            oldEnd: oldCursor + (op.type === 'insert' ? 0 : length),
            newStart: newCursor,
            newEnd: newCursor + (op.type === 'delete' ? 0 : length),
        };
        if (op.type !== 'insert') oldCursor += length;
        if (op.type !== 'delete') newCursor += length;
        return result;
    });
}

/**
 * 把 sourceText 坐标上的命中映射回 baseText 坐标。
 * 仅完整落在 baseOperations 的 equal 段（可跨连续 equal 段）内时才映射；
 * 覆盖前置插入段或其它非等长替换的命中直接丢弃，由间隙字符级 diff 兜底。
 */
export function mapHitsToBaseText(hits, baseOperations, baseText = '') {
    if (!Array.isArray(hits) || hits.length === 0 || !Array.isArray(baseOperations)) return [];
    const text = String(baseText ?? '');
    const mapped = [];
    for (const hit of hits) {
        const start = Number(hit?.start);
        const end = Number(hit?.end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        let baseStart = null;
        let baseEnd = null;
        for (const op of baseOperations) {
            if (op.type !== 'equal') continue;
            const from = Math.max(start, op.newStart);
            const to = Math.min(end, op.newEnd);
            if (from >= to) continue;
            const opBaseStart = op.oldStart + (from - op.newStart);
            const opBaseEnd = op.oldStart + (to - op.newStart);
            if (baseStart === null) baseStart = opBaseStart;
            else if (opBaseStart !== baseEnd) { baseStart = null; break; }
            baseEnd = opBaseEnd;
        }
        if (baseStart === null || baseEnd - baseStart !== end - start) continue;
        if (baseStart < 0 || baseEnd > text.length) continue;
        mapped.push({ start: baseStart, end: baseEnd, matchedText: text.slice(baseStart, baseEnd), replacement: hit.replacement });
    }
    return mapped;
}

/**
 * 把前置阶段与程序规则的命中合并成原文坐标上的整词 operations。
 * 返回 null 表示无可锚定命中，由调用方回退字符级 diff。
 */
export function buildStagedOperations({ baseText, sourceText, finalText, baseHits = [], baseOperations = null, programHits = [] }) {
    const base = String(baseText ?? '');
    const source = String(sourceText ?? base);
    const final = String(finalText ?? '');
    let operations = baseOperations;
    if (!operations && source !== base && baseHits.length > 0) {
        operations = toOperationsFromHits(base, source, baseHits);
    }
    const hits = [...baseHits];
    if (programHits.length > 0) {
        if (operations) hits.push(...mapHitsToBaseText(programHits, operations, base));
        else if (source === base) hits.push(...programHits);
    }
    if (hits.length === 0) return null;
    return toOperationsFromHits(base, final, hits);
}

function toOperationsFromHits(oldText, newText, hits) {
    return buildOperationsFromHits(oldText, newText, hits.map(hit => ({
        start: hit.start,
        originalEnd: hit.end,
        matchedText: hit.matchedText,
        replacement: hit.replacement,
    })), 'program');
}
