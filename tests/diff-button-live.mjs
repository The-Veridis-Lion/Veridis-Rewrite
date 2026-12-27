// Synthetic DOM/lifecycle coverage for live Diff-button projection.
// It does not use a browser, host source fixtures, or chat writes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { readStyle } from './helpers/markup.mjs';
import { bindHostLifecycleEvents } from '../src/host/lifecycleEvents.js';
import { initDomObserver } from '../src/dom/observer.js';
import { isAllowedChatInputElement } from '../src/dom/protection.js';
import { installFakeHost, installHostEvents, makeAssistantMessage } from './helpers/host.mjs';
import { ensureMessageDiffButton, injectDiffButtons } from '../src/diff/view.js';
import { getLatestAssistantMessageIndices, getLatestTrackableDiffIndices } from '../src/diff/tracking.js';
import { maintainDiffRetention } from '../src/diff/retention.js';
import { getMessageDiffMeta, writeMessageDiffProgram } from '../src/diff/messageMeta.js';
import { streamingRuntimeState } from '../src/host/streamingState.js';
import { markRegexDirty } from '../src/rules/state.js';

function makeElement(className = '', attributes = {}) {
    const node = {
        nodeType: 1,
        className,
        attributes: { ...attributes },
        dataset: {},
        children: [],
        parentElement: null,
        isConnected: true,
        style: { setProperty() {}, removeProperty() {} },
        setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = String(value); },
        getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; },
        removeAttribute(name) { delete this.attributes[name]; },
        appendChild(child) {
            child.remove();
            child.parentElement = this;
            child.isConnected = this.isConnected;
            this.children.push(child);
            return child;
        },
        insertBefore(child, reference) {
            child.parentElement = this;
            const position = this.children.indexOf(reference);
            if (position < 0) this.children.push(child);
            else this.children.splice(position, 0, child);
            return child;
        },
        remove() {
            if (!this.parentElement) return;
            const position = this.parentElement.children.indexOf(this);
            if (position >= 0) this.parentElement.children.splice(position, 1);
            this.parentElement = null;
            this.isConnected = false;
        },
        matches(selector) {
            if (selector.includes(', ')) return selector.split(', ').some(part => this.matches(part));
            if (selector === '.blai-diff-btn[data-index]') return this.matches('.blai-diff-btn') && this.getAttribute('data-index') !== null;
            return selector.startsWith('.') ? this.className.split(/\s+/).includes(selector.slice(1))
                : selector === '#' + this.id || selector === this.tagName;
        },
        closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest?.(selector) || null; },
        querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
        querySelectorAll(selector) {
            const directChild = ':scope > ';
            if (selector.startsWith(directChild)) return this.children.filter(child => child.matches(selector.slice(directChild.length)));
            return this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]).filter(child => child.matches(selector));
        },
        get classList() { return { contains: name => this.matches('.' + name) }; },
        getBoundingClientRect() {
            return this.rect || { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 };
        },
        addEventListener() {},
    };
    Object.defineProperty(node, 'parentNode', { get() { return this.parentElement; } });
    return node;
}

function makeMessageNode(index) {
    const messageNode = makeElement('mes', { mesid: String(index) });
    const contentBlock = messageNode.appendChild(makeElement('mes_block'));
    const buttonArea = contentBlock.appendChild(makeElement('mes_buttons'));
    const text = contentBlock.appendChild(makeElement('mes_text'));
    const editButton = makeElement('mes_edit');
    const swipeBlock = messageNode.appendChild(makeElement('swipeRightBlock'));
    const arrow = swipeBlock.appendChild(makeElement('swipe_right'));
    const counter = swipeBlock.appendChild(makeElement('swipes-counter'));
    Object.assign(swipeBlock, { rect: { left: 200, top: 300, right: 250, bottom: 320, width: 50, height: 20 } });
    Object.assign(arrow, { rect: { left: 230, top: 300, right: 250, bottom: 320, width: 20, height: 20 } });
    Object.assign(counter, { rect: { left: 200, top: 300, right: 225, bottom: 320, width: 25, height: 20 } });
    buttonArea.appendChild(editButton);
    return { messageNode, contentBlock, text, buttonArea, swipeBlock, arrow, counter };
}

function makeChatFixture() {
    const message = makeMessageNode(0);
    const chatEl = makeElement('chat');
    chatEl.appendChild(message.messageNode);

    const listeners = new Map();
    const documentStub = {
        getElementById(id) { return this.body.querySelector('#' + id); },
        querySelector: () => null,
        querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
        createElement: (tagName) => Object.assign(makeElement(), { tagName: String(tagName).toUpperCase() }),
        addEventListener(type, handler) { listeners.set(type, handler); },
        emit(type, target, fields) { listeners.get(type)?.({ target, ...fields }); },
        body: makeElement('body'),
    };
    const sheld = documentStub.body.appendChild(Object.assign(makeElement(), { id: 'sheld' }));
    sheld.appendChild(Object.assign(chatEl, { id: 'chat' }));
    return { ...message, chatEl, sheld, document: documentStub };
}

function installLiveChat(t, message = makeAssistantMessage('answer'), eventTypes = []) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const fixture = makeChatFixture();
    const { host, settings } = installFakeHost({ t, chat: [message] });
    const events = installHostEvents(t, eventTypes);
    t.after(installGlobals({ document: fixture.document, requestAnimationFrame: undefined }));
    t.after(installGlobals({
        getComputedStyle: node => ({
            display: node.rect ? 'block' : 'none',
            visibility: node.hidden ? 'hidden' : 'visible',
            opacity: node.hidden ? '0' : '1',
        }),
    }));
    t.after(() => { streamingRuntimeState.isStreamingGeneration = false; });
    return { fixture, host, events, settings };
}

function observeButtons(t, project) {
    const { fixture, settings } = installLiveChat(t);
    const injected = [];
    const observed = new Map();
    t.after(installGlobals({
        MutationObserver: class {
            constructor(callback) { this.callback = callback; }
            observe(node, options) { observed.set(node, { owner: this, callback: this.callback, options }); }
            disconnect() {
                for (const [node, entry] of observed) if (entry.owner === this) observed.delete(node);
            }
        },
        setInterval: t.mock.fn(() => 0),
    }));
    initDomObserver({ injectDiffButtons: project ?? (indices => injected.push(indices)) });
    return { fixture, settings, injected, observed, notify: observed.get(fixture.chatEl).callback };
}

function observeComposer(t) {
    const { settings } = observeButtons(t);
    settings.skipUserMessages = false;
    settings.scopeTags = [{ startTag: '<keep>' }];
    settings.rules = [{ subRules: [
        { targets: ['甲'], replacements: ['甲乙'] },
        { targets: ['缩短'], replacements: ['短'] },
    ] }];
    markRegexDirty();
    t.after(() => markRegexDirty());
    const form = document.body.appendChild(Object.assign(makeElement(), { id: 'send_form' }));
    const field = form.appendChild(Object.assign(makeElement(), {
        id: 'send_textarea', tagName: 'TEXTAREA',
        isConnected: true, value: '', selectionStart: 0, selectionEnd: 0, selectionDirection: 'none',
        setSelectionRange(start, end, direction) {
            this.selectionStart = start;
            this.selectionEnd = end;
            this.selectionDirection = direction;
        },
    }));
    const emit = (type, fields) => document.emit(type, field, fields);
    return { field, emit, settings };
}

test('composer waits for IME commit and handles a trailing input only once', t => {
    const { field, emit } = observeComposer(t);
    emit('compositionstart');
    Object.assign(field, { value: '甲', selectionStart: 1, selectionEnd: 1 });
    emit('input', { isComposing: true });
    assert.equal(field.value, '甲');
    emit('input');
    assert.equal(field.value, '甲');
    emit('compositionend');
    emit('input', { isComposing: false });
    t.mock.timers.tick(1);
    assert.equal(field.value, '甲乙');
    assert.equal(field.selectionStart, 2);
    assert.equal(field.selectionEnd, 2);
});

test('composer handles IME commit without a final input and ignores stale or protected drafts', t => {
    const { field, emit, settings } = observeComposer(t);
    function commit() {
        field.value = '';
        emit('compositionstart');
        Object.assign(field, { value: '缩短甲', selectionStart: 2, selectionEnd: 2 });
        emit('compositionend');
    }
    commit();
    t.mock.timers.tick(1);
    assert.equal(field.value, '短甲乙');
    assert.equal(field.selectionStart, 1);
    commit();
    field.value = '甲新稿';
    t.mock.timers.tick(1);
    assert.equal(field.value, '甲新稿');
    commit();
    emit('compositionstart');
    t.mock.timers.tick(1);
    assert.equal(field.value, '缩短甲');
    emit('blur');
    emit('input');
    assert.equal(field.value, '短甲乙');
    commit();
    field.isConnected = false;
    t.mock.timers.tick(1);
    assert.equal(field.value, '缩短甲');
    field.isConnected = true;
    commit();
    settings.skipUserMessages = true;
    t.mock.timers.tick(1);
    assert.equal(field.value, '缩短甲');
});

test('composer tracks both selection edges across protected text and respects isComposing alone', t => {
    const { field, emit } = observeComposer(t);
    const protectedText = '<keep>甲</keep>';
    const end = 1 + protectedText.length + 2;
    Object.assign(field, {
        value: '甲' + protectedText + '缩短甲',
        selectionStart: 1, selectionEnd: end, selectionDirection: 'backward',
    });
    emit('input', { isComposing: true });
    assert.equal(field.value, '甲' + protectedText + '缩短甲');
    emit('input');
    assert.equal(field.value, '甲乙' + protectedText + '短甲乙');
    assert.equal(field.selectionStart, 2);
    assert.equal(field.selectionEnd, end);
    assert.equal(field.selectionDirection, 'backward');
});

test('only the current send form accepts input, even with duplicate editor IDs and rebuilt controls', t => {
    const { field, settings } = observeComposer(t);
    const plugin = document.body.appendChild(Object.assign(makeElement(), { id: 'regex_editor_template' }));
    const duplicate = plugin.appendChild(Object.assign(makeElement(), {
        id: 'send_textarea', tagName: 'TEXTAREA', value: '甲',
    }));
    assert.equal(isAllowedChatInputElement(field), true);
    for (const node of [duplicate, makeElement('mes', { is_user: 'true' }), makeElement('mes_text')]) {
        assert.equal(isAllowedChatInputElement(node), false);
    }
    document.emit('input', duplicate);
    assert.equal(duplicate.value, '甲');
    settings.skipUserMessages = true;
    field.value = '甲';
    document.emit('input', field);
    assert.equal(field.value, '甲');
    settings.skipUserMessages = false;
    const form = field.parentElement;
    field.remove();
    const replacement = form.appendChild(Object.assign(makeElement(), {
        id: 'send_textarea', tagName: 'TEXTAREA', value: '甲', setSelectionRange() {},
    }));
    assert.equal(isAllowedChatInputElement(field), false);
    document.emit('input', replacement);
    assert.equal(replacement.value, '甲乙');
});

test('message identity falls back to alternate IDs and chat order without mistaking blanks for zero', t => {
    const { fixture, injected, notify } = observeButtons(t);
    const nodes = [
        fixture.chatEl.appendChild(makeElement('mes', { 'data-mesid': '12' })),
        fixture.chatEl.appendChild(makeElement('mes', { mesid: ' ', messageid: '8' })),
        fixture.chatEl.appendChild(makeElement('mes', { 'data-message-id': '9' })),
        fixture.chatEl.appendChild(makeElement('mes')),
        makeElement('mes'),
        fixture.messageNode,
    ];
    notify([{ target: fixture.chatEl, addedNodes: nodes }]);
    assert.deepEqual(injected, [[12, 8, 9, 4, 0]]);
});

test('observer repositions after class-only Swipe changes while deferring streaming content', t => {
    const { fixture, injected, notify } = observeButtons(t);
    streamingRuntimeState.isStreamingGeneration = true;
    notify([{
        target: fixture.swipeBlock, type: 'attributes', addedNodes: [], removedNodes: [],
    }]);
    notify([{
        target: fixture.swipeBlock, type: 'attributes', addedNodes: [], removedNodes: [],
    }]);
    notify([{ target: fixture.messageNode, addedNodes: [makeElement('mes_buttons')] }]);
    assert.deepEqual(injected, [[0], [0]]);
    streamingRuntimeState.isStreamingGeneration = false;
    notify([{
        target: fixture.swipeBlock, type: 'attributes', addedNodes: [], removedNodes: [],
    }]);
    assert.deepEqual(injected, [[0], [0], [0]]);
});

test('bottom entry follows visible Swipe anchors and falls back to a standalone row', t => {
    const { fixture } = installLiveChat(t);
    fixture.messageNode.appendChild(makeElement('swipe_controls')).appendChild(fixture.swipeBlock);
    ensureMessageDiffButton(0, fixture.messageNode);
    const nativeButton = fixture.messageNode.querySelector('.blai-diff-btn-bottom');
    assert.equal(nativeButton.parentElement, fixture.messageNode);
    assert.equal(nativeButton.tagName, 'BUTTON');
    assert.equal(fixture.messageNode.querySelector('.blai-diff-bottom-row'), null);

    // Layout becomes available after insertion, before the scheduled second pass.
    nativeButton.offsetParent = fixture.messageNode;
    fixture.messageNode.rect = { right: 300, bottom: 360 };
    const offsets = new Map();
    nativeButton.style.setProperty = (name, value) => offsets.set(name, value);
    nativeButton.style.removeProperty = name => offsets.delete(name);
    t.mock.timers.tick(1);
    assert.equal(offsets.get('--blai-diff-swipe-offset'), '108.0px');
    assert.equal(offsets.get('--blai-diff-bottom-offset'), '40.0px');

    // The previous frame's second pass may run after the reply loses its anchors.
    ensureMessageDiffButton(0, fixture.messageNode);
    fixture.arrow.hidden = fixture.counter.hidden = true;
    ensureMessageDiffButton(0, fixture.messageNode);
    t.mock.timers.tick(1);
    assert.equal(offsets.size, 0);
    const row = fixture.contentBlock.querySelector('.blai-diff-bottom-row');
    assert.ok(row);
    assert.equal(row.querySelector('.blai-diff-btn-bottom'), nativeButton);
    assert.equal(nativeButton.parentElement, row);

    ensureMessageDiffButton(0, fixture.messageNode);
    assert.equal(fixture.messageNode.querySelectorAll('.blai-diff-btn-bottom').length, 1);
    fixture.arrow.hidden = fixture.counter.hidden = false;
    ensureMessageDiffButton(0, fixture.messageNode);
    assert.equal(nativeButton.parentElement, fixture.messageNode);
    assert.equal(fixture.messageNode.querySelector('.blai-diff-bottom-row'), null);
});

test('a 1 → 3 → 1 Diff window keeps standalone rows inside older replies and removes them on eviction', t => {
    const { fixture, host, settings } = installLiveChat(t);
    const replies = [fixture, makeMessageNode(1), makeMessageNode(2)];
    for (const { messageNode } of replies.slice(1)) {
        fixture.chatEl.appendChild(messageNode);
        host.chat.push(makeAssistantMessage('reply'));
    }
    const older = replies.slice(0, 2);
    for (const { arrow, counter } of older) {
        // Hidden Swipe controls can still have non-zero client rectangles.
        arrow.hidden = counter.hidden = true;
    }
    settings.diffTrackedMessageLimit = 1;
    injectDiffButtons();
    const latest = replies[2].messageNode;
    const anchored = latest.querySelector('.blai-diff-btn-bottom');
    assert.ok(anchored?.parentElement === latest);
    for (const { messageNode } of older) assert.equal(messageNode.querySelector('.blai-diff-btn'), null);

    settings.diffTrackedMessageLimit = 3;
    injectDiffButtons();
    injectDiffButtons();
    for (const [index, { messageNode, contentBlock, text }] of older.entries()) {
        const rows = messageNode.querySelectorAll('.blai-diff-bottom-row');
        assert.equal(rows.length, 1);
        assert.ok(rows[0].parentElement === contentBlock, 'a full-width row must not compete with .mes_block in the flex root');
        assert.ok(contentBlock.children.at(-1) === rows[0]);
        assert.equal(text.querySelector('.blai-diff-btn'), null);
        assert.equal(rows[0].querySelector('.blai-diff-btn-bottom').getAttribute('data-index'), String(index));
    }
    assert.equal(latest.querySelector('.blai-diff-bottom-row'), null);
    assert.equal(latest.querySelector('.blai-diff-btn-bottom'), anchored);

    settings.diffTrackedMessageLimit = 1;
    injectDiffButtons();
    for (const { messageNode } of older) {
        assert.equal(messageNode.querySelectorAll('.blai-diff-btn, .blai-diff-bottom-row').length, 0);
    }
    assert.equal(latest.querySelector('.blai-diff-btn-bottom'), anchored);
});

test('mobile replies reserve space below the text only while the clock sits beside Swipe', t => {
    const { fixture, settings } = installLiveChat(t);
    const { messageNode, contentBlock, arrow, counter } = fixture;
    const mobile = readStyle('diff').split(/@media\s*\(max-width:\s*1000px\)/u)[1]?.split('@media')[0] ?? '';
    const selector = '.mes:has(> .blai-diff-btn-bottom) > .mes_block::after';
    const reserve = mobile.split(selector)[1]?.split('}')[0] ?? '';
    assert.match(reserve, /content:\s*""/u);
    assert.match(reserve, /display:\s*block/u);
    const height = reserve.match(/height:\s*calc\(([^;]+)\)/u)?.[1] ?? '';
    assert.ok(height.includes('var(--swipeCounterHeight, 15px)'));
    assert.ok(height.includes('var(--swipeCounterMargin, 5px)'));
    assert.ok(height.includes('max(32px, 2em)'));

    const hasAnchoredClock = () => messageNode.querySelector(':scope > .blai-diff-btn-bottom') !== null;
    injectDiffButtons();
    assert.equal(hasAnchoredClock(), true);
    arrow.hidden = counter.hidden = true;
    injectDiffButtons();
    assert.equal(hasAnchoredClock(), false);
    assert.ok(contentBlock.querySelector('.blai-diff-bottom-row'));
    arrow.hidden = counter.hidden = false;
    injectDiffButtons();
    assert.equal(hasAnchoredClock(), true);
    settings.showBottomDiffButton = false;
    injectDiffButtons();
    assert.equal(hasAnchoredClock(), false);
    assert.equal(messageNode.querySelector('.blai-diff-bottom-row'), null);
});

test('bottom projection repairs misplaced rows and never inserts a flex row without a content column', t => {
    const { fixture } = installLiveChat(t);
    const { messageNode, contentBlock, arrow, counter } = fixture;
    arrow.hidden = counter.hidden = true;
    const row = messageNode.appendChild(makeElement('blai-diff-bottom-row'));
    ensureMessageDiffButton(0, messageNode);
    assert.ok(row.parentElement === contentBlock);
    const button = row.querySelector('.blai-diff-btn-bottom');
    contentBlock.className = 'unknown-layout';
    ensureMessageDiffButton(0, messageNode);
    assert.equal(messageNode.querySelectorAll('.blai-diff-bottom-row').length, 0);
    assert.ok(button?.parentElement === messageNode);
    contentBlock.className = 'mes_block';
    ensureMessageDiffButton(0, messageNode);
    assert.ok(contentBlock.querySelector('.blai-diff-bottom-row')?.querySelector('.blai-diff-btn-bottom') === button);
    messageNode.setAttribute('is_user', 'true');
    ensureMessageDiffButton(0, messageNode);
    assert.equal(messageNode.querySelectorAll('.blai-diff-btn, .blai-diff-bottom-row').length, 0);
});

test('a removed Swipe block and an orphaned standalone row leave no empty space', t => {
    const { fixture, settings } = installLiveChat(t);
    const { messageNode, swipeBlock, arrow, counter } = fixture;
    arrow.rect = counter.rect = null;
    injectDiffButtons();
    assert.ok(messageNode.querySelector('.blai-diff-bottom-row'));
    settings.showBottomDiffButton = false;
    injectDiffButtons();
    assert.equal(messageNode.querySelectorAll('.blai-diff-btn-bottom, .blai-diff-bottom-row').length, 0);
    assert.ok(messageNode.querySelector('.blai-diff-btn-top'));
    settings.showBottomDiffButton = true;
    injectDiffButtons();
    assert.ok(messageNode.querySelector('.blai-diff-bottom-row'));
    swipeBlock.remove();
    injectDiffButtons();
    assert.equal(messageNode.querySelectorAll('.blai-diff-btn-bottom, .blai-diff-bottom-row').length, 0);
    const stale = fixture.chatEl.appendChild(makeElement('mes', { mesid: '1' }));
    stale.appendChild(makeElement('blai-diff-bottom-row'));
    injectDiffButtons();
    assert.equal(stale.querySelectorAll('.blai-diff-bottom-row').length, 0);
});

test('observer projects the button after a toolbar-only replacement', t => {
    const { fixture, injected, notify } = observeButtons(t);
    const toolbarReplacement = makeElement('mes_edit');
    notify([{ target: fixture.buttonArea, addedNodes: [toolbarReplacement] }]);
    notify([{ target: fixture.messageNode, addedNodes: [makeElement('mes_buttons')] }]);
    notify([{ target: fixture.messageNode, addedNodes: [makeElement('swipeRightBlock')] }]);
    notify([{ target: fixture.buttonArea, addedNodes: [], removedNodes: [makeElement('blai-diff-btn')] }]);
    streamingRuntimeState.isStreamingGeneration = true;
    notify([{ target: fixture.messageNode, addedNodes: [makeElement('mes_buttons')] }]);
    assert.deepEqual(injected, [[0], [0], [0], [0]]);
});

test('text, formatted content and our own button inserts do not refresh the tracking window', t => {
    const { fixture, settings, injected, observed, notify } = observeButtons(t);
    let reads = 0;
    Object.defineProperty(settings, 'diffTrackedMessageLimit', { get() { reads++; return 1; } });
    const content = fixture.messageNode.appendChild(makeElement('mes_text'));
    notify([
        { target: content, addedNodes: [{ nodeType: 3 }] },
        { target: content, addedNodes: [makeElement('formatted')] },
        { target: fixture.buttonArea, addedNodes: [makeElement('blai-diff-btn')] },
    ]);
    assert.deepEqual(injected, []);
    assert.equal(reads, 0);
    assert.ok(!observed.get(fixture.chatEl).options.characterData);
});

test('one projection shares a tracking window across nested messages and rebuilt controls', t => {
    const { fixture, settings, notify } = observeButtons(t, injectDiffButtons);
    let reads = 0;
    Object.defineProperty(settings, 'diffTrackedMessageLimit', { get() { reads++; return 1; } });
    const fragment = fixture.chatEl.appendChild(makeElement());
    fragment.appendChild(fixture.messageNode);
    notify([
        { target: fixture.chatEl, addedNodes: [fragment] },
        { target: fixture.messageNode, addedNodes: [makeElement('swipeRightBlock')] },
    ]);
    assert.ok(fixture.buttonArea.querySelector('.blai-diff-btn-top'));
    assert.ok(fixture.messageNode.querySelector('.blai-diff-btn-bottom'));
    assert.equal(reads, 1);
});

test('chat and Theater observers follow replacement roots and stop waiting after shadow attachment or unload', t => {
    const { fixture, observed, injected } = observeButtons(t);
    assert.equal(setInterval.mock.callCount(), 0);
    assert.equal(observed.get(document.body).options.subtree, undefined);
    const chat = Object.assign(makeElement(), { id: 'chat' });
    chat.appendChild(makeElement('mes', { mesid: '0' }));
    fixture.chatEl.remove();
    fixture.sheld.appendChild(chat);
    observed.get(fixture.sheld).callback([{ target: fixture.sheld, addedNodes: [chat], removedNodes: [fixture.chatEl] }]);
    assert.ok(observed.has(chat));
    assert.ok(!observed.has(fixture.chatEl));
    assert.deepEqual(injected, [[0]]);

    const output = document.body.appendChild(Object.assign(makeElement(), { id: 't-output-content' }));
    const host = output.appendChild(makeElement('t-shadow-host'));
    observed.get(document.body).callback([{ target: document.body, addedNodes: [output] }]);
    assert.ok(observed.has(output));
    let reads = 0;
    const shadow = makeElement();
    shadow.appendChild(makeElement('mes', { mesid: '0' }));
    Object.defineProperty(host, 'shadowRoot', { get() { reads++; return shadow; } });
    t.mock.timers.tick(1000);
    assert.ok(observed.has(shadow));
    assert.deepEqual(injected, [[0], [0]]);
    const attached = reads;
    t.mock.timers.tick(10000);
    assert.equal(reads, attached);
    const next = output.appendChild(makeElement('t-shadow-host'));
    host.remove();
    observed.get(output).callback([{ target: output, addedNodes: [next], removedNodes: [host] }]);
    assert.ok(!observed.has(shadow));
    assert.ok(observed.has(chat));
    window.dispatchEvent(new Event('beforeunload'));
    next.shadowRoot = makeElement();
    t.mock.timers.tick(10000);
    assert.equal(observed.size, 0);
});

test('late and rebuilt persona headings receive the current protection control once', t => {
    const { observed, settings } = observeButtons(t);
    settings.protectPersonaDescription = true;
    const drawer = document.body.appendChild(Object.assign(makeElement(), { id: 'persona-management-button' }));
    const anchor = makeElement();
    let heading = Object.assign(makeElement(), { tagName: 'h4' });
    heading.appendChild(anchor);
    drawer.appendChild(heading);
    document.querySelector = selector => selector === '[data-for="persona_description"]' ? anchor : null;
    observed.get(document.body).callback([{ target: document.body, addedNodes: [drawer] }]);
    const toggle = '.blai-persona-description-protect-toggle';
    assert.equal(heading.querySelector(toggle).getAttribute('aria-pressed'), 'true');
    const previous = heading;
    heading.remove();
    heading = drawer.appendChild(Object.assign(makeElement(), { tagName: 'h4' }));
    heading.appendChild(anchor);
    observed.get(drawer).callback([{ target: drawer, addedNodes: [heading], removedNodes: [previous] }]);
    assert.equal(heading.querySelectorAll(toggle).length, 1);
    assert.equal(heading.querySelector(toggle).getAttribute('aria-pressed'), 'true');
});

test('observer ignores mutations outside messages', t => {
    const { injected, notify } = observeButtons(t);
    const outside = { nodeType: 1, parentElement: null };
    notify([{ target: outside, addedNodes: [outside] }]);
    assert.deepEqual(injected, []);
});

test('CHARACTER_MESSAGE_RENDERED projects the button without rewriting text', t => {
    const message = makeAssistantMessage('answer');
    const { fixture, events } = installLiveChat(t, message, ['CHARACTER_MESSAGE_RENDERED']);
    bindHostLifecycleEvents();
    assert.equal(events.emit('CHARACTER_MESSAGE_RENDERED', 0), true);
    const button = fixture.buttonArea.querySelector('.blai-diff-btn-top');
    assert.ok(button);
    assert.equal(button.getAttribute('data-index'), '0');
    assert.equal(message.mes, 'answer');
});

test('generation completion and stop restore deferred Difference entry projection', async t => {
    const { fixture, events } = installLiveChat(t, makeAssistantMessage('complete'), ['GENERATION_STARTED', 'GENERATION_ENDED', 'GENERATION_STOPPED']);
    const frames = [];
    t.after(installGlobals({ requestAnimationFrame: fn => { frames.push(fn); return frames.length; } }));
    streamingRuntimeState.isStreamingGeneration = true;
    bindHostLifecycleEvents();
    assert.equal(fixture.buttonArea.querySelector('.blai-diff-btn-top'), null);
    events.emit('GENERATION_ENDED', 1);
    assert.equal(frames.length, 0);
    events.emit('GENERATION_STARTED', 'normal', {}, false);
    events.emit('GENERATION_ENDED', 1);
    while (frames.length) frames.shift()();
    assert.ok(fixture.buttonArea.querySelector('.blai-diff-btn-top'));

    fixture.buttonArea.querySelector('.blai-diff-btn-top').remove();
    streamingRuntimeState.isStreamingGeneration = true;
    events.emit('GENERATION_STOPPED', 'veridis-ai-rewrite-background');
    assert.equal(fixture.buttonArea.querySelector('.blai-diff-btn-top'), null);
    events.emit('GENERATION_STOPPED', 'host-generation');
    while (frames.length) frames.shift()();
    assert.ok(fixture.buttonArea.querySelector('.blai-diff-btn-top'));
});

test('latest empty or placeholder replies hide only their own Difference entries', t => {
    const first = makeAssistantMessage('completed');
    const second = makeAssistantMessage('...');
    const { fixture, host, settings } = installLiveChat(t, first);
    settings.diffTrackedMessageLimit = 1;
    const secondNode = makeElement('mes', { mesid: '1' });
    const secondButtons = secondNode.appendChild(makeElement('mes_buttons'));
    const secondSwipe = secondNode.appendChild(makeElement('swipeRightBlock'));
    fixture.chatEl.appendChild(secondNode);
    fixture.chatEl.querySelector = selector => {
        const match = selector.match(/^\.mes\[(?:data-)?(?:mesid|messageid|data-message-id)="(\d+)"\]$/);
        return match ? (match[1] === '0' ? fixture.messageNode : secondNode) : null;
    };
    host.chat.push(second);

    ensureMessageDiffButton(0, fixture.messageNode);
    ensureMessageDiffButton(1, secondNode);

    assert.ok(fixture.buttonArea.querySelector('.blai-diff-btn-top'));
    assert.equal(secondButtons.querySelector('.blai-diff-btn-top'), null);
    assert.ok(fixture.messageNode.querySelector('.blai-diff-btn-bottom'));
    assert.equal(secondNode.querySelector('.blai-diff-btn-bottom'), null);

    second.mes = '';
    ensureMessageDiffButton(0, fixture.messageNode);
    ensureMessageDiffButton(1, secondNode);
    assert.ok(fixture.buttonArea.querySelector('.blai-diff-btn-top'));
    assert.equal(secondButtons.querySelector('.blai-diff-btn-top'), null);
    second.mes = 'complete';
    ensureMessageDiffButton(0, fixture.messageNode);
    ensureMessageDiffButton(1, secondNode);
    assert.equal(fixture.buttonArea.querySelector('.blai-diff-btn-top'), null);
    assert.ok(secondButtons.querySelector('.blai-diff-btn-top'));
});

test('a pending reply preserves the previous Diff window and its own other Swipe without retargeting AI', t => {
    const first = makeAssistantMessage('completed');
    const second = { ...makeAssistantMessage('...'), swipes: ['other', '...'], swipe_id: 1 };
    const chat = [first, { is_user: true, mes: 'prompt' }, second];
    const { settings } = installFakeHost({ t, chat });
    settings.diffTrackedMessageLimit = 1;
    writeMessageDiffProgram(first, 'main', 'original', first.mes);
    writeMessageDiffProgram(second, 'swipe:0', 'alternative', 'other');
    for (const pending of ['...', '  ']) {
        second.mes = pending;
        assert.deepEqual(getLatestAssistantMessageIndices(chat, 1), [2]);
        assert.equal(maintainDiffRetention({ queueSave: false }), false);
        assert.equal(getMessageDiffMeta(first, 'main')?.programMes, 'completed');
        assert.equal(getMessageDiffMeta(second, 'swipe:0')?.programMes, 'other');
        assert.deepEqual(getLatestTrackableDiffIndices(), [0]);
    }
    second.mes = 'complete';
    assert.deepEqual(getLatestTrackableDiffIndices(), [2]);
    assert.equal(maintainDiffRetention({ queueSave: false }), true);
    assert.equal(getMessageDiffMeta(first, 'main'), null);
    assert.equal(getMessageDiffMeta(second, 'swipe:0')?.programMes, 'other');
});

test('Difference buttons are native keyboard-operable controls with accessible names', t => {
    const { fixture } = installLiveChat(t);
    ensureMessageDiffButton(0, fixture.messageNode);
    const top = fixture.buttonArea.querySelector('.blai-diff-btn-top');
    const bottom = fixture.messageNode.querySelector('.blai-diff-btn-bottom');
    for (const button of [top, bottom]) {
        assert.equal(button.tagName, 'BUTTON');
        assert.equal(button.getAttribute('aria-label'), '改写明细');
        assert.match(button.title, /^改写明细/u);
    }
});

test('Difference message buttons reset native button chrome to match host icon buttons', () => {
    const css = readStyle('diff');
    const rule = css.match(/\.blai-diff-btn\s*\{(?<body>[^}]*)\}/u)?.groups.body || '';
    assert.match(rule, /-webkit-appearance:\s*none/u);
    assert.match(rule, /appearance:\s*none/u);
    assert.match(rule, /background:\s*transparent/u);
    assert.match(rule, /border:\s*0/u);
    assert.match(rule, /color:\s*inherit/u);
});

test('MESSAGE_EDITED drops display_text and re-renders from mes', t => {
    const message = {
        is_user: false,
        mes: 'answer',
        swipes: ['answer'],
        swipe_id: 0,
        extra: { display_text: 'translated answer' },
        swipe_info: [{ extra: { display_text: 'translated answer', keep: 1 } }],
    };
    const { host, events } = installLiveChat(t, message, ['MESSAGE_EDITED']);
    const rendered = [];
    host.updateMessageBlock = (index, msg) => {
        rendered.push({ index, text: msg.extra?.display_text ?? msg.mes });
    };
    bindHostLifecycleEvents();
    assert.equal(events.emit('MESSAGE_EDITED', 0, {}), true);
    assert.equal(Object.hasOwn(message.extra, 'display_text'), false);
    assert.equal(Object.hasOwn(message.swipe_info[0].extra, 'display_text'), false);
    assert.equal(message.swipe_info[0].extra.keep, 1);
    assert.deepEqual(rendered, [{ index: 0, text: 'answer' }]);
});
