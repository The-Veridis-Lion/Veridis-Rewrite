/**
 * 净化对比「撤回所选」回归护栏。
 *
 * 守护用户可见问题：撤回改写项后正文已还原，但旧规则命中痕迹仍按原口径
 * 套回已撤回区间，导致净化对比渲染「删除 X + 右侧新增 X」的幻影反向替换，
 * 并让这处再次撤回失效。
 *
 * 运行：npm test（已挂 pre-commit）；单跑 node --test tests/diff-selective-revert.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCompiledReplacementsWithTrackedRanges } from '../src/rules/engine/replace.js';
import { buildOperationsFromHits } from '../src/diff/hitOperations.js';
import { renderDiffDocument } from '../src/diff/compare.js';
import { computePickedRevert } from '../src/diff/pickRevert.js';
import { pruneRuleHitTraceForRevertedText } from '../src/diff/ruleHitTrace.js';

const TEXT = '她的额头中央印着一枚清晰的深紫色菱形印刻，浓密睫毛微微垂着，整个人遮着成熟女子特有的压迫感。她缓缓走去，肩上是洗得发白的长条形忍具包。';

const processors = [
    { kind: 'regex', regex: /微微/g, replacements: [''], source: { fingerprint: 'a', ruleName: '删微微' } },
    { kind: 'regex', regex: /整个人/g, replacements: ['整个大个人'], source: { fingerprint: 'b', ruleName: '加字' } },
    { kind: 'regex', regex: /洗得发白/g, replacements: [''], source: { fingerprint: 'c', ruleName: '删洗得发白' } },
];

function runProgram(text, procs = processors) {
    const collected = [];
    const { text: programMes } = applyCompiledReplacementsWithTrackedRanges(text, procs, [], {
        onRuleHit: hit => collected.push(hit),
    });
    const ruleHits = collected.map(hit => ({
        scopeStart: 0,
        start: hit.originalStart,
        originalEnd: hit.originalEnd,
        matchedText: hit.matchedText,
        replacement: hit.replacement,
        fingerprint: hit.fingerprint,
    }));
    return { programMes, ruleHits };
}

function diffHtml(originalMes, programMes, ruleHits, mode = 'snippet') {
    return renderDiffDocument([
        { section: 'ai', oldText: originalMes, newText: originalMes },
        { section: 'program', oldText: originalMes, newText: programMes, ruleHits },
        { section: 'manual', oldText: programMes, newText: programMes },
    ], mode).join('');
}

const countChanges = (html) => (html.match(/class="blai-diff-change"/g) || []).length;

test('撤回纯删除「微微」：正文还原，且净化对比不出现删除+右侧新增的幻影反向替换', () => {
    const { programMes, ruleHits } = runProgram(TEXT);
    const item = {
        section: 'program', oldStart: 25, oldEnd: 27, newStart: 25, newEnd: 25,
        deletedText: '微微', insertedText: '',
    };
    const meta = { originalMes: TEXT, aiMes: null, programMes, reverted: false };
    const reverted = computePickedRevert([item], meta, programMes);
    assert.ok(reverted, '撤回计算应成功');
    assert.equal(reverted.finalText, TEXT.replace('微微', '').replace('整个人', '整个大个人').replace('洗得发白', '').replace('浓密睫毛垂着', '浓密睫毛微微垂着'), '正文应精确还原「微微」');
    assert.ok(reverted.finalText.includes('浓密睫毛微微垂着'), '正文必须撤销成功并包含「微微」');

    const msg = { __blai_diff_rule_trace: { main: structuredClone(ruleHits) } };
    assert.equal(pruneRuleHitTraceForRevertedText(msg, TEXT, reverted.programText, 'main'), true, '应剔除已撤回的命中');
    assert.equal(msg.__blai_diff_rule_trace.main.length, ruleHits.length - 1, '只剔除被撤回的那条命中');

    for (const mode of ['full', 'snippet', 'sentence']) {
        const html = diffHtml(TEXT, reverted.programText, msg.__blai_diff_rule_trace.main, mode);
        assert.doesNotMatch(html, /<del[^>]*>微微<\/del>/, `${mode}: 已撤回的「微微」不应再被删除`);
        assert.doesNotMatch(html, /<ins[^>]*>微微<\/ins>/, `${mode}: 已撤回的「微微」不应在右侧新增`);
        assert.equal(countChanges(html), 3, `${mode}: 只剩两处有效改写（替换 del+ins、纯删除 del）`);
        assert.match(html, /<del[^>]*>整个人<\/del><ins[^>]*>整个大个人<\/ins>/, `${mode}: 未撤回的整词替换仍保留`);
    }
});

test('撤回替换项「整个人→整个大个人」：正文还原，且不产生反向替换', () => {
    const { programMes, ruleHits } = runProgram(TEXT);
    const item = {
        section: 'program', oldStart: 30, oldEnd: 33, newStart: 28, newEnd: 33,
        deletedText: '整个人', insertedText: '整个大个人',
    };
    const meta = { originalMes: TEXT, aiMes: null, programMes, reverted: false };
    const reverted = computePickedRevert([item], meta, programMes);
    assert.ok(reverted, '撤回计算应成功');
    assert.ok(reverted.finalText.includes('整个人遮着'), '正文必须恢复「整个人」');
    assert.ok(!reverted.finalText.includes('整个大个人'), '正文必须移除「整个大个人」');

    const msg = { __blai_diff_rule_trace: { main: structuredClone(ruleHits) } };
    assert.equal(pruneRuleHitTraceForRevertedText(msg, TEXT, reverted.programText, 'main'), true);
    for (const mode of ['full', 'snippet', 'sentence']) {
        const html = diffHtml(TEXT, reverted.programText, msg.__blai_diff_rule_trace.main, mode);
        assert.doesNotMatch(html, /<del[^>]*>整个大个人<\/del>/, `${mode}: 不出现反向删除替换词`);
        assert.doesNotMatch(html, /<ins[^>]*>整个人<\/ins>/, `${mode}: 不出现反向新增原词`);
        assert.match(html, /<del[^>]*>微微<\/del>/, `${mode}: 未撤回的纯删除仍保留`);
    }
});

test('同词多处命中：只撤回一处，另一处仍整词删除且无幻影新增', () => {
    const text = '她微微一笑，睫毛也微微垂着。';
    const { programMes, ruleHits } = runProgram(text, [
        { kind: 'regex', regex: /微微/g, replacements: [''], source: { fingerprint: 'a', ruleName: '删微微' } },
    ]);
    assert.equal(ruleHits.length, 2);
    const first = ruleHits[0];
    const item = {
        section: 'program', oldStart: first.start, oldEnd: first.originalEnd,
        newStart: first.start, newEnd: first.start, deletedText: '微微', insertedText: '',
    };
    const meta = { originalMes: text, aiMes: null, programMes, reverted: false };
    const reverted = computePickedRevert([item], meta, programMes);
    assert.ok(reverted);
    assert.equal(reverted.finalText, '她微微一笑，睫毛也垂着。', '仅第一处「微微」还原');

    const msg = { __blai_diff_rule_trace: { main: structuredClone(ruleHits) } };
    assert.equal(pruneRuleHitTraceForRevertedText(msg, text, reverted.programText, 'main'), true);
    assert.equal(msg.__blai_diff_rule_trace.main.length, 1, '只撤回第一处，第二处命中保留');
    assert.equal(msg.__blai_diff_rule_trace.main[0].start, ruleHits[1].start);

    const html = diffHtml(text, reverted.programText, msg.__blai_diff_rule_trace.main, 'snippet');
    assert.equal(countChanges(html), 1, '只剩第二处「微微」一条删除');
    assert.match(html, /<del[^>]*>微微<\/del>/);
    assert.doesNotMatch(html, /<ins[^>]*>微微<\/ins>/);
});

test('陈旧命中兜底：即便 trace 未清理，也不造出「删除 X + 右侧新增 X」', () => {
    const { programMes, ruleHits } = runProgram(TEXT);
    const item = {
        section: 'program', oldStart: 25, oldEnd: 27, newStart: 25, newEnd: 25,
        deletedText: '微微', insertedText: '',
    };
    const meta = { originalMes: TEXT, aiMes: null, programMes, reverted: false };
    const reverted = computePickedRevert([item], meta, programMes);
    assert.ok(reverted);

    const ops = buildOperationsFromHits(TEXT, reverted.programText, ruleHits, 'program');
    assert.ok(ops, '陈旧命中不应拖垮整段映射');
    assert.equal(ops.filter(op => op.type === 'delete' && op.text === '微微').length, 0, '不再凭空删除已还原的「微微」');
    assert.equal(ops.filter(op => op.type === 'insert' && op.text === '微微').length, 0, '不再在右侧凭空新增「微微」');
    assert.equal(
        ops.filter(op => op.type !== 'insert').map(op => op.text).join(''),
        TEXT,
        '原文侧必须严格重建',
    );
    assert.equal(
        ops.filter(op => op.type !== 'delete').map(op => op.text).join(''),
        reverted.programText,
        '新文侧必须严格重建',
    );
});
