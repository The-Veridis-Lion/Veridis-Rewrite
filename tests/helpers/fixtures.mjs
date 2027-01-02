/**
 * 回归测试公共夹具与断言。
 *
 * 仅供 tests/*.test.mjs 使用，不随插件发布；把两份回归文件里重复的
 * 命中构造、operations 不变量与渲染垫片收在一处，避免各自演化出不同口径。
 */
import assert from 'node:assert/strict';
import { buildOperationsFromHits } from '../../src/diff/hitOperations.js';
import { getTextDiffOperations, renderDiffDocument } from '../../src/diff/compare.js';

export const hit = (matchedText, start, replacement, originalEnd = start + matchedText.length, scopeStart = 0) => ({
    matchedText, start, replacement, originalEnd, scopeStart,
});

export function buildOps(oldText, newText, hits, section = 'program') {
    return buildOperationsFromHits(oldText, newText, hits, section);
}

/** 不变量：重建两侧文本必须与真实 pair 完全一致，且 del/ins 成对紧邻。 */
export function assertOpsInvariants(operations, oldText, newText, label) {
    assert.ok(Array.isArray(operations), `${label}: 命中映射不应返回 null`);
    assert.equal(operations.filter(op => op.type !== 'insert').map(op => op.text).join(''), oldText, `${label}: 重建原文不一致`);
    assert.equal(operations.filter(op => op.type !== 'delete').map(op => op.text).join(''), newText, `${label}: 重建新文不一致`);
    let lastOld = 0;
    let lastNew = 0;
    for (const op of operations) {
        assert.equal(op.oldStart, lastOld, `${label}: 原文坐标必须连续`);
        assert.equal(op.newStart, lastNew, `${label}: 新文坐标必须连续`);
        if (op.type !== 'insert') lastOld += op.text.length;
        if (op.type !== 'delete') lastNew += op.text.length;
    }
    assert.equal(lastOld, oldText.length, `${label}: 原文游标必须走完`);
    assert.equal(lastNew, newText.length, `${label}: 新文游标必须走完`);
}

export function assertWholePair(operations, deleted, inserted, label) {
    const index = operations.findIndex(op => op.type === 'delete' && op.text === deleted);
    assert.ok(index >= 0, `${label}: 缺少整段删除 ${deleted}`);
    const next = operations[index + 1];
    if (!inserted) {
        assert.ok(!next || next.type !== 'insert' || !next.text, `${label}: ${deleted} 应为纯删除`);
        return;
    }
    assert.equal(next?.type, 'insert', `${label}: ${deleted} 后缺少插入`);
    assert.equal(next.text, inserted, `${label}: ${deleted} 的替换词应为 ${inserted}`);
}

export function diffHtml(pair, mode = 'full', section = 'program') {
    return renderDiffDocument([{ section, ...pair }], mode).join('');
}

/** 生产环境比较走浏览器 Worker；Node 测试用同一份 compare.js 纯函数替代传输层，不改生产代码。 */
export function installNodeDiffWorker() {
    if (typeof globalThis.Worker !== 'undefined') return;
    globalThis.Worker = class NodeDiffWorker {
        constructor() { this.onmessage = null; this.onerror = null; }
        postMessage(data) {
            queueMicrotask(() => {
                try {
                    const result = data.kind === 'document'
                        ? renderDiffDocument(data.pairs, data.mode, { visibleSections: data.visibleSections })
                        : data.pairs.map(pair => getTextDiffOperations(pair.oldText, pair.newText));
                    this.onmessage?.({ data: { result } });
                } catch (error) {
                    this.onmessage?.({ data: { error: error.message } });
                }
            });
        }
        terminate() {}
    };
}
