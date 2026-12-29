/**
 * 净化对比的正文搜索：在整个可见正文的文本节点里按内容匹配，高亮命中字符并联动逐条定位。
 * 搜索只在会话内有效；状态字段由 state.js 持有，这里负责 DOM 侧的查找与回显。
 *
 * 命中用临时 <mark> 包裹字符片段，不改动 del/ins 的元素与 data 属性，
 * 因此勾选撤回（data-blai-revert-item）与来源着色都不受影响；退出搜索时把 mark 拆回原文。
 */
import { diffRuntimeState } from './state.js';

/** 清掉上一轮的命中标记，把文本拆回原节点；normalize 合并包裹产生的相邻文本节点。 */
export function clearSearchMarks(contentEl) {
    if (!contentEl) return;
    contentEl.querySelectorAll('mark.blai-diff-search-hit').forEach((mark) => {
        const parent = mark.parentNode;
        if (!parent) return;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
    });
    contentEl.normalize();
}

// 小写转换改变长度时，按原字及其组合标记映射回 Range 使用的 UTF-16 坐标。
function getOriginalOffsets(source) {
    const offsets = [];
    for (const { 0: part, index } of source.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
        const width = part.toLocaleLowerCase().length;
        for (let i = 0; i < width; i++) offsets.push(width === part.length ? index + i : index);
    }
    offsets.push(source.length);
    return offsets;
}

/**
 * 收集正文里全部可见文本节点，按查询词找出所有命中并包裹 <mark>。
 * 大小写不敏感、中文按字逐位匹配；匹配只在单个文本节点内进行（跨 del/ins 元素边界的词不保证命中）。
 * 返回按 DOM 顺序排列的命中 mark 节点数组，供计数与逐条定位使用。
 */
export function findSearchHitMarks(contentEl, query) {
    clearSearchMarks(contentEl);
    const needle = String(query || '').trim().toLocaleLowerCase();
    if (!needle || !contentEl) return [];

    const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                return node.matches('.blai-diff-empty, .blai-diff-search-empty')
                    ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
            }
            return node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
    });

    const hits = [];
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const source = node.nodeValue;
        const text = source.toLocaleLowerCase();
        let offsets;
        let next = 0;
        while (next < text.length) {
            const at = text.indexOf(needle, next);
            if (at < 0) break;
            next = at + needle.length;
            if (text.length !== source.length) offsets ??= getOriginalOffsets(source);
            // 部分命中也标记整个原字，并跳过这个原字剩余的小写码元。
            while (offsets && next < text.length && offsets[next] === offsets[next - 1]) next++;
            hits.push({ node, start: offsets ? offsets[at] : at, end: offsets ? offsets[next] : next });
        }
    }

    // 逆序包裹以保留原偏移，再按正文顺序交给导航。
    if (!hits.length) return [];
    const range = document.createRange();
    const marks = [];
    for (let i = hits.length - 1; i >= 0; i--) {
        const { node, start, end } = hits[i];
        range.setStart(node, start);
        range.setEnd(node, end);
        const mark = document.createElement('mark');
        mark.className = 'blai-diff-search-hit';
        range.surroundContents(mark);
        marks.push(mark);
    }
    return marks.reverse();
}

/** 搜索态的计数回显；index 为命中序号（命中为空时固定 0/N）。 */
export function syncSearchCount() {
    const hits = diffRuntimeState.diffSearchIndexes;
    const raw = diffRuntimeState.diffSearchIndex;
    const index = hits.length === 0 ? -1 : Math.min(Math.max(raw, -1), hits.length - 1);
    diffRuntimeState.diffSearchIndex = index;
    const count = document.getElementById('blai-diff-search-count');
    if (count) count.textContent = `${index < 0 ? 0 : index + 1} / ${hits.length}`;
    const empty = hits.length === 0;
    const prev = document.getElementById('blai-diff-search-prev');
    const next = document.getElementById('blai-diff-search-next');
    if (prev) prev.disabled = empty;
    if (next) next.disabled = empty;
    return index;
}

/** 退出搜索态时清空查询与高亮，恢复常态导航的展示。 */
export function clearSearchState(contentEl) {
    diffRuntimeState.diffSearchMode = false;
    diffRuntimeState.diffSearchQuery = '';
    diffRuntimeState.diffSearchIndexes = [];
    diffRuntimeState.diffSearchIndex = -1;
    clearSearchMarks(contentEl);
    const input = document.getElementById('blai-diff-search-input');
    if (input) input.value = '';
    syncSearchCount();
}
