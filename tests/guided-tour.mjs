import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { readFileSync } from 'node:fs';
import { bindTourEvents, closeGuidedTour, offerDeepCleanTourFirstUse } from '../src/ui/tour.js';
import { isModalOpen, openModal, resetModalState } from '../src/ui/modal.js';
import { installAppContext } from './helpers/host.mjs';
import { extensionName } from '../src/settings/defaults.js';

class FakeElement {
    constructor(tagName = 'div', id = '') {
        this.tagName = tagName.toUpperCase();
        this.id = id;
        this.attributes = {};
        this.children = [];
        this.parentElement = null;
        this.isConnected = true;
        this.listeners = new Map();
        this.classes = new Set();
        this.style = { setProperty: (name, value) => { this.style[name] = value; } };
        this.classList = {
            contains: name => this.classes.has(name),
            add: name => this.classes.add(name),
            remove: name => this.classes.delete(name),
            toggle: (name, force) => {
                if (force) this.classes.add(name);
                else this.classes.delete(name);
            },
        };
    }

    set className(value) { this.classes = new Set(String(value).split(/\s+/u).filter(Boolean)); }
    get className() { return [...this.classes].join(' '); }
    get id() { return this.elementId; }
    set id(value) { this.elementId = value; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    dispatchEvent(event) { this.listeners.get(event.type)?.(event); }
    removeEventListener(type) { this.listeners.delete(type); }
    getClientRects() { return this.style.display === 'none' && !this.classes.has('blai-is-open') ? [] : [{}]; }
    getBoundingClientRect() { return { left: 400, top: 180, right: 700, bottom: 360, width: 300, height: 180 }; }
    scrollIntoView() {}
    focus() { document.activeElement = this; }
    querySelectorAll() { return []; }
    append(child) { child.parentElement = this; this.children.push(child); elements.set(child.id, child); }
    remove() {
        this.isConnected = false;
        if (this.id) elements.delete(this.id);
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    }
    closest() { return null; }
    querySelector(selector) {
        if (this.id === 'blai-tour-layer') {
            if (selector === '.blai-tour-card') return this.card;
            if (selector === '.blai-tour-spotlight') return this.spotlight;
        }
        if (this === this.cardOwner && selector.includes('[data-tour-action="next"]')) return this.nextButton;
        return null;
    }
    set innerHTML(value) {
        this.html = value;
        if (!value.includes('blai-tour-card')) return;
        this.spotlight = new FakeElement();
        this.card = new FakeElement('section');
        this.card.cardOwner = this.card;
        this.card.nextButton = new FakeElement('button');
        this.card.nextButton.action = value.match(/data-tour-action="(start|next)"/u)?.[1] || '';
        this.card.nextButton.setAttribute('data-tour-action', this.card.nextButton.action);
        this.card.nextButton.closest = selector => selector === '[data-tour-action]' ? this.card.nextButton : null;
        this.card.querySelector = selector => selector === 'button' || selector.includes('[data-tour-action="next"]') || selector.includes('[data-tour-action="finish"]') ? this.card.nextButton : null;
        this.card.spotlight = this.spotlight;
    }
    get innerHTML() { return this.html || ''; }
}

const elements = new Map();
let documentListeners = [];
let delegatedHandlers;
let documentStub;

function installFixture({ firstUse = false, back } = {}) {
    elements.clear();
    documentListeners = [];
    delegatedHandlers = new Map();
    const main = new FakeElement('div', 'blai-purifier-popup');
    main.setAttribute('data-theme', 'auto');
    elements.set(main.id, main);
    const workspace = new FakeElement('section', 'blai-deep-clean-workspace');
    workspace.className = 'blai-modal-shell';
    elements.set(workspace.id, workspace);
    const controls = new FakeElement('aside', 'blai-deep-clean-controls');
    elements.set(controls.id, controls);
    const preset = new FakeElement('label');
    const mode = new FakeElement('fieldset');
    const tabs = new FakeElement();
    const navigation = new FakeElement('nav');
    const launcher = new FakeElement('button', 'blai-deep-clean-tour-help');
    elements.set(launcher.id, launcher);
    documentStub = {
        activeElement: launcher,
        body: new FakeElement('body'),
        getElementById: id => elements.get(id) || null,
        querySelector: selector => {
            if (selector === '#blai-deep-clean-workspace') return workspace;
            if (selector === '#blai-purifier-popup .rail') return navigation.isConnected ? navigation : null;
            if (selector === '[data-deep-clean-option="presetName"]') return { closest: () => preset };
            if (selector === '[data-deep-clean-option="processingMode"]') return { closest: () => mode };
            if (selector === '.blai-deep-clean-resource-tabs') return tabs.isConnected ? tabs : null;
            if (selector === '#blai-deep-clean-scan') return new FakeElement();
            return null;
        },
        createElement: tag => {
            const element = new FakeElement(tag);
            const setAttribute = element.setAttribute.bind(element);
            element.setAttribute = (name, value) => {
                setAttribute(name, value);
                if (name === 'id') elements.set(element.id, element);
            };
            return element;
        },
        addEventListener(type, listener, capture) {
            if (type === 'keydown' && capture) documentListeners.push(listener);
        },
        removeEventListener(type, listener, capture) {
            if (type === 'keydown' && capture) documentListeners = documentListeners.filter(item => item !== listener);
        },
    };
    const windowStub = {
        __lukerHandleBack: back,
        innerWidth: 1280,
        innerHeight: 800,
        matchMedia: () => ({ matches: false }),
        setTimeout: callback => { callback(); return 0; },
        addEventListener() {},
        removeEventListener() {},
    };
    const $ = selector => {
        assert.equal(selector, documentStub);
        return {
            length: 0,
            off() { return this; },
            on(type, target, handler) { delegatedHandlers.set(`${type}:${target}`, handler); return this; },
        };
    };
    const settings = { guidedTourSeen: { main: false, deepClean: !firstUse } };
    const restoreGlobals = installGlobals({ document: documentStub, window: windowStub, Element: FakeElement, $ });
    const restoreContext = installAppContext(null, { extension_settings: { [extensionName]: settings }, saveSettingsDebounced() {} });
    resetModalState();
    openModal('#blai-deep-clean-workspace');
    bindTourEvents();
    return {
        settings,
        elements,
        launcher,
        startTour() {
            const handler = delegatedHandlers.get('click:#blai-deep-clean-tour-help');
            assert.equal(typeof handler, 'function');
            handler.call(launcher);
            assert.ok(elements.has('blai-tour-layer'));
        },
        offerFirstUse() {
            offerDeepCleanTourFirstUse();
            assert.equal(elements.has('blai-tour-layer'), firstUse);
        },
        escape() {
            const listenersAtDispatch = [...documentListeners];
            const event = {
                key: 'Escape',
                stopped: false,
                preventDefault() {},
                stopPropagation() {},
                stopImmediatePropagation() { this.stopped = true; },
            };
            for (const listener of listenersAtDispatch) {
                if (!documentListeners.includes(listener)) continue;
                listener(event);
                if (event.stopped) break;
            }
        },
        tabs, preset, mode, controls,
        removeMissingTarget() { tabs.remove(); },
        advanceTour() {
            const layer = elements.get('blai-tour-layer');
            layer.listeners.get('click')({ target: layer.card.nextButton });
        },
        restore() {
            closeGuidedTour({ restore: false });
            resetModalState();
            restoreContext();
            restoreGlobals();
        },
    };
}

test('guided tour copy explains the built-in ruleset, save scope and Difference entry', () => {
    const source = readFileSync(new URL('../src/ui/tour.js', import.meta.url), 'utf8');
    assert.match(source, /默认规则集/u);
    assert.match(source, /不能删除或重命名/u);
    assert.match(source, /未保存/u);
    assert.match(source, /条数.*展开.*应用到规则组.*应用规则组.*更新规则集/u);
    assert.match(source, /改动明细/u);
    assert.doesNotMatch(source, /净化前文透视/u);
    assert.match(source, /深度清理规则集/u);
    assert.match(source, /单次 AI 请求规模.*稳定.*跟随 AI 配置.*单次改写目标上限/u);
    assert.match(source, /聊天消息改写范围.*仅正文标签内.*整条消息/u);
    assert.match(source, /返回调整范围/u);
    assert.match(source, /规则命中明细.*程序回退候选.*删除/u);
    assert.match(source, /「对照编辑」.*「保存预览」.*未查看/u);
    assert.match(source, /教学示例审核视图.*原始内容.*净化结果.*保存预览.*保存本批修改/u);
    assert.doesNotMatch(source, /正式应用本批修改|原版 \/ 净化后 \/ 最终/u);
    assert.doesNotMatch(source, /快速选择|酒馆全部|deep-clean-quick/u);
    assert.doesNotMatch(source, /规则集覆盖|全部跟随 API/u);
    assert.doesNotMatch(source, /展开「规则集提示词」/u);
    assert.match(source, /API 连接.*刷新.*测试连接/u);
    assert.match(source, /更新预设/u);
    assert.match(source, /target: '#blai-ai-generation-section'/u);
    assert.doesNotMatch(source, /#blai-ai-generation-open/u);
    assert.match(source, /深度清理记录/u);
    const template = readFileSync(new URL('../templates/purifier.html', import.meta.url), 'utf8');
    assert.match(template, /<span>进入深度清理<\/span>/u);
    assert.match(template, /id="blai-deep-clean-title">深度清理</u);
    assert.doesNotMatch(source + template, /深度净化|Deep Clean|Deepclean/u);
    assert.doesNotMatch(source, /帖子内已提供/u);
});

test('Escape dismisses only the Deep Clean tour and restores its launcher', () => {
    const fixture = installFixture();
    try {
        fixture.startTour();
        fixture.escape();
        assert.equal(fixture.elements.has('blai-tour-layer'), false);
        assert.equal(isModalOpen('#blai-deep-clean-workspace'), true);
        assert.equal(document.activeElement, fixture.launcher);
    } finally { fixture.restore(); }
});

test('the phone tour scrolls to resources below the permanent settings and returns to the controls', t => {
    const fixture = installFixture();
    t.after(fixture.restore);
    window.matchMedia = () => ({ matches: true });
    window.innerWidth = 390;
    const body = new FakeElement();
    body.scrollTop = 0;
    body.getBoundingClientRect = () => ({ top: 40, bottom: 700 });
    const { tabs, preset, mode, controls } = fixture;
    for (const [target, top] of [[tabs, 650], [preset, 130], [mode, 210]]) {
        target.closest = selector => selector.includes('.blai-deep-clean-selection-body') ? body : null;
        target.getBoundingClientRect = () => ({
            left: 12, right: 378, width: 366, top: top - body.scrollTop, bottom: top + 60 - body.scrollTop, height: 60,
        });
    }
    fixture.startTour();
    for (const target of [tabs, preset, mode]) {
        fixture.advanceTour();
        const layer = fixture.elements.get('blai-tour-layer');
        assert.doesNotMatch(layer.innerHTML, /导览无法继续/u);
        const rect = target.getBoundingClientRect();
        assert.ok(rect.top >= 40 && rect.bottom <= 700);
        const top = parseFloat(layer.spotlight.style.top);
        const height = parseFloat(layer.spotlight.style.height);
        assert.ok(top <= rect.top && top + height >= rect.bottom);
        assert.ok(height < rect.height * 2);
    }
    fixture.escape();
    assert.equal(Object.hasOwn(controls, 'open'), false);
    assert.equal(document.activeElement, fixture.launcher);
});

test('Escape dismisses the first-use welcome without closing its workspace', () => {
    const fixture = installFixture({ firstUse: true });
    try {
        fixture.offerFirstUse();
        assert.match(fixture.elements.get('blai-tour-layer').innerHTML, /深度清理导览/u);
        fixture.escape();
        assert.equal(fixture.elements.has('blai-tour-layer'), false);
        assert.equal(isModalOpen('#blai-deep-clean-workspace'), true);
    } finally { fixture.restore(); }
});

test('Luker back dismisses the welcome and records first use before closing the workspace', t => {
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const back = t.mock.fn(() => 'unhandled');
    const fixture = installFixture({ firstUse: true, back });
    t.after(fixture.restore);
    fixture.offerFirstUse();
    assert.equal(window.__lukerHandleBack(), 'consumed');
    assert.equal(fixture.elements.has('blai-tour-layer'), false);
    assert.equal(fixture.settings.guidedTourSeen.deepClean, true);
    assert.equal(document.activeElement, fixture.launcher);
    assert.equal(isModalOpen('#blai-deep-clean-workspace'), true);
    assert.equal(window.__lukerHandleBack(), 'consumed');
    assert.equal(window.__lukerHandleBack, back);
    assert.equal(back.mock.callCount(), 0);
});

test('a tour target error retains Escape handling and launcher focus', () => {
    const fixture = installFixture();
    try {
        fixture.removeMissingTarget();
        fixture.startTour();
        fixture.advanceTour();
        assert.match(fixture.elements.get('blai-tour-layer').innerHTML, /导览无法继续/u);
        fixture.escape();
        assert.equal(fixture.elements.has('blai-tour-layer'), false);
        assert.equal(isModalOpen('#blai-deep-clean-workspace'), true);
        assert.equal(document.activeElement, fixture.launcher);
    } finally { fixture.restore(); }
});
