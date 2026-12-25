/**
 * 净化对比片段/逐句档的切块原语。
 * 两个函数都返回 displayText 上的连续区间 [{start,end}]，供渲染层用 runs 坐标切片。
 */
import { splitTextRangeIntoSentences } from '../text/sentences.js';

/**
 * 逐句档的引号深度：成对引号（含直引号）内部的句子边界不生效。
 * 中文对话的右引号曾被切成孤立片段、导致带引号的改写项显示不全，这里把边界推迟到引号闭合后。
 */
function getQuoteDepthAt(text) {
    const pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’']];
    const depth = new Uint8Array(text.length + 1);
    const stack = [];
    let straightOpen = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        const closesTop = stack.length > 0 && pairs.some(p => p[1] === ch && p[0] === stack[stack.length - 1]);
        if (closesTop) stack.pop();
        else if (pairs.some(p => p[0] === ch)) stack.push(ch);
        else if (ch === '"') straightOpen = !straightOpen;
        depth[i + 1] = stack.length + (straightOpen ? 1 : 0);
    }
    return depth;
}

/**
 * 剥掉 unit 首尾的换行：分句工具把换行当边界，句子单元本身不含换行，
 * 但 displayText 上相邻单元之间、以及首个/末个单元外侧的换行会被并进块，
 * 渲染成句子前后的空行。这里只动边界，不动块内正文。
 */
function trimUnitNewlines(text, unit) {
    let { start, end } = unit;
    while (start < end && (text[start] === '\r' || text[start] === '\n')) start += 1;
    while (end > start && (text[end - 1] === '\r' || text[end - 1] === '\n')) end -= 1;
    return { start, end };
}

/** 逐句档：按句子边界切块，引号内的边界合并到闭合后；纯标点碎片并回前一块。 */
export function splitDisplayIntoSentenceUnits(text) {
    const sentences = splitTextRangeIntoSentences(text, { start: 0, end: text.length });
    if (!sentences.length) return [];
    const depth = getQuoteDepthAt(text);
    const punctuationOnly = s => /^[\s”’」』）)*、，。！？!?….,:;；：\-—]+$/u.test(s);
    const units = [];
    let start = sentences[0].start;
    for (let i = 0; i < sentences.length; i++) {
        const sentence = sentences[i];
        const hasNext = i + 1 < sentences.length;
        if (depth[sentence.end] > 0 && hasNext) continue;
        units.push({ start, end: sentence.end });
        start = sentence.end;
    }
    if (start < text.length) units.push({ start, end: text.length });
    const trimmed = units
        .map(unit => trimUnitNewlines(text, unit))
        .filter(unit => unit.start < unit.end);
    return trimmed.reduce((acc, unit) => {
        const prev = acc[acc.length - 1];
        const slice = text.slice(unit.start, unit.end);
        if (prev && slice.length <= 3 && punctuationOnly(slice)) prev.end = unit.end;
        else acc.push({ ...unit });
        return acc;
    }, []);
}

/** 片段档：按换行切块，换行本身保留为独立块，空白变更不丢。 */
export function splitDisplayIntoParagraphUnits(text) {
    const units = [];
    let unitStart = 0;
    let unitCursor = 0;
    while (unitCursor < text.length) {
        const char = text[unitCursor];
        if (char === '\r' || char === '\n') {
            if (unitStart < unitCursor) units.push({ start: unitStart, end: unitCursor });
            const width = char === '\r' && text[unitCursor + 1] === '\n' ? 2 : 1;
            units.push({ start: unitCursor, end: unitCursor + width });
            unitCursor += width;
            unitStart = unitCursor;
            continue;
        }
        unitCursor += 1;
    }
    if (unitStart < text.length) units.push({ start: unitStart, end: text.length });
    return units;
}
