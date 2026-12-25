/**
 * 撤回所选的 DOM 采集与纯计算工具。
 *
 * 从 core 事件模块抽离：core 只负责事件编排与提交，
 * 这里负责「勾选项 -> 阶段文本」的换算，避免单文件继续膨胀。
 */
import { applyTextEdits, buildOffsetMap, computeSelectiveRevertedText } from './revertMerge.js';

const readNumber = (element, name) => {
    const raw = element?.getAttribute?.(`data-blai-${name}`);
    const value = raw === null || raw === undefined ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
};

/**
 * 给渲染出的差异项编号，并把同一处替换的 del/ins 归入同一项。
 * 序号在每次重渲染后按 DOM 顺序重建；文本不变时结果稳定。
 *
 * 配对按改写坐标，不看 DOM 相邻关系：一处替换的 del/ins 共享 newStart（改写落点），
 * 且 del.oldEnd === ins.oldStart。equal 文本、句子切分、来源筛选都会打断 sibling，
 * 靠 nextSibling 会把一处替换拆成两个 item（两个复选框），而只勾 del 那项撤销不生效。
 */
export function assignDiffRevertItemIds(contentEl) {
    if (!contentEl) return;
    const changes = Array.from(contentEl.querySelectorAll('del.blai-diff-change, ins.blai-diff-change'))
        .filter(node => ['ai', 'program'].includes(node.getAttribute('data-blai-diff-section')));

    // ins 侧按 section|newStart|oldStart 建索引，供 del 按落点精确找回配对。
    const insByKey = new Map();
    for (const node of changes) {
        if (node.tagName !== 'INS') continue;
        const section = node.getAttribute('data-blai-diff-section');
        const newStart = readNumber(node, 'new-start');
        const oldStart = readNumber(node, 'old-start');
        if (section === null || newStart === null || oldStart === null) continue;
        insByKey.set(`${section}|${newStart}|${oldStart}`, node);
    }

    const paired = new Set();
    let itemIndex = 0;
    for (const element of changes) {
        if (paired.has(element)) continue;
        let pair = null;
        if (element.tagName === 'DEL') {
            const section = element.getAttribute('data-blai-diff-section');
            const newStart = readNumber(element, 'new-start');
            const oldEnd = readNumber(element, 'old-end');
            if (section !== null && newStart !== null && oldEnd !== null) {
                const candidate = insByKey.get(`${section}|${newStart}|${oldEnd}`);
                if (candidate && !paired.has(candidate)) pair = candidate;
            }
        }
        const id = `blai-diff-item-${itemIndex++}`;
        const group = pair ? [element, pair] : [element];
        group.forEach((node, groupIndex) => {
            node.setAttribute('data-blai-revert-item', id);
            // 一处改写的 del/ins 只显示一个复选框：保留组首个节点的框，
            // 后续节点打标记让 CSS 隐藏框与勾号（下划线与删除线仍保留）。
            if (groupIndex > 0) node.classList.add('blai-diff-change-paired');
            else node.classList.remove('blai-diff-change-paired');
            paired.add(node);
        });
    }
}

/** 读取已勾选的差异项；同一项的 del/ins 只返回一条。 */
export function collectPickedDiffItems(contentEl) {
    if (!contentEl) return [];
    // 一次遍历建 id -> [del, ins] 索引；几百条差异时避免对每个勾选项重复 filter（O(n×m)）。
    const groupsById = new Map();
    for (const node of contentEl.querySelectorAll('[data-blai-revert-item]')) {
        const id = node.getAttribute('data-blai-revert-item');
        if (!id) continue;
        let group = groupsById.get(id);
        if (!group) { group = []; groupsById.set(id, group); }
        group.push(node);
    }
    // 搜索态会把不含命中的块设为 hidden；隐藏块里的勾选项不参与撤回。
    const picked = Array.from(contentEl.querySelectorAll('.blai-diff-change-picked'))
        .filter(element => !element.closest('[hidden]'));
    const items = [];
    const handled = new Set();
    for (const element of picked) {
        const id = element.getAttribute('data-blai-revert-item');
        if (id && handled.has(id)) continue;
        if (id) handled.add(id);
        const group = id ? (groupsById.get(id) || [element]) : [element];
        const del = group.find(node => node.tagName === 'DEL');
        const ins = group.find(node => node.tagName === 'INS');
        const anchor = del || ins || element;
        const oldStart = readNumber(del || anchor, 'old-start') ?? 0;
        const oldEnd = readNumber(del || anchor, 'old-end') ?? oldStart;
        const newStart = readNumber(ins || anchor, 'new-start') ?? 0;
        const newEnd = readNumber(ins || anchor, 'new-end') ?? newStart;
        items.push({
            section: anchor.getAttribute('data-blai-diff-section'),
            oldStart,
            oldEnd,
            newStart,
            newEnd,
            deletedText: del ? String(del.textContent || '') : '',
            insertedText: ins ? String(ins.textContent || '') : '',
        });
    }
    return items;
}

/**
 * 把勾选项换算成回退后的阶段文本与最终文本。
 * @returns {{original:string, aiText:string, programText:string, finalText:string}|null}
 */
export function computePickedRevert(items, meta, currentText) {
    if (!Array.isArray(items) || items.length === 0 || !meta) return null;
    const original = String(meta.originalMes ?? '');
    const aiText = meta.aiMes === null ? original : String(meta.aiMes);
    const programText = String(meta.programMes ?? '');
    const mapAiToProgram = meta.aiMes === null ? null : buildOffsetMap(aiText, programText);
    const programEdits = [];
    const aiEdits = [];

    for (const item of items) {
        if (item?.section !== 'ai' && item?.section !== 'program') continue;
        const deleted = String(item.deletedText ?? '');
        const inserted = String(item.insertedText ?? '');
        if (!deleted && !inserted) continue;
        if (item.section === 'program') {
            // 程序阶段：差异的新侧就是最终 Program 文本，坐标可直接用。
            programEdits.push({ start: item.newStart, end: item.newEnd, text: deleted });
        } else if (mapAiToProgram) {
            // AI 阶段：坐标落在 AI 文本上，先换算到 Program 文本。
            programEdits.push({
                start: mapAiToProgram(item.newStart),
                end: mapAiToProgram(item.newEnd),
                text: deleted,
            });
            aiEdits.push({ start: item.newStart, end: item.newEnd, text: deleted });
        }
    }
    if (programEdits.length === 0) return null;

    const revertedProgramText = applyTextEdits(programText, programEdits);
    if (revertedProgramText === programText) return null;
    const revertedAiText = aiEdits.length > 0 ? applyTextEdits(aiText, aiEdits) : aiText;
    const finalText = computeSelectiveRevertedText(currentText, programText, revertedProgramText);
    return {
        original,
        aiText: revertedAiText,
        programText: revertedProgramText,
        finalText,
    };
}
