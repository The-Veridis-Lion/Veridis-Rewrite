import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { makeRewriteSettings } from './helpers/host.mjs';
import { writeMessageDiffProgram } from '../src/diff/messageMeta.js';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { bindRuleEvents } from '../src/rules/events.js';
import { rulesUiState } from '../src/rules/state.js';
import { isModalOpen } from '../src/ui/modal.js';
import { openSingleRuleModal } from '../src/rules/editorView.js';
import { installFixture } from './helpers/ui-flows.mjs';

test('the rule check shows scope failures locally without changing the reply', t => {
    const fixture = installFixture(t);
    const settings = fixture.settings;
    settings.aiRewrite = { enabled: true, xmlScopeTag: 'body' };
    const chat = [{ is_user: false, mes: 'private' }, { is_user: true, mes: '<body>ignored</body>' }];
    initAppContext({ chat });
    const before = structuredClone({ chat, settings });
    bindRuleEvents();
    fixture.click('#blai-check-ai-rules');
    const message = $('#blai-risk-info-text').text();
    assert.match(message, /未找到完整 <body>/u);
    assert.match(message, /净化 → 日常 AI 改写.*正文标签/u);
    assert.doesNotMatch(message, /private|ignored/u);
    assert.deepEqual({ chat, settings }, before);
    assert.deepEqual(fixture.saves, []);
});

test('inspection follows the manual Swipe source and separates overlapping rules from distinct positions', t => {
    const fixture = installFixture(t);
    const aiRule = (target, instruction) => ({
        rewriteMode: 'ai', targets: [target], replacements: ['first', 'second'], aiPromptTemplate: instruction,
    });
    const settings = makeRewriteSettings([
        aiRule('甲', 'one'), aiRule('甲乙', 'two'), aiRule('丙', 'three'),
        { ...aiRule('甲', 'disabled'), enabled: false },
    ], { apiKey: '', xmlScopeTag: 'content', protectXmlComments: true });
    const msg = { is_user: false, swipe_id: 1, swipes: ['other', 'clean'], mes: 'clean' };
    writeMessageDiffProgram(msg, 'swipe:1', '<content>甲乙。甲和丙。甲甲。<!--甲乙-->private</content>甲乙。', 'clean');
    const chat = [msg, { is_user: true, mes: 'ignored' }];
    initAppContext({ chat, extension_settings: { [extensionName]: settings } });
    const before = structuredClone({ chat, settings });
    bindRuleEvents();
    const random = t.mock.method(Math, 'random', () => 0.5);
    fixture.click('#blai-check-ai-rules');
    const message = $('#blai-risk-info-text').text();
    assert.match(message, /保留的原文/u);
    assert.match(message, /API 未配齐/u);
    assert.match(message, /3 条 AI 子规则.*3 个目标/u);
    assert.match(message, /目标 1.*范围重叠.*Fixture.*1、2/u);
    assert.match(message, /目标 2.*不同位置.*Fixture.*1、3/u);
    assert.doesNotMatch(message, /目标 3|甲|private|first|second|ignored|one|two|fixture-model/u);
    assert.equal(random.mock.callCount(), 0);
    assert.deepEqual({ chat, settings }, before);
    assert.deepEqual(fixture.saves, []);
});

for (const [chat, expected] of [
    [[{ is_user: true, mes: 'ignored' }], /暂无助手回复/u],
    [[{ is_user: false, mes: ' ' }], /目标消息为空/u],
    [[{ is_user: false, mes: 'other' }], /未命中 AI 改写规则/u],
]) {
    test(`local rule inspection distinguishes empty or unmatched replies (${expected.source})`, t => {
        const fixture = installFixture(t);
        initAppContext({ chat, extension_settings: { [extensionName]: makeRewriteSettings([]) } });
        bindRuleEvents();
        fixture.click('#blai-check-ai-rules');
        assert.match($('#blai-risk-info-text').text(), expected);
        assert.deepEqual(fixture.saves, []);
    });
}

test('inspection separates missing AI instructions and distinct groups with the same subrule number', t => {
    const fixture = installFixture(t);
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const ai = { rewriteMode: 'ai', targets: ['甲'], aiPromptTemplate: 'one' };
    const settings = makeRewriteSettings([ai], { autoTriggerEnabled: false });
    settings.rules.push({ name: '<Group>', subRules: [{ ...ai, aiPromptTemplate: ' ' }] });
    const chat = [{ is_user: false, mes: '甲。'.repeat(6) }];
    initAppContext({ chat, extension_settings: { [extensionName]: settings } });
    bindRuleEvents();
    fixture.click('#blai-check-ai-rules');
    const text = $('#blai-risk-info-text').text();
    assert.match(text, /AI 手动/u);
    assert.match(text, /1 条没有 AI 指令/u);
    assert.match(text, /多规则命中 6 个目标/u);
    assert.match(text, /目标 5.*Fixture 1，<Group> 1/u);
    assert.doesNotMatch(text, /目标 6/u);
    assert.match(text, /仅列出前 5 个/u);
    assert.equal($('#blai-risk-info-text').html(), '');
    assert.deepEqual(fixture.saves, []);
});

test('rule search submits replacement text, clears the query and closes without saving', t => {
    const fixture = installFixture(t);
    bindRuleEvents();
    fixture.click('#blai-preset-search');
    $('#blai-rule-search-input').val(' NEW ');
    fixture.click('#blai-rule-search-submit');
    assert.match($('#blai-rule-search-body').html(), /blai-rule-search-result-card/u);
    assert.match($('#blai-rule-search-body').html(), /Group/u);
    fixture.click('#blai-rule-search-clear');
    assert.equal($('#blai-rule-search-input').val(), '');
    assert.doesNotMatch($('#blai-rule-search-body').html(), /blai-rule-search-result-card/u);
    fixture.click('#blai-rule-search-back');
    assert.equal(isModalOpen('#blai-rule-search-modal'), false);
    assert.equal(fixture.saves.length, 0);
});

for (const returnMode of ['subrule', 'group']) {
    test(`saving a search edit queues the changed mapping once and returns to search (${returnMode})`, t => {
        const fixture = installFixture(t);
        bindRuleEvents();
        fixture.click('#blai-preset-search');
        $('#blai-rule-search-input').val('old');
        fixture.click('#blai-rule-search-submit');
        const menuItem = '#blai-rule-search-modal .blai-rule-search-menu-item';
        $(menuItem).data('action', returnMode).attr('data-rule-index', 0).attr('data-subrule-index', 0);
        fixture.click(menuItem);
        if (returnMode === 'group') openSingleRuleModal(0);
        assert.equal(isModalOpen('#blai-subrule-edit-modal'), true);
        $('#blai-modal-sub-target').val('edited');
        $('#blai-modal-sub-rep').val('replacement');
        fixture.click('#blai-modal-sub-save');
        assert.equal(isModalOpen('#blai-subrule-edit-modal'), false);
        if (returnMode === 'group') {
            assert.deepEqual(fixture.saves, []);
            assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
            assert.equal(isModalOpen('#blai-rule-search-modal'), false);
            fixture.click('#blai-edit-save');
        }
        assert.equal(fixture.saves.length, 1);
        const [mapping] = fixture.saves[0].rules[0].subRules;
        assert.deepEqual(mapping.targets, ['edited']);
        assert.deepEqual(mapping.replacements, ['replacement']);
        assert.equal(isModalOpen('#blai-rule-edit-modal'), false);
        assert.equal(isModalOpen('#blai-rule-search-modal'), true);
        assert.equal(document.activeElement.id, 'blai-rule-search-input');
        assert.equal(rulesUiState.searchEditFlow.active, false);
    });
}
