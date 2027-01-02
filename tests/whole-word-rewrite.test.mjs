/**
 * 规则改写「整词显示」回归护栏。
 *
 * 防止字符级 diff 的「公共字」回潮，以及「一处命中失效 → 整段退回共用字」。
 * 运行：npm test（或 node --test tests/whole-word-rewrite.test.mjs）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCompiledReplacementsWithTrackedRanges } from '../src/rules/engine/replace.js';
import { compileAiMatchers } from '../src/aiRewrite/matching.js';
import { getProgramRewriteOperations } from '../src/deepClean/review.js';
import { listRevertedBlocks } from '../src/deepClean/preview.js';
import { assertOpsInvariants, assertWholePair, buildOps, diffHtml, hit } from './helpers/fixtures.mjs';

const cases = [
    {
        name: '双命中整词：脊背→后背、胯骨→胯部（无公共字）',
        oldText: '他背脊发凉，胯骨也疼。',
        newText: '他后背发凉，胯部也疼。',
        hits: [hit('背脊', 1, '后背'), hit('胯骨', 6, '胯部')],
        expect: [['背脊', '后背'], ['胯骨', '胯部']],
    },
    {
        name: '随机替换候选与实际写入不一致',
        oldText: '他背脊发凉，胯骨也疼。',
        newText: '他后背发凉，胯部也疼。',
        hits: [hit('背脊', 1, '腰背'), hit('胯骨', 6, '胯部')],
        expect: [['背脊', '后背'], ['胯骨', '胯部']],
    },
    {
        name: '替换词在正文别处多次出现（禁止 indexOf 误配）',
        oldText: '后背很暖。他背脊发凉，胯骨也疼，后背发紧。',
        newText: '后背很暖。他后背发凉，胯部也疼，后背发紧。',
        hits: [hit('背脊', 7, '后背'), hit('胯骨', 12, '胯部')],
        expect: [['背脊', '后背'], ['胯骨', '胯部']],
    },
    {
        name: '命中坐标轻微漂移 ±1',
        oldText: '他背脊发凉，胯骨也疼。',
        newText: '他后背发凉，胯部也疼。',
        hits: [hit('背脊', 2, '后背'), hit('胯骨', 7, '胯部')],
        expect: [['背脊', '后背'], ['胯骨', '胯部']],
    },
    {
        name: '漏记一条命中：其余命中仍整词',
        oldText: '他背脊发凉，胯骨也疼。',
        newText: '他后背发凉，胯部也疼。',
        hits: [hit('胯骨', 6, '胯部')],
        expect: [['胯骨', '胯部']],
    },
    {
        name: '单条命中完全对不上：局部回退，不拖垮整段',
        oldText: '他背脊发凉，胯骨也疼，尾巴末端。',
        newText: '他后背发凉，胯部也疼，尾巴末端。',
        hits: [hit('背脊', 1, '后背'), hit('胯骨', 6, '胯部'), hit('不存在的词', 10, '某词')],
        expect: [['背脊', '后背'], ['胯骨', '胯部']],
    },
    {
        name: '纯删除命中（替换为空）',
        oldText: '他极其背脊发凉。',
        newText: '他背脊发凉。',
        hits: [hit('极其', 1, '')],
        expect: [['极其', '']],
    },
    {
        name: '重叠/链式命中合并为一段',
        oldText: '他背脊发凉。',
        newText: '他腰背发凉。',
        hits: [hit('背脊', 1, '腰背'), hit('脊发', 2, '背发')],
        expect: [['背脊发', '腰背发']],
    },
    {
        name: '多命中 + 同名词重复 + 坐标漂移混合压力',
        oldText: '后背先暖。脊背发凉，胯骨疼、后背僵、脊背麻、胯骨酸，后背收尾。',
        newText: '后背先暖。后背发凉，胯部疼、后背僵、后背麻、胯部酸，后背收尾。',
        hits: [
            hit('脊背', 6, '后背', 8),
            hit('胯骨', 11, '胯部', 13),
            hit('脊背', 19, '后背', 21),
            hit('胯骨', 24, '胯部', 26),
        ],
        expect: [['脊背', '后背'], ['胯骨', '胯部'], ['脊背', '后背'], ['胯骨', '胯部']],
    },
];

for (const c of cases) {
    test(c.name, () => {
        const ops = buildOps(c.oldText, c.newText, c.hits);
        assertOpsInvariants(ops, c.oldText, c.newText, c.name);
        for (const [deleted, inserted] of c.expect) {
            assertWholePair(ops, deleted, inserted, c.name);
        }
    });
}

test('极端大量删除：不变量成立，命中处不出现公共字 equal', () => {
    const oldText = 'AAAAA背脊BBBBB胯骨CCCCC';
    const newText = '后背BBBBB胯部';
    const hits = [hit('背脊', 5, '后背'), hit('胯骨', 12, '胯部')];
    const ops = buildOps(oldText, newText, hits);
    assertOpsInvariants(ops, oldText, newText, '大量删除');
    // 极端对齐下替换词归属可能被 Myers 拆开，但查找词必须整段删除线，
    // 且两侧文本与撤回坐标始终严格自洽。
    assert.ok(ops.some(op => op.type === 'delete' && op.text === '背脊'), '大量删除: 背脊 应整段删除');
    assert.ok(ops.some(op => op.type === 'delete' && op.text === '胯骨'), '大量删除: 胯骨 应整段删除');
});

test('全文 / 片段 / 逐句三档渲染均为整段 del + ins', () => {
    const c = cases[0];
    const pair = { oldText: c.oldText, newText: c.newText, ruleHits: c.hits };
    for (const mode of ['full', 'snippet', 'sentence']) {
        const html = diffHtml(pair, mode);
        assert.match(html, /<del[^>]*>背脊<\/del><ins[^>]*>后背<\/ins>/, `${mode}: 脊背→后背 必须整词`);
        assert.match(html, /<del[^>]*>胯骨<\/del><ins[^>]*>胯部<\/ins>/, `${mode}: 胯骨→胯部 必须整词`);
    }
});

test('随机组合不变量：永不产生错位或破损的撤回坐标', () => {
    const words = ['背脊', '胯骨', '后背', '胯部', '发凉', '疼痛', '，', '。'];
    let checked = 0;
    for (let seed = 1; seed <= 120; seed++) {
        let oldText = '';
        let newText = '';
        const hits = [];
        let oldPos = 0;
        let newPos = 0;
        for (let step = 0; step < 6; step++) {
            const plain = words[(seed * 7 + step * 3) % words.length];
            oldText += plain; newText += plain;
            oldPos += plain.length; newPos += plain.length;
            if ((seed + step) % 3 === 0) {
                const matched = '背脊';
                const replacement = (seed + step) % 2 === 0 ? '后背' : '腰背';
                oldText += matched; newText += replacement;
                hits.push(hit(matched, oldPos, replacement, oldPos + matched.length));
                oldPos += matched.length; newPos += replacement.length;
            }
        }
        const ops = buildOps(oldText, newText, hits);
        if (ops) assertOpsInvariants(ops, oldText, newText, `fuzz#${seed}`);
        checked++;
    }
    assert.equal(checked, 120);
});

test('链式删除命中：多处理器坐标锚定原文，不误删「耸动了一下」的「一下」', () => {
    const oldText = '鼻翼微微耸动了一下，嘴角勾起一抹饶有兴致的弧度';
    const hits = [];
    const processors = [
        { kind: 'regex', regex: /微微/g, replacements: [''], source: { fingerprint: 'p1' } },
        { kind: 'regex', regex: /一抹/g, replacements: [''], source: { fingerprint: 'p2' } },
        { kind: 'regex', regex: /，嘴角勾起饶有兴致的弧度/g, replacements: [''], source: { fingerprint: 'p3' } },
    ];
    const result = applyCompiledReplacementsWithTrackedRanges(oldText, processors, [], {
        onRuleHit: (hitEvent) => hits.push(hitEvent),
    });
    assert.equal(result.text, '鼻翼耸动了一下');
    const mapped = hits.map(h => ({
        matchedText: h.matchedText,
        start: h.originalStart,
        originalEnd: h.originalEnd,
        replacement: h.replacement,
    }));
    assert.equal(oldText.slice(mapped[0].start, mapped[0].originalEnd), '微微');
    assert.equal(oldText.slice(mapped[1].start, mapped[1].originalEnd), '一抹');
    assert.equal(oldText.slice(mapped[2].start, mapped[2].originalEnd), '，嘴角勾起一抹饶有兴致的弧度');
    const ops = buildOps(oldText, result.text, mapped);
    assertOpsInvariants(ops, oldText, result.text, '链式删除');
    assert.ok(ops.some(op => op.type === 'equal' && op.text === '耸动了一下'), '「耸动了一下」必须保留为 equal');
    assertWholePair(ops, '，嘴角勾起一抹饶有兴致的弧度', null, '链式删除');
});

test('旧痕迹合并命中坐标漂移：相邻「一下」不落删除段', () => {
    const prefix = '前缀一二三四五六七八九十';
    const body = '鼻翼微微耸动了一下，嘴角勾起一抹饶有兴致的弧度：';
    const oldText = prefix + body;
    const newText = prefix + '鼻翼耸动了一下：';
    const at = (word) => body.indexOf(word);
    // 旧版痕迹把「一抹」「，嘴角勾起…」错记成提前 2 字，并与前一处正文重叠。
    const hits = [
        hit('微微', at('微微'), '', at('微微') + 2, 10),
        hit('一抹', at('一抹') - 2, '', at('一抹'), 10),
        hit('，嘴角勾起饶有兴致的弧度', at('，嘴角勾起') - 2, '', at('，嘴角勾起') + 10, 10),
    ];
    const ops = buildOps(oldText, newText, hits);
    assertOpsInvariants(ops, oldText, newText, '旧痕迹漂移');
    assert.ok(ops.some(op => op.type === 'equal' && op.text === '耸动了一下'), '「耸动了一下」必须保留为 equal');
    assert.ok(!ops.some(op => op.type === 'delete' && op.text.includes('一下')), '「一下」不能落在删除段');
    assertWholePair(ops, '，嘴角勾起一抹饶有兴致的弧度', null, '旧痕迹漂移');
});

const programProcessors = [
    { kind: 'regex', regex: /背脊/g, replacements: ['后背'], source: { fingerprint: 'p1' } },
];
const aiRules = [{
    name: 'AI 组',
    subRules: [{ rewriteMode: 'ai', mode: 'text', targets: ['胯骨'], replacements: ['胯部'] }],
}];
const aiMatchers = compileAiMatchers({ rules: aiRules }, { useZhVariantCompat: false });

test('深度清理 program + AI 回退：回退与程序命中都整词，不共用「背」字', () => {
    const oldText = '他背脊发凉，胯骨也疼。';
    const finalText = '他后背发凉，胯部也疼。';
    const run = {
        input: {
            processingMode: 'program',
            preset: aiRules,
            processingSemantics: { aiRewriteEnabled: true, aiProtectXmlComments: false },
        },
        contentItems: [{ originalText: oldText, programEligible: true }],
        scanResult: { compiledSemantics: { programProcessors, aiMatchers } },
    };
    const ops = getProgramRewriteOperations(run, 0, oldText, finalText);
    assertOpsInvariants(ops, oldText, finalText, '深度清理 AI 回退');
    assertWholePair(ops, '背脊', '后背', '深度清理 AI 回退');
    assertWholePair(ops, '胯骨', '胯部', '深度清理 AI 回退');
});

test('深度清理 program-ai：AI 写回后程序命中整词，AI 改写段保持字符级', () => {
    const oldText = '他背脊发凉，神情冷漠。';
    const aiCandidate = '他背脊微颤，神情淡漠。';
    const finalText = '他后背微颤，神情淡漠。';
    const run = {
        input: {
            processingMode: 'program-ai',
            processingSemantics: { aiRewriteEnabled: true, aiProtectXmlComments: false },
        },
        contentItems: [{ originalText: oldText, programEligible: true, aiEligible: true }],
        scanResult: { compiledSemantics: { programProcessors, aiMatchers: [] } },
        aiProposedResults: [{ itemIndex: 0, aiCandidate }],
    };
    const ops = getProgramRewriteOperations(run, 0, oldText, finalText);
    assertOpsInvariants(ops, oldText, finalText, '深度清理 program-ai');
    assertWholePair(ops, '背脊', '后背', '深度清理 program-ai');
});

test('深度清理 program-ai：程序命中落在 AI 改写区间内时安全回退，不误配原文', () => {
    const oldText = '他背脊发凉，神情冷漠。';
    const aiCandidate = '他脊背微颤，神情淡漠。';
    const finalText = '他后背微颤，神情淡漠。';
    const run = {
        input: {
            processingMode: 'program-ai',
            processingSemantics: { aiRewriteEnabled: true, aiProtectXmlComments: false },
        },
        contentItems: [{ originalText: oldText, programEligible: true, aiEligible: true }],
        scanResult: { compiledSemantics: { programProcessors, aiMatchers: [] } },
        aiProposedResults: [{ itemIndex: 0, aiCandidate }],
    };
    assert.equal(getProgramRewriteOperations(run, 0, oldText, finalText), null);
});

test('纯删除命中边界同字符：不凭空插入替换词、不留幻影删除', () => {
    // 正则用断言保留后面的「，“」，删除类规则 replacement 为空串；
    // 字符级 diff 会把命中首逗号与命中外逗号对齐成「留一个、删一个」，
    // 命中映射必须严格零宽，不能把对齐错位写成 <ins>，</ins> 与右侧 <del>。
    const oldText = '<content>1 ，声音啦啦啦，“</content>';
    const matched = '，声音啦啦啦';
    const start = oldText.indexOf(matched);
    const newText = oldText.slice(0, start) + oldText.slice(start + matched.length);
    const hits = [hit(matched, start, '', start + matched.length)];
    const ops = buildOps(oldText, newText, hits);
    assertOpsInvariants(ops, oldText, newText, '纯删除边界同字符');
    assertWholePair(ops, matched, null, '纯删除边界同字符');
    assert.ok(!ops.some(op => op.type === 'insert'), '纯删除不得产生插入');
    assert.ok(ops.some(op => op.type === 'equal' && op.text === '，“</content>'), '断言保留的原文必须整体 equal');
    const html = diffHtml({ oldText, newText, ruleHits: hits });
    assert.doesNotMatch(html, /<ins[^>]*>/, '净化对比不得出现替换痕迹');
});

test('替换词与原文本相同：净化对比与已撤回项均不出现冗余 del/ins', () => {
    const oldText = '<content>他紧紧握住我的手</content>';
    const start = oldText.indexOf('紧紧');
    const hits = [hit('紧紧', start, '紧紧', start + 2)];
    const ops = buildOps(oldText, oldText, hits);
    assertOpsInvariants(ops, oldText, oldText, '同文本替换');
    assert.ok(!ops.some(op => op.type === 'delete' || op.type === 'insert'), '同文本替换不得产生 del/ins');
    const html = diffHtml({ oldText, newText: oldText, ruleHits: hits });
    assert.doesNotMatch(html, /<del[^>]*>|<ins[^>]*>/, '净化对比不得出现冗余改写痕迹');
    const preview = {
        mode: 'program',
        revertedBlocks: new Map([[0, new Set([0])]]),
        diffCache: new Map([['program:0', {
            session: {
                reviewItems: [{
                    blocks: [{
                        type: 'diff',
                        oldRuns: [{ source: 'baseline', text: '紧紧' }],
                        newRuns: [{ source: 'baseline', text: '紧紧' }],
                    }],
                }],
            },
        }]]),
    };
    const [entry] = listRevertedBlocks(preview);
    assert.equal(entry.rewriteHtml, '紧紧', '已撤回项不得给「紧紧」标删除线再右侧再生');
    assert.equal(entry.snippetHtml, '紧紧', '已撤回项展开片段同样不得出现冗余重写');
});
