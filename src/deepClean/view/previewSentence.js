/**
 * 深度清理预览「逐句」档的正文渲染。
 * 与净化对比同款口径：按句子边界切正文，含改写的句子单独成卡。
 * 深度清理的 blocks 是 equal/diff 交替，且 diff 块自带复选框与 blockIndex，
 * 不能像净化对比那样按 runs 任意切片。这里把 blocks 展平成 displayText 坐标，
 * 用同一套切句原语切出句子区间，再按坐标把 equal 文本切片、diff 块整块取回。
 * diff 块按起点归属到唯一句子（跨句的改写项不重复渲染），复选框与导航序号不乱。
 */
import { resolveReviewRunsText } from '../review.js';
import { deepCleanSafeHtml } from './selection.js';
import { splitDisplayIntoSentenceUnits } from '../../diff/sentenceBlocks.js';

/**
 * @param {Array} blocks equal/diff 交替的改写块
 * @param {(block, blockIndex) => string} renderChangeBlock diff 块渲染回调（带复选框）
 * @returns {string} 逐句档正文 HTML
 */
export function renderSentenceDiffDocument(blocks, renderChangeBlock) {
    const segments = [];
    let displayText = '';
    blocks.forEach((block, blockIndex) => {
        const text = block.type === 'equal'
            ? resolveReviewRunsText(block.runs)
            : (resolveReviewRunsText(block.newRuns) || resolveReviewRunsText(block.oldRuns));
        const start = displayText.length;
        displayText += text;
        segments.push({ block, blockIndex, start, end: displayText.length });
    });
    const units = splitDisplayIntoSentenceUnits(displayText);
    const sentences = [];
    for (const unit of units) {
        const parts = segments.filter(seg => seg.start < unit.end && seg.end > unit.start);
        if (!parts.some(seg => seg.block.type === 'diff')) continue;
        let html = '';
        for (const seg of parts) {
            if (seg.block.type === 'diff') {
                // 一个改写项只归属它起点的那句，避免跨句时重复渲染、复选框出现两次。
                if (seg.start < unit.start) continue;
                html += renderChangeBlock(seg.block, seg.blockIndex);
            } else {
                const text = resolveReviewRunsText(seg.block.runs);
                const from = Math.max(0, unit.start - seg.start);
                const to = Math.min(text.length, unit.end - seg.start);
                const slice = text.slice(from, to);
                if (slice) html += `<span class="blai-deep-clean-preview-equal">${deepCleanSafeHtml(slice)}</span>`;
            }
        }
        if (html) sentences.push(`<div class="blai-deep-clean-preview-snippet is-changed">${html}</div>`);
    }
    return `<div class="blai-diff-full-text blai-deep-clean-preview-diff is-snippet">${sentences.join('')}</div>`;
}
