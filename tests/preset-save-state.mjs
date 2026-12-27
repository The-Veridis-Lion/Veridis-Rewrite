import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertControl, attribute, markup } from './helpers/markup.mjs';
import { defaultAiRewriteSettings } from '../src/settings/defaults.js';
import { installAppContext, installFakeHost, makeSettings } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { buildPresetEntry } from '../src/presets/model.js';
import { buildBuiltinPresetEntry, builtinPresetName } from '../src/presets/builtin.js';
import { bindPresetEvents } from '../src/presets/events.js';
import { applyCharacterPresetBinding, hasActivePresetUnsavedChanges } from '../src/presets/application.js';
import * as presetView from '../src/presets/view.js';
import { markRulesDataDirty } from '../src/rules/state.js';
import { applyRuleEnabledStateToDom } from '../src/rules/view.js';

function installProjectionDom() {
    const nodes = new Map([
        ['#blai-preset-save', { attrs: {}, classes: new Set(), props: {}, text: '' }],
        ['#blai-preset-save-state', { attrs: { role: 'status' }, classes: new Set(), props: {}, text: '' }],
    ]);
    globalThis.$ = (selector) => {
        const node = nodes.get(selector);
        if (!node) return { length: 0 };
        return {
            length: 1,
            children() { return []; },
            filter() { return []; },
            find(child) { return $(selector + ' ' + child); },
            hasClass(name) { return node.classes.has(name); },
            html(value) { node.html = value; return this; },
            is() { return false; },
            val(value) {
                if (!arguments.length) return node.value;
                node.value = value;
                return this;
            },
            attr(name, value) {
                if (arguments.length === 1) return node.attrs[name];
                node.attrs[name] = String(value);
                return this;
            },
            prop(name, value) {
                if (arguments.length === 1) return node.props[name];
                node.props[name] = value;
                return this;
            },
            text(value) {
                if (arguments.length === 0) return node.text;
                node.text = String(value);
                return this;
            },
            toggleClass(name, force) {
                if (force) node.classes.add(name);
                else node.classes.delete(name);
                return this;
            },
        };
    };
    return nodes;
}

function makeProjectionFixture() {
    const rules = [{ name: 'Saved rule', subRules: [] }];
    const aiRewrite = { ...defaultAiRewriteSettings, promptTemplate: 'First prompt' };
    const settings = makeSettings({
        activePreset: 'Active',
        rules: structuredClone(rules),
        presets: {
            Active: buildPresetEntry(rules, aiRewrite),
        },
        aiRewrite: structuredClone(aiRewrite),
    });
    installFakeHost({ settings });
    const nodes = installProjectionDom();
    return { settings, nodes };
}

beforeEach(t => {
    installAppContext(t);
    t.after(installGlobals({ $: undefined, document: undefined, window: undefined }));
});

test('ruleset save state follows both rule and preset-owned AI snapshot changes', () => {
    const { settings, nodes } = makeProjectionFixture();
    const saveButton = nodes.get('#blai-preset-save');
    const saveState = nodes.get('#blai-preset-save-state');
    assert.equal(typeof presetView.syncPresetSaveStateUI, 'function');

    presetView.syncPresetSaveStateUI();
    assert.equal(saveState.text, '与规则集一致');
    assert.equal(saveButton.attrs['aria-label'], '更新规则集');

    settings.rules[0].name = 'Dirty rule';
    presetView.syncPresetSaveStateUI();
    assert.equal(saveState.text, '规则集有修改');
    assert.equal(saveState.attrs.role, 'status');
    assert.match(saveButton.attrs['aria-label'], /未保存/u);
    assert.match(saveButton.attrs.title, /规则或提示词/u);

    settings.rules = structuredClone(settings.presets.Active.rules);
    settings.aiRewrite.temperature = 0.9;
    presetView.syncPresetSaveStateUI();
    assert.equal(saveState.text, '与规则集一致');
    settings.aiRewrite.promptTemplate = 'New prompt';
    presetView.syncPresetSaveStateUI();
    assert.equal(saveState.text, '规则集有修改', 'preset-owned AI edits must remain visible');

    settings.presets.Active = buildPresetEntry(settings.rules, settings.aiRewrite);
    presetView.syncPresetSaveStateUI();
    assert.equal(saveState.text, '与规则集一致');
    assert.equal(saveButton.attrs['aria-label'], '更新规则集');
});

test('AI edits reuse the rule comparison without weakening the check before a switch', () => {
    const { settings, nodes } = makeProjectionFixture();
    const state = nodes.get('#blai-preset-save-state');
    let reads = 0;
    for (const rule of [settings.rules[0], settings.presets.Active.rules[0]]) {
        const name = rule.name;
        Object.defineProperty(rule, 'name', { get() { reads++; return name; } });
    }
    presetView.syncPresetSaveStateUI();
    assert.ok(reads > 0);
    reads = 0;
    for (const prompt of ['new', 'other', 'First prompt']) {
        settings.aiRewrite.promptTemplate = prompt;
        presetView.syncPresetSaveStateUI({ aiOnly: true });
        assert.equal(state.text, prompt === 'First prompt' ? '与规则集一致' : '规则集有修改');
    }
    assert.equal(reads, 0);
    settings.rules[0].enabled = false;
    assert.equal(hasActivePresetUnsavedChanges(), true);
    markRulesDataDirty();
    presetView.syncPresetSaveStateUI({ aiOnly: true });
    assert.equal(state.text, '规则集有修改');
    settings.presets.Active = buildPresetEntry(settings.rules, settings.aiRewrite);
    presetView.syncPresetSaveStateUI({ aiOnly: true });
    assert.equal(state.text, '与规则集一致');
});

test('single and batch rule toggles synchronize the enabled AI count and save state', () => {
    const { settings, nodes } = makeProjectionFixture();
    globalThis.document = { querySelectorAll: () => [] };
    const count = {};
    nodes.set('#blai-ai-rule-count', count);
    nodes.set('#blai-rule-group-count', {});
    settings.rules = ['A', 'B'].map(name => ({
        name, enabled: true, subRules: [{ rewriteMode: 'ai' }, { rewriteMode: 'ai', enabled: false }],
    }));
    settings.presets.Active = buildPresetEntry(settings.rules, settings.aiRewrite);
    settings.rules[0].enabled = false;
    applyRuleEnabledStateToDom([0], false);
    assert.equal(count.text, '1');
    assert.equal(nodes.get('#blai-preset-save-state').text, '规则集有修改');
    settings.rules[0].enabled = true;
    applyRuleEnabledStateToDom([0, 1], true);
    assert.equal(count.text, '2');
    assert.equal(nodes.get('#blai-preset-save-state').text, '与规则集一致');
});

function installPresetActions(t, name) {
    t.after(installGlobals({ prompt: () => name }));
    const projection$ = globalThis.$;
    const handlers = new Map();
    const documentNode = { querySelector: () => null, getElementById: () => null };
    globalThis.document = documentNode;
    globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
    const documentWrapper = {
        length: 1,
        off() { return this; },
        on(events, selector, handler) {
            if (events === 'click' || events === 'change') handlers.set(selector, handler);
            return this;
        },
    };
    const generic = {
        length: 0,
        addClass() { return this; },
        append() { return this; },
        appendTo() { return this; },
        closest() { return this; },
        empty() { return this; },
        is() { return false; },
        prop() { return this; },
        toggleClass() { return this; },
        val() { return this; },
        attr(name, value) {
            if (arguments.length === 1) return '';
            return this;
        },
        detach() { return this; },
        find() { return this; },
        off() { return this; },
        on() { return this; },
        remove() { return this; },
        removeClass() { return this; },
        text(value) {
            if (arguments.length === 0) return '';
            return this;
        },
    };
    globalThis.$ = (selector) => {
        if (selector === documentNode) return documentWrapper;
        if (selector === '#blai-risk-confirm-discard' || selector === '#blai-risk-confirm-ok' || selector === '#blai-risk-confirm-cancel') {
            return { prop() { return this; }, off() { return this; }, on(event, handler) { handlers.set(selector, handler); }, text() { return this; } };
        }
        const projected = projection$(selector);
        return projected.length ? projected : generic;
    };

    bindPresetEvents();
    return (selector, target) => {
        assert.equal(typeof handlers.get(selector), 'function', selector);
        return handlers.get(selector).call(target, { preventDefault() {}, stopPropagation() {} });
    };
}

const presetSelect = '#blai-preset-select';
const mutationButtons = '#blai-preset-delete, #blai-preset-rename';

test('ruleset download keeps prompts and rules but excludes live, saved and nested API settings', async t => {
    const { settings } = makeProjectionFixture();
    const click = installPresetActions(t);
    const connection = {
        providerId: 'vertexai', vertexAuth: 'oauth', vertexProject: 'fixture-project', vertexRegion: 'fixture-region',
        baseUrl: 'https://fixture.invalid', apiKey: 'fixture-only', model: 'fixture-model', modelOptions: ['fixture-model'],
        additionalParameters: '{"private":"fixture"}', xmlScopeTag: 'private-tag', temperature: 0.8,
    };
    Object.assign(settings.aiRewrite, connection, { apiPresets: { Private: connection }, activeApiPreset: 'Private' });
    const rule = { targets: ['old'], replacements: ['new'], rewriteMode: 'ai', aiPromptTemplate: 'Rule prompt' };
    settings.rules[0].subRules.push({ ...rule, ...connection, apiPresets: { Private: connection }, activeApiPreset: 'Private' });
    const before = structuredClone(settings);
    const link = { click: t.mock.fn() };
    document.createElement = () => link;
    const create = t.mock.method(URL, 'createObjectURL', () => 'blob:fixture');
    const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
    click('#blai-preset-export');
    assert.equal(link.click.mock.callCount(), 1);
    assert.equal(link.href, 'blob:fixture');
    assert.equal(link.download, 'Active.json');
    assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [['blob:fixture']]);
    const payload = JSON.parse(await create.mock.calls[0].arguments[0].text());
    assert.deepEqual(payload, {
        type: 'veridis-rewrite-preset', version: 2,
        rules: [{ name: 'Saved rule', subRules: [rule] }],
        aiRewrite: { promptTemplate: 'First prompt', promptProtocolVersion: defaultAiRewriteSettings.promptProtocolVersion },
    });
    assert.deepEqual(settings, before);
});

function installBindingActions(t, active) {
    const { settings, nodes } = makeProjectionFixture();
    settings.presets.Other = buildPresetEntry([{ name: 'Other group', subRules: [] }], { ...settings.aiRewrite, promptTemplate: 'Second prompt' });
    settings.presets[builtinPresetName] = structuredClone(settings.presets.Active);
    settings.characterBindings = { 'chid:0': 'Active' };
    settings.chatCompletionPresetBindings = { Completion: 'Other' };
    settings.activePreset = active;
    settings.rules = structuredClone(settings.presets[active].rules);
    Object.assign(settings.aiRewrite, settings.presets[active].aiRewrite);
    installFakeHost({ settings, context: { characters: [{ name: 'Fixture' }], characterId: 0 } });
    const trigger = installPresetActions(t);
    t.after(installGlobals({ HTMLSelectElement: class {} }));
    const completion = Object.assign(new HTMLSelectElement(), { selectedIndex: 0, options: [{ textContent: 'Completion' }] });
    document.querySelector = selector => selector === '#settings_preset_openai' ? completion : null;
    const register = (selector, attrs = {}) => nodes.set(selector, { attrs, classes: new Set(), props: {} });
    for (const selector of [presetSelect, mutationButtons, '#blai-home-rule-grid', '#blai-ai-prompt',
        '#blai-builtin-update', '#blai-builtin-summary', '#blai-builtin-actions',
        '#blai-risk-confirm-text', '#blai-default-toggle', '#blai-bind-current-character', '#blai-bind-current-chat-preset']) register(selector);
    for (const id of ['active-preset', 'binding-source', 'global-preset', 'default-action', 'character-context', 'character-action',
        'chat-context', 'chat-action', 'chat-count', 'character-count', 'character-status', 'chat-status']) {
        register('#blai-tools-' + id);
    }
    presetView.updateToolbarUI();
    const toggle = action => trigger('#blai-bind-current-' + action);
    return { settings, nodes, toggle, trigger };
}

test('switching presets projects rule counts and save state once', t => {
    const { nodes, trigger } = installBindingActions(t, 'Active');
    let counts = 0;
    let saves = 0;
    nodes.set('#blai-ai-rule-count', { set text(value) { counts++; } });
    Object.defineProperty(nodes.get('#blai-preset-save-state'), 'text', { set() { saves++; } });
    nodes.get(presetSelect).value = 'Other';
    trigger(presetSelect, presetSelect);
    assert.equal(counts, 1);
    assert.equal(saves, 1);
});

test('home and tools expose a single native button per ruleset action', () => {
    assert.doesNotMatch(markup, /data-blai-click-proxy|blai-hidden-real-controls|blai-bind-menu|blai-tools-preset-select/u);
    for (const id of ['preset-new', 'preset-rename', 'preset-import', 'preset-export', 'preset-delete',
        'default-toggle', 'bind-current-character', 'bind-current-chat-preset']) {
        const button = assertControl('blai-' + id, 'button', { hidden: undefined });
        assert.doesNotMatch(button, /\bhidden\b|tabindex="-1"/u);
    }
});

test('native binding controls reflect default changes and disable unavailable actions', t => {
    const { nodes, settings, trigger } = installBindingActions(t, 'Active');
    const button = nodes.get('#blai-default-toggle');
    trigger('#blai-default-toggle');
    assert.equal(settings.defaultPreset, 'Active');
    assert.equal(button.attrs['aria-pressed'], 'true');
    assert.equal(nodes.get('#blai-tools-default-action').text, '取消默认');
    trigger('#blai-default-toggle');
    assert.equal(settings.defaultPreset, '');
    assert.equal(button.attrs['aria-pressed'], 'false');
    assert.equal(nodes.get('#blai-tools-default-action').text, '设为默认');
    settings.activePreset = '';
    presetView.refreshCharacterBindingUI();
    assert.equal(nodes.get('#blai-tools-active-preset').text, '临时规则');
    for (const id of ['#blai-default-toggle', '#blai-bind-current-character', '#blai-bind-current-chat-preset']) {
        assert.equal(nodes.get(id).props.disabled, true);
        assert.equal(nodes.get(id).attrs['aria-pressed'], 'false');
        assert.match(nodes.get(id).attrs.title, /选择.*规则集/u);
    }
});

test('binding rows distinguish an existing assignment from the active ruleset and refresh on fallback', async t => {
    const { settings, nodes, toggle } = installBindingActions(t, 'Active');
    const text = id => nodes.get('#blai-tools-' + id).text;
    settings.defaultPreset = 'Other';
    presetView.refreshCharacterBindingUI();
    assert.equal(text('active-preset'), 'Active');
    assert.match(text('global-preset'), /Other/u);
    assert.equal(text('default-action'), '设为默认');
    assert.equal(text('binding-source'), '角色绑定');
    assert.equal(text('character-action'), '解除绑定');
    assert.equal(text('character-count'), '1');
    assert.equal(text('character-context'), 'Fixture');
    assert.equal(text('character-status'), '已绑定「Active」');
    assert.equal(text('chat-action'), '更换绑定');
    assert.equal(text('chat-context'), 'Completion');
    assert.equal(text('chat-status'), '已绑定「Other」');
    await toggle('character');
    assert.equal(text('active-preset'), 'Other');
    assert.equal(text('default-action'), '取消默认');
    assert.equal(text('binding-source'), '预设绑定');
    assert.equal(text('character-count'), '0');
    assert.equal(text('character-action'), '绑定');
    assert.equal(text('character-context'), 'Fixture');
    assert.equal(text('character-status'), '未绑定');
    assert.equal(text('chat-action'), '解除绑定');
    document.querySelector('#settings_preset_openai').selectedIndex = -1;
    presetView.refreshCharacterBindingUI();
    assert.equal(nodes.get('#blai-bind-current-chat-preset').props.disabled, true);
    assert.match(text('chat-context'), /未选择|未检测到/u);
    assert.equal(text('chat-status'), '');
    assert.equal(text('binding-source'), '全局默认');
});

test('the binding source tracks skipped automatic changes separately from manual selection', async t => {
    const { nodes, settings } = installBindingActions(t, 'Other');
    const source = () => nodes.get('#blai-tools-binding-source').text;
    assert.equal(source(), '手动选择');
    settings.rules[0].name = 'Draft';
    await applyCharacterPresetBinding(true, { confirmUnsaved: async () => false });
    assert.match(source(), /保留当前.*未自动切换/u);
    assert.equal(settings.activePreset, 'Other');
    await applyCharacterPresetBinding(true, { confirmUnsaved: async () => true });
    assert.equal(source(), '角色绑定');
    assert.equal(settings.activePreset, 'Active');
});

test('a same-type change names both rulesets and leaves the original assignment on cancel', async t => {
    const { settings, nodes, toggle, trigger } = installBindingActions(t, 'Active');
    settings.characterBindings = {};
    const pending = toggle('chat-preset');
    const message = nodes.get('#blai-risk-confirm-text').text;
    trigger('#blai-risk-confirm-cancel');
    await pending;
    assert.match(message, /Completion.*Other.*Active/su);
    assert.equal(settings.chatCompletionPresetBindings.Completion, 'Other');
    const retry = toggle('chat-preset');
    trigger('#blai-risk-confirm-ok');
    await retry;
    assert.equal(settings.chatCompletionPresetBindings.Completion, 'Active');
});

test('cross-type confirmation names the target and rechecks the exact assignments before removal', async t => {
    const { settings, nodes, toggle, trigger } = installBindingActions(t, 'Active');
    settings.characterBindings['chid:1'] = 'Active';
    const pending = toggle('chat-preset');
    const message = nodes.get('#blai-risk-confirm-text').text;
    delete settings.characterBindings['chid:1'];
    settings.characterBindings['chid:2'] = 'Active';
    trigger('#blai-risk-confirm-ok');
    await pending;
    assert.match(message, /2 个角色/u);
    assert.match(message, /Completion.*Other.*Active/su);
    assert.equal(settings.chatCompletionPresetBindings.Completion, 'Other');
    assert.equal(settings.characterBindings['chid:2'], 'Active');
});

test('replacing the global default keeps the old default until confirmed', async t => {
    const { settings, nodes, trigger } = installBindingActions(t, 'Active');
    settings.defaultPreset = 'Other';
    const pending = trigger('#blai-default-toggle');
    assert.equal(settings.defaultPreset, 'Other');
    assert.match(nodes.get('#blai-risk-confirm-text').text, /Other.*Active/su);
    trigger('#blai-risk-confirm-ok');
    await pending;
    assert.equal(settings.defaultPreset, 'Active');
});

test('removing the completion binding leaves a simultaneous character binding intact', async t => {
    const { settings, nodes, toggle } = installBindingActions(t, 'Other');
    const button = nodes.get('#blai-bind-current-chat-preset');
    assert.equal(button.attrs['aria-pressed'], 'true');
    assert.equal(button.props.disabled, false);
    assert.match(button.attrs.title, /取消对话补全预设绑定/);
    await toggle('chat-preset');
    assert.equal(button.attrs['aria-pressed'], 'false');
    assert.deepEqual(settings.chatCompletionPresetBindings, {});
    assert.deepEqual(settings.characterBindings, { 'chid:0': 'Active' });
    assert.equal(settings.activePreset, 'Active');
    assert.equal(nodes.get(presetSelect).value, 'Active');
    assert.match(nodes.get('#blai-home-rule-grid').html, /Saved rule/);
    assert.equal(nodes.get('#blai-ai-prompt').value, 'First prompt');
});

test('changing binding type requires confirmation for the same completion and active ruleset', async t => {
    const { settings, trigger, toggle } = installBindingActions(t, 'Active');
    const pending = toggle('chat-preset');
    const completion = document.querySelector('#settings_preset_openai');
    completion.options[0].textContent = 'Changed';
    trigger('#blai-risk-confirm-ok');
    await pending;
    assert.deepEqual(settings.characterBindings, { 'chid:0': 'Active' });
    assert.deepEqual(settings.chatCompletionPresetBindings, { Completion: 'Other' });

    const retry = toggle('chat-preset');
    trigger('#blai-risk-confirm-ok');
    await retry;
    assert.deepEqual(settings.characterBindings, {});
    assert.deepEqual(settings.chatCompletionPresetBindings, { Completion: 'Other', Changed: 'Active' });
});

test('removing the character binding shows the completion rules and controls immediately', async t => {
    const { settings, nodes, toggle } = installBindingActions(t, 'Active');
    settings.defaultPreset = builtinPresetName;
    await toggle('character');
    assert.deepEqual(settings.characterBindings, {});
    assert.deepEqual(settings.chatCompletionPresetBindings, { Completion: 'Other' });
    assert.equal(settings.activePreset, 'Other');
    assert.equal(nodes.get(presetSelect).value, 'Other');
    assert.match(nodes.get('#blai-home-rule-grid').html, /Other group/);
    assert.equal(nodes.get('#blai-ai-prompt').value, 'Second prompt');
    assert.equal(nodes.get('#blai-bind-current-chat-preset').attrs['aria-pressed'], 'true');
    await toggle('chat-preset');
    assert.equal(settings.activePreset, builtinPresetName);
    assert.equal(nodes.get(presetSelect).value, builtinPresetName);
    assert.equal(nodes.get(mutationButtons).props.disabled, true);
});

test('switching from the built-in ruleset unlocks rename and delete on both controls', t => {
    const { nodes, trigger } = installBindingActions(t, builtinPresetName);
    assert.equal(nodes.get(mutationButtons).props.disabled, true);
    assert.equal(nodes.get(mutationButtons).attrs['aria-disabled'], 'true');
    nodes.get(presetSelect).value = 'Active';
    trigger(presetSelect, presetSelect);
    assert.equal(nodes.get(mutationButtons).props.disabled, false);
    assert.equal(nodes.get(mutationButtons).attrs['aria-disabled'], 'false');
});

test('local recommendations back up saved and draft content without replacing a namesake or changing bindings', async t => {
    const { settings, nodes, trigger } = installBindingActions(t, builtinPresetName);
    settings.presets['默认规则集（备份）'] = buildPresetEntry([], { promptTemplate: 'existing' });
    const saved = structuredClone(settings.presets[builtinPresetName]);
    settings.rules[0].name = 'draft';
    settings.aiRewrite.promptTemplate = 'draft prompt';
    settings.aiRewrite.temperature = 0.85;
    settings.defaultPreset = 'Other';
    presetView.syncPresetSaveStateUI();
    assert.equal(nodes.get('#blai-builtin-update').props.hidden, false);
    assert.match(nodes.get('#blai-builtin-summary').text, /推荐.*v2/u);
    const pending = trigger('#blai-builtin-backup-update');
    trigger('#blai-risk-confirm-ok');
    await pending;
    assert.equal(settings.presets['默认规则集（备份）'].aiRewrite.promptTemplate, 'existing');
    assert.deepEqual(settings.presets['默认规则集（备份） (2)'], saved);
    assert.equal(settings.presets['默认规则集（草稿）'].aiRewrite.promptTemplate, 'draft prompt');
    assert.equal(settings.presets['默认规则集（草稿）'].rules[0].name, 'draft');
    assert.deepEqual(settings.presets[builtinPresetName], buildBuiltinPresetEntry());
    assert.deepEqual(settings.rules, settings.presets[builtinPresetName].rules);
    assert.equal(settings.builtinRulesVersion, 2);
    assert.equal(settings.aiRewrite.temperature, 0.85);
    assert.equal(settings.defaultPreset, 'Other');
    assert.equal(settings.characterBindings['chid:0'], 'Active');
    assert.equal(nodes.get('#blai-builtin-actions').props.hidden, true);
    assert.equal(nodes.get('#blai-preset-save-state').text, '与规则集一致');
});

for (const reason of ['cancel', 'switch', 'edited', 'saved', 'confirmed']) {
    test(`restore recommendations requires a fresh confirmation (${reason})`, async t => {
        const { settings, nodes, trigger } = installBindingActions(t, builtinPresetName);
        const pending = trigger('#blai-builtin-restore');
        if (reason === 'switch') settings.activePreset = 'Other';
        if (reason === 'edited') settings.aiRewrite.promptTemplate = 'new draft';
        if (reason === 'saved') settings.presets[builtinPresetName].rules[0].name = 'external change';
        const before = structuredClone(settings);
        trigger(reason === 'cancel' ? '#blai-risk-confirm-cancel' : '#blai-risk-confirm-ok');
        await pending;
        if (reason === 'confirmed') {
            assert.deepEqual(settings.presets[builtinPresetName], buildBuiltinPresetEntry());
            assert.deepEqual(Object.keys(settings.presets), Object.keys(before.presets));
        } else assert.deepEqual(settings, before);
        settings.activePreset = 'Active';
        presetView.syncPresetSaveStateUI();
        assert.equal(nodes.get('#blai-builtin-update').props.hidden, true);
    });
}

test('manual save stores the current snapshot and clears the visible dirty state', (t) => {
    const { settings, nodes } = makeProjectionFixture();
    settings.rules[0].name = 'Manual save';
    settings.aiRewrite.promptTemplate = 'Edited prompt';
    presetView.syncPresetSaveStateUI();
    assert.equal(nodes.get('#blai-preset-save-state').text, '规则集有修改');

    const click = installPresetActions(t);
    click('#blai-preset-save');

    assert.equal(settings.presets.Active.rules[0].name, 'Manual save');
    assert.equal(settings.presets.Active.aiRewrite.promptTemplate, 'Edited prompt');
    assert.equal(nodes.get('#blai-preset-save-state').text, '与规则集一致');
});

for (const selector of ['#blai-preset-save', '#blai-preset-new']) {
    test(`${selector} names temporary rules without clearing their content or AI settings`, async (t) => {
        const { settings } = makeProjectionFixture();
        settings.activePreset = '';
        settings.rules[0].name = 'Temporary edit';
        settings.aiRewrite.promptTemplate = 'Edited prompt';
        const expected = buildPresetEntry(settings.rules, settings.aiRewrite);
        const click = installPresetActions(t, ' Draft ');
        await click(selector);

        assert.equal(settings.activePreset, 'Draft');
        assert.deepEqual(settings.rules, expected.rules);
        assert.deepEqual(settings.presets.Draft, expected);
        settings.rules[0].name = 'Later edit';
        assert.equal(settings.presets.Draft.rules[0].name, 'Temporary edit');
    });
}

for (const name of [null, '  ', ' Active ']) {
    test(`cancelled or unavailable name ${JSON.stringify(name)} leaves the temporary draft intact`, async (t) => {
        const { settings } = makeProjectionFixture();
        settings.activePreset = '';
        const before = structuredClone(settings);
        const click = installPresetActions(t, name);
        await click('#blai-preset-new');
        assert.deepEqual(settings, before);
    });
}

test('creating an empty ruleset saves pending AI changes only after confirmation', async (t) => {
    const { settings, nodes } = makeProjectionFixture();
    settings.aiRewrite.promptTemplate = 'Edited prompt';
    const before = structuredClone(settings);
    const click = installPresetActions(t, 'New');
    const pending = click('#blai-preset-new');
    assert.deepEqual(settings, before);
    click('#blai-risk-confirm-ok');
    await pending;

    assert.deepEqual(settings.presets.Active, buildPresetEntry(before.rules, before.aiRewrite));
    assert.deepEqual(settings.presets.New, buildPresetEntry([], before.aiRewrite));
    assert.equal(settings.activePreset, 'New');
    assert.deepEqual(settings.rules, []);
    assert.equal(nodes.get('#blai-preset-save-state').text, '与规则集一致');
});

test('cancelling creation keeps pending rule edits and the saved snapshot unchanged', async (t) => {
    const { settings, nodes } = makeProjectionFixture();
    settings.rules[0].name = 'Dirty';
    presetView.syncPresetSaveStateUI();
    const before = structuredClone(settings);
    const click = installPresetActions(t, 'New');
    const pending = click('#blai-preset-new');
    click('#blai-risk-confirm-cancel');
    await pending;
    assert.deepEqual(settings, before);
    assert.equal(nodes.get('#blai-preset-save-state').text, '规则集有修改');
});

for (const changed of ['active preset', 'target name']) {
    test(`creation is abandoned if the ${changed} changes during confirmation`, async (t) => {
        const { settings } = makeProjectionFixture();
        settings.rules[0].name = 'Dirty';
        const click = installPresetActions(t, 'New');
        const pending = click('#blai-preset-new');
        if (changed === 'active preset') settings.activePreset = '';
        else settings.presets.New = buildPresetEntry(settings.rules, settings.aiRewrite);
        const before = structuredClone(settings);
        click('#blai-risk-confirm-ok');
        await pending;
        assert.deepEqual(settings, before);
    });
}

test('temporary rules do not claim that a named ruleset is dirty', () => {
    const { settings, nodes } = makeProjectionFixture();
    settings.activePreset = '';
    settings.rules.push({ name: 'Temporary rule', subRules: [] });
    presetView.syncPresetSaveStateUI();
    assert.equal(nodes.get('#blai-preset-save-state').text, '未关联规则集');
    assert.match(nodes.get('#blai-preset-save').attrs['aria-label'], /另存/u);
});

test('ruleset status markup is visible, named and announced without relying on color', () => {
    const tag = assertControl('blai-preset-save-state', 'span', {
        role: 'status', 'aria-live': 'polite', hidden: undefined,
    });
    assert.match(attribute(tag, 'class'), /\bblai-home-preset-save-state\b/u);
    assert.doesNotMatch(tag, /hidden/u);
});

test('extension preset UI uses ruleset terminology instead of archive wording', () => {
    const sourcePaths = [
        '../src/events.js',
        '../src/deepClean/view.js',
        '../src/presets/application.js',
        '../src/presets/builtin.js',
        '../src/presets/view.js',
        '../src/rules/events.js',
        '../src/rules/view.js',
        '../src/rules/editorView.js',
        '../src/rules/search.js',
        '../src/rules/batch.js',
        '../src/ui/shell.js',
        '../src/ui/tour.js',
    ];
    assert.doesNotMatch(markup, /存档|净化预设|AI 生成限制/u);
    for (const path of sourcePaths) {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /存档|净化预设|AI 生成限制/u, path);
    }
    const importEvents = readFileSync(new URL('../src/presets/events.js', import.meta.url), 'utf8');
    assert.doesNotMatch(importEvents, /存档|净化预设|AI 生成限制|导入预设|当前预设|新预设|预设名称/u);

    const apiPresetNew = assertControl('blai-ai-api-preset-new', 'button', {});
    assert.match(apiPresetNew, /将当前 API 配置另存为新 API 预设/u);
});

for (const choice of ['cancel', 'discard', 'ok', 'changed']) {
    test('manual switch protects both rules and prompt: ' + choice, async t => {
        const { settings, nodes, trigger } = installBindingActions(t, 'Active');
        settings.rules[0].name = 'draft';
        settings.aiRewrite.promptTemplate = 'draft prompt';
        nodes.get(presetSelect).value = 'Other';
        const pending = trigger(presetSelect, presetSelect);
        assert.equal(settings.activePreset, 'Active');
        assert.equal(nodes.get(presetSelect).value, 'Active');
        if (choice === 'changed') settings.rules[0].name = 'newer';
        trigger('#blai-risk-confirm-' + (choice === 'changed' ? 'ok' : choice));
        await pending;
        const stayed = ['changed', 'cancel'].includes(choice);
        assert.equal(settings.activePreset, stayed ? 'Active' : 'Other');
        assert.equal(settings.presets.Active.rules[0].name, choice === 'ok' ? 'draft' : 'Saved rule');
        assert.equal(settings.aiRewrite.promptTemplate, stayed ? 'draft prompt' : 'Second prompt');
        assert.equal(settings.presets.Active.aiRewrite.promptTemplate, choice === 'ok' ? 'draft prompt' : 'First prompt');
    });
}

test('a temporary draft cannot be silently discarded by manual switching', async t => {
    const { settings, nodes, trigger } = installBindingActions(t, 'Active');
    settings.activePreset = '';
    nodes.get(presetSelect).value = 'Other';
    const pending = trigger(presetSelect, presetSelect);
    trigger('#blai-risk-confirm-cancel');
    await pending;
    assert.equal(settings.activePreset, '');
    assert.equal(settings.rules[0].name, 'Saved rule');
});

test('revert and save-as keep originals, bindings and API settings independent', async t => {
    const { settings, trigger } = installBindingActions(t, 'Active');
    settings.aiRewrite.model = 'fixture';
    settings.rules[0].name = 'changed';
    const revert = trigger('#blai-preset-revert');
    trigger('#blai-risk-confirm-ok');
    await revert;
    assert.equal(settings.rules[0].name, 'Saved rule');
    settings.rules[0].name = 'draft';
    t.after(installGlobals({ prompt: () => 'Copy' }));
    await trigger('#blai-preset-copy');
    settings.rules[0].name = 'changed again';
    assert.equal(settings.presets.Copy.rules[0].name, 'draft');
    assert.equal(settings.activePreset, 'Copy');
    assert.equal(settings.presets.Active.rules[0].name, 'Saved rule');
    assert.equal(settings.characterBindings['chid:0'], 'Active');
    assert.equal(settings.aiRewrite.model, 'fixture');
});
