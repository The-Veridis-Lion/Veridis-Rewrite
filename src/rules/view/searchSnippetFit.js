/**
 * 规则搜索片段按容器实际宽度自适应裁剪（KWIC：关键词上下文片段）。
 * 桌面端空间够就显示全文、不加省略号；手机端围绕关键词取能放下的最大窗口，
 * 只在真正被裁的一侧标省略号。纯计算部分不依赖 DOM，便于回归断言。
 */
import { highlightSearchSnippet, RULE_SEARCH_SNIPPET_MAX } from './search.js';

const FIT_SAFETY_PX = 8;
const MARK_PADDING_PX = 4;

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

/**
 * 分组名可用宽度按父行扣除图标、标签、菜单按钮与间距算出。
 * 分组自身宽度随内容伸缩，不能直接取节点 clientWidth，否则裁短后宽度变小会自缩死循环。
 */
function getGroupNameAvailableWidth(node) {
    const group = node.parentElement;
    const head = group?.parentElement;
    if (!head || !group) return 0;
    const view = node.ownerDocument.defaultView;
    const headStyle = view.getComputedStyle(head);
    const groupStyle = view.getComputedStyle(group);
    const px = (value) => Number.parseFloat(value) || 0;
    const widthOf = (el) => (el ? el.getBoundingClientRect().width : 0);
    return head.clientWidth
        - widthOf(group.nextElementSibling)
        - px(headStyle.columnGap)
        - widthOf(group.querySelector(':scope > .blai-ico'))
        - widthOf(group.querySelector(':scope > .blai-tag'))
        - 2 * px(groupStyle.columnGap);
}

/** 重算容器内所有搜索片段；返回实际重算的元素数。 */
export function fitRuleSearchSnippets(root) {
    if (!root?.querySelectorAll || typeof window === 'undefined') return 0;
    const nodes = root.querySelectorAll('[data-blai-snippet-raw]');
    let fitted = 0;
    nodes.forEach((node) => {
        const raw = node.getAttribute('data-blai-snippet-raw') ?? '';
        const keyword = node.getAttribute('data-blai-snippet-keyword') ?? '';
        const width = node.classList.contains('blai-rule-search-result-group-name')
            ? getGroupNameAvailableWidth(node)
            : node.clientWidth;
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
