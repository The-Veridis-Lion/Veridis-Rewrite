import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { getAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { builtinPresetName } from '../src/presets/builtin.js';
import { freezeDeepCleanInput } from '../src/deepClean/selection.js';
import {
    renderDeepCleanInitialSelection,
    renderDeepCleanScanProgress,
    updateDeepCleanSelectionProjection,
} from '../src/deepClean/view.js';
import { bindDeepCleanEvents } from '../src/deepClean/events.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';

function makeSelection() {
    return {
        inventory: {
            current: { chatKey: 'chat-a', characterKey: 'char-a', groupChat: false },
            characters: [
                { characterKey: 'char-a', displayLabel: 'Alpha', hasEmbeddedWorldBook: false },
                { characterKey: 'char&b', displayLabel: 'Beta', hasEmbeddedWorldBook: false },
            ],
            chats: [
                { key: 'char-a/chat-a', characterKey: 'char-a', chatId: 'chat-a', displayLabel: 'Alpha / first' },
                { key: 'char&b/chat&b', characterKey: 'char&b', chatId: 'chat&b', displayLabel: 'Beta / second' },
            ],
            personas: [], worldBooks: [],
        },
        characterKeys: [], chatKeys: [], personaKeys: [], worldBookKeys: [],
        presetName: '', processingMode: 'program', programApplyPolicy: 'direct', messageAiScope: 'body',
    };
}

test('settings and summary start collapsed in the single-column layout at larger font sizes', t => {
    const { content } = installViewFixture(t);
    $('#blai-deep-clean-workspace')[0].clientWidth = content.clientWidth = 860;
    t.after(installGlobals({ getComputedStyle: node => node.style }));
    for (const [fontSize, open] of [['14px', true], ['22.4px', false]]) {
        content.style = { fontSize };
        renderDeepCleanInitialSelection(makeSelection());
        assert.equal(/<details id="blai-deep-clean-controls"[^>]* open/u.test(content.html), open);
        renderDeepCleanScanProgress();
        assert.equal(/<details class="blai-deep-clean-batch-body" open/u.test(content.html), open);
    }
});

test('AI request size recommends stable, explains the active limits and preserves local choices', t => {
    const fixture = installViewFixture(t);
    const presets = {
        [builtinPresetName]: { aiRewrite: { maxItemsPerRequest: 10 } },
        small: { aiRewrite: { maxItemsPerRequest: 2, maxTokens: 1700 } },
    };
    getAppContext().extension_settings[extensionName].presets = presets;
    Object.assign(getAppContext().extension_settings[extensionName].aiRewrite, { maxTokens: 4500, maxItemsPerRequest: 7 });
    const selection = { ...makeSelection(), presetName: builtinPresetName };
    const { content } = fixture.render(selection);
    assert.doesNotMatch(content.html, /data-deep-clean-option="aiBatchMode"/u);
    assert.doesNotMatch(content.html, /Max Tokens/u);
    bindDeepCleanEvents();
    const change = (key, value) => {
        const select = fixture.register('#' + key, 'select');
        select.setAttribute('data-deep-clean-option', key);
        select.value = value;
        fixture.handlers.get('change:[data-deep-clean-option]').call(select);
        return select;
    };
    change('processingMode', 'program-ai');
    assert.match(content.html, /Max\u00a0Tokens\u00a04500/u);
    assert.match(content.html, /aria-label="单次 AI 请求规模"/u);
    assert.match(content.html, /aria-describedby="blai-deep-clean-batch-hint"/u);
    assert.match(content.html, /<label for="blai-deep-clean-batch-size">单次 AI 请求规模<\/label>\s*<button [^>]*aria-expanded="false"[^>]*aria-controls="blai-deep-clean-batch-help"[^>]*>\s*<i [^>]*fa-circle-question/u);
    assert.match(content.html, /<small id="blai-deep-clean-batch-help" hidden>/u);
    assert.match(content.html, /一条内容.*多个.*每段算一个目标.*截断.*输出上限/u);
    assert.match(content.html, /id="blai-deep-clean-batch-hint"[^>]*>[^<]*10 条内容[^<]*20 个目标/u);
    assert.match(content.html, /value="conservative"[^>]*>保守.*5 条.*10 个目标/u);
    assert.match(content.html, /value="stable" selected>稳定.*推荐.*10 条.*20 个目标/u);
    assert.match(content.html, /value="balanced"[^>]*>均衡.*20 条.*40 个目标/u);
    assert.match(content.html, /value="preset"[^>]*>跟随 AI 配置.*7 个目标/u);
    assert.doesNotMatch(content.html, /按 AI 设置|AI 请求批量/u);
    assert.equal(freezeDeepCleanInput(selection).aiBatchMode, 'stable');
    const hint = fixture.register('#blai-deep-clean-batch-hint', 'small');
    const contentWrites = content.htmlWrites;
    change('aiBatchMode', 'conservative');
    assert.equal(freezeDeepCleanInput(selection).aiBatchMode, 'conservative');
    assert.match(hint.text, /5 条.*10 个目标/u);
    assert.doesNotMatch(hint.text, /。$/u);
    change('aiBatchMode', 'preset');
    assert.match(hint.text, /AI → 请求设置 → 单次条目.*7 个.*目标/u);
    assert.doesNotMatch(hint.text, /。$/u);
    const input = freezeDeepCleanInput(selection);
    assert.equal(input.aiBatchMode, 'preset');
    change('aiBatchMode', 'balanced');
    assert.match(hint.text, /20 条.*40 个目标/u);
    assert.doesNotMatch(hint.text, /单次条目/u);
    change('presetName', 'small');
    assert.equal(content.htmlWrites, contentWrites);
    change('processingMode', 'program-ai');
    assert.match(content.html, /value="balanced" selected>均衡.*20 条.*40 个目标/u);
    assert.match(content.html, /Max\u00a0Tokens\u00a04500/u);
    assert.match(content.html, /跟随 AI 配置.*7 个目标/u);
    change('aiBatchMode', 'unknown');
    assert.equal(freezeDeepCleanInput(selection).aiBatchMode, 'balanced');
    assert.match(hint.text, /20 条.*40 个目标/u);
    change('processingMode', 'program');
    assert.doesNotMatch(content.html, /单次 AI 请求规模|blai-deep-clean-batch-hint/u);
    change('processingMode', 'program-ai');
    assert.match(content.html, /value="balanced" selected>均衡/u);
    assert.equal(presets.small.aiRewrite.maxItemsPerRequest, 2);
    assert.equal(input.aiBatchMode, 'preset');
    assert.equal(input.aiConnection.maxItemsPerRequest, 7);
});

test('request size help previews on hover, stays open on tap and dismisses without rebuilding the selection', t => {
    const fixture = installViewFixture(t);
    const selection = { ...makeSelection(), processingMode: 'program-ai', aiBatchMode: 'balanced' };
    const { content } = fixture.render(selection);
    const writes = content.htmlWrites;
    const toggle = fixture.register('#blai-deep-clean-batch-help-toggle', 'button');
    const help = fixture.register('#blai-deep-clean-batch-help', 'small');
    help.properties.hidden = true;
    bindDeepCleanEvents();
    const fire = (type, event = {}) => fixture.handlers.get(type + ':#blai-deep-clean-batch-help-toggle').call(toggle, event);
    const visible = state => {
        assert.equal(help.properties.hidden, !state);
        assert.equal(toggle.getAttribute('aria-expanded'), String(state));
    };
    fire('pointerenter', { pointerType: 'touch' });
    assert.equal(help.properties.hidden, true);
    fire('pointerenter', { pointerType: 'mouse' });
    visible(true);
    fire('pointerleave');
    visible(false);
    fire('pointerenter', { pointerType: 'mouse' });
    fire('click');
    fire('pointerleave');
    visible(true);
    fire('click');
    visible(false);
    fire('click');
    visible(true);
    assert.notEqual(toggle.getAttribute('data-blai-local-escape'), null);
    let stopped = false;
    fire('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
    assert.equal(stopped, true);
    assert.equal(toggle.getAttribute('data-blai-local-escape'), null);
    visible(false);
    fire('click');
    fire('focusout');
    visible(false);
    assert.equal(content.htmlWrites, writes);
    assert.equal(selection.aiBatchMode, 'balanced');
});

test('深度清理 uses the same name for the workspace, tour, ruleset and scan action', t => {
    const { content } = installViewFixture(t).render(makeSelection());
    assert.equal($('#blai-deep-clean-title').text(), '深度清理');
    assert.match($('#blai-deep-clean-header-actions').html(), /aria-label="取消并关闭"/u);
    assert.match(content.html, /blai-deep-clean-panel/u);
    assert.match(content.html, /id="blai-deep-clean-scan"[^>]*disabled/u);
    assert.doesNotMatch(content.html, /快速选择|指定角色|酒馆全部|deep-clean-quick|deep-clean-specified|消息 AI 范围/u);
    assert.match(content.html, /aria-label="深度清理规则集"/u);
    assert.match(content.html, /开始深度清理/u);
});

test('resource selection updates only the active list and preserves search', t => {
    const fixture = installViewFixture(t);
    const selection = makeSelection();
    const dom = fixture.render(selection);
    const contentWrites = dom.content.htmlWrites;
    const search = dom.search;
    const list = dom.list;
    selection.characterKeys = ['char&b'];
    updateDeepCleanSelectionProjection(selection, { kind: 'character' });
    assert.equal(dom.content.htmlWrites, contentWrites);
    assert.equal($('#blai-deep-clean-character-search')[0], search);
    assert.equal(list.htmlWrites, 1);
    assert.match(list.html, /data-deep-clean-value="char%26b" checked/u);
    assert.ok(list.html.indexOf('Beta') < list.html.indexOf('Alpha'), 'selected resources stay before unselected resources');
    assert.match(dom.summary.html, /已选择 <strong>1<\/strong>/u);
    assert.match(dom.total.html, /共选择 <strong>1<\/strong>/u);
    assert.equal($('#blai-deep-clean-character-tab span').text(), '1');
    search.value = 'Beta';
    updateDeepCleanSelectionProjection(selection, { kind: 'character', searchName: 'characters' });
    assert.equal($('#blai-deep-clean-character-search')[0], search);
    assert.doesNotMatch(list.html, /Alpha/u);
    assert.match(list.html, /Beta/u);
    assert.equal(dom.content.htmlWrites, contentWrites);
});

test('manual chat selection preserves the filter without expanding the scope', t => {
    const fixture = installViewFixture(t);
    const selection = { ...makeSelection(), presetName: 'p' };
    getAppContext().extension_settings[extensionName].presets = { p: { rules: [] } };
    const { content, list, search, total } = fixture.render(selection, 'chat');
    const scan = fixture.register('#blai-deep-clean-scan', 'button');
    const writes = content.htmlWrites;
    search.value = 'Beta';
    const choice = fixture.register('#choice', 'input');
    choice.setAttribute('data-deep-clean-resource', 'chat');
    choice.setAttribute('data-deep-clean-value', 'char%26b%2Fchat%26b');
    bindDeepCleanEvents();
    assert.equal(fixture.handlers.has('click:[data-deep-clean-quick]'), false);
    assert.equal(fixture.handlers.has('change:[data-deep-clean-specified]'), false);
    const change = fixture.handlers.get('change:[data-deep-clean-resource]');
    choice.checked = true;
    change.call(choice);
    const input = freezeDeepCleanInput(selection);
    assert.deepEqual(input.chatKeys, ['char&b/chat&b']);
    assert.deepEqual(input.characterKeys, []);
    assert.match(list.html, /data-deep-clean-value="char%26b%2Fchat%26b" checked/u);
    assert.doesNotMatch(list.html, /Alpha/u);
    assert.match(total.html, /共选择 <strong>1<\/strong>/u);
    assert.equal($('#blai-deep-clean-chat-tab span').text(), '1');
    assert.equal($('#blai-deep-clean-character-tab span').text(), '0');
    assert.equal(scan.properties.disabled, false);
    choice.checked = false;
    change.call(choice);
    assert.equal(scan.properties.disabled, true);
    assert.doesNotMatch(list.html, / checked/u);
    assert.match(total.html, /共选择 <strong>0<\/strong>/u);
    assert.equal(content.htmlWrites, writes);
});

test('the protected persona tab explains the exclusion and offers no bulk selection', t => {
    const fixture = installViewFixture(t);
    const selection = { ...makeSelection(), protectPersonaDescription: true };
    const { content } = fixture.render(selection, 'persona');
    assert.match(content.html, /已开启「保护人设描述」/u);
    assert.doesNotMatch(content.html, /data-deep-clean-search-selection="persona"|data-deep-clean-resource="persona"/u);
});

test('refreshing the resource count preserves both search selection actions', t => {
    const fixture = installViewFixture(t);
    const selection = makeSelection();
    const { content, panel, summary } = fixture.render(selection, 'chat');
    const actions = fixture.register('.blai-deep-clean-search-selection-actions', 'span');
    actions.parent = panel;
    assert.match(content.html, /data-deep-clean-search-selection-action="select"/u);
    assert.match(content.html, /data-deep-clean-search-selection-action="deselect"/u);
    selection.chatKeys = ['char-a/chat-a'];
    updateDeepCleanSelectionProjection(selection, { kind: 'chat' });
    assert.equal(actions.htmlWrites, 0);
    assert.equal(actions.properties.hidden, true);
    $('#blai-deep-clean-chat-search').val('Beta');
    updateDeepCleanSelectionProjection(selection, { kind: 'chat', searchName: 'chats' });
    assert.equal(actions.properties.hidden, false);
    assert.match(summary.html, /匹配 1 项/u);
    $('#blai-deep-clean-chat-search').val('nothing');
    updateDeepCleanSelectionProjection(selection, { kind: 'chat', searchName: 'chats' });
    assert.equal(actions.properties.hidden, true);
    $('#blai-deep-clean-chat-search').val('');
    updateDeepCleanSelectionProjection(selection, { kind: 'chat', searchName: 'chats' });
    assert.match(content.html, /<span data-deep-clean-resource-count>/u);
    assert.match(summary.html, /已选择 <strong>1<\/strong>/u);
});

test('bound checkbox updates the selected set without replacing the page', t => {
    const fixture = installViewFixture(t);
    const selection = makeSelection();
    const dom = fixture.render(selection);
    bindDeepCleanEvents();
    const handler = fixture.handlers.get('change:[data-deep-clean-resource]');
    const input = fixture.register('resource-checkbox', 'input');
    input.setAttribute('data-deep-clean-resource', 'character');
    input.setAttribute('data-deep-clean-value', 'char%26b');
    input.checked = true;
    const contentWrites = dom.content.htmlWrites;
    handler.call(input);
    assert.deepEqual(selection.characterKeys, ['char&b']);
    assert.equal(dom.content.htmlWrites, contentWrites);
    assert.equal($('#blai-deep-clean-character-search')[0], dom.search);
    assert.match(dom.list.html, /data-deep-clean-value="char%26b" checked/u);
    assert.match(dom.summary.html, /已选择 <strong>1<\/strong>/u);
});

test('bound search input uses the scoped list projection', t => {
    const fixture = installViewFixture(t);
    const selection = makeSelection();
    const dom = fixture.render(selection);
    bindDeepCleanEvents();
    const handler = fixture.handlers.get('input:[data-deep-clean-search]');
    assert.equal(typeof handler, 'function');
    const input = dom.search;
    input.value = 'Beta';
    handler.call(input);
    assert.equal($('#blai-deep-clean-character-search')[0], input);
    assert.match(dom.list.html, /Beta/u);
    assert.doesNotMatch(dom.list.html, /Alpha/u);
});
