/**
 * 净化对比 / 深度清理双模块回归断言。
 *
 * 守护三类用户可见问题，改动命中映射、撤回渲染或作用域断言后立刻暴露：
 *   A. 声音描写（纯删除 + 断言保留）：不得凭空出现 <ins> 或幻影删除线；
 *   B. 替换类（身躯→身体）：必须整词 del + ins，不许只划「躯」写「体」；
 *   C. 撤回类：撤回后精确还原原文，同文本替换不出现「删除线 + 右侧再生」。
 *
 * 运行：npm test（已挂 pre-commit）；单跑 node --test tests/diff-deepclean-regression.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRevertedText } from '../src/diff/revertMerge.js';
import { applyCompiledReplacementsWithTrackedRanges } from '../src/rules/engine/replace.js';
import { processDeepCleanProgramCandidates } from '../src/deepClean/programProcessing.js';
import {
    createDeepCleanReviewSession,
    getProgramRewriteOperations,
    resolveReviewRunsText,
    resolveDeepCleanReviewedText,
    selectDeepCleanReviewBlock,
} from '../src/deepClean/review.js';
import {
    createDeepCleanPreviewSession,
    listRevertedBlocks,
    toggleDeepCleanPreviewBlock,
    revertedBlockCount,
} from '../src/deepClean/preview.js';
import { resolveFinalProposedText } from '../src/deepClean/aiProcessing.js';
import { assertOpsInvariants, buildOps, diffHtml, installNodeDiffWorker } from './helpers/fixtures.mjs';

// 仍完整覆盖 createDeepCleanReviewSession 的审核块构造链路。
installNodeDiffWorker();

const soundProcessor = {
    kind: 'regex',
    // 删除类规则：只靠 lookahead 保留后面的「，“」/「：“」，replacement 为空。
    regex: /[,，](?:带着|[\u4e00-\u9fff]*[声尾鼻嗓字]音|语[气调速])[\u4e00-\u9fff、]*(?=[.。]|[,，:：][“「"])/g,
    replacements: [''],
    source: { fingerprint: 'sound', ruleName: '修剪·声音描写' },
};
const bodyProcessor = {
    kind: 'regex',
    regex: /身躯|躯体/g,
    replacements: ['身体'],
    source: { fingerprint: 'body', ruleName: '词汇替换·人体' },
};
const identityProcessor = {
    kind: 'regex',
    regex: /紧紧/g,
    replacements: ['紧紧'],
    source: { fingerprint: 'identity', ruleName: '同文本替换' },
};

function runProgram(text, processors) {
    const hits = [];
    const { text: newText } = applyCompiledReplacementsWithTrackedRanges(text, processors, [], {
        onRuleHit: hit => hits.push(hit),
    });
    return {
        oldText: text,
        newText,
        ruleHits: hits.map(h => ({
            start: h.originalStart,
            originalEnd: h.originalEnd,
            matchedText: h.matchedText,
            replacement: h.replacement,
            ruleName: h.ruleName,
        })),
    };
}

function makeDeepCleanRun(originalText, processors) {
    const input = { processingMode: 'program', processingSemantics: { aiRewriteEnabled: false } };
    const contentItems = [{ originalText, programEligible: true }];
    const scanResult = {
        affectedItemIndexes: [0],
        compiledSemantics: { programProcessors: processors, aiMatchers: [] },
    };
    const programProposedResults = processDeepCleanProgramCandidates(input, contentItems, scanResult, [0]);
    return { input, contentItems, scanResult, programProposedResults };
}

function makeRevertedPreview(original, proposed, blockIndex = 1) {
    const reverted = new Set([blockIndex]);
    const preview = {
        mode: 'program',
        revertedBlocks: new Map([[0, reverted]]),
        itemIndexes: [0],
        diffCache: new Map([['program:0', {
            session: {
                reviewItems: [{
                    blocks: [
                        { type: 'equal', runs: [{ source: 'original', text: '他' }] },
                        { type: 'diff', oldRuns: [{ source: 'baseline', text: original }], newRuns: [{ source: 'baseline', text: proposed }], active: 'old' },
                    ],
                }],
            },
        }]]),
    };
    return { preview, reverted };
}

// ---------- A. 声音描写（纯删除 + 断言保留）· 净化对比 ----------

const soundSamples = [
    { raw: '1 ，声音啦啦啦，“', expected: '1 ，“', kept: '，“' },
    { raw: '2 ，声音啦啦啦：“', expected: '2 ：“', kept: '：“' },
];

for (const sample of soundSamples) {
    test(`净化对比 · 声音描写纯删除「${sample.raw}」无替换痕迹`, () => {
        const pair = runProgram(sample.raw, [soundProcessor]);
        assert.equal(pair.newText, sample.expected, '正文实际效果应保持断言保留的标点');
        assert.equal(pair.ruleHits.length, 1, '应只命中一处');
        assert.equal(pair.ruleHits[0].replacement, '', '该规则是删除类，替换为空');
        const ops = buildOps(pair.oldText, pair.newText, pair.ruleHits, 'program');
        assertOpsInvariants(ops, pair.oldText, pair.newText, sample.raw);
        assert.deepEqual(
            ops.filter(op => op.type !== 'equal').map(op => `${op.type}:${op.text}`),
            ['delete:，声音啦啦啦'],
            '只允许整段删除命中文本',
        );
        assert.ok(ops.some(op => op.type === 'equal' && op.text.includes(sample.kept)), '断言保留的内容必须整体 equal');
        for (const mode of ['full', 'snippet', 'sentence']) {
            const html = diffHtml(pair, mode);
            assert.match(html, /<del[^>]*>，声音啦啦啦<\/del>/, `${mode}: 命中文本应整段删除线`);
            assert.doesNotMatch(html, /<ins[^>]*>/, `${mode}: 纯删除不得出现插入痕迹`);
            assert.doesNotMatch(html, /<del[^>]*>，<\/del>/, `${mode}: 不得出现幻影逗号删除`);
        }
        assert.equal(computeRevertedText(pair.newText, pair.newText, pair.oldText), pair.oldText, '撤回后应精确还原原文');
    });
}

test('净化对比 · 两行声音描写同时命中时各自独立，不误合成整段', () => {
    const pair = runProgram('1 ，声音啦啦啦，“\n2 ，声音啦啦啦：“', [soundProcessor]);
    const ops = buildOps(pair.oldText, pair.newText, pair.ruleHits, 'program');
    assertOpsInvariants(ops, pair.oldText, pair.newText, '两行声音描写');
    assert.deepEqual(
        ops.filter(op => op.type !== 'equal').map(op => `${op.type}:${op.text}`),
        ['delete:，声音啦啦啦', 'delete:，声音啦啦啦'],
        '两处命中应各自独立删除',
    );
    assert.ok(ops.some(op => op.type === 'equal' && op.text === '，“\n2 '), '未命中的中间正文必须完整保留');
    assert.doesNotMatch(diffHtml(pair), /<ins[^>]*>/, '不得出现替换痕迹');
});

// ---------- B. 替换类（身躯→身体）· 净化对比 ----------

test('净化对比 · 身躯→身体整词删除线 + 强调色，不共用单字', () => {
    const pair = runProgram('他身躯一震，低声道：“别动。”', [bodyProcessor]);
    assert.equal(pair.newText, '他身体一震，低声道：“别动。”');
    const ops = buildOps(pair.oldText, pair.newText, pair.ruleHits, 'program');
    assertOpsInvariants(ops, pair.oldText, pair.newText, '身躯→身体');
    const del = ops.find(op => op.type === 'delete' && op.text === '身躯');
    assert.ok(del, '「身躯」必须整段删除线，不能只划「躯」');
    assert.equal(ops[ops.indexOf(del) + 1]?.text, '身体', '「身体」必须整段插入');
    for (const mode of ['full', 'snippet', 'sentence']) {
        assert.match(diffHtml(pair, mode), /<del[^>]*>身躯<\/del><ins[^>]*>身体<\/ins>/, `${mode}: 必须整词成对`);
    }
    assert.equal(computeRevertedText(pair.newText, pair.newText, pair.oldText), pair.oldText, '撤回后应精确还原原文');
    assert.equal(computeRevertedText('他身体一震（手改）', pair.newText, pair.oldText), '他身躯一震（手改）', '撤回不得覆盖用户手改');
});

// ---------- C. 深度清理 · 三类场景的审核块、撤回与已撤回项 ----------

test('深度清理 · 声音描写与身躯→身体审核块整词，逐块撤回还原原文', async () => {
    for (const { processors, raw, expected, diffPairs } of [
        { processors: [soundProcessor], raw: '1 ，声音啦啦啦，“', expected: '1 ，“', diffPairs: [['，声音啦啦啦', '']] },
        { processors: [bodyProcessor], raw: '他身躯一震', expected: '他身体一震', diffPairs: [['身躯', '身体']] },
    ]) {
        const run = makeDeepCleanRun(raw, processors);
        const session = await createDeepCleanReviewSession(run, [0]);
        const blocks = session.reviewItems[0].blocks;
        const diffs = blocks.filter(block => block.type === 'diff');
        assert.equal(diffs.length, diffPairs.length, `${raw}: 一处命中一个 diff 块`);
        assert.deepEqual(
            diffs.map(block => [resolveReviewRunsText(block.oldRuns), resolveReviewRunsText(block.newRuns)]),
            diffPairs,
            `${raw}: 审核块必须与整词命中一致`,
        );
        assert.equal(resolveFinalProposedText(run, 0), expected, `${raw}: 最终写入文本`);
        const ops = getProgramRewriteOperations(run, 0, raw, expected);
        assertOpsInvariants(ops, raw, expected, `${raw}: 深度清理 operations`);
        assert.equal(resolveDeepCleanReviewedText(session, 0), expected, `${raw}: 未撤回态`);
        for (let index = 0; index < blocks.length; index++) {
            if (blocks[index].type === 'diff') selectDeepCleanReviewBlock(session, 0, index, 'old');
        }
        assert.equal(resolveDeepCleanReviewedText(session, 0), raw, `${raw}: 撤回后必须精确还原原文`);
    }
});

test('深度清理 · 两行声音描写各自撤回，不牵连未命中正文', async () => {
    const raw = '1 ，声音啦啦啦，“\n2 ，声音啦啦啦：“';
    const run = makeDeepCleanRun(raw, [soundProcessor]);
    const session = await createDeepCleanReviewSession(run, [0]);
    const blocks = session.reviewItems[0].blocks;
    const diffIndexes = blocks.map((block, index) => block.type === 'diff' ? index : -1).filter(index => index >= 0);
    assert.equal(diffIndexes.length, 2, '两处命中应有两个独立撤回块');
    selectDeepCleanReviewBlock(session, 0, diffIndexes[0], 'old');
    assert.equal(resolveDeepCleanReviewedText(session, 0), '1 ，声音啦啦啦，“\n2 ：“', '只撤回第一处');
    selectDeepCleanReviewBlock(session, 0, diffIndexes[1], 'old');
    assert.equal(resolveDeepCleanReviewedText(session, 0), raw, '两处都撤回后还原原文');
});

test('深度清理 · 已撤回项替换类正常显示，同文本替换不画冗余重写', () => {
    const body = makeRevertedPreview('身躯', '身体');
    const [bodyEntry] = listRevertedBlocks(body.preview);
    assert.equal(bodyEntry.rewriteHtml.includes('<del'), true, '身躯→身体 撤回项应显示删除线');
    assert.equal(bodyEntry.rewriteHtml.includes('<ins'), true, '身躯→身体 撤回项应显示替换文本');
    assert.match(bodyEntry.rewriteHtml, /身躯<\/del><ins[^>]*>身体<\/ins>/);
    assert.equal(toggleDeepCleanPreviewBlock(body.preview, 0, 1), false, '取消撤回后不再计入已撤回项');
    assert.equal(revertedBlockCount(body.preview), 0);

    const identity = makeRevertedPreview('紧紧', '紧紧');
    const [identityEntry] = listRevertedBlocks(identity.preview);
    assert.equal(identityEntry.rewriteHtml, '紧紧', '同文本替换的撤回项不得标删除线再右侧再生');
    assert.equal(identityEntry.snippetHtml, '<span class="blai-deep-clean-reverted-ctx">他</span>紧紧');
    assert.doesNotMatch(identityEntry.snippetHtml, /<del|<ins/, '展开片段同样不得出现冗余重写');
});

test('深度清理 · 会话蓝图可创建且撤回集合与预览计数一致', () => {
    const run = makeDeepCleanRun('他身躯一震', [bodyProcessor]);
    const session = createDeepCleanPreviewSession({ run });
    assert.ok(session, '有命中项时应创建预览会话');
    assert.equal(revertedBlockCount(session), 0);
    assert.equal(toggleDeepCleanPreviewBlock(session, 0, 1), true);
    assert.equal(revertedBlockCount(session), 1);
    assert.equal(toggleDeepCleanPreviewBlock(session, 0, 1), false);
    assert.equal(revertedBlockCount(session), 0);
});
