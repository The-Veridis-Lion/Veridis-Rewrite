/**
 * 消息正文里「非正文载荷」的统一剔除口径。
 *
 * 净化对比与手改计数都要用同一把尺子量正文，否则同一段文本在两处一个算正文、一个不算，
 * 就会出现"对比里没这段却记了手改"之类的错位。两类非正文载荷：
 *   1. UpdateVariable 变量更新块（消息数据，不是 AI 散文）——见 variableUpdates.js；
 *   2. 模型原生思维链块（<think>/<thinking>/<think-nyae> 等）——见 reasoningChains.js。
 *      这是 SillyTavern 原生机制；当宿主未解析掉变体标签时会残留在 mes 正文里，
 *      被规则删掉不代表用户手改，也不该在净化对比里冒出"删掉为空"的占位片段。
 *   3. MVU 提示词模板注入的 <StatusPlaceHolderImpl/>——见 statusPlaceholders.js。
 *      生成完毕后由外部插件写入消息，不是用户手改，不该在对比里冒出手改项。
 *
 * Collect and strip use one shared, original-coordinate projection.
 * Variable payloads are masked before finding reasoning delimiters.
 */
import { collectVariableUpdateRanges } from './variableUpdates.js';
import { collectReasoningChainRanges } from './reasoningChains.js';
import { collectStatusPlaceholderRanges } from './statusPlaceholders.js';
import { mergeRanges } from './ranges.js';


/**
 * 区间投影：合并后的非正文区间，坐标仍指向原文。
 * 净化对比用它剔除载荷，撤回定位才能映射回原文本；不能改用字符串投影代替。
 */
export function collectNonBodyRanges(text) {
    const source = String(text ?? '');
    const variableRanges = collectVariableUpdateRanges(source);
    // Reasoning-looking strings inside validated variable data are not real
    // reasoning delimiters. Preserve UTF-16 coordinates for diff and edits.
    let masked = '', cursor = 0;
    for (const range of variableRanges) {
        masked += source.slice(cursor, range.start);
        masked += source.slice(range.start, range.end).replace(/[^\r\n]/g, ' ');
        cursor = range.end;
    }
    masked += source.slice(cursor);
    return mergeRanges([
        ...variableRanges,
        ...collectReasoningChainRanges(masked),
        ...collectStatusPlaceholderRanges(source),
    ]);
}

/** 字符串投影：手改计数等只需「去掉载荷」的场合；顺序与清单一致。 */
export function stripNonBody(value) {
    const source = String(value ?? '');
    let output = '', cursor = 0;
    for (const range of collectNonBodyRanges(source)) {
        output += source.slice(cursor, range.start);
        cursor = range.end;
    }
    return output + source.slice(cursor);
}
