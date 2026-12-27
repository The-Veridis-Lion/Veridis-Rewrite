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
    const message = $('#blai-rule-report-summary').text();
    assert.match(message, /未找到完整 <body>/u);
    assert.match(message, /改写配置 → 日常 AI 改写.*正文标签/u);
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
    const message = $('#blai-rule-report-summary').text();
    assert.match(message, /保留的原文/u);
    assert.match(message, /API 未配齐/u);
    assert.match(message, /3 条 AI 规则.*3 个目标/u);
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
        assert.match($('#blai-rule-report-summary').text(), expected);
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
    const text = $('#blai-rule-report-summary').text();
    assert.match(text, /AI 手动/u);
    assert.match(text, /1 条没有 AI 指令/u);
    assert.match(text, /多规则命中 6 个目标/u);
    assert.match(text, /目标 5.*Fixture 1，<Group> 1/u);
    assert.doesNotMatch(text, /目标 6/u);
    assert.match(text, /仅列出前 5 个/u);
    assert.equal($('#blai-rule-report-summary').html(), '');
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

test('search combines group, remark, AI requirements, effective status and delete risk', t => {
    const f = installFixture(t);
    f.settings.rules = [{ name: 'Alpha', enabled: false, subRules: [
        { remark: '<sample>', rewriteMode: 'ai', aiPromptTemplate: 'private requirement', targets: ['word'], replacements: [] },
        { targets: ['unrelated'], replacements: ['safe'] },
    ] }];
    bindRuleEvents();
    f.click('#blai-preset-search');
    const results = () => $('#blai-rule-search-body').html();
    for (const keyword of ['alpha', 'sample', 'requirement']) {
        $('#blai-rule-search-input').val(keyword);
        f.click('#blai-rule-search-submit');
        assert.match(results(), /&lt;sample&gt;/u);
        assert.doesNotMatch(results(), /private requirement|<sample>/u);
    }
    $('#blai-rule-search-input').val('');
    $('#blai-rule-filter-kind').val('ai');
    $('#blai-rule-filter-state').val('enabled');
    f.click('#blai-rule-search-submit');
    assert.doesNotMatch(results(), /sample/u);
    $('#blai-rule-filter-state').val('disabled');
    $('#blai-rule-filter-risk').val('risk');
    f.click('#blai-rule-search-submit');
    assert.match(results(), /回退/u);
    assert.doesNotMatch(results(), /unrelated/u);
    assert.deepEqual(f.saves, []);
});

test('combined check uses retained program source even without AI body, returns locations only', t => {
    const f = installFixture(t);
    const settings = makeRewriteSettings([], { xmlScopeTag: 'body' });
    settings.rules = [{ name: 'Group', subRules: [
        { mode: 'text', targets: ['private'], replacements: ['x', 'y'] },
        { mode: 'text', targets: ['private'], enabled: false },
    ] }];
    const msg = { is_user: false, swipe_id: 0, mes: 'clean', swipes: ['clean'] };
    writeMessageDiffProgram(msg, 'swipe:0', 'private private', 'clean');
    initAppContext({ chat: [msg], extension_settings: { [extensionName]: settings } });
    const before = structuredClone(msg);
    bindRuleEvents();
    const random = t.mock.method(Math, 'random', () => 0.1);
    f.click('#blai-check-ai-rules');
    const summary = $('#blai-rule-report-summary').text();
    assert.match(summary, /程序规则 1 条/u);
    assert.match(summary, /未找到完整/u);
    assert.match($('#blai-rule-report-details').html(), /第 1 条/u);
    assert.doesNotMatch(summary + $('#blai-rule-report-details').html(), /private|clean|第 2 条/u);
    assert.equal(random.mock.callCount(), 0);
    assert.deepEqual(msg, before);
    assert.deepEqual(f.saves, []);
});

test('duplicate filtering respects active groups and matching mode, clearing text preserves filters', t => {
    const f = installFixture(t);
    f.settings.rules[0].subRules = ['simple', 'text', 'simple', 'simple'].map((mode, i) => ({
        mode, targets: ['repeat'], remark: 'entry' + i, enabled: i !== 3, replacements: ['x'],
    }));
    bindRuleEvents();
    f.click('#blai-preset-search');
    $('#blai-rule-filter-risk').val('repeat');
    $('#blai-rule-search-input').val('entry0');
    f.click('#blai-rule-search-submit');
    const results = () => $('#blai-rule-search-body').html();
    assert.doesNotMatch(results(), /entry2/u);
    f.click('#blai-rule-search-clear');
    assert.match(results(), /entry0.*entry2/su);
    assert.doesNotMatch(results(), /entry1|entry3/u);
    f.click('#blai-rule-filter-reset');
    assert.equal($('#blai-rule-filter-risk').val(), '');
});

test('program and AI checks locate independent rules on the same message without exposing chat text', t => {
    const f = installFixture(t);
    const settings = makeRewriteSettings([], { xmlScopeTag: 'body' });
    settings.rules = [{ name: '<Group>', subRules: [
        { mode: 'text', targets: ['alpha'], replacements: ['beta'] },
        { mode: 'text', targets: ['beta'], replacements: ['gamma'] },
        { mode: 'text', targets: ['alpha'], rewriteMode: 'ai', aiPromptTemplate: 'secret' },
    ] }];
    const msg = { is_user: false, mes: '<body>alpha</body>' };
    initAppContext({ chat: [msg], extension_settings: { [extensionName]: settings } });
    bindRuleEvents();
    f.click('#blai-check-ai-rules');
    const html = $('#blai-rule-report-details').html();
    assert.match(html, /程序规则命中.*第 1 条.*AI 规则命中.*第 3 条/su);
    assert.doesNotMatch(html, /第 2 条|secret|alpha|<Group>/u);
    assert.match(html, /&lt;Group&gt;/u);
    $('.blai-report-locate').data('index', 0).data('sub-index', 2);
    f.click('.blai-report-locate');
    assert.equal($('#blai-modal-sub-ai-prompt').val(), 'secret');
    assert.deepEqual(f.saves, []);
});
