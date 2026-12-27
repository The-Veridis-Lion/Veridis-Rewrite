import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindRuleEvents } from '../src/rules/events.js';
import { rulesUiState } from '../src/rules/state.js';
import { isModalOpen, openModal } from '../src/ui/modal.js';
import { closeEditModal, closeSingleRuleModal, openEditModal, openSingleRuleModal } from '../src/rules/editorView.js';
import { renderTags } from '../src/rules/view.js';
import { testRuleSample } from '../src/rules/inspection.js';
import { FakeElement, getElement, installFixture } from './helpers/ui-flows.mjs';

function checkDismissals(cancel, check) {
    for (const dismiss of [cancel, fixture => fixture.escape()]) {
        const fixture = installFixture();
        try { check(() => dismiss(fixture)); }
        finally { fixture.restore(); }
    }
}

test('cancel and Escape both return a nested subrule editor to its group', () => {
    checkDismissals(closeSingleRuleModal, dismiss => {
        openEditModal(0);
        openSingleRuleModal(0);
        dismiss();
        assert.equal(isModalOpen('#blai-subrule-edit-modal'), false);
        assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
        assert.equal(document.activeElement.id, 'blai-edit-name');
    });
});

test('cancel and Escape both return a direct search edit to search', () => {
    checkDismissals(closeSingleRuleModal, dismiss => {
        openEditModal(0, { source: 'search', returnMode: 'subrule', subRuleIndex: 0 });
        openSingleRuleModal(0, { hideEditModal: true });
        dismiss();
        assert.equal(isModalOpen('#blai-subrule-edit-modal'), false);
        assert.equal(isModalOpen('#blai-rule-search-modal'), true);
        assert.equal(rulesUiState.searchEditFlow.active, false);
    });
});

test('cancel and Escape both return a group search edit to search', () => {
    checkDismissals(closeEditModal, dismiss => {
        openEditModal(0, { source: 'search', returnMode: 'group', subRuleIndex: 0 });
        dismiss();
        assert.equal(isModalOpen('#blai-rule-edit-modal'), false);
        assert.equal(isModalOpen('#blai-rule-search-modal'), true);
        assert.equal(rulesUiState.searchEditFlow.active, false);
    });
});

test('cancel and Escape both preserve the Difference source', () => {
    checkDismissals(closeSingleRuleModal, dismiss => {
        openModal('#blai-diff-modal');
        openEditModal(0, { source: 'search', returnMode: 'related', subRuleIndex: 0 });
        openSingleRuleModal(0, { hideEditModal: true });
        dismiss();
        assert.equal(isModalOpen('#blai-subrule-edit-modal'), false);
        assert.equal(isModalOpen('#blai-diff-modal'), true);
        assert.equal(document.activeElement.id, 'blai-diff-modal-close');
    });
});

test('rule cards bind the live toolbar without retired single-group actions', t => {
    const fixture = installFixture(t);
    bindRuleEvents();
    for (const selector of ['.blai-rule-move-up', '.blai-rule-move-down', '.blai-rule-del', '.blai-rule-transfer']) {
        assert.equal(fixture.hasClick(selector), false, selector);
    }
    for (const selector of ['.blai-rule-edit', '#blai-rule-sort-toggle', '#blai-btn-batch-transfer', '#blai-btn-batch-delete']) {
        assert.equal(fixture.hasClick(selector), true, selector);
    }
});

test('rule cards identify random program choices and distinguish AI fallback candidates', t => {
    const fixture = installFixture(t);
    const { rules } = fixture.settings;
    rules[0].subRules[0].replacements = ['<first>', 'second'];
    rules.push({ name: 'AI', subRules: [{ rewriteMode: 'ai', targets: ['old'], replacements: ['fallback', ''] }] });
    renderTags();
    const cards = $('#blai-home-rule-grid').html();
    assert.match(cards, /随机替换 · 2 项.*&lt;first&gt;/u);
    assert.match(cards, /AI 改写 · 程序回退随机 2 项/u);
    assert.match(cards, /class="blai-home-target-text blai-home-ai-random"/u);
    assert.doesNotMatch(cards, /fallback|<first>/u);
    assert.deepEqual(fixture.saves, []);
});

test('group counts load escaped previews on demand and never toggle the group or save', t => {
    const fixture = installFixture(t);
    const { rules } = fixture.settings;
    const [rule] = rules;
    rule.subRules.push({ mode: 'regex', targets: ['<later>'], replacements: ['<value>'], enabled: false },
        { targets: ['last'], rewriteMode: 'ai' });
    rules.push({ name: 'Empty', subRules: [] });
    bindRuleEvents();
    renderTags();
    const initial = $('#blai-home-rule-grid').html();
    assert.equal(initial.match(/class="blai-home-rule-item/gu)?.length, 1);
    assert.match(initial, /class="blai-rule-toggle"[^>]*>\s*<span class="blai-switch-track"/u);
    assert.match(initial, /<button[^>]*class="blai-home-card-count"[^>]*aria-controls="blai-rule-preview-0"[^>]*aria-expanded="false"/u);
    assert.doesNotMatch(initial, /later|<value>|aria-controls="blai-rule-preview-1"/u);
    const count = 'button.blai-home-card-count';
    $(count).data('index', 0).attr('aria-expanded', 'false');
    fixture.click(count);
    const body = $('#blai-rule-preview-0');
    assert.equal($(count).attr('aria-expanded'), 'true');
    assert.match(body.html(), /已停用[\s\S]*&lt;later&gt;[\s\S]*&lt;value&gt;[\s\S]*AI 改写/u);
    assert.doesNotMatch(body.html(), /<later>|<value>/u);
    fixture.click(count);
    assert.equal($(count).attr('aria-expanded'), 'false');
    assert.doesNotMatch(body.html(), /later|last/u);
    assert.equal($('#blai-home-rule-grid').html(), initial);
    assert.equal(rule.enabled, undefined);
    assert.equal(fixture.saves.length, 0);
});

test('switching processing modes explains local candidates without changing the draft', t => {
    const fixture = installFixture(t);
    bindRuleEvents();
    openEditModal(0);
    openSingleRuleModal(0);
    const field = $('#blai-modal-sub-rep').val('甲\n乙');
    const mode = '#blai-modal-sub-rewrite-mode';
    for (const syntax of ['simple', 'text', 'regex']) {
        $('#blai-modal-sub-mode').val(syntax).data('current-mode', syntax);
        fixture.change('#blai-modal-sub-mode');
        assert.doesNotMatch(field.attr('placeholder'), /命中后会直接删除/u);
        assert.doesNotMatch($('#blai-modal-sub-mode-hint').text(), /随机/u);
        $(mode).val('ai');
        fixture.change(mode);
        assert.equal($('#blai-modal-sub-rep-label').text(), '本地替换候选');
        const hint = $('#blai-modal-sub-rep-hint').text();
        assert.match(hint, /不会.*发送给 AI/u);
        assert.match(hint, /随机/u);
        assert.match(hint, /留空.*回退.*删除/u);
        assert.match($('#blai-modal-sub-ai-prompt-hint').text(), /留空.*保留原文/u);
        $(mode).val('program');
        fixture.change(mode);
        assert.equal($('#blai-modal-sub-rep-label').text(), '替换为');
        assert.match($('#blai-modal-sub-rep-hint').text(), /随机.*留空.*删除/u);
        assert.doesNotMatch($('#blai-modal-sub-rep-hint').text(), /AI|回退/u);
        assert.equal(field.val(), '甲\n乙');
    }
    assert.deepEqual(fixture.saves, []);
});

test('group and search previews distinguish local AI fallback from direct replacement', t => {
    const fixture = installFixture(t);
    const [rule] = fixture.settings.rules;
    rule.subRules.push(
        { mode: 'simple', rewriteMode: 'ai', targets: ['old'], replacements: ['<value>'] },
        { mode: 'text', rewriteMode: 'ai', targets: ['old'], replacements: [] },
        { mode: 'text', rewriteMode: 'ai', targets: ['old'], replacements: ['a', 'b'] },
        { mode: 'text', targets: ['old'], replacements: ['c', 'd'] },
    );
    bindRuleEvents();
    openEditModal(0);
    const group = $('#blai-edit-subrules-container').html();
    closeEditModal();
    fixture.click('#blai-preset-search');
    $('#blai-rule-search-input').val('old');
    fixture.click('#blai-rule-search-submit');
    for (const html of [group, $('#blai-rule-search-body').html()]) {
        assert.match(html, /程序回退 · &lt;value&gt;/u);
        assert.match(html, /程序回退 · 【直接删除】/u);
        assert.match(html, /程序回退随机 2 项 · a, b/u);
        assert.match(html, /随机替换 · 2 项 · c, d/u);
        assert.doesNotMatch(html, /<value>|程序回退 · new/u);
    }
});

test('a mapping preview edits the selected subrule through the existing group draft', async t => {
    const fixture = installFixture(t);
    const [rule] = fixture.settings.rules;
    rule.subRules.push({ targets: ['second'], replacements: ['example'], mode: 'simple' });
    bindRuleEvents();
    $('.blai-home-rule-item').data('index', 0).data('sub-index', 1);
    fixture.click('.blai-home-rule-item');
    assert.equal($('#blai-modal-sub-target').val(), 'second');
    $('#blai-modal-sub-target').val('draft');
    fixture.click('#blai-modal-sub-save');
    assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
    assert.equal(fixture.saves.length, 0);
    fixture.click('#blai-edit-cancel-x');
    assert.equal(isModalOpen('#blai-risk-confirm-modal'), true);
    getElement('blai-risk-confirm-ok').click();
    await Promise.resolve();
    assert.equal(isModalOpen('#blai-rule-edit-modal'), false);
    assert.deepEqual(rule.subRules[1].targets, ['second']);
    assert.equal(fixture.saves.length, 0);
});

test('toggling a named subrule keeps its focused checkbox in place and only edits the draft', async t => {
    const fixture = installFixture(t);
    bindRuleEvents();
    openEditModal(0);
    const list = $('#blai-edit-subrules-container');
    const markup = list.html();
    assert.match(markup, /<input[^>]*class="blai-subrule-toggle"[^>]*aria-label="启用第 1 条规则"/u);
    const toggle = $('.blai-subrule-toggle').data('index', 0)[0];
    const card = new FakeElement('card');
    const label = {};
    toggle.closest = selector => ({ '.blai-subrule-card': card, label })[selector];
    toggle.focus();
    for (const enabled of [false, true, false]) {
        toggle.checked = enabled;
        fixture.change('.blai-subrule-toggle');
        assert.equal(list.html(), markup);
        assert.equal(document.activeElement, toggle);
        assert.equal(rulesUiState.currentEditingSubrules[0].enabled, enabled);
        assert.equal(card.classList.contains('blai-is-disabled'), !enabled);
        assert.equal(label.title, enabled ? '停用此条规则' : '启用此条规则');
    }
    fixture.click('#blai-edit-cancel-x');
    assert.equal(isModalOpen('#blai-risk-confirm-modal'), true);
    getElement('blai-risk-confirm-ok').click();
    await Promise.resolve();
    assert.equal(isModalOpen('#blai-rule-edit-modal'), false);
    openEditModal(0);
    assert.notEqual(rulesUiState.currentEditingSubrules[0].enabled, false);
    assert.equal(fixture.saves.length, 0);
});

test('the subrule list uses the card stylesheet and only saves reordered mappings with the group', t => {
    const fixture = installFixture(t);
    bindRuleEvents();
    const [rule] = fixture.settings.rules;
    rule.subRules.push({ targets: ['second'], replacements: ['next'], mode: 'simple' });
    openEditModal(0);
    const markup = $('#blai-edit-subrules-container').html();
    assert.match(markup, /class="blai-subrule-card/u);
    assert.doesNotMatch(markup, /class="blai-subrule-card[^>]*\bstyle=/u);
    $('.blai-move-subrule-up-btn').data('index', 1);
    fixture.click('.blai-move-subrule-up-btn');
    assert.equal(rule.subRules[0].targets[0], 'old');
    assert.equal(fixture.saves.length, 0);
    fixture.click('#blai-edit-save');
    assert.equal(fixture.saves.length, 1);
    assert.deepEqual(fixture.saves[0].rules[0].subRules.map(sub => sub.targets[0]), ['second', 'old']);
});

test('an enabled rule warning renders a named keyboard focus target', t => {
    const fixture = installFixture(t);
    const [rule] = fixture.settings.rules;
    rule.activationWarning = 'warning';
    rule.activationWarningEnabled = true;
    renderTags();
    const grid = $('#blai-home-rule-grid');
    const icon = grid.html().match(/<[^>]*\bblai-home-card-risk\b[^>]*>/u)?.[0];
    assert.ok(icon);
    assert.match(icon, /role="button"/u);
    assert.match(icon, /tabindex="0"/u);
    assert.match(icon, /aria-label="[^"]+"/u);
    rule.activationWarningEnabled = false;
    renderTags();
    assert.doesNotMatch(grid.html(), /blai-home-card-risk/u);
});

test('collapsed cards choose the first enabled remark, keep source index and count both processing modes', t => {
    const { settings } = installFixture(t);
    settings.rules = [{ name: '测试（AI）', subRules: [
        { enabled: false, remark: 'disabled-first', targets: ['old'] },
        { remark: '<active>', targets: ['complex'], rewriteMode: 'ai', replacements: [] },
        { targets: ['third'], replacements: ['x'] },
    ] }];
    renderTags();
    const html = $('#blai-home-rule-grid').html();
    assert.match(html, /2 \/ 3 已开启/u);
    assert.match(html, /混合规则/u);
    assert.match(html, /data-sub-index="1"[\s\S]*&lt;active&gt;/u);
    assert.doesNotMatch(html, /disabled-first|<active>/u);
    assert.equal($('#blai-program-rule-count').text(), '1');
    assert.equal($('#blai-ai-rule-count').text(), '1');
    assert.match($('#blai-rule-risk-summary').text(), /1 条.*回退/u);
});

test('local rule tester uses unsaved text, escapes input and never saves or draws random choices', t => {
    const f = installFixture(t);
    bindRuleEvents();
    openEditModal(0);
    openSingleRuleModal(0);
    const random = t.mock.method(Math, 'random', () => 0.5);
    const before = structuredClone(f.settings);
    $('#blai-modal-sub-mode').val('text');
    $('#blai-modal-sub-target').val('foo');
    $('#blai-modal-sub-rep').val('a b,c');
    $('#blai-match-sample').val('<img>foo foo');
    f.click('#blai-test-rule');
    assert.match($('#blai-match-count').text(), /2 次/u);
    assert.match($('#blai-match-highlight').html(), /&lt;img&gt;<mark>foo<\/mark>/u);
    assert.equal($('#blai-match-preview').text(), '<img>a b a b');
    $('#blai-modal-sub-rewrite-mode').val('ai');
    $('#blai-modal-sub-rep').val('');
    f.click('#blai-test-rule');
    assert.match($('#blai-match-count').text(), /回退.*删除/u);
    assert.equal(random.mock.callCount(), 0);
    assert.deepEqual(f.settings, before);
    assert.deepEqual(f.saves, []);
});

test('nested drafts keep protecting Escape after cancellation and clear the private sample on exit', async t => {
    const f = installFixture(t);
    bindRuleEvents();
    openEditModal(0);
    openSingleRuleModal(0);
    $('#blai-modal-sub-target').val('edited');
    $('#blai-match-sample').val('private');
    f.escape();
    getElement('blai-risk-confirm-cancel').click();
    await Promise.resolve();
    assert.equal($('#blai-modal-sub-target').val(), 'edited');
    f.escape();
    assert.equal(isModalOpen('#blai-risk-confirm-modal'), true);
    getElement('blai-risk-confirm-ok').click();
    await Promise.resolve();
    assert.equal(isModalOpen('#blai-subrule-edit-modal'), false);
    assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
    assert.equal($('#blai-match-sample').val(), '');
    assert.deepEqual(f.saves, []);
});

test('an open group cannot overwrite another active preset or changed rule', t => {
    const f = installFixture(t);
    bindRuleEvents();
    for (const change of [() => { f.settings.activePreset = 'next'; }, () => { f.settings.rules[0].name = 'changed'; }]) {
        openEditModal(0);
        $('#blai-edit-name').val('old-draft');
        change();
        f.click('#blai-edit-save');
        assert.notEqual(f.settings.rules[0].name, 'old-draft');
        assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
    }
    assert.deepEqual(f.saves, []);
});

test('local samples resolve captures, skip protected placeholders and limit output', () => {
    const rule = { mode: 'regex', targets: ['(cat)(s?)'], replacements: ['$2$1'] };
    assert.equal(testRuleSample('cats', rule).preview, 'scat');
    assert.equal(testRuleSample('<StatusPlaceHolderImpl/>', { ...rule, targets: ['Status'] }).ranges.length, 0);
    assert.throws(() => testRuleSample('cat'.repeat(1001), rule), /过多/u);
});
