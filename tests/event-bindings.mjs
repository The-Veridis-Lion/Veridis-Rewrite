import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { bindEvents } from '../src/events.js';
import { flushIncrementalChatSave, resetIncrementalChatSaveState } from '../src/chat/persistence.js';
import { getMessageDiffMeta, isMessageDiffReverted, pruneChatDiffMetadata, setMessageDiffReverted, writeMessageDiffProgram } from '../src/diff/messageMeta.js';
import { initAppContext } from '../src/host/appContext.js';
import { presetsRuntimeState } from '../src/presets/state.js';
import { bindToolsHelp, refreshToolsAvailability } from '../src/ui/tools.js';
import { bindScopeHelp } from '../src/scope/view.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';
import { installDocumentStub, installFakeHost, installHostEvents } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { attribute, markup, tagById } from './helpers/markup.mjs';

function bindControls(t, options = {}) {
    t.after(installDocumentStub());
    document.querySelectorAll = () => [];
    document.createElement = document.createDocumentFragment = () => ({ appendChild() {} });
    const { settings } = installFakeHost({ t, ...options });
    const events = installHostEvents(t, ['MESSAGE_SWIPE_DELETED']);
    window.setTimeout = () => {};
    const save = t.mock.fn();
    initAppContext({ saveSettingsDebounced: save });

    const handlers = new Map();
    const controls = new Map();
    function listeners(type, selector) {
        const key = type.split('.')[0] + ':' + selector;
        if (!handlers.has(key)) handlers.set(key, []);
        return handlers.get(key);
    }
    function $(selector) {
        if (controls.has(selector)) return controls.get(selector);
        const data = new Map();
        const node = {
            off(type, target = selector) {
                for (const id of String(target).split(/,\s*/u)) listeners(type, id).length = 0;
                return this;
            },
            on(type, target, callback) {
                if (typeof target === 'function') listeners(type, selector).push(target);
                else for (const id of target.split(/,\s*/u)) listeners(type, id).push(callback);
                return this;
            },
            val(value) { if (!arguments.length) return this.value; this.value = value; return this; },
            data(key, value) { if (arguments.length === 1) return data.get(key); data.set(key, value); return this; },
            is() { return false; },
        };
        node.text = function(value) { if (!arguments.length) return this.label; this.label = value; return this; };
        for (const method of ['attr', 'find', 'prop', 'toggleClass', 'empty', 'append', 'remove', 'removeClass', 'removeAttr', 'closest']) {
            node[method] = () => node;
        }
        controls.set(selector, node);
        return node;
    }
    t.after(installGlobals({ $, Option: class {} }));
    bindEvents();
    function fire(type, selector, fields = {}) {
        const event = {
            preventDefault() { this.prevented = true; },
            stopPropagation() { this.stopped = true; },
            ...fields,
        };
        const callbacks = listeners(type, selector);
        assert.equal(callbacks.length, 1, type + ' ' + selector);
        event.result = callbacks[0].call(selector, event);
        return event;
    }
    return { settings, save, events, fire };
}

test('rebinding top-level events toggles once per click and renumbers Swipe history once per deletion', async t => {
    const msg = { is_user: false, mes: 'kept', swipe_id: 1, swipes: ['removed', 'kept'] };
    writeMessageDiffProgram(msg, 'swipe:1', 'original', 'kept');
    const saves = [];
    const { settings, save, events, fire } = bindControls(t, {
        chat: [msg], context: { saveChat: async () => saves.push(structuredClone(msg)) },
    });
    t.after(resetIncrementalChatSaveState);
    bindEvents();
    const before = settings.skipUserMessages;
    fire('click', '#blai-skip-user-toggle');
    assert.equal(settings.skipUserMessages, !before);
    assert.equal(save.mock.callCount(), 1);
    msg.swipes.shift();
    msg.swipe_id = 0;
    events.emit('MESSAGE_SWIPE_DELETED', { messageId: 0, swipeId: 0 });
    await flushIncrementalChatSave();
    assert.equal(getMessageDiffMeta(msg)?.originalMes, 'original');
    assert.equal(getMessageDiffMeta(msg, 'swipe:1'), null);
    assert.deepEqual(saves, [msg]);
});

test('Ctrl+S and Command+S apply the prompt once while plain keys and Escape leave the draft alone', t => {
    const { fire, settings, save } = bindControls(t);
    const field = '#blai-ai-prompt-expanded';
    const original = settings.aiRewrite.promptTemplate;
    $(field).val('draft');
    for (const key of ['s', 'Escape']) {
        const event = fire('keydown', field, { key });
        assert.ok(!event.prevented && !event.stopped);
    }
    assert.equal(settings.aiRewrite.promptTemplate, original);
    assert.equal(save.mock.callCount(), 0);
    for (const [index, keys] of [{ key: 's', ctrlKey: true }, { key: 'S', metaKey: true }].entries()) {
        const draft = 'draft ' + index;
        $(field).val(draft);
        assert.equal(fire('keydown', field, keys).prevented, true);
        assert.equal(settings.aiRewrite.promptTemplate, draft);
        assert.equal($('#blai-ai-prompt').val(), draft);
        assert.equal(save.mock.callCount(), index + 1);
    }
});

test('Enter imports a named preset once without switching, Escape keeps the import draft', t => {
    const { fire, settings, save } = bindControls(t);
    const original = { ...presetsRuntimeState };
    t.after(() => Object.assign(presetsRuntimeState, original));
    const active = settings.activePreset;
    const draft = { rules: [{ name: 'Imported', enabled: true, subRules: [] }] };
    presetsRuntimeState.importPresetDraft = draft;
    const field = '#blai-import-preset-name';
    $(field).val('  Added  ');
    const escape = fire('keydown', field, { key: 'Escape' });
    assert.ok(!escape.prevented && !escape.stopped);
    assert.equal(presetsRuntimeState.importPresetDraft, draft);
    assert.equal(save.mock.callCount(), 0);
    assert.equal(fire('keydown', field, { key: 'Enter' }).prevented, true);
    assert.deepEqual(settings.presets.Added.rules, draft.rules);
    assert.equal(settings.activePreset, active);
    assert.equal(presetsRuntimeState.importPresetDraft, null);
    assert.equal(save.mock.callCount(), 1);
});

test('Scope mode buttons save changes and closing the main window clears the tag draft', t => {
    const { settings, save, fire } = bindControls(t);
    for (const [id, mode] of [['blai-scope-mode-cleanse', 'cleanse-inside'], ['blai-scope-mode-protect', 'protect']]) {
        $('#' + id).data('mode', attribute(tagById(id), 'data-mode'));
        fire('click', '#' + id);
        assert.equal(settings.scopeTagMode, mode);
    }
    assert.equal(save.mock.callCount(), 2);
    const input = $('#blai-scope-tag-input').val('draft').data('scope-edit-id', 'editing');
    fire('click', '#blai-close-btn');
    assert.equal(input.val(), '');
    assert.equal(input.data('scope-edit-id'), '');
    assert.equal(save.mock.callCount(), 2);
});

test('removed scope modal controls and legacy keyboard hooks stay absent', () => {
    const source = ['scope/events', 'scope/view', 'ui/shell'].map(path =>
        readFileSync(new URL('../src/' + path + '.js', import.meta.url), 'utf8')).join('\n');
    for (const id of [
        'blai-scope-tags-btn', 'blai-scope-tag-menu-open', 'blai-scope-tag-action-menu',
        'blai-scope-tag-mode-toggle', 'blai-scope-tags-close', 'blai-scope-tags-modal',
    ]) {
        assert.ok(!markup.includes(id) && !source.includes('#' + id), id);
    }
    const aiEvents = readFileSync(new URL('../src/aiRewrite/settingsEvents.js', import.meta.url), 'utf8');
    assert.doesNotMatch(aiEvents, /keydown\.blaiAiGenerationModal/u);
});

test('Difference limit input keeps its main-page Enter and Escape behavior', t => {
    const { fire, settings, save } = bindControls(t);
    const field = '#blai-diff-limit-input';
    assert.equal(attribute(tagById(field.slice(1)), 'data-blai-local-escape'), '');
    const original = settings.diffTrackedMessageLimit;
    $(field).val('7');
    const escape = fire('keydown', field, { key: 'Escape' });
    assert.ok(escape.prevented && escape.stopped);
    assert.equal($(field).val(), original);
    assert.equal(settings.diffTrackedMessageLimit, original);
    assert.equal(save.mock.callCount(), 0);
    $(field).val('7');
    assert.equal(fire('keydown', field, { key: 'Enter' }).prevented, true);
    assert.equal(settings.diffTrackedMessageLimit, 7);
    fire('keydown', field, { key: 'Enter' });
    assert.equal(save.mock.callCount(), 1);
});

for (const action of ['cancel', 'confirm', 'changed-chat', 'changed-record']) {
    test('reducing retained details protects all branches and rechecks the confirmation on ' + action, async t => {
        const first = { is_user: false, mes: 'kept', swipe_id: 0, swipes: ['kept', 'other'] };
        writeMessageDiffProgram(first, 'swipe:0', 'original', 'kept');
        writeMessageDiffProgram(first, 'swipe:1', 'original-2', 'other');
        setMessageDiffReverted(first, true, 'swipe:0');
        const chat = [first, { is_user: true, mes: 'user' }, { is_user: false, mes: 'latest' }];
        const saves = [];
        const { settings, fire, save } = bindControls(t, { chat, context: { saveChat: async () => saves.push(1) } });
        t.after(resetIncrementalChatSaveState);
        const field = '#blai-diff-limit-input';
        const previous = settings.diffTrackedMessageLimit;
        $(field).val('1');
        const change = fire('change', field).result;
        assert.equal(settings.diffTrackedMessageLimit, previous);
        assert.equal(save.mock.callCount(), 0);
        const message = $('#blai-risk-confirm-text').text();
        assert.match(message, /20 条.*1 条.*当前聊天.*2 份.*其他聊天.*打开时.*无法恢复.*聊天正文/su);
        assert.doesNotMatch(message, /original|kept|other/u);
        if (action === 'changed-chat') initAppContext({ chat: [...chat] });
        if (action === 'changed-record') writeMessageDiffProgram(first, 'swipe:1', 'changed', 'other');
        fire('click', action === 'cancel' ? '#blai-risk-confirm-cancel' : '#blai-risk-confirm-ok');
        await change;
        await flushIncrementalChatSave();
        const applied = action === 'confirm';
        assert.equal(settings.diffTrackedMessageLimit, applied ? 1 : previous);
        assert.equal(Number($(field).val()), settings.diffTrackedMessageLimit);
        assert.equal(save.mock.callCount(), Number(applied));
        assert.equal(saves.length, Number(applied));
        assert.equal(getMessageDiffMeta(first, 'swipe:1') === null, applied);
        assert.equal(isMessageDiffReverted(first), true);
        assert.equal(first.mes, 'kept');
    });
}

test('changing retention needs no consent for a larger limit, protection alone or an unfinished latest reply', async t => {
    const first = { is_user: false, mes: 'kept' };
    writeMessageDiffProgram(first, 'message', 'original', 'kept');
    const chat = [first, { is_user: true, mes: 'user' }, { is_user: false, mes: '...' }];
    const { settings, save, fire } = bindControls(t, { chat });
    const field = '#blai-diff-limit-input';
    for (const limit of [1, 5, 1]) {
        $(field).val(String(limit));
        fire('input', field);
        assert.equal($('#blai-diff-limit-value').text(), '最近 ' + limit + ' 条');
        await fire('change', field).result;
        assert.equal(settings.diffTrackedMessageLimit, limit);
        if (limit === 5) {
            setMessageDiffReverted(first, true, 'message');
            pruneChatDiffMetadata(chat, []);
            chat.at(-1).mes = 'completed';
        }
    }
    assert.equal(save.mock.callCount(), 3);
    assert.equal(isMessageDiffReverted(first), true);
});

test('purification protection hints follow each switch independently', t => {
    const { fire, settings } = bindControls(t);
    const persona = {};
    document.getElementById = id => id === 'blai-clean-persona-hint' ? persona : null;
    const comments = $('#blai-ai-protect-comments');
    for (const enabled of [true, false]) {
        settings.skipUserMessages = settings.protectPersonaDescription = !enabled;
        fire('click', '#blai-skip-user-toggle');
        assert.equal(settings.protectPersonaDescription, !enabled);
        assert.match($('#blai-clean-user-hint').text(), enabled ? /跳过用户消息/u : /可处理用户消息/u);
        fire('click', '.blai-persona-description-protect-toggle');
        assert.match(persona.textContent, enabled ? /跳过所有用户人设/u : /选择用户人设/u);
        comments.prop = () => enabled;
        fire('change', '#blai-ai-protect-comments');
        assert.equal(settings.aiRewrite.protectXmlComments, enabled);
        assert.match($('#blai-clean-comments-hint').text(), enabled ? /跳过注释/u : /可能处理注释/u);
    }
});

test('settings and purification share mouse, touch and local Escape help without changing settings', t => {
    const { register, handlers } = installViewFixture(t);
    const names = ['binding', 'retention'];
    const clean = ['mode', 'tags', 'body'];
    const slots = [...names.map(name => register('#blai-tools-' + name + '-help-slot', 'span')),
        ...clean.map(name => register('#blai-clean-' + name + '-help-slot', 'span'))];
    bindScopeHelp();
    bindScopeHelp();
    bindToolsHelp();
    bindToolsHelp();
    for (const slot of slots) {
        const id = '#' + slot.id.slice(0, -5);
        const help = register(id, 'small');
        const button = register(id + '-toggle', 'button');
        assert.equal((slot.innerHTML.match(/<button /gu) || []).length, 1);
        assert.ok(slot.innerHTML.includes('aria-controls="' + help.id + '"'));
        assert.ok(markup.includes('id="' + slot.id + '"') && markup.includes('id="' + help.id + '"'));
        const call = (type, event) => handlers.get(type + ':' + id + '-toggle').call(button, event);
        call('pointerenter', { pointerType: 'mouse' });
        assert.equal(help.properties.hidden, false);
        call('pointerleave');
        assert.equal(help.properties.hidden, true);
        call('click');
        call('pointerleave');
        assert.equal(help.properties.hidden, false);
        let stopped = false;
        call('keydown', { key: 'Escape', preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
        assert.equal(stopped, true);
        assert.equal(help.properties.hidden, true);
    }
});

test('settings show host-specific readiness without reading scripts, calling AI or writing Shujuku', t => {
    const { settings } = bindControls(t);
    const nodes = Object.fromEntries(['legacy', 'composer-issue', 'composer-link', 'shujuku-state', 'shujuku-refresh']
        .map(name => ['blai-tools-' + name, {}]));
    document.getElementById = id => nodes[id] || null;
    const forbidden = t.mock.fn();
    t.after(installGlobals({ Luker: { getContext() {} }, TavernHelper: { getScriptTrees: forbidden } }));
    const notice = nodes['blai-tools-composer-issue'];
    const shujuku = nodes['blai-tools-shujuku-state'];
    settings.showComposerAiRewriteButton = false;
    refreshToolsAvailability();
    assert.equal(nodes['blai-tools-legacy'].hidden, true);
    assert.equal(notice.hidden, true);
    assert.match(shujuku.textContent, /暂未检测到/u);
    settings.showComposerAiRewriteButton = true;
    settings.shujukuAutoProgramRewriteEnabled = true;
    settings.aiRewrite.enabled = false;
    refreshToolsAvailability();
    assert.match(shujuku.textContent, /已开启.*等待/u);
    assert.match(notice.textContent, /尚未启用/u);
    settings.aiRewrite.enabled = true;
    settings.aiRewrite.apiKey = '';
    refreshToolsAvailability();
    assert.match(notice.textContent, /配置/u);
    window.AutoCardUpdaterAPI = { updateRow: forbidden, exportTableAsJson: forbidden, registerTableUpdateCallback: forbidden };
    Object.assign(settings.aiRewrite, { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', model: 'fixture', autoTriggerEnabled: false });
    refreshToolsAvailability();
    assert.equal(notice.hidden, true);
    assert.match(shujuku.textContent, /已检测到/u);
    delete globalThis.Luker;
    refreshToolsAvailability();
    assert.equal(nodes['blai-tools-legacy'].hidden, false);
    assert.match(notice.textContent, /酒馆助手/u);
    Object.assign(TavernHelper, { generateRaw: forbidden, stopGenerationById: forbidden });
    refreshToolsAvailability();
    assert.equal(notice.hidden, true);
    assert.equal(forbidden.mock.callCount(), 0);
});

test('a full-screen prompt draft cannot overwrite a different ruleset', t => {
    const { fire, settings, save } = bindControls(t);
    fire('click', '#blai-ai-prompt-expand');
    $('#blai-ai-prompt-expanded').val('stale prompt');
    settings.activePreset = 'other';
    settings.aiRewrite.promptTemplate = 'new prompt';
    fire('click', '#blai-ai-prompt-modal-apply');
    assert.equal(settings.aiRewrite.promptTemplate, 'new prompt');
    assert.equal(save.mock.callCount(), 0);
});

test('only one inline explanation is visible and hovering another does not replace a pinned explanation', t => {
    const { register, handlers } = installViewFixture(t);
    const ids = ['mode', 'body'].map(name => '#blai-clean-' + name + '-help');
    const rows = ids.map(id => {
        register(id + '-slot', 'span');
        const button = register(id + '-toggle', 'button');
        button.setAttribute('aria-controls', id.slice(1));
        const panel = register(id, 'small');
        return { button, panel, fire: type => handlers.get(type + ':' + id + '-toggle').call(button, { pointerType: 'mouse' }) };
    });
    document.querySelector = selector => selector.includes('blai-inline-help-toggle')
        ? rows.find(row => row.button.getAttribute('aria-expanded') === 'true')?.button : null;
    bindScopeHelp();
    const [first, next] = rows;
    first.fire('click');
    next.fire('pointerenter');
    assert.equal(first.panel.properties.hidden, false);
    assert.equal(next.panel.properties.hidden, true);
    next.fire('click');
    assert.equal(first.panel.properties.hidden, true);
    assert.equal(first.button.getAttribute('data-blai-local-escape'), null);
    assert.equal(next.panel.properties.hidden, false);
    bindScopeHelp();
    assert.equal(next.panel.properties.hidden, true);
});
