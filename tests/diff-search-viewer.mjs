import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDiffEvents } from '../src/diff/events.js';
import { DiffElement, installDiffViewer, installMessage } from './helpers/diff-viewer.mjs';
import { diffRuntimeState } from '../src/diff/state.js';
import { getAppContext } from '../src/host/appContext.js';
import { installGlobals } from './helpers/globals.mjs';

class TextNode {
    constructor(value) { this.nodeValue = value; this.parentNode = null; }
}

class Element extends DiffElement {
    constructor(tag = 'div') {
        super();
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.parentElement = null;
        this.className = '';
        this.isConnected = true;
        this.classList = {
            contains: name => this.className.split(/\s+/).includes(name),
            add: name => { if (!this.className.split(/\s+/).includes(name)) this.className = `${this.className} ${name}`.trim(); },
            remove: name => { this.className = this.className.split(/\s+/).filter(item => item !== name).join(' '); },
        };
    }
    appendChild(child) { child.parentNode?.removeChild?.(child); child.parentNode = this; child.parentElement = this; this.children.push(child); return child; }
    insertBefore(child, reference) {
        child.parentNode?.removeChild?.(child);
        child.parentNode = this;
        child.parentElement = this;
        const index = this.children.indexOf(reference);
        if (index < 0) this.children.push(child);
        else this.children.splice(index, 0, child);
        return child;
    }
    remove() { this.parentNode?.removeChild(this); }
    removeChild(child) {
        const index = this.children.indexOf(child);
        if (index >= 0) this.children.splice(index, 1);
        child.parentNode = null;
        child.parentElement = null;
        return child;
    }
    replaceChild(fragment, mark) {
        const index = this.children.indexOf(mark);
        this.children.splice(index, 1, ...fragment.children);
        for (const child of fragment.children) { child.parentNode = this; child.parentElement = this; }
        mark.parentNode = null;
        mark.parentElement = null;
        mark.isConnected = false;
        fragment.children = [];
    }
    get firstChild() { return this.children[0]; }
    normalize() {
        for (const child of this.children) child.normalize?.();
        for (let index = 0; index < this.children.length - 1;) {
            if (this.children[index] instanceof TextNode && this.children[index + 1] instanceof TextNode) {
                this.children[index].nodeValue += this.children[index + 1].nodeValue;
                this.children.splice(index + 1, 1);
            } else index++;
        }
    }
    matches(selector) {
        return selector.split(', ').some(part => {
            part = part.trim();
            if (part.startsWith('mark.')) return this.tagName === 'MARK' && this.className.split(/\s+/).includes(part.slice(5));
            if (part.startsWith('del.') || part.startsWith('ins.')) return this.tagName === part.slice(0, 3).toUpperCase() && this.className.split(/\s+/).includes(part.slice(4));
            const entry = part.match(/^\[data-blai-diff-entry-index="(\d+)"\]$/u);
            if (entry) return this.getAttribute('data-blai-diff-entry-index') === entry[1];
            return part.startsWith('.') && this.className.split(/\s+/).includes(part.slice(1));
        });
    }
    querySelectorAll(selector) {
        const result = [];
        for (const child of this.children) {
            if (!(child instanceof Element)) continue;
            if (child.matches(selector)) result.push(child);
            result.push(...child.querySelectorAll(selector));
        }
        return result;
    }
    closest(selector) {
        for (let node = this; node; node = node.parentElement) if (node.matches?.(selector)) return node;
        return null;
    }
}

function installViewer(t) {
    const viewer = installDiffViewer(t, { Element });
    t.after(installGlobals({ NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 } }));
    Object.assign(document, {
        createElement: tag => new Element(tag),
        createDocumentFragment: () => new Element('#fragment'),
        createTreeWalker(root, _type, { acceptNode }) {
            const nodes = [];
            const visit = node => {
                if (node instanceof TextNode && acceptNode(node) === NodeFilter.FILTER_ACCEPT) nodes.push(node);
                node.children?.forEach(visit);
            };
            visit(root);
            let index = 0;
            return { nextNode() { return index < nodes.length ? (this.currentNode = nodes[index++], true) : false; } };
        },
        createRange() {
            function checkedOffset(node, offset) {
                if (offset < 0 || offset > node.nodeValue.length) throw new DOMException('Invalid text offset', 'IndexSizeError');
                return offset;
            }
            return {
                setStart(node, offset) { this.node = node; this.start = checkedOffset(node, offset); },
                setEnd(node, offset) { this.end = checkedOffset(node, offset); },
                surroundContents(mark) {
                    const parent = this.node.parentNode;
                    const index = parent.children.indexOf(this.node);
                    // Earlier hits still refer to the original node when wrapping from right to left.
                    const next = parent.children[index + 1];
                    const hit = new TextNode(this.node.nodeValue.slice(this.start, this.end));
                    const after = new TextNode(this.node.nodeValue.slice(this.end));
                    this.node.nodeValue = this.node.nodeValue.slice(0, this.start);
                    mark.appendChild(hit);
                    parent.insertBefore(mark, next);
                    parent.insertBefore(after, next);
                },
            };
        },
    });
    const saveChat = t.mock.fn();
    const msg = installMessage('old', 'new', saveChat);
    const before = structuredClone(msg);
    bindDiffEvents();
    diffRuntimeState.currentMessage = msg;
    function assertReadOnly(expectedJobs = 0) {
        assert.equal(viewer.jobs.length, expectedJobs);
        assert.deepEqual(getAppContext().chat, [before]);
        assert.equal(saveChat.mock.callCount(), 0);
    }
    return { ...viewer, assertReadOnly };
}

const readText = node => node instanceof TextNode ? node.nodeValue : node.children.map(readText).join('');

function block(text, className = 'blai-diff-snippet') {
    const element = new Element();
    element.className = className;
    element.appendChild(new TextNode(text));
    return element;
}

function changeEntry(content, index, tag, text) {
    const entry = block('', 'blai-diff-entry');
    entry.setAttribute('data-blai-diff-entry-index', index);
    const metadata = block('程序替换', 'blai-diff-entry-meta');
    entry.appendChild(metadata);
    const locate = new Element('button');
    locate.setAttribute('data-blai-diff-locate-entry', index);
    metadata.appendChild(locate);
    const change = block(text, 'blai-diff-change');
    change.tagName = tag;
    const side = tag === 'DEL' ? 'old' : 'new';
    change.setAttribute(`data-blai-${side}-start`, '0');
    change.setAttribute(`data-blai-${side}-end`, text.length);
    entry.appendChild(change);
    content.appendChild(entry);
    return { entry, locate, change };
}

test('Difference navigation cycles change items and keeps source coordinates', t => {
    const viewer = installViewer(t);
    const first = changeEntry(viewer.content, 0, 'DEL', 'old');
    const second = changeEntry(viewer.content, 1, 'INS', 'new');
    viewer.handlers.get('#blai-diff-nav-next')();
    assert.equal(diffRuntimeState.diffNavIndex, 0);
    assert.equal(viewer.elements.get('blai-diff-nav-count').textContent, '1 / 2');
    viewer.handlers.get('#blai-diff-nav-next')();
    assert.equal(diffRuntimeState.diffNavIndex, 1);
    assert.equal(viewer.elements.get('blai-diff-nav-count').textContent, '2 / 2');
    viewer.handlers.get('#blai-diff-nav-prev')();
    assert.equal(diffRuntimeState.diffNavIndex, 0);
    for (const [index, target] of [[1, second], [0, first]]) {
        viewer.handlers.get('[data-blai-diff-locate-entry]').call(target.locate);
        assert.equal(diffRuntimeState.diffNavIndex, index);
        assert.equal(viewer.content.querySelector('.blai-diff-nav-current'), target.entry);
        assert.equal(viewer.elements.get('blai-diff-nav-count').textContent, `${index + 1} / 2`);
    }
    assert.equal(first.change.getAttribute('data-blai-old-start'), '0');
    assert.equal(first.change.getAttribute('data-blai-old-end'), '3');
    assert.equal(readText(first.change), 'old');
    viewer.assertReadOnly();
});

test('Difference search cycles hits in document order and exits with a live query', t => {
    const { content, elements, handlers, assertReadOnly } = installViewer(t);
    const deletion = changeEntry(content, 0, 'DEL', 'old OLD').change;
    const insertion = changeEntry(content, 1, 'INS', 'Old').change;
    const other = changeEntry(content, 2, 'INS', 'other').entry;
    const before = readText(content);
    handlers.get('#blai-diff-search-toggle')();
    const input = elements.get('blai-diff-search-input');
    input.value = 'old';
    handlers.get('#blai-diff-search-input').call(input);
    const hits = content.querySelectorAll('mark.blai-diff-search-hit');
    assert.deepEqual(hits.map(readText), ['old', 'OLD', 'Old']);
    assert.equal(other.hidden, true);
    for (const [direction, expected] of [[null, 0], ['next', 1], ['next', 2], ['next', 0], ['prev', 2], ['prev', 1]]) {
        if (direction) handlers.get(`#blai-diff-search-${direction}`)();
        assert.equal(diffRuntimeState.diffSearchIndex, expected);
        assert.equal(elements.get('blai-diff-search-count').textContent, `${expected + 1} / 3`);
        const current = content.querySelectorAll('.blai-diff-search-current');
        assert.equal(current.length, 1);
        assert.equal(current[0], hits[expected]);
    }
    assert.equal(readText(content), before);
    handlers.get('#blai-diff-search-back')();
    assert.equal(elements.get('blai-diff-search-row').hidden, true);
    assert.equal(input.value, '');
    assert.equal(elements.get('blai-diff-search-count').textContent, '0 / 0');
    assert.equal(content.querySelectorAll('mark.blai-diff-search-hit').length, 0);
    assert.equal(other.hidden, false);
    assert.equal(readText(content), before);
    assert.equal(deletion.getAttribute('data-blai-old-start'), '0');
    assert.equal(deletion.getAttribute('data-blai-old-end'), '7');
    assert.equal(insertion.getAttribute('data-blai-new-start'), '0');
    assert.equal(insertion.getAttribute('data-blai-new-end'), '3');
    assertReadOnly();
});

test('Difference search highlights original UTF-16 spans even when lowercasing expands a character', t => {
    const { content, handlers, assertReadOnly } = installViewer(t);
    const source = 'İİİ İx😀İX.İx';
    const { change } = changeEntry(content, 0, 'INS', source);
    handlers.get('#blai-diff-search-toggle')();
    for (const [value, expected] of [
        ['x', ['x', 'X', 'x']],
        ['İ', Array(6).fill('İ')],
        ['i', Array(6).fill('İ')],
        ['i\u0307X', ['İx', 'İX', 'İx']],
        ['\u0307i', ['İİ']],
        ['😀İx.', ['😀İX.']],
        ['.', ['.']],
    ]) {
        handlers.get('#blai-diff-search-input').call({ value });
        assert.deepEqual(change.querySelectorAll('mark.blai-diff-search-hit').map(readText), expected);
        assert.equal(readText(change), source);
    }
    handlers.get('#blai-diff-search-back')();
    assert.equal(readText(change), source);
    assert.equal(change.getAttribute('data-blai-new-end'), String(source.length));
    assertReadOnly();
});

test('Difference clears live search on source and display changes while retaining the selected source', async t => {
    const { content, elements, handlers, waitForComparison, assertReadOnly } = installViewer(t);
    const changes = [['filter-source', 'program', 'snippet'], ['mode', 'full', 'full']];
    for (const [index, [attribute, value, mode]] of changes.entries()) {
        const { entry } = changeEntry(content, 0, 'DEL', 'old');
        const other = changeEntry(content, 1, 'INS', 'new').entry;
        handlers.get('#blai-diff-search-toggle')();
        handlers.get('#blai-diff-search-input').call({ value: 'old' });
        assert.equal(other.hidden, true);
        assert.equal(entry.querySelectorAll('mark.blai-diff-search-hit').length, 1);
        const button = new Element('button');
        button.setAttribute('data-blai-diff-' + attribute, value);
        handlers.get('[data-blai-diff-' + attribute + ']').call(button);
        const payload = await waitForComparison(index + 1);
        assert.match(content.html, /blai-diff-change/u);
        assert.equal(other.hidden, false);
        assert.equal(entry.querySelectorAll('mark.blai-diff-search-hit').length, 0);
        assert.equal(elements.get('blai-diff-search-input').value, '');
        assert.equal(elements.get('blai-diff-search-row').hidden, true);
        assert.equal(elements.get('blai-diff-search-count').textContent, '0 / 0');
        assert.equal(payload.mode, mode);
        assert.deepEqual(payload.visibleSections, ['program']);
    }
    assertReadOnly(2);
});

test('Difference search filters body text and ignores metadata and previous search hints', t => {
    const viewer = installViewer(t);
    const changed = block('old');
    const other = block('other');
    viewer.content.appendChild(changed);
    viewer.content.appendChild(other);

    const metadata = block('old AI 改写', 'blai-diff-entry-meta');
    changed.insertBefore(metadata, changed.firstChild);
    assert.equal(readText(changed), 'old AI 改写old');

    viewer.handlers.get('#blai-diff-search-toggle')();
    viewer.elements.get('blai-diff-search-input').value = 'old';
    viewer.handlers.get('#blai-diff-search-input').call({ value: 'old' });
    assert.equal(viewer.content.querySelectorAll('mark.blai-diff-search-hit').length, 1);
    assert.equal(metadata.querySelectorAll('mark.blai-diff-search-hit').length, 0);
    assert.equal(other.hidden, true);
    assert.equal(diffRuntimeState.diffSearchIndex, 0);
    assert.equal(viewer.elements.get('blai-diff-search-count').textContent, '1 / 1');
    assert.equal(readText(changed), 'old AI 改写old');

    for (const blank of ['', '   ']) {
        viewer.handlers.get('#blai-diff-search-input').call({ value: blank });
        assert.equal(changed.hidden, false);
        assert.equal(other.hidden, false);
        assert.equal(viewer.content.querySelectorAll('.blai-diff-search-empty').length, 0);
        assert.equal(viewer.elements.get('blai-diff-search-count').textContent, '0 / 0');
    }
    viewer.handlers.get('#blai-diff-search-input').call({ value: 'missing' });
    const previousHint = viewer.content.querySelector('.blai-diff-search-empty');
    // The fake DOM does not create a Text node when textContent is assigned.
    previousHint.appendChild(new TextNode(previousHint.textContent));
    viewer.handlers.get('#blai-diff-search-input').call({ value: 'miss' });
    assert.equal(viewer.elements.get('blai-diff-search-count').textContent, '0 / 0');
    assert.equal(viewer.content.querySelectorAll('.blai-diff-search-empty').length, 1);
    viewer.handlers.get('#blai-diff-search-input').call({ value: '' });
    assert.equal(viewer.content.querySelectorAll('.blai-diff-search-empty').length, 0);
    assert.equal(changed.hidden, false);
    assert.equal(other.hidden, false);
    const notice = block('unmatched text', 'blai-diff-empty');
    viewer.content.appendChild(notice);
    viewer.handlers.get('#blai-diff-search-input').call({ value: 'unmatched' });
    assert.equal(viewer.elements.get('blai-diff-search-count').textContent, '0 / 0');
    viewer.handlers.get('#blai-diff-search-input').call({ value: 'old' });
    viewer.elements.get('blai-diff-only-matches').checked = false;
    viewer.handlers.get('#blai-diff-only-matches').call({ checked: false });
    assert.equal(other.hidden, false);
    viewer.handlers.get('#blai-diff-search-input').call({ value: '' });
    assert.equal(viewer.content.querySelectorAll('mark.blai-diff-search-hit').length, 0);
    assert.equal(other.hidden, false);
    assert.equal(readText(changed), 'old AI 改写old');
    viewer.assertReadOnly();
});
