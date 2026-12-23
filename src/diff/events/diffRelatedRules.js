/**
 * 相关规则：按净化时记录的实际命中痕迹精确定位，不再用相似度猜一整页候选。
 * 命中痕迹保存在消息独立字段里（ruleHitTrace.js）；找不到痕迹或规则已删时明确提示。
 * 从 core.js 拆出，这组函数不依赖弹窗闭包状态。
 */
import { getAppContext } from '../../host/appContext.js';
import { extensionName } from '../../settings/defaults.js';
import { getCurrentDiffIndex, getDiffComparisonForMessage } from '../state.js';
import { escapeHtml } from '../compare.js';
import {
    getRuleHitTrace,
    findHitsForChange,
    renderHitCandidate,
} from '../ruleHitTrace.js';
import { findRuleByFingerprint } from '../../rules/ruleIdentity.js';

function readDiffChangeNumber(element, name) {
    const raw = element?.getAttribute?.(`data-blai-${name}`);
    const value = raw === null || raw === undefined ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
}

function getAdjacentDiffChangeElement(element, direction) {
    const node = element?.[direction];
    return node?.nodeType === Node.ELEMENT_NODE
        && node.matches('del.blai-diff-change, ins.blai-diff-change')
        && node.getAttribute('data-blai-diff-section') === element.getAttribute('data-blai-diff-section') ? node : null;
}

/** 一个改写组里的 del/ins；没有组时退回单节点，兼容未走新渲染路径的 DOM。 */
function getChangeNodesForElement(element) {
    const group = element?.closest?.('.blai-diff-change-group');
    if (group) return [...group.querySelectorAll('del.blai-diff-change, ins.blai-diff-change')];
    return element?.matches?.('del.blai-diff-change, ins.blai-diff-change') ? [element] : [];
}

/**
 * 差异渲染完成后调用：同一条规则命中只保留一个唯一锚点。
 * 相邻的 del/ins 已由渲染层包进 .blai-diff-change-group，这里再按原文坐标归并；
 * 没有命中痕迹的旧消息退化为整组可点，但不会产生一组内两个点击区。
 */
export function prepareRuleLocationAnchors(root, msg) {
    if (!root) return;
    const groups = [...root.querySelectorAll('.blai-diff-change-group')];
    if (groups.length === 0) return;
    groups.forEach((group) => group.classList.remove('blai-diff-change-anchor'));

    const trace = getRuleHitTrace(msg);
    if (trace.length === 0) {
        groups.forEach((group) => group.classList.add('blai-diff-change-anchor'));
        return;
    }

    const entries = groups.map((element, order) => {
        const nodes = getChangeNodesForElement(element);
        const starts = nodes.map((node) => readDiffChangeNumber(node, 'old-start')).filter(Number.isFinite);
        const ends = nodes.map((node) => readDiffChangeNumber(node, 'old-end')).filter(Number.isFinite);
        const oldStart = starts.length > 0 ? Math.min(...starts) : NaN;
        const oldEnd = ends.length > 0 ? Math.max(...ends) : oldStart;
        return {
            element,
            order,
            oldStart,
            oldEnd,
            deletedText: nodes.filter((node) => node.tagName === 'DEL').map((node) => node.textContent || '').join(''),
            insertedText: nodes.filter((node) => node.tagName === 'INS').map((node) => node.textContent || '').join(''),
        };
    });

    const chosen = new Set();
    for (const hit of trace) {
        const matched = String(hit.matchedText || '');
        if (!matched) continue;
        const hitStart = (Number(hit.scopeStart) || 0) + (Number(hit.start) || 0);
        const hitEnd = hitStart + matched.length;
        const replacement = String(hit.replacement || '');
        let best = null;
        let bestScore = -Infinity;
        for (const entry of entries) {
            const overlap = Math.min(entry.oldEnd, hitEnd) - Math.max(entry.oldStart, hitStart);
            if (!(overlap > 0)) continue;
            const exact = (matched && entry.deletedText === matched) || (replacement && entry.insertedText === replacement);
            const score = (exact ? 10000 : 0) + overlap * 10 - entry.order;
            if (score > bestScore) {
                bestScore = score;
                best = entry;
            }
        }
        if (best) chosen.add(best.element);
    }
    chosen.forEach((element) => element.classList.add('blai-diff-change-anchor'));
}

function getContextWindow(text = '', start = 0, end = start, radius = 160) {
    const source = String(text || '');
    const safeStart = Math.max(0, Math.min(source.length, Number(start) || 0));
    const safeEnd = Math.max(safeStart, Math.min(source.length, Number(end) || safeStart));
    return source.slice(Math.max(0, safeStart - radius), Math.min(source.length, safeEnd + radius));
}

function buildDiffChangeFromElement(element) {
    const index = getCurrentDiffIndex();
    const nodes = getChangeNodesForElement(element);
    const primary = element?.matches?.('del.blai-diff-change, ins.blai-diff-change') ? element : nodes[0] || element;
    const section = primary?.closest('[data-blai-diff-section]')?.getAttribute('data-blai-diff-section')
        || element?.closest('[data-blai-diff-section]')?.getAttribute('data-blai-diff-section');
    const pair = getDiffComparisonForMessage(index, section);
    if (!pair || !primary) return null;

    const clickedType = primary.getAttribute('data-blai-diff-type') || (primary.tagName === 'DEL' ? 'delete' : 'insert');
    let pairedDelete = primary.tagName === 'DEL' ? primary : null;
    let pairedInsert = primary.tagName === 'INS' ? primary : null;
    if (nodes.length > 1) {
        pairedDelete = nodes.find((node) => node.tagName === 'DEL') || pairedDelete;
        pairedInsert = nodes.find((node) => node.tagName === 'INS') || pairedInsert;
    } else {
        const previousChange = getAdjacentDiffChangeElement(primary, 'previousSibling');
        const nextChange = getAdjacentDiffChangeElement(primary, 'nextSibling');
        if (!pairedDelete) pairedDelete = previousChange?.tagName === 'DEL' ? previousChange : null;
        if (!pairedInsert) pairedInsert = nextChange?.tagName === 'INS' ? nextChange : null;
    }
    const oldStart = readDiffChangeNumber(pairedDelete || primary, 'old-start') ?? readDiffChangeNumber(primary, 'old-start') ?? 0;
    const oldEnd = readDiffChangeNumber(pairedDelete || primary, 'old-end') ?? oldStart;
    const newStart = readDiffChangeNumber(pairedInsert || primary, 'new-start') ?? readDiffChangeNumber(primary, 'new-start') ?? 0;
    const newEnd = readDiffChangeNumber(pairedInsert || primary, 'new-end') ?? newStart;
    const deletedText = pairedDelete ? String(pairedDelete.textContent || '') : (clickedType === 'delete' ? String(primary.textContent || '') : '');
    const insertedText = pairedInsert ? String(pairedInsert.textContent || '') : (clickedType === 'insert' ? String(primary.textContent || '') : '');
    const clickedText = nodes.length > 1 && deletedText && insertedText
        ? `${deletedText}→${insertedText}`
        : String(element.textContent || primary.textContent || '');

    return {
        clickedType,
        clickedText,
        deletedText,
        insertedText,
        beforeText: deletedText,
        afterText: insertedText,
        oldStart,
        oldEnd,
        newStart,
        newEnd,
        oldSourceText: pair.oldText || '',
        oldContext: getContextWindow(pair.oldText || '', oldStart, oldEnd),
        newContext: getContextWindow(pair.newText || '', newStart, newEnd),
    };
}

/** 弹窗 header 已有唯一标题「规则定位」，这里只渲染被定位的原文片段，不再重复加标题。 */
function buildClickedHead(clickedText) {
    return `<span class="blai-diff-related-clicked"><span class="blai-diff-related-clicked-label">定位片段</span><code class="blai-diff-related-clicked-text">${escapeHtml(clickedText || '（空）').slice(0, 120)}</code></span>`;
}

function setRelatedBody(headHtml, noteHtml, listHtml = '') {
    const $body = $('#blai-diff-related-body');
    if (!$body.length) return;
    $body.html(`
            <div class="blai-diff-related-head">${headHtml}</div>
            <div class="blai-diff-related-note">${noteHtml}</div>
            ${listHtml ? `<div class="blai-diff-related-list">${listHtml}</div>` : ''}
        `);
    $('#blai-diff-related-modal').css('display', 'flex');
}

function showNotFound(clickedText, reason) {
    setRelatedBody(buildClickedHead(clickedText), escapeHtml(reason));
}

export function showRelatedRulesForDiffElement(element) {
    const change = buildDiffChangeFromElement(element);
    if (!change) return;
    const { chat } = getAppContext();
    const index = getCurrentDiffIndex();
    const msg = Array.isArray(chat) ? chat[index] : null;
    const trace = getRuleHitTrace(msg);
    if (trace.length === 0) {
        showNotFound(change.clickedText, '这条消息没有规则命中记录（旧版本净化或 AI 改写），无法精确定位。');
        return;
    }

    const hits = findHitsForChange(trace, change);
    if (hits.length === 0) {
        showNotFound(change.clickedText, '该片段没有匹配的规则命中记录，可能由手动编辑或 AI 改写产生。');
        return;
    }

    const rules = getAppContext().extension_settings?.[extensionName]?.rules || [];
    const located = hits.map((hit) => findRuleByFingerprint(rules, hit.fingerprint));
    const items = hits.map((hit, itemIndex) => renderHitCandidate(
        hit,
        !!located[itemIndex],
        located[itemIndex]?.ruleIndex,
        located[itemIndex]?.subRuleIndex,
    )).join('');

    const allMissing = located.every((entry) => !entry);
    const note = allMissing
        ? '这些规则已失效，无法打开：可能是规则被删除或修改，也可能是预设被改动或换成了其他预设。'
        : '以下是实际改写该片段的规则，点击即可打开。';
    setRelatedBody(buildClickedHead(change.clickedText), note, items);
}
