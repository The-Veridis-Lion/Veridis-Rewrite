/**
 * 模型原生思维链（reasoning / CoT）块识别。
 *
 * 这是宿主 SillyTavern 的原生机制，不是模型乱输出，出处（SillyTavern 1.16.0）：
 *   - public/scripts/reasoning.js：原生思维链模块，「思考了一会」即 t`Thought for some time`（行 620/1063），
 *     中文见 public/locales/zh-cn.json；思维链正常存到 chat[i].extra.reasoning，
 *     渲染成 <details class="mes_reasoning_details"> 折叠块（updateDom，行 539-571）。
 *   - 原生靠 power_user.reasoning.prefix/suffix 模板解析正文里的思维链（parseReasoningFromString，行 1307-1336），
 *     默认模板是 <think>/</think>。
 *
 * 为什么净化对比会捕获它：当自动解析未开启、或模型输出的是 <think-nyae> 这类
 * 变体标签（默认 prefix/suffix 匹配不上）时，思维链标签连同内容会残留在消息 mes 正文里。
 * 净化对比读的正是 mes 原文，规则引擎把这些残留当普通正文整段删掉，于是每段思维链
 * 都被 diff 识别成"删除"，片段模式里冒出一大堆"删掉为空"的占位片段，既碍眼又干扰计数。
 *
 * 处理口径：按「形式」识别并整体剔除——从起始标签到配对的结束标签（未闭合则到文末）
 * 算作一个思维链块。净化对比的比较投影阶段在原文与结果两侧都剔除这些块，
 * 坐标仍映射回原文（与 UpdateVariable 载荷同一机制），所以不会破坏撤回定位。
 * 用统一的标签模式覆盖 think 系全部变体（<think>/<thinking>/<think-nyae> 等），
 * 不依赖用户是否正确配置了宿主的 prefix/suffix，变体标签也能兜住。
 */
import { mergeRanges } from './ranges.js';

// 起始标签：<think>、<thinking>、<think-nyae>、<think_x> 等；要求 think 后紧跟标签边界。
// 结束标签：同名的 </think…>。大小写不敏感。
const START_TAG_PATTERN = /<think(?:ing)?[a-z0-9_-]*\s*>/gi;
const END_TAG_PATTERN = /<\/think(?:ing)?[a-z0-9_-]*\s*>/gi;

/**
 * 收集原生思维链块在文本中的半开区间 [start, end)。
 * 未闭合的起始标签按「到文末」处理，避免半截思维链泄漏进对比。
 * @param {string} text
 * @returns {{start:number, end:number}[]}
 */
export function collectReasoningChainRanges(text) {
    const source = String(text ?? '');
    const ranges = [];
    let cursor = 0;
    while (cursor < source.length) {
        START_TAG_PATTERN.lastIndex = cursor;
        const startMatch = START_TAG_PATTERN.exec(source);
        if (!startMatch) break;
        const start = startMatch.index;
        const bodyStart = start + startMatch[0].length;
        END_TAG_PATTERN.lastIndex = bodyStart;
        const endMatch = END_TAG_PATTERN.exec(source);
        const end = endMatch ? endMatch.index + endMatch[0].length : source.length;
        // 换行分隔符的处理以「不粘连正文、不留空片段」为准：
        //  - 思维链后面还有正文（正文甲\n<think>…</think>\n正文乙）：吃后导换行，
        //    留前导那个做正文分隔，剔除后正好是「正文甲\n正文乙」。
        //  - 思维链在文末（正文。\n<think>…</think>，无后导换行可吃）：改吃前导换行，
        //    否则会残留一个空行被 diff 当成"删掉为空"的片段。
        // 绝不同时吃前后两个换行——那会把两段正文之间的分隔一起吞掉造成粘连。
        let rangeStart = start;
        let rangeEnd = end;
        const hasTrailingNewline = source.startsWith('\r\n', end) || source[end] === '\n';
        if (hasTrailingNewline) {
            rangeEnd = end + (source.startsWith('\r\n', end) ? 2 : 1);
        } else {
            const leadingNewline = /(\r?\n)$/.exec(source.slice(0, start));
            if (leadingNewline) rangeStart = start - leadingNewline[0].length;
        }
        ranges.push({ start: rangeStart, end: rangeEnd });
        if (!endMatch) break;
        cursor = end;
    }
    // 相邻思维链块（中间只隔换行）的区间会相接，归并确保共享换行只剔除一次。
    return mergeRanges(ranges);
}

/**
 * 把所有原生思维链块从文本里去掉，留下可参与比较/计数的正文。
 * 用于手改检测等需要"忽略思维链"的口径；区间判定与 collectReasoningChainRanges 同源。
 * @param {string} text
 * @returns {string}
 */
export function omitReasoningChains(text) {
    const source = String(text ?? '');
    const ranges = collectReasoningChainRanges(source);
    if (ranges.length === 0) return source;
    let result = '';
    let cursor = 0;
    for (const range of ranges) {
        result += source.slice(cursor, range.start);
        cursor = range.end;
    }
    return result + source.slice(cursor);
}
