import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDisplayIntoSentenceUnits, splitDisplayIntoParagraphUnits } from '../src/diff/sentenceBlocks.js';
import { diffHtml, hit } from './helpers/fixtures.mjs';

const slices = (text) => splitDisplayIntoSentenceUnits(text).map(u => text.slice(u.start, u.end));

test('逐句档：连续开引号 + 省略号闭合的对话结束处必须断开，不再吞并后文', () => {
    const text = [
        '一阵急促而凌乱的脚步声从远处走廊的木地板上传了过来。',
        '后面的店员终于放缓了步子，"刚才在巷口耽搁了许久，一边攥着沾了薄汗的袖口，一边扯了扯旅人的衣袖，"掌柜，请不要在摊位前应声，收摊的人要是折回来了......"',
        '"行了，别急，那种事情待会儿再说。"旅人一边摆了摆手，把刚拿起的账本重新放回柜台。',
        '<options>',
        '<option>😊 取出随身带着的零钱，坦然地亮出空空如也的钱袋："只有今早领到的路费，恐怕连您的一枚铜板都凑不齐。"</option>',
        '</options>',
        '<comment>本段严格按原文语序和第一人称来写！后续选项也准备好啦，快选一个让我继续写哦！</comment>',
    ].join('\n');
    const units = slices(text);
    assert.equal(units[0], '一阵急促而凌乱的脚步声从远处走廊的木地板上传了过来。');
    assert.equal(units[1], '后面的店员终于放缓了步子，"刚才在巷口耽搁了许久，一边攥着沾了薄汗的袖口，一边扯了扯旅人的衣袖，"掌柜，请不要在摊位前应声，收摊的人要是折回来了......"');
    assert.ok(units[1].length < 100, '对话块不应吞并后续整段');
    assert.equal(units[2], '"行了，别急，那种事情待会儿再说。"', '句末标点后的右引号应独立收尾');
    assert.ok(!units.some(u => u.includes('折回来了......"') && u.includes('行了，别急')), '对话结束处必须切块');
    assert.ok(units.some(u => u.startsWith('<comment>')), '结构化标签不应被正文引号吞并');
    assert.ok(units.every(u => u.length > 2), '不应产生孤立标点或单字符块');
});

test('逐句档：引号内多个句号仍合并到闭合后，闭合处推到右引号之后', () => {
    assert.deepEqual(slices('"第一句。第二句。第三句。"后续叙述。'), [
        '"第一句。第二句。第三句。"',
        '后续叙述。',
    ]);
});

test('逐句档：全角引号成对闭合后断开，漏配引号不吞并后续行', () => {
    assert.deepEqual(slices('「甲说。乙说。」后续。\n「漏配的开引号。\n第三行仍独立。'), [
        '「甲说。乙说。」',
        '后续。',
        '「漏配的开引号。',
        '第三行仍独立。',
    ]);
});

test('逐句档：结构化标签中的引号不污染正文分句', () => {
    const units = slices('正文第一句。\n<option>甲："选项一"</option>\n正文第二句。');
    assert.equal(units[0], '正文第一句。');
    assert.equal(units[1], '<option>甲："选项一"</option>');
    assert.equal(units[2], '正文第二句。');
});

test('逐句档：纯标点碎片并回前一块，片段档按换行切分不受影响', () => {
    const units = slices('"甲。" "乙。"');
    assert.ok(units.every(u => u.length > 2), '孤立引号或空格不应单独成块');
    assert.equal(units.join(''), '"甲。" "乙。"', '切片拼接必须与原文完全一致');
    const paragraph = '甲\n乙';
    assert.deepEqual(
        splitDisplayIntoParagraphUnits(paragraph).map(u => paragraph.slice(u.start, u.end)),
        ['甲', '\n', '乙'],
    );
});

test('净化对比逐句档：改写在对话结束处两侧分别成块，不合并成一大段', () => {
    const oldText = '一阵急促而凌乱的脚步声。\n"掌柜，请不要在摊位前应声......"\n"行了，别急。"';
    const newText = '一阵急促而炽热的脚步声。\n"掌柜，请不要在摊位前应声......"\n"行了，别急！"';
    const ruleHits = [
        hit('凌乱', oldText.indexOf('凌乱'), '炽热'),
        hit('。', oldText.lastIndexOf('。'), '！'),
    ];
    const html = diffHtml({ oldText, newText, ruleHits }, 'sentence');
    const blocks = html.match(/<div class="blai-diff-snippet">[\s\S]*?<\/div>/g) || [];
    assert.equal(blocks.length, 2, '两处不同对话的改写应输出两个独立块');
    assert.match(blocks[0], /凌乱[\s\S]*炽热/);
    assert.match(blocks[1], /。[\s\S]*！/);
});
