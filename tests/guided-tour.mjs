import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { readFileSync } from 'node:fs';
import { calculateTourPopoverPlacement, bindTourEvents, closeGuidedTour, offerMainTourFirstUse, offerDeepCleanTourFirstUse } from '../src/ui/tour.js';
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
            if (selector === '.blai-tour-preview' && this.html.includes('blai-tour-review-tabs')) {
                const layer = this;
                return { set outerHTML(value) {
                    layer.html = layer.html.replace(/<div class="blai-tour-preview">[\s\S]*?(?=\n        <\/div>\n        <div class="blai-tour-actions">)/u, value);
                } };
            }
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

const template = readFileSync(new URL('../templates/purifier.html', import.meta.url), 'utf8');

function mainFixture(t, page = 'tools') {
    const fixture = installFixture();
    t.after(fixture.restore);
    const launcher = new FakeElement('button', 'blai-tour-help');
    elements.set(launcher.id, launcher);
    const panel = new FakeElement();
    panel.setAttribute('data-page', page);
    const lookup = document.querySelector;
    const targets = [];
    document.querySelector = selector => {
        if (selector === '#blai-purifier-popup .page-panel.active') return panel;
        if (/^#blai-[\w-]+$/u.test(selector)) {
            const id = selector.slice(1);
            const section = template.split('data-page="' + panel.getAttribute('data-page') + '"')[1]?.split('data-page="')[0];
            assert.ok(section?.includes('id="' + id + '"'), selector);
            const target = new FakeElement('button', id);
            target.closest = key => key === '#blai-purifier-popup .page-panel' ? panel : null;
            target.scrollIntoView = () => targets.push(id);
            return target;
        }
        return lookup(selector);
    };
    const original = globalThis.$;
    t.after(installGlobals({ $: selector => selector === '#blai-purifier-popup' ? {
        length: 1, find: () => ({ each() {}, text(title) {
            panel.setAttribute('data-page', { '规则配置': 'overview', 'AI 配置': 'ai', '改写配置': 'clean', '设置': 'tools' }[title]);
        } }),
    } : original(selector) }));
    return { ...fixture, targets, launcher, page: () => panel.getAttribute('data-page'),
        menu: () => delegatedHandlers.get('click:#blai-tour-help').call(launcher) };
}

function card() {
    const html = elements.get('blai-tour-layer').innerHTML;
    assert.doesNotMatch(html, /导览无法继续|基础净化规则集|创作类规则集|净化结果|改动明细|普通改写/u);
    return html;
}

function choose(action) {
    assert.ok(card().includes('data-tour-action="' + action + '"'), action);
    const button = new FakeElement('button');
    button.setAttribute('data-tour-action', action);
    button.closest = () => button;
    elements.get('blai-tour-layer').dispatchEvent({ type: 'click', target: button });
}

test('first tour teaches a complete workflow and returns to rules without changing deep-clean history', t => {
    const f = mainFixture(t);
    f.settings.guidedTourSeen.deepClean = false;
    offerMainTourFirstUse();
    assert.match(card(), /无需.*AI/u);
    choose('start');
    const steps = [];
    for (let i = 1; i <= 13; i++) {
        const html = card();
        assert.ok(html.includes('步骤 ' + i + ' / 13'));
        steps.push(html);
        if (i < 13) choose('next');
    }
    assert.match(steps[0], /规则配置.*改什么.*AI 配置.*哪个.*改写配置.*什么时候.*设置/su);
    assert.match(steps[1], /默认规则集.*导入.*更新规则集/su);
    assert.match(steps[2], /程序替换.*AI 改写.*程序回退.*删除/su);
    assert.match(steps[3], /测试匹配.*检查规则命中.*本地/su);
    assert.match(steps[4], /测试连接.*内置示例.*费用/su);
    assert.match(steps[5], /自动保存.*更新预设.*凭据/su);
    assert.match(steps[6], /跳过标签内.*仅处理标签内.*&lt;status&gt;/su);
    assert.match(steps[7], /启用 AI 改写.*自动触发改写.*程序回退/su);
    assert.match(steps[8], /&lt;content&gt;.*整条消息.*上下文/su);
    assert.match(steps[9], /深度清理.*备份.*停止/su);
    assert.match(steps[10], /角色.*对话补全预设.*全局默认.*脱敏日志/su);
    assert.match(steps[11], /改写明细.*撤回改写.*AI 改写/su);
    assert.match(steps[12], /指南针/u);
    assert.deepEqual(f.targets, ['blai-preset-select', 'blai-program-rule-count', 'blai-check-ai-rules',
        'blai-ai-test', 'blai-ai-api-preset', 'blai-scope-mode-protect', 'blai-ai-enabled',
        'blai-clean-body-only', 'blai-deep-clean-btn', 'blai-tools-binding-title', 'blai-diff-limit-input']);
    choose('finish');
    assert.equal(f.page(), 'overview');
    assert.deepEqual(f.settings.guidedTourSeen, { main: true, deepClean: false });
    offerMainTourFirstUse();
    assert.ok(!elements.has('blai-tour-layer'));
});

test('manual menu limits each route, supports backtracking and restores page, focus and both seen flags', t => {
    const f = mainFixture(t, 'ai');
    for (const [page, count] of Object.entries({ overview: 3, ai: 2, clean: 4, tools: 2 })) {
        f.menu();
        assert.match(card(), /完整导览.*规则配置.*AI 配置.*改写配置.*设置/su);
        choose(page);
        const first = card();
        choose('next');
        choose('previous');
        assert.equal(card(), first);
        for (let i = 1; i <= count; i++) {
            assert.equal(f.page(), page);
            assert.ok(card().includes('步骤 ' + i + ' / ' + count));
            choose(i < count ? 'next' : 'finish');
        }
        assert.equal(f.page(), 'ai');
        assert.equal(document.activeElement, f.launcher);
    }
    f.menu();
    choose('all');
    choose('next');
    f.escape();
    assert.equal(f.page(), 'ai');
    f.menu();
    f.escape();
    assert.deepEqual(f.settings.guidedTourSeen, { main: false, deepClean: true });
    assert.ok(!elements.has('blai-tour-layer'));
});

test('deep tour previews all paths, reads only the selected controls and never starts a real scan', t => {
    const f = installFixture();
    t.after(f.restore);
    const lookup = document.querySelector;
    const selected = { processingMode: 'program', programApplyPolicy: 'direct' };
    document.querySelector = key => {
        const option = key.match(/^\[data-deep-clean-option="(\w+)"\]:checked$/u)?.[1];
        return option ? { value: selected[option] } : lookup(key);
    };
    f.startTour();
    assert.match(card(), /仅程序.*直接应用.*审核后应用.*程序 \+ AI/su);
    choose('next');
    assert.match(card(), /角色卡.*聊天分支.*用户人设.*世界书/su);
    choose('next');
    assert.match(card(), /本次.*已保存/su);
    choose('next');
    assert.match(card(), /直接应用.*跳过审核/su);
    assert.doesNotMatch(card(), /单次 AI 请求规模|聊天消息改写范围/u);
    choose('next');
    assert.match(card(), /开始扫描.*开始处理并保存.*删除.*已扫描内容.*命中规则的内容.*命中内容总字数/su);
    selected.programApplyPolicy = 'review';
    choose('previous');
    assert.match(card(), /审核后应用/u);
    selected.processingMode = 'program-ai';
    const batch = new FakeElement('select');
    batch.value = 'balanced';
    batch.selectedOptions = [{ textContent: '均衡 · 20 条 / 40 个目标' }];
    elements.set('blai-deep-clean-scope-hint', { textContent: '仅改写 <game> 内的命中片段' });
    elements.set('blai-deep-clean-batch-size', batch);
    choose('previous');
    choose('next');
    assert.match(card(), /单次 AI 请求规模.*稳定.*跟随 AI 配置.*聊天消息改写范围.*仅正文标签内.*整条消息/su);
    assert.match(card(), /当前档位 · 均衡.*&lt;game&gt;/su);
    assert.doesNotMatch(card(), /<game>/u);
    assert.equal(batch.value, 'balanced');
    choose('next');
    assert.match(card(), /开始处理并审核.*返回调整范围/su);
    choose('next');
    assert.match(card(), /对照编辑.*保存预览.*未查看.*教学示例.*原始内容.*改写结果.*保存预览/su);
    choose('demo-original');
    assert.match(card(), /aria-pressed="true">原始内容/u);
    assert.match(card(), /仅查看原文/u);
    choose('demo-cleaned');
    assert.match(card(), /尚未加入手动修改/u);
    choose('demo-final');
    assert.match(card(), /aria-pressed="true">保存预览/u);
    assert.match(card(), /手动补上/u);
    choose('next');
    assert.match(card(), /未确认.*已保存.*保持原文.*需复核/su);
    assert.deepEqual(selected, { processingMode: 'program-ai', programApplyPolicy: 'review' });
    choose('finish');
    assert.ok(isModalOpen('#blai-deep-clean-workspace'));
});

test('the finish shortcut is explicit and manual replay never marks the first-use flags', t => {
    const f = mainFixture(t);
    f.menu();
    choose('all');
    for (let i = 1; i < 13; i++) choose('next');
    choose('go-ai');
    assert.equal(f.page(), 'ai');
    assert.deepEqual(f.settings.guidedTourSeen, { main: false, deepClean: true });
    assert.ok(!elements.has('blai-tour-layer'));
});

test('daily switch hints reflect the two controls without changing either one', t => {
    const f = mainFixture(t);
    const enabled = new FakeElement(), auto = new FakeElement();
    elements.set('blai-ai-enabled', enabled);
    elements.set('blai-ai-auto-trigger-enabled', auto);
    for (const [on, trigger, label] of [[false, true, '仅允许本地回退'], [true, false, '仅手动'],
        [false, false, '日常 AI 规则已关闭'], [true, true, '自动和手动']]) {
        enabled.checked = on;
        auto.checked = trigger;
        f.menu();
        choose('clean');
        choose('next');
        assert.ok(card().includes('当前开关 · ' + label));
        choose('skip');
        assert.deepEqual([enabled.checked, auto.checked], [on, trigger]);
    }
});

test('the daily switches share one spotlight even when stacked at larger text sizes', t => {
    const f = mainFixture(t);
    const row = new FakeElement();
    row.getBoundingClientRect = () => ({ bottom: 440 });
    const auto = new FakeElement('input');
    auto.closest = selector => selector === '.blai-ai-setting-row' ? row : null;
    elements.set('blai-ai-auto-trigger-enabled', auto);
    f.menu();
    choose('clean');
    choose('next');
    const spot = elements.get('blai-tour-layer').spotlight.style;
    assert.equal(parseFloat(spot.top) + parseFloat(spot.height), 448);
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

test('narrow screens keep enough horizontal room for a long card and clamp the spotlight to the viewport', t => {
    const target = { left: 185, right: 310, top: 104, bottom: 215, width: 125, height: 111 };
    const placement = calculateTourPopoverPlacement(target, { width: 296, height: 440 }, { width: 320, height: 360 });
    assert.equal(placement.side, 'bottom');
    assert.equal(placement.maxHeight, 121);
    const f = installFixture();
    t.after(f.restore);
    window.innerWidth = 320;
    window.matchMedia = () => ({ matches: true });
    f.tabs.getBoundingClientRect = () => ({ left: 4, right: 318, top: 44, bottom: 94, width: 314, height: 50 });
    f.startTour();
    choose('next');
    const spot = elements.get('blai-tour-layer').spotlight.style;
    assert.equal(parseFloat(spot.left) + parseFloat(spot.width), 320);
    assert.equal(parseFloat(spot.top), 36);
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

test('leaving a welcome directly keeps the other tour available and older seen flags suppress both prompts', t => {
    const f = mainFixture(t);
    f.settings.guidedTourSeen.deepClean = false;
    offerMainTourFirstUse();
    choose('direct');
    assert.deepEqual(f.settings.guidedTourSeen, { main: true, deepClean: false });
    offerDeepCleanTourFirstUse();
    choose('direct');
    offerMainTourFirstUse();
    offerDeepCleanTourFirstUse();
    assert.deepEqual(f.settings.guidedTourSeen, { main: true, deepClean: true });
    assert.ok(!elements.has('blai-tour-layer'));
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
