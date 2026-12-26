/**
 * 替换文本里的酒馆风格随机宏：{{random::a::b::c}}。
 *
 * 语法与酒馆 core-macros 的 random 一致：双花括号 + `random::` 前缀 + `::` 分隔的候选。
 * 用户把宏写进替换栏时，由本模块在替换解析层展开，随机挑一个候选写进正文。
 * 一个替换串里可有多个宏，各自独立随机（如两段 macro 拼接得到 3×3 组合）。
 *
 * 随机值接入流式选择记忆（streamingChoices），保证流式重算的每一帧与最终结果
 * 对同一个宏挑到同一个值，不会「预览一个、定稿另一个」。记忆以「替换串 + 宏序号」
 * 为身份：替换项本身若也随机（多行替换），其选中值作为替换串的一部分参与区分，
 * 所以不同替换项里的同名宏互不串味。
 *
 * 安全降级：格式不合法、无候选、只有单项时原样/单项返回，绝不抛错打断替换链。
 */

const MACRO_PATTERN = /\{\{random::([^{}]*)\}\}/g;

/** 解析一个宏体为候选数组；候选按 `::` 切分、去空白、丢弃空项。 */
export function parseRandomCandidates(body = '') {
    return String(body).split('::').map((item) => item.trim()).filter((item) => item.length > 0);
}

/**
 * 从 choices 记忆里取一个值，没有就现随机一个并记下。
 * key 由调用方给出（替换串 + 宏序号），保证跨帧稳定、跨宏独立。
 */
function rememberPick(choices, key, total, fallbackRandom) {
    if (!choices || !Array.isArray(choices.previous) || !Array.isArray(choices.next)) {
        return Math.floor(fallbackRandom() * total);
    }
    const existing = choices.previous.find((choice) => choice.macroKey === key);
    if (existing && Number.isInteger(existing.macroIndex) && existing.macroIndex >= 0 && existing.macroIndex < total) {
        choices.next.push(existing);
        return existing.macroIndex;
    }
    const fresh = { macroKey: key, macroIndex: Math.floor(fallbackRandom() * total) };
    choices.next.push(fresh);
    return fresh.macroIndex;
}

/**
 * 展开替换串里的全部 random 宏。
 * @param {string} text 替换文本（可能含 0~n 个宏）
 * @param {object} options 可含 streamingChoices / random 注入随机源（便于测试确定性）
 * @returns {string} 展开后的替换文本
 */
export function expandRandomMacros(text, options = {}) {
    const source = String(text ?? '');
    if (!source.includes('{{random::')) return source;
    const choices = options?.streamingChoices;
    const fallbackRandom = typeof options?.random === 'function' ? options.random : Math.random;
    let macroIndex = 0;
    return source.replace(MACRO_PATTERN, (whole, body) => {
        const candidates = parseRandomCandidates(body);
        const currentIndex = macroIndex++;
        if (candidates.length === 0) return '';
        if (candidates.length === 1) return candidates[0];
        const key = `${source}#${currentIndex}`;
        const picked = rememberPick(choices, key, candidates.length, fallbackRandom);
        return candidates[picked] ?? candidates[0];
    });
}

/** 替换串是否含 random 宏（供上层跳过无宏路径）。 */
export function hasRandomMacro(text) {
    return /\{\{random::[^{}]*\}\}/.test(String(text ?? ''));
}
