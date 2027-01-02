import test from 'node:test';
import assert from 'node:assert/strict';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { buildRuleSearchView, RULE_SEARCH_GROUP_PREVIEW_LIMIT, RULE_SEARCH_GROUP_ITEM_LIMIT, RULE_SEARCH_FLAT_LIMIT } from '../src/rules/view/search.js';

const makeRules = (groupCount, itemsPerGroup) => Array.from({ length: groupCount }, (_, g) => ({
    name: `分组${g}`,
    subRules: Array.from({ length: itemsPerGroup }, (_, i) => ({
        mode: 'text',
        targets: [`目标词${g}-${i}`],
        replacements: [`替换词${g}-${i}`],
    })),
}));

function setup(rules) {
    initAppContext({ extension_settings: { [extensionName]: { rules } } });
}

test('命中分组名只投影分组卡，不展开整组条目', () => {
    setup(makeRules(2, 30));
    const view = buildRuleSearchView('分组1');
    assert.equal(view.groupCards.length, 1);
    assert.equal(view.groupCards[0].ruleIndex, 1);
    assert.equal(view.groupCards[0].count, 30);
    assert.equal(view.groupCards[0].previews.length, RULE_SEARCH_GROUP_PREVIEW_LIMIT);
    assert.ok(view.groupCards[0].groupName.includes('<mark class="blai-search-mark">分组1</mark>'));
    assert.equal(view.itemHits.length, 0, '组名命中的组内条目不再重复平铺');
    assert.equal(view.flat, false);
});

test('条目命中少量时保持 3.6 平铺布局', () => {
    setup(makeRules(2, 2));
    const view = buildRuleSearchView('目标词');
    assert.equal(view.groupCards.length, 0);
    assert.equal(view.itemHits.length, 4);
    assert.ok(view.itemHits.length <= RULE_SEARCH_FLAT_LIMIT);
    assert.equal(view.flat, true);
    assert.ok(view.itemHits[0].sourcePreview.includes('<mark class="blai-search-mark">目标词</mark>'));
});

test('条目命中超过阈值时按组聚合，默认每组仅列前 N 条', () => {
    setup(makeRules(2, 8));
    const view = buildRuleSearchView('目标词');
    assert.equal(view.groupCards.length, 0);
    assert.equal(view.itemHits.length, 16);
    assert.equal(view.flat, false);
    assert.ok(RULE_SEARCH_GROUP_ITEM_LIMIT < 8);
});

test('组名命中与条目命中并存时，分组卡和其余条目互不重复', () => {
    const rules = makeRules(2, 4);
    rules[0].name = '词分组';
    setup(rules);
    const mixed = buildRuleSearchView('词');
    assert.equal(mixed.groupCards.length, 1, '组名命中投影分组卡');
    assert.equal(mixed.groupCards[0].ruleIndex, 0);
    assert.equal(mixed.itemHits.length, 4, '只列其余分组的命中条目');
    assert.ok(mixed.itemHits.every((item) => item.ruleIndex === 1), '已命中分组名的组内条目不重复出现');
});

test('分组名完整显示：超长分组名不被 32 字预算截断', () => {
    const longName = '非常冗长的规则分组名称用于验证搜索结果里的分组名完整显示而不被省略号裁掉的后缀部分';
    setup([{ name: longName, subRules: [{ mode: 'text', targets: ['无'] , replacements: [''] }] }]);
    const groupView = buildRuleSearchView('分组名');
    assert.equal(groupView.groupCards.length, 1);
    const plain = groupView.groupCards[0].groupName.replace(/<[^>]+>/g, '');
    assert.equal(plain, longName, '分组卡名称应完整无省略');
    assert.ok(!plain.includes('…'), '分组卡名称不应有省略号');
    const itemView = buildRuleSearchView('无');
    assert.equal(itemView.itemHits.length, 1);
    const itemPlain = itemView.itemHits[0].groupName.replace(/<[^>]+>/g, '');
    assert.equal(itemPlain, longName, '条目卡分组名也应完整无省略');
});

test('单条 AI 改写要求命中仍可检索', () => {
    setup([{
        name: '普通组',
        subRules: [{ mode: 'text', targets: ['不会命中'], replacements: [''], aiPromptTemplate: '保留特殊语气' }],
    }]);
    const view = buildRuleSearchView('特殊语气');
    assert.equal(view.groupCards.length, 0);
    assert.equal(view.itemHits.length, 1);
});
