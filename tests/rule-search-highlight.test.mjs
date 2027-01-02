/**
 * 规则搜索结果「关键词居中片段 + 高亮」回归护栏。
 *
 * 守护：命中在长查找词后半段、备注或替换词时，每条结果都能看到关键字，
 * 左右超长用省略号标出，且高亮定位不被 HTML 转义或 CSS 开头截断吞掉。
 * 运行：npm test（或 node --test tests/rule-search-highlight.test.mjs）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { buildRuleSearchResults, highlightSearchSnippet } from '../src/rules/view/search.js';
import { computeSnippetBudget, allocateRulePreviewLayout } from '../src/rules/view/searchSnippetFit.js';

const MARK = '<mark class="blai-search-mark">';

function setupRules(rules) {
    initAppContext({ extension_settings: { [extensionName]: { rules } } });
}

test('长正则查找词命中在后半段：关键词居中高亮，左右用省略号', () => {
    const longTarget = '(?:^|[,，。])[\\u4e00-\\u9fff]{0,3}[骨关节|指节|指尖|骨骼]{1,2}[白骨|苍白|发白]';
    setupRules([{
        name: '形副词',
        subRules: [{ mode: 'regex', targets: [longTarget], replacements: [''] }],
    }]);

    const [result] = buildRuleSearchResults('白');
    assert.ok(result, '应命中规则');
    assert.ok(result.sourcePreview.includes(MARK + '白' + '</mark>'), '查找词片段应高亮白字');
    assert.ok(result.sourcePreview.startsWith('…'), '左侧超长应加省略号');
    assert.ok(result.sourceTitle === longTarget, 'title 保留完整原文');
    const plainSnippet = result.sourcePreview.replace(/<[^>]+>/g, '');
    assert.ok(plainSnippet.length < longTarget.length, '片段可见文本应明显短于原文');
});

test('命中只在备注：结果标出备注来源并高亮关键字', () => {
    setupRules([{
        name: '删除词滤镜',
        subRules: [{
            mode: 'regex',
            targets: ['(?:^|[^\\u4e00-\\u9fff])[手骨关节|指尖节甲骨]'],
            replacements: [''],
            remark: '排除白骨相关描写',
        }],
    }]);

    const [result] = buildRuleSearchResults('白');
    assert.ok(result, '应命中规则');
    assert.ok(result.sourcePreview.startsWith('备注：'), '命中备注时应标注来源');
    assert.ok(result.sourcePreview.includes(MARK + '白' + '</mark>'), '备注片段应高亮白字');
});

test('命中替换词：右侧高亮且左侧查找词保留省略', () => {
    setupRules([{
        name: '词汇映射',
        subRules: [{
            mode: 'text',
            targets: ['苍白脸颊与斑驳的墙面、褪色的帘幕、低垂的灯影和冗长的对白全部沉入夜色，连窗外的风声与远处钟楼的回响也一并模糊起来'],
            replacements: ['惨白面容'],
        }],
    }]);

    const [result] = buildRuleSearchResults('惨白');
    assert.ok(result, '应命中规则');
    assert.ok(result.replacementPreview.includes(MARK + '惨白' + '</mark>'), '替换词片段应高亮');
    assert.ok(result.sourcePreview.endsWith('…'), '未命中的查找词应截断并加省略号');
    assert.ok(!result.sourcePreview.includes('<mark'), '未命中查找词不应有高亮');
});

test('高亮按原文定位：不误伤 HTML 实体，特殊字符正确转义', () => {
    assert.equal(highlightSearchSnippet('<白>', 'lt'), '&lt;白&gt;', '搜 lt 不应高亮转义实体名');
    assert.equal(highlightSearchSnippet('<白>', '<'), MARK + '&lt;' + '</mark>白&gt;', '搜 < 应高亮转义后的标签符');
    assert.equal(highlightSearchSnippet('白字', '白'), MARK + '白' + '</mark>字', '短文本不加省略号');
});

const uniformMeasure = (text) => text.length * 10;

test('宽度自适应：桌面端够宽时显示全文且无省略号', () => {
    const raw = '(?<=[手骨关节])[骨关节|指尖骨]{1,2}[白骨|苍白]';
    const budget = computeSnippetBudget(raw, '骨', 420, uniformMeasure);
    assert.equal(budget, Infinity, '宽度足够时返回无限预算');
    const html = highlightSearchSnippet(raw, '骨', raw.length);
    assert.ok(!html.includes('…'), '全文显示不加省略号');
    assert.ok(html.includes(MARK + '骨' + '</mark>'), '所有关键字仍高亮');
});

test('宽度自适应：手机端窄容器按宽度收缩，关键词可见且只裁真被裁的一侧', () => {
    const raw = '前面很长的上下文前缀(?:^|[^\\u4e00-\\u9fff])[手骨关节|指尖骨关节]后面还有很长的上下文后缀';
    const budget = computeSnippetBudget(raw, '骨', 140, uniformMeasure);
    assert.ok(budget > 1 && budget < raw.length, '预算应落在 1 与原文长度之间');
    const html = highlightSearchSnippet(raw, '骨', budget);
    assert.ok(html.includes(MARK + '骨' + '</mark>'), '关键字必须可见');
    assert.ok(html.startsWith('…'), '左侧确有裁切时加左省略号');
    assert.ok(html.endsWith('…'), '右侧确有裁切时加右省略号');
    const plain = html.replace(/<[^>]+>/g, '');
    assert.ok(plain.length * 10 <= 140 - 2, '可见文本应落在容器宽度内（2px 安全余量）');
});

test('宽度自适应：命中靠近开头时只在右侧裁切，不留左侧省略号', () => {
    const raw = '骨关节与大量后续描述文字用于测试窄屏下的窗口分配策略是否会浪费右侧空间';
    const budget = computeSnippetBudget(raw, '骨', 130, uniformMeasure);
    const html = highlightSearchSnippet(raw, '骨', budget);
    assert.ok(!html.startsWith('…'), '开头未被裁切时左侧不加省略号');
    assert.ok(html.endsWith('…'), '右侧被裁切时加省略号');
    assert.ok(html.includes(MARK + '骨' + '</mark>'), '关键字必须可见');
});

test('宽度自适应：全文短于容器时即使容器很宽也不加省略号', () => {
    const raw = '落闩';
    const budget = computeSnippetBudget(raw, '落', 600, uniformMeasure);
    assert.equal(budget, Infinity);
    assert.equal(highlightSearchSnippet(raw, '落', raw.length), MARK + '落' + '</mark>闩');
});

test('左锚定：命中在第 4 字且右侧很长时保留前 3 字，只在右侧省略', () => {
    const raw = '前三字骨关节还有非常冗长的后续描述文字用于验证左锚定不会过度省略开头';
    const html = highlightSearchSnippet(raw, '骨关节', 14);
    assert.ok(html.startsWith('前三字' + MARK + '骨关节' + '</mark>'), '命中前的开头与命中词必须完整保留，不能加左省略号');
    assert.ok(!html.startsWith('…'), '命中靠前时绝不在左侧加省略号');
    assert.ok(html.endsWith('…'), '右侧超长只在右侧加省略号');
});

test('左锚定：未命中文本也从开头保留，只在右侧省略', () => {
    const raw = '一段没有命中关键词但右侧很长的查找词示例文本用于验证左锚定策略';
    const html = highlightSearchSnippet(raw, '不存在', 10);
    assert.ok(html.startsWith('一段没有命中关'), '未命中时左侧不加省略号');
    assert.ok(html.endsWith('…'), '未命中时只在右侧省略');
});

test('不过度省略：裁剪省不出空间时宁可完整显示，不把「颧骨」砍成「…骨」', () => {
    assert.equal(computeSnippetBudget('颧骨', '骨', 24, uniformMeasure), Infinity);
    assert.equal(highlightSearchSnippet('颧骨', '骨', 24), '颧' + MARK + '骨' + '</mark>');
    assert.equal(computeSnippetBudget('颧骨脸颊', '骨', 42, uniformMeasure), 2, '确有空间收益时才裁右侧');
    assert.ok(highlightSearchSnippet('颧骨脸颊', '骨', 2).startsWith('颧' + MARK + '骨' + '</mark>'), '裁剪仍保留命中前的开头');
});

test('预览行左优先：长查找词 + 短替换项时整段尾部省略，不硬留替换项', () => {
    const layout = allocateRulePreviewLayout({
        available: 500, srcNatural: 700, tgtNatural: 66, srcHit: true, tgtHit: false,
    });
    assert.equal(layout.omitTail, true, '剩余空间不足时隐藏箭头与替换项');
    assert.equal(layout.srcMax, 500, '查找项占满整行可用宽');
    assert.equal(layout.tgtMax, 0);
});

test('预览行左优先：短查找词完整保留，长替换项在剩余宽度内自然省略', () => {
    const layout = allocateRulePreviewLayout({
        available: 200, srcNatural: 40, tgtNatural: 260, srcHit: true, tgtHit: false,
    });
    assert.equal(layout.omitTail, false);
    assert.equal(layout.srcMax, 40, '查找词保持自然宽不被压扁');
    assert.ok(layout.tgtMax > 100 && layout.tgtMax < 160, '替换项吃掉剩余宽并自然省略');
});

test('预览行左优先：剩余不足有意义宽度时不留「【…」碎片', () => {
    const layout = allocateRulePreviewLayout({
        available: 200, srcNatural: 160, tgtNatural: 66, srcHit: true, tgtHit: false,
    });
    assert.equal(layout.omitTail, true, '剩余 36px 不足以显示替换项，整段尾部省略');
    assert.equal(layout.srcMax, 200, '查找项占满整行');
});

test('预览行命中例外：关键词只命中替换项时反向保住高亮', () => {
    const layout = allocateRulePreviewLayout({
        available: 200, srcNatural: 260, tgtNatural: 66, srcHit: false, tgtHit: true,
    });
    assert.equal(layout.omitHead, false);
    assert.equal(layout.tgtMax, 66, '替换项完整保留，命中词不丢');
    assert.ok(layout.srcMax < 200, '查找项让位并在末尾省略');
});

test('预览行命中例外：查找项完全放不下时隐藏查找项与箭头，仅保留替换项前省略', () => {
    const layout = allocateRulePreviewLayout({
        available: 60, srcNatural: 260, tgtNatural: 66, srcHit: false, tgtHit: true,
    });
    assert.equal(layout.omitHead, true);
    assert.equal(layout.srcMax, 0);
    assert.equal(layout.tgtMax, 60);
});
