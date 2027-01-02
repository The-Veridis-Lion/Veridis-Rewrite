/**
 * 子规则「匹配测试」替换后预览的纯文本渲染：与 DOM 视图分离，便于单测。
 * 替换值走真实处理器 resolveProcessorReplacement（含 regex 的 $1/\n 展开）；
 * 三态统一：纯删除只输出 <del>、改写输出 <del> + <ins>、同文本不标记。
 */
import { resolveProcessorReplacement } from '../engine/patterns.js';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export function buildReplacementText(sample, matches, mode, replacements, replacementSeed = 0) {
    if (!matches.length) return { html: '', replacedCount: 0, isEmptyReplacement: false };
    // 替换列表为空即纯删除规则：按每项替换值为空串走同一套红删 / 绿增渲染，
    // 让用户直接看到哪些命中会被删掉，而不是只给一句抽象提示。
    const isEmptyReplacement = replacements.length === 0;
    const effective = isEmptyReplacement ? [''] : replacements;

    const drawable = matches.filter((m) => m.end > m.start).sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [];
    for (const match of drawable) {
        const last = merged[merged.length - 1];
        if (last && match.start <= last.end) last.end = Math.max(last.end, match.end);
        else merged.push({ ...match });
    }

    const kind = mode === 'regex' ? 'regex' : 'simple';
    let html = '';
    let cursor = 0;
    let replacedCount = 0;
    for (const match of merged) {
        html += escapeHtml(sample.slice(cursor, match.start));
        const original = sample.slice(match.start, match.end);
        const chosen = effective[(replacedCount + replacementSeed) % effective.length];
        // args 与 String.replace 回调参数同构（捕获组 + offset + input），由测试匹配处留存；
        // 合并区间可能吞掉后续命中，保留首个命中的捕获组用于 $1 展开。
        const args = Array.isArray(match.args) ? match.args : [];
        // 随机宏与替换项共用「命中序号 + seed」的确定性随机，避免每敲一个字宏值就乱跳；
        // 「换一组」改 seed 时宏值一起换，和替换项步调一致。
        const macroRandom = (() => {
            let call = 0;
            return () => ((replacedCount + replacementSeed + call++) * 0.6180339887) % 1;
        })();
        const replacement = String(resolveProcessorReplacement(
            { kind, replacements: [chosen] }, original, args, { random: macroRandom },
        ) ?? '');
        if (replacement === original) {
            html += escapeHtml(original);
        } else {
            // 纯删除只留 <del>，不输出空的 <ins>；改写才在右侧新增绿色文本。
            html += '<del class="blai-regex-replace-del">' + escapeHtml(original) + '</del>';
            if (replacement !== '') {
                html += '<ins class="blai-regex-replace-ins">' + escapeHtml(replacement) + '</ins>';
            }
        }
        replacedCount += 1;
        cursor = match.end;
    }
    html += escapeHtml(sample.slice(cursor));
    if (html.endsWith('\n')) html += ' ';
    return { html, replacedCount, isEmptyReplacement };
}
