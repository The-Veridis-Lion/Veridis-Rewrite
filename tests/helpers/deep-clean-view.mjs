import { installAppContext } from './host.mjs';
import { installGlobals } from './globals.mjs';
import { extensionName, defaultSettings } from '../../src/settings/defaults.js';
import { deepCleanRuntimeState } from '../../src/deepClean/state.js';
import { renderDeepCleanInitialSelection } from '../../src/deepClean/view.js';

export function installViewFixture(t) {
    const previousState = { ...deepCleanRuntimeState };
    t.after(() => Object.assign(deepCleanRuntimeState, previousState));
    const elements = new Map();
    const handlers = new Map();
    let id = 0;
    function element(tag = 'div', selector = '') {
        const node = {
            tagName: tag.toUpperCase(), selector, id: selector.match(/^#([\w-]+)/u)?.[1] || selector,
            attributes: {}, properties: {}, children: [], value: '', text: '', checked: false,
            htmlWrites: 0, focused: 0,
            getAttribute(name) { return this.attributes[name] ?? null; },
            setAttribute(name, value) { this.attributes[name] = String(value); },
            focus() { this.focused++; document.activeElement = this; },
            querySelector(child) { return query(child, this)[0] || null; },
        };
        return node;
    }
    function matches(node, selector) {
        const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/u);
        if (attribute) return Object.hasOwn(node.attributes, attribute[1]) && (attribute[2] === undefined || node.attributes[attribute[1]] === attribute[2]);
        if (selector.startsWith('#')) {
            const idMatch = selector.match(/^#([\w-]+)/u)?.[1];
            if (node.id !== idMatch) return false;
            return !selector.includes(' ') || selector.endsWith(' span') && node.tagName === 'SPAN';
        }
        if (selector.startsWith('.')) return node.selector === selector;
        if (selector === 'p') return node.tagName === 'P';
        return node.selector === selector;
    }
    function query(selector, root = null) {
        return [...elements.values()].filter(node => matches(node, selector) && (!root || node.parent === root || node.ancestors?.includes(root)));
    }
    function wrap(nodes) {
        const list = Array.isArray(nodes) ? nodes : [nodes];
        const api = {
            0: list[0], length: list.length,
            attr(name, value) { if (value === undefined) return list[0]?.getAttribute(name); for (const node of list) node.setAttribute(name, value); return api; },
            removeAttr(name) { for (const node of list) delete node.attributes[name]; return api; },
            prop(name, value) { if (value === undefined) return list[0]?.properties[name]; for (const node of list) node.properties[name] = value; return api; },
            val(value) { if (value === undefined) return list[0]?.value || ''; for (const node of list) node.value = String(value); return api; },
            text(value) { if (value === undefined) return list[0]?.text || ''; for (const node of list) node.text = String(value); return api; },
            html(value) {
                if (value === undefined) return list[0]?.html || '';
                for (const node of list) { node.html = String(value); node.htmlWrites++; }
                return api;
            },
            find(selector) { const results = list.flatMap(node => query(selector, node)); return wrap([...new Set(results)]); },
            closest(selector) { return wrap(list[0]?.closestNode?.[selector] || []); },
            next(selector) { return wrap(list[0]?.next?.[selector] || []); },
            trigger(event) { if (event === 'focus') list[0]?.focus(); return api; },
            map(callback) { const values = list.map((node, index) => callback(index, node)); return { get: () => values }; },
        };
        return api;
    }
    const document = {
        activeElement: null,
        querySelector: selector => query(selector)[0] || null,
        getElementById: id => elements.get(id) || null,
    };
    const delegated = {
        off(type, selector) { handlers.delete(`${type}:${selector}`); return this; },
        on(type, selector, handler) { handlers.set(`${type}:${selector}`, handler); return this; },
    };
    t.after(installGlobals({
        document,
        $: selector => selector === document ? delegated : wrap(typeof selector === 'string' ? query(selector) : selector),
    }));
    const register = (selector, tag = 'div') => { const node = element(tag, selector); elements.set(node.id || `${tag}-${++id}`, node); return node; };
    for (const selector of ['#blai-deep-clean-workspace', '#blai-deep-clean-content', '#blai-deep-clean-header-actions', '#blai-deep-clean-eyebrow', '#blai-deep-clean-title', '#blai-deep-clean-description', '#blai-deep-clean-live']) register(selector);
    const settings = { ...structuredClone(defaultSettings), guidedTourSeen: { main: true, deepClean: true } };
    installAppContext(t, { extension_settings: { [extensionName]: settings } });
    const content = elements.get('blai-deep-clean-content');
    return {
        content, register, handlers,
        render(selection, kind = 'character') {
            deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
            deepCleanRuntimeState.deepCleanSelection = selection;
            $('#blai-deep-clean-workspace').attr('data-deep-clean-active-resource', kind);
            renderDeepCleanInitialSelection(selection, {});
            const panel = register(`#blai-deep-clean-${kind}-panel`);
            panel.setAttribute('data-deep-clean-resource-panel', kind);
            const search = register(`#blai-deep-clean-${kind}-search`, 'input');
            search.setAttribute('data-deep-clean-search', kind + 's');
            search.closestNode = { '[data-deep-clean-resource-panel]': [panel] };
            const list = element('div', '.blai-deep-clean-resource-list'); list.parent = panel; panel.ancestors = [];
            elements.set('resource-list', list);
            const summary = element('span', '.blai-deep-clean-resource-summary > span'); summary.parent = panel; summary.ancestors = [];
            summary.setAttribute('data-deep-clean-resource-count', '');
            elements.set('resource-summary', summary);
            const title = register('#blai-deep-clean-final-title', 'h3');
            const total = register('selection-total', 'p'); title.next = { p: [total] };
            for (const kind of ['character', 'chat', 'persona', 'world-book']) {
                const tab = register(`#blai-deep-clean-${kind}-tab`, 'button');
                const badge = element('span', `#blai-deep-clean-${kind}-tab span`); badge.parent = tab;
                elements.set(`${kind}-badge`, badge);
            }
            return { content, panel, search, list, summary, total };
        },
    };
}
