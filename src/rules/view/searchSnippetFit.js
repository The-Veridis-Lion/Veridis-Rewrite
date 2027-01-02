/**
 * 规则搜索片段按容器实际宽度自适应裁剪（KWIC：关键词上下文片段）。
 * 桌面端空间够就显示全文、不加省略号；手机端围绕关键词取能放下的最大窗口，
 * 只在真正被裁的一侧标省略号。纯计算部分不依赖 DOM，便于回归断言。
 */
import { highlightSearchSnippet, RULE_SEARCH_SNIPPET_MAX } from './search.js';

const FIT_SAFETY_PX = 2;
const MARK_PADDING_PX = 4;
const MIN_CLIP_GAIN_PX = 6;

/** 去掉高亮标签后的可见文本宽度，另计每个 <mark> 的左右内边距。 */
function measureSnippetHtml(html, measureText) {
    const plain = String(html).replace(/<[^>]*>/g, '');
    const marks = (String(html).match(/<mark\b/g) || []).length;
    return measureText(plain) + marks * MARK_PADDING_PX;
}

/**
 * 在给定宽度下求能放下的最大字符预算。
 * 返回 Infinity 表示全文可完整显示（不需要任何省略号）。
 * measureText: (text) => 像素宽度；省略时退回默认 32 字符预算。
 */
export function computeSnippetBudget(rawText, keyword, availableWidth, measureText) {
    const raw = String(rawText ?? '');
    const needle = String(keyword ?? '').trim();
    if (typeof measureText !== 'function' || !Number.isFinite(availableWidth) || availableWidth <= 0) {
        return RULE_SEARCH_SNIPPET_MAX;
    }
    const limit = Math.max(raw.length, needle.length);
    const fullWidth = measureSnippetHtml(highlightSearchSnippet(raw, needle, limit), measureText);
    const fits = (budget) => measureSnippetHtml(highlightSearchSnippet(raw, needle, budget), measureText)
        <= availableWidth - FIT_SAFETY_PX;
    if (fits(limit)) return Infinity;

    let low = Math.max(1, needle.length);
    let high = limit - 1;
    let best = low;
    while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (fits(mid)) {
            best = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    // 省略号本身也占宽度：若裁剪省不出足够空间，宁可完整显示，避免「颧骨 → …骨」这类过度省略。
    const clippedWidth = measureSnippetHtml(highlightSearchSnippet(raw, needle, best), measureText);
    if (fullWidth - clippedWidth < MIN_CLIP_GAIN_PX) return Infinity;
    return best;
}

let sharedCanvas = null;

function createFontMeasurer(element) {
    if (typeof document === 'undefined' || !element?.ownerDocument?.defaultView) return null;
    const view = element.ownerDocument.defaultView;
    if (!sharedCanvas || sharedCanvas.ownerDocument !== element.ownerDocument) {
        sharedCanvas = element.ownerDocument.createElement('canvas');
    }
    const ctx = sharedCanvas.getContext?.('2d');
    if (!ctx) return null;
    const style = view.getComputedStyle(element);
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return (text) => ctx.measureText(text).width;
}

let snippetResizeObserver = null;

export function disconnectRuleSearchSnippetObserver() {
    if (snippetResizeObserver) {
        snippetResizeObserver.disconnect();
        snippetResizeObserver = null;
    }
}

/** 用完整原文测量自然宽度，避免上一次裁剪结果影响本轮分配。 */
function measureFullSnippet(node, measureText) {
    const raw = node.getAttribute('data-blai-snippet-raw') ?? '';
    const keyword = node.getAttribute('data-blai-snippet-keyword') ?? '';
    return measureSnippetHtml(highlightSearchSnippet(raw, keyword, raw.length), measureText);
}

/**
 * 按行给查找词 / 替换词分配宽度：
 * 短项保留自然宽度，不被另一侧的超长文本按比例连带压扁；只有真正超长的一侧才进入 KWIC 裁剪。
 * 箭头左右间距仍由 CSS gap 控制，这里只约束两端最大宽度。
 */
function fitRuleSearchPreviewRows(root) {
    const rows = root.querySelectorAll('.blai-rule-search-result-preview');
    rows.forEach((row) => {
        const src = row.querySelector('.blai-source[data-blai-snippet-raw]');
        const tgt = row.querySelector('.blai-target[data-blai-snippet-raw]');
        if (!src || !tgt) return;
        src.style.maxWidth = '';
        tgt.style.maxWidth = '';
        const view = row.ownerDocument.defaultView;
        const gap = Number.parseFloat(view.getComputedStyle(row).columnGap) || 0;
        const arrow = row.querySelector('.blai-arrow');
        const arrowWidth = arrow ? arrow.getBoundingClientRect().width : 0;
        const available = Math.max(0, row.clientWidth - arrowWidth - 2 * gap);
        const srcMeasure = createFontMeasurer(src);
        const tgtMeasure = createFontMeasurer(tgt);
        if (!srcMeasure || !tgtMeasure || available <= 0) return;
        const srcNatural = measureFullSnippet(src, srcMeasure);
        const tgtNatural = measureFullSnippet(tgt, tgtMeasure);
        if (srcNatural + tgtNatural <= available - 2 * FIT_SAFETY_PX) return;
        const shortShare = available * 0.45;
        const srcBudget = tgtNatural <= shortShare
            ? Math.max(shortShare, available - tgtNatural - 2 * FIT_SAFETY_PX)
            : srcNatural <= shortShare
                ? srcNatural
                : Math.floor(available * 0.55);
        const clampedSrc = Math.min(srcNatural, Math.max(1, srcBudget));
        const tgtBudget = Math.min(tgtNatural, Math.max(1, available - clampedSrc - 2 * FIT_SAFETY_PX));
        src.style.maxWidth = `${Math.floor(clampedSrc)}px`;
        tgt.style.maxWidth = `${Math.floor(tgtBudget)}px`;
    });
}

/** 重算容器内所有搜索片段；返回实际重算的元素数。分组名不参与裁剪，只处理查找词 / 替换词。 */
export function fitRuleSearchSnippets(root) {
    if (!root?.querySelectorAll || typeof window === 'undefined') return 0;
    const nodes = [...root.querySelectorAll('[data-blai-snippet-raw]')];
    // 每轮先恢复完整原文再量宽度，避免上一轮裁剪结果让 flex 收缩把短文本越裁越短。
    nodes.forEach((node) => {
        const raw = node.getAttribute('data-blai-snippet-raw') ?? '';
        const keyword = node.getAttribute('data-blai-snippet-keyword') ?? '';
        node.innerHTML = highlightSearchSnippet(raw, keyword, raw.length);
    });
    fitRuleSearchPreviewRows(root);
    let fitted = 0;
    nodes.forEach((node) => {
        const raw = node.getAttribute('data-blai-snippet-raw') ?? '';
        const keyword = node.getAttribute('data-blai-snippet-keyword') ?? '';
        const width = node.clientWidth;
        if (!width || width <= 0) return;
        const measureText = createFontMeasurer(node);
        if (!measureText) return;
        const budget = computeSnippetBudget(raw, keyword, width, measureText);
        node.innerHTML = budget === Infinity
            ? highlightSearchSnippet(raw, keyword, raw.length)
            : highlightSearchSnippet(raw, keyword, budget);
        fitted += 1;
    });
    return fitted;
}

/** 监听搜索结果容器宽度变化（窗口缩放、手机旋转、键盘弹起），保持双端适配。 */
export function observeRuleSearchSnippetFits(root) {
    disconnectRuleSearchSnippetObserver();
    if (!root || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    snippetResizeObserver = new ResizeObserver(() => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
            frame = 0;
            fitRuleSearchSnippets(root);
        });
    });
    snippetResizeObserver.observe(root);
}
