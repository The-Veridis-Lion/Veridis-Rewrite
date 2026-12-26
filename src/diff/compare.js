/** 按需的差异文档呈现与共享的深度净化文本原语；不涉及消息状态。 */
import { collectNonBodyRanges } from '../text/nonBody.js';
import { collectAiScopeSegments } from '../aiRewrite/matching.js';
import { splitDisplayIntoSentenceUnits, splitDisplayIntoParagraphUnits } from './sentenceBlocks.js';
import { buildOperationsFromHits } from './hitOperations.js';
import { getTextDiffOperations } from './textDiff.js';

export { getTextDiffOperations };

export function escapeHtml(value = '') {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** 删改标记的唯一 HTML 契约：contentHtml 由调用方按自己的转义规则准备好。 */
export function renderDiffChangeTag(type, contentHtml, section, extraAttrs = []) {
    const isDelete = type === 'delete';
    const tag = isDelete ? 'del' : 'ins';
    const attrs = [
        'class="blai-diff-change"',
        `data-blai-diff-type="${isDelete ? 'delete' : 'insert'}"`,
    ];
    if (['ai', 'program', 'manual'].includes(section)) attrs.push(`data-blai-diff-section="${section}"`);
    return `<${tag} ${[...attrs, ...extraAttrs].join(' ')}>${contentHtml}</${tag}>`;
}

function renderDiffOperation(operation, section) {
    if (!operation || !operation.text) return '';
    if (operation.unchangedReason) {
        const reason = operation.unchangedReason === 'boundary-risk'
            ? 'AI 未修改：回抄风险，保留原文' : 'AI 返回原文：需检查规则例外，未确认清理完成';
        return `<mark class="blai-diff-ai-unchanged" title="${reason}">${escapeHtml(operation.text)}</mark>`;
    }
    if (operation.type === 'delete' || operation.type === 'insert') {
        const extraAttrs = [];
        ['oldStart', 'oldEnd', 'newStart', 'newEnd'].forEach((key) => {
            if (Number.isFinite(Number(operation[key]))) extraAttrs.push(`data-blai-${key.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}="${Number(operation[key])}"`);
        });
        return renderDiffChangeTag(operation.type, escapeHtml(operation.text), section, extraAttrs);
    }
    return escapeHtml(operation.text);
}

/** 相邻的 del/ins 共用一个改写组容器：规则定位只把整组当成一个可点击锚点。 */
function renderChangeGroup(group) {
    return `<span class="blai-diff-change-group">${group.map(operation => renderDiffOperation(operation, operation.section)).join('')}</span>`;
}

function renderDiffOperations(operations = []) {
    const parts = [];
    for (let i = 0; i < operations.length;) {
        const operation = operations[i];
        if (!operation?.text || operation.type === 'equal') {
            if (operation?.text) parts.push(renderDiffOperation(operation, operation.section));
            i++;
            continue;
        }
        const group = [operation];
        let j = i + 1;
        while (j < operations.length
            && operations[j]?.text
            && operations[j].type !== 'equal'
            && operations[j].section === operation.section) {
            group.push(operations[j]);
            j++;
        }
        parts.push(renderChangeGroup(group));
        i = j;
    }
    return parts.join('');
}

/**
 * 把「相同文本先保留、再删除一份」的对齐改成「先删旧份、保留新份」。
 * old="极其极其" → new="极其" 的 Myer 对齐默认落在 equal("极其") + delete("极其")，
 * 视觉上像把保留项复制一份再划掉右边那份；把被删的那份挪到前面，
 * 才符合「旧份被删、用户留下的那份保留」的阅读顺序。
 */
function alignRepeatedDeletionLeft(operations) {
    const normalized = [];
    for (const operation of operations) {
        const previous = normalized[normalized.length - 1];
        if (operation.type === 'delete' && previous?.type === 'equal'
            && operation.text.length > 0 && previous.text.endsWith(operation.text)) {
            previous.text = previous.text.slice(0, -operation.text.length);
            if (!previous.text) normalized.pop();
            normalized.push(operation);
            normalized.push({ type: 'equal', text: operation.text });
            continue;
        }
        normalized.push(operation);
    }
    return normalized;
}

function projectDifferenceText(value) {
    const source = String(value ?? '');
    const spans = [];
    const parts = [];
    let sourceStart = 0;
    let offset = 0;
    // 比较投影阶段剔除三类"非正文载荷"：MVU 变量更新块、模型原生思维链块、
    // MVU 提示词模板注入的 <StatusPlaceHolderImpl/>。清单与手改计数共用同一出处
    // （见 text/nonBody.js），新增一类只改清单，两处口径不会错位。
    // 思维链（<think>/<thinking>/<think-nyae> 等）会被规则当正文整段删除，
    // 占位符由外部插件生成完毕时写入，两者参与比较都会在净化对比里冒出
    // "删掉为空"的占位片段或被记成手改。
    // 两侧文本都剔除、坐标仍映射回原文，片段/全文模式都不出现，撤回定位也不受影响。
    const omittedRanges = [
        ...collectNonBodyRanges(source),
        // 零长哨兵负责收尾剩余正文；mergeRanges 只保留 start < end，故在合并后单独追加。
        { start: source.length, end: source.length },
    ];
    for (const range of omittedRanges) {
        if (sourceStart < range.start) {
            const text = source.slice(sourceStart, range.start);
            spans.push({ sourceStart, start: offset, end: offset + text.length });
            parts.push(text);
            offset += text.length;
        }
        sourceStart = range.end;
    }
    return { text: parts.join(''), spans, sourceLength: source.length };
}

function getDifferencePairOperations(pair) {
    const oldProjection = projectDifferenceText(pair.oldText);
    const newProjection = projectDifferenceText(pair.newText);
    const sides = [
        { projection: oldProjection, prefix: 'old', skip: 'insert', index: 0, offset: 0 },
        { projection: newProjection, prefix: 'new', skip: 'delete', index: 0, offset: 0 },
    ];
    const runs = [];
    for (const operation of alignRepeatedDeletionLeft(getTextDiffOperations(oldProjection.text, newProjection.text))) {
        let cursor = 0;
        while (cursor < operation.text.length) {
            let length = operation.text.length - cursor;
            const coordinates = {};
            for (const side of sides) {
                const { spans, sourceLength } = side.projection;
                while (side.index < spans.length && spans[side.index].end <= side.offset) side.index++;
                const span = spans[side.index];
                coordinates[`${side.prefix}Start`] = span
                    ? span.sourceStart + side.offset - span.start : sourceLength;
                if (operation.type !== side.skip) length = Math.min(length, span.end - side.offset);
            }
            for (const side of sides) {
                const consumed = operation.type === side.skip ? 0 : length;
                coordinates[`${side.prefix}End`] = coordinates[`${side.prefix}Start`] + consumed;
                side.offset += consumed;
            }
            // 在两侧每个被省略的块处切分，保持每段原始偏移连续。
            runs.push({ ...operation, text: operation.text.slice(cursor, cursor + length), ...coordinates });
            cursor += length;
        }
    }
    return runs;
}

// 全文模式把多个阶段的差异合成一段时，需要把上一段的差异坐标映射到新阶段文本。
function sliceComposeOperation(op, from, to, offset = 0) {
    const isInsert = op.type === 'insert';
    const isDelete = op.type === 'delete';
    return {
        ...op,
        text: op.text.slice(from, to),
        oldStart: isInsert ? op.oldStart : op.oldStart + from,
        oldEnd: isInsert ? op.oldEnd : op.oldStart + to,
        newStart: op.newStart + (isDelete ? 0 : from) + offset,
        newEnd: op.newEnd + (isDelete ? 0 : to) + offset,
    };
}

function collectComposeRange(baseOps, state, start, end, output) {
    while (state.index < baseOps.length) {
        const op = baseOps[state.index];
        if (op.type === 'delete') {
            if (op.newStart < start) { state.index++; state.offset = 0; continue; }
            if (op.newStart > end) break;
            output.push(sliceComposeOperation(op, 0, op.text.length, state.mapping));
            state.index++; state.offset = 0;
            continue;
        }
        const opStart = op.newStart;
        const opEnd = op.newEnd;
        if (opEnd <= start) { state.index++; state.offset = 0; continue; }
        if (opStart >= end) break;
        const from = Math.max(state.offset, start - opStart);
        const to = Math.min(op.text.length, end - opStart);
        if (to > from) output.push(sliceComposeOperation(op, from, to, state.mapping));
        if (to >= op.text.length) { state.index++; state.offset = 0; }
        else { state.offset = to; break; }
    }
}

// 把下一阶段的差异作为 delta 叠加到当前差异流上，坐标始终落在该阶段文本。
function applyComposeDelta(baseOps, deltaOps, section) {
    const result = [];
    const state = { index: 0, offset: 0, mapping: 0 };
    let oldCursor = 0;
    let newCursor = 0;
    const emit = (start, end) => collectComposeRange(baseOps, state, start, end, result);
    for (const delta of deltaOps) {
        const start = delta.oldStart;
        const end = delta.oldEnd;
        emit(oldCursor, start);
        oldCursor = start;
        if (delta.type === 'insert') {
            result.push({
                type: 'insert', text: delta.text, section,
                oldStart: start, oldEnd: start,
                newStart: newCursor, newEnd: newCursor + delta.text.length,
            });
            newCursor += delta.text.length;
        } else if (delta.type === 'delete') {
            const removed = [];
            collectComposeRange(baseOps, state, start, end, removed);
            if (removed.length) {
                const first = removed[0];
                const last = removed[removed.length - 1];
                result.push({
                    type: 'delete', text: removed.map(op => op.text).join(''), section,
                    oldStart: first.oldStart, oldEnd: last.oldEnd,
                    newStart: start, newEnd: end,
                });
            }
        } else {
            emit(start, end);
            oldCursor = end;
            newCursor = delta.newEnd;
        }
        state.mapping = newCursor - oldCursor;
    }
    emit(oldCursor, Infinity);
    return result;
}

/** 全文模式专用的多阶段合成：原文 → AI → 程序 → 当前正文，只输出一段。 */
export function composeFullDiffOperations(stageOperations) {
    if (!stageOperations.length) return [];
    let composed = stageOperations[0].operations.map(op => ({ ...op, section: stageOperations[0].section }));
    for (let i = 1; i < stageOperations.length; i++) {
        composed = applyComposeDelta(composed, stageOperations[i].operations, stageOperations[i].section);
    }
    return composed;
}

/** 把相邻的 del/ins 包进同一个来源 span，筛选可隐藏单项，撤回配对仍在同一父节点。 */
function groupComposedOperations(operations) {
    const grouped = [];
    for (let i = 0; i < operations.length;) {
        const op = operations[i];
        if (op.type === 'equal') {
            grouped.push(op);
            i++;
            continue;
        }
        const section = op.section;
        const group = [op];
        let j = i + 1;
        while (j < operations.length && operations[j].type !== 'equal' && operations[j].section === section) {
            group.push(operations[j]);
            j++;
        }
        const html = renderChangeGroup(group);
        grouped.push({
            type: group.some(item => item.type === 'insert') ? 'insert' : 'delete',
            text: group.map(item => item.text).join(''),
            html, section, atomic: true,
            oldStart: group[0].oldStart, oldEnd: group[group.length - 1].oldEnd,
            newStart: group[0].newStart, newEnd: group[group.length - 1].newEnd,
        });
        i = j;
    }
    return grouped;
}

function sliceDisplayRun(run, start, end) {
    return {
        ...run,
        text: run.text.slice(start, end),
        oldStart: run.oldStart + (run.type === 'insert' ? 0 : start),
        oldEnd: run.oldStart + (run.type === 'insert' ? 0 : end),
        newStart: run.newStart + (run.type === 'delete' ? 0 : start),
        newEnd: run.newStart + (run.type === 'delete' ? 0 : end),
    };
}

// Split equal runs at original-stage coordinates, never search by repeated text.
function annotateUnchangedTargets(pair, operations) {
    if (pair.section !== 'ai' || !Array.isArray(pair.aiUnchanged)) return operations;
    const ranges = pair.aiUnchanged.filter(item => Number.isInteger(item?.start)
        && Number.isInteger(item?.end) && item.start >= 0 && item.end > item.start
        && item.end <= pair.oldText.length && ['boundary-risk', 'unchanged'].includes(item.reason));
    return operations.flatMap(run => {
        if (run.type !== 'equal') return [run];
        const overlapping = ranges.filter(range => range.start < run.oldEnd && range.end > run.oldStart);
        const cuts = [...new Set([0, run.text.length, ...overlapping.flatMap(range =>
            [Math.max(0, range.start - run.oldStart), Math.min(run.text.length, range.end - run.oldStart)])])].sort((a,b) => a-b);
        return cuts.slice(0,-1).map((start,index) => {
            const part = sliceDisplayRun(run, start, cuts[index+1]);
            const range = overlapping.find(range => range.start <= part.oldStart && range.end >= part.oldEnd);
            return range ? {...part, unchangedReason: range.reason} : part;
        });
    });
}

/**
 * 整段/片段渲染器。
 * @param {string[]|null} options.visibleSections 允许出现的来源；null 表示不过滤。
 * 筛选在生成 HTML 时就完成：不输出未选中来源的 del/ins，也不给外层块留隐藏类。
 */
export function renderDiffDocument(pairs, mode, { visibleSections = null } = {}) {
    const blocks = [];
    const sections = visibleSections === null ? null : new Set(visibleSections);
    const isVisible = operation => !sections
        || operation.type === 'equal'
        || sections.has(operation.section);
    const hasVisibleChange = operations => operations.some(operation => (operation.type !== 'equal' || operation.unchangedReason) && isVisible(operation));
    const stageOperations = pairs.map(pair => {
        // 程序段按命中痕迹直接生成 del(整段查找) + ins(整段替换)：一处命中一个撤回项，
        // 查找词整段删除线、替换词整段强调色，不存在字符级 diff 的公共字问题。
        // 命中不全或链式偏移时自洽校验失败，回退字符级 diff；AI / 手改段无命中痕迹，同样走字符级。
        const operations = pair.section === 'program' && Array.isArray(pair.ruleHits) && pair.ruleHits.length > 0
            ? buildOperationsFromHits(pair.oldText, pair.newText, pair.ruleHits, pair.section)
                ?? getDifferencePairOperations(pair)
            : getDifferencePairOperations(pair);
        return { section: pair.section, operations: !sections || sections.has(pair.section)
            ? annotateUnchangedTargets(pair, operations) : operations };
    });

    if (mode === 'full') {
        // 全文模式把各阶段差异合成同一段正文：程序改动与用户手改不再各起一段。
        // 合成仍用全部阶段，保证坐标不错位；只在输出时丢掉未选中的来源块。
        const composed = composeFullDiffOperations(stageOperations);
        if (!hasVisibleChange(composed)) return blocks;
        const grouped = groupComposedOperations(composed).filter(isVisible);
        const html = renderFullTextDiffBlocks(
            grouped,
            (operation) => operation.html ?? renderDiffOperation(operation, operation.section),
            {},
            { changesOnly: sections !== null },
        );
        if (html) blocks.push(html);
        return blocks;
    }

    // 片段模式与全文模式共用一次多阶段合成：程序改写与用户手改不再各起一段。
    // 合成用于保持撤回坐标，片段是否输出与片段内保留哪些 del/ins 都按可见来源决定。
    const composed = composeFullDiffOperations(stageOperations);
    if (!hasVisibleChange(composed)) return blocks;
    const finalPair = pairs[pairs.length - 1];
    const finalRanges = collectAiScopeSegments(finalPair.newText);
    const runs = composed
        .filter(operation => {
            if (operation.type !== 'equal' || !finalRanges.length) return true;
            const start = Number(operation.newStart);
            const end = Number(operation.newEnd);
            return !Number.isFinite(start) || !Number.isFinite(end)
                || finalRanges.some(range => range.start < end && range.end > start);
        })
        .map(operation => ({ ...operation }));
    // 片段档按段落切块（整段显示，换行保留为独立块）；
    // 逐句档按句子边界切块，引号内的边界推迟到引号闭合，避免对话引号被切碎。
    // 两档都只输出含可见改写的块，纯上下文不输出。
    const displayText = runs.map(run => run.text).join('');
    const units = mode === 'sentence'
        ? splitDisplayIntoSentenceUnits(displayText)
        : splitDisplayIntoParagraphUnits(displayText);
    let runIndex = 0;
    let runStart = 0;
    for (const unit of units) {
        const parts = [];
        while (runIndex < runs.length && runStart < unit.end) {
            const run = runs[runIndex];
            const runEnd = runStart + run.text.length;
            if (runEnd > unit.start) {
                parts.push(sliceDisplayRun(run, Math.max(0, unit.start - runStart), Math.min(run.text.length, unit.end - runStart)));
            }
            if (runEnd > unit.end) break;
            runStart = runEnd;
            runIndex++;
        }
        // 一个片段里可能同时有多个来源：只留下可见来源的 del/ins，
        // 上下文（equal）照常保留；没有任何可见改写时整段不输出。
        // 换行本身的 del/ins 渲染出来是空白卡片，不算可见改写，不能单独成块。
        const visibleParts = sections ? parts.filter(isVisible) : parts;
        if (visibleParts.some(part => (part.type !== 'equal' || part.unchangedReason) && part.text.trim())) {
            blocks.push(`<div class="blai-diff-snippet">${renderDiffOperations(visibleParts)}</div>`);
        }
    }
    return blocks;
}

/**
 * 全文按换行切成块。changesOnly 用于来源筛选：没有可见改写的纯上下文块不输出，
 * 避免出现「只选了 AI 却还显示整段原文」。深度清理等调用方保持默认全量。
 */
export function renderFullTextDiffBlocks(operations = [], renderOperation = renderDiffOperation, classNames = {}, { changesOnly = false } = {}) {
    const normalClassName = classNames.normal || 'blai-diff-full-normal';
    const modifiedClassName = classNames.modified || 'blai-diff-full-modified';
    const blocks = [];
    let currentParts = [];
    let currentHasChange = false;

    const flushBlock = () => {
        const html = currentParts.join('').trim();
        if (!html || (changesOnly && !currentHasChange)) {
            currentParts = [];
            currentHasChange = false;
            return;
        }

        const className = currentHasChange ? modifiedClassName : normalClassName;
        blocks.push(`<div class="${className}">${html}</div>`);
        currentParts = [];
        currentHasChange = false;
    };

    for (const operation of operations) {
        if (!operation || (!operation.text && operation.forceRender !== true)) continue;
        if (operation.atomic === true) {
            currentParts.push(renderOperation(operation));
            if (operation.type !== 'equal' || operation.unchangedReason) currentHasChange = true;
            continue;
        }
        const pieces = String(operation.text).split(/(\r?\n)/);
        for (const piece of pieces) {
            if (!piece) continue;
            if (/^\r?\n$/.test(piece)) {
                if (operation.type !== 'equal' && currentParts.length > 0) {
                    currentParts.push(renderOperation({ ...operation, text: piece }));
                    currentHasChange = true;
                }
                flushBlock();
                continue;
            }
            currentParts.push(renderOperation({ ...operation, text: piece }));
            if (operation.type !== 'equal' || operation.unchangedReason) currentHasChange = true;
        }
    }

    flushBlock();
    return blocks.join('');
}
