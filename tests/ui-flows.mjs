import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGlobals } from './helpers/globals.mjs';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import { closeDeepCleanWorkspace, openDeepCleanInitialSelection } from '../src/deepClean/view.js';
import { cancelDeepCleanInitialSelection } from '../src/deepClean/lifecycle.js';
import { closeDiagnosticsWorkspace, openDiagnosticsWorkspace } from '../src/diagnostics/view.js';
import { closeAllModals, closeModal, isModalOpen, openModal, resetModalState } from '../src/ui/modal.js';
import { confirmAction, showRiskConfirmModal } from '../src/ui/notifications.js';
import { openPurifierWindow } from '../src/ui/shell.js';
import { openEditModal, openSingleRuleModal } from '../src/rules/editorView.js';
import { FakeElement, getElement, installFixture } from './helpers/ui-flows.mjs';

test('user cancellation is single-shot while programmatic close preserves onClose semantics', t => {
    const fixture = installFixture(t);
    let cancellations = 0;
    openModal('#blai-diff-modal', {
        onClose: () => closeModal('#blai-diff-modal'),
        onRequestClose: () => {
            cancellations++;
            closeModal('#blai-diff-modal');
            openModal('#blai-rule-search-modal');
        },
    });
    fixture.escape();
    assert.equal(cancellations, 1);
    assert.equal(isModalOpen('#blai-rule-search-modal'), true);
    closeModal('#blai-rule-search-modal');
    let legacyCloseCallbacks = 0;
    openModal('#blai-diff-modal', { onClose: () => legacyCloseCallbacks++ });
    closeModal('#blai-diff-modal');
    assert.equal(legacyCloseCallbacks, 0);
});

test('batch confirmation labels stay with their own dialog and Escape continues review', async t => {
    const fixture = installFixture(t);
    const batch = showRiskConfirmModal('未查看', { cancelLabel: '继续审核', confirmLabel: '确认保存' });
    const next = confirmAction('next');
    assert.equal($('#blai-risk-confirm-cancel').text(), '继续审核');
    assert.equal($('#blai-risk-confirm-ok').text(), '确认保存');
    fixture.escape();
    assert.equal(await batch, false);
    assert.equal($('#blai-risk-confirm-cancel').text(), '取消');
    assert.equal($('#blai-risk-confirm-ok').text(), '确定');
    getElement('blai-risk-confirm-cancel').click();
    assert.equal(await next, false);
});

test('each shared confirmation needs a separate answer in request order', async t => {
    const fixture = installFixture(t);
    const answers = [];
    const pending = ['first', 'second', 'third', 'fourth'].map(message =>
        confirmAction(message).then(answer => answers.push([message, answer])));
    assert.equal($('#blai-risk-confirm-text').text(), 'first');
    getElement('blai-risk-confirm-ok').click();
    await Promise.resolve();
    assert.deepEqual(answers, [['first', true]]);
    assert.equal($('#blai-risk-confirm-text').text(), 'second');
    assert.equal(document.activeElement, getElement('blai-risk-confirm-cancel'));
    fixture.escape();
    assert.equal($('#blai-risk-confirm-text').text(), 'third');
    getElement('blai-risk-confirm-modal').click();
    assert.equal($('#blai-risk-confirm-text').text(), 'fourth');
    getElement('blai-risk-confirm-cancel').click();
    await Promise.all(pending);
    assert.deepEqual(answers, [['first', true], ['second', false], ['third', false], ['fourth', false]]);
    assert.equal(isModalOpen('#blai-risk-confirm-modal'), false);
});

test('closing or resetting the shared dialog cancels the active and queued confirmations', async t => {
    const fixture = installFixture(t);
    for (const close of [() => closeModal('#blai-risk-confirm-modal'), closeAllModals, resetModalState]) {
        const answers = [];
        showRiskConfirmModal('current').then(answer => answers.push(answer));
        confirmAction('waiting').then(answer => answers.push(answer));
        close();
        await Promise.resolve();
        assert.deepEqual(answers, [false, false]);
        assert.equal(isModalOpen('#blai-risk-confirm-modal'), false);
        assert.equal(getElement('blai-risk-confirm-ok').clicks.size, 0);
    }
    const next = confirmAction('new');
    getElement('blai-risk-confirm-ok').click();
    assert.equal(await next, true);
});

test('the main window keeps grid layout, traps focus and uses the close action only after child dialogs', t => {
    const fixture = installFixture(t);
    const opener = getElement('blai-wand-btn-panel');
    opener.focus();
    let closes = 0;
    openPurifierWindow(() => { closes++; closeAllModals(); });
    assert.equal(getElement('blai-purifier-popup').style.display, 'grid');
    assert.equal(document.activeElement.id, 'blai-close-btn');
    assert.equal(fixture.tab().prevented, true);
    assert.equal(fixture.keydown('Escape', { repeat: true }).stopped, true);
    const slider = { hasAttribute: name => name === 'data-blai-local-escape' };
    assert.equal(fixture.keydown('Escape', { target: slider }).stopped, false);
    assert.equal(closes, 0);
    openDiagnosticsWorkspace();
    assert.equal(fixture.escape().stopped, true);
    assert.equal(closes, 0);
    assert.equal(document.activeElement.id, 'blai-close-btn');
    assert.equal(fixture.escape().stopped, true);
    assert.equal(closes, 1);
    assert.equal(document.activeElement, opener);
    assert.equal(fixture.escape().stopped, false);
});

test('modal blocks chat shortcuts without cancelling native editing or swallowing local actions', t => {
    const fixture = installFixture(t);
    openModal('#blai-rule-edit-modal');
    for (const [key, fields] of [
        ['Enter', { ctrlKey: true }], ['Enter', { altKey: true }], ['ArrowLeft'], ['ArrowRight'],
        ['ArrowUp', { ctrlKey: true, shiftKey: true }], ['ArrowDown', { ctrlKey: true, shiftKey: true }],
        ['Escape', { isComposing: true }], ['Enter', { isComposing: true }], ['Escape', { keyCode: 229 }],
    ]) {
        const event = fixture.keydown(key, fields);
        assert.equal(event.stopped, true, key);
        assert.equal(event.prevented, false, key);
    }
    assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
    for (const [key, fields] of [['Enter'], ['s', { ctrlKey: true }], ['s', { metaKey: true }], ['v', { ctrlKey: true }]]) {
        assert.equal(fixture.keydown(key, fields).stopped, false, key);
    }
    getElement('send_textarea').focus();
    assert.equal(fixture.keydown('Enter').stopped, true);
    fixture.elements['dialog[open]'] = new FakeElement('host-dialog');
    try {
        assert.equal(fixture.escape().stopped, false);
        assert.equal(isModalOpen('#blai-rule-edit-modal'), true);
    } finally { delete fixture.elements['dialog[open]']; }
    closeAllModals();
    assert.equal(fixture.keydown('Enter', { ctrlKey: true }).stopped, false);
});

test('a delayed focus task cannot pull focus away from the tour or a newer modal', t => {
    const fixture = installFixture(t);
    const deferred = [];
    window.setTimeout = callback => deferred.push(callback);
    openModal('#blai-rule-edit-modal');
    openModal('#blai-subrule-edit-modal');
    getElement('blai-modal-sub-target').focus();
    deferred.shift()();
    assert.equal(document.activeElement.id, 'blai-modal-sub-target');
    assert.equal(document.getElementById('blai-tour-layer'), null);
    const tour = getElement('blai-tour-layer');
    assert.equal(document.querySelector('#blai-tour-layer'), tour);
    try {
        tour.focus();
        deferred.shift()();
        assert.equal(document.activeElement, tour);
        assert.equal(fixture.tab().prevented, false);
    } finally { delete fixture.elements['blai-tour-layer']; }
});

test('Luker back consumes one layer at a time and restores the host when the main window closes', async t => {
    const fixture = installFixture(t);
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const original = window.__lukerHandleBack = t.mock.fn(() => 'unhandled');
    const close = t.mock.fn(() => closeAllModals());
    openPurifierWindow(close);
    const back = window.__lukerHandleBack;
    openDiagnosticsWorkspace();
    const answer = confirmAction('confirm');
    assert.equal(window.__lukerHandleBack, back);
    assert.equal(back(), 'consumed');
    assert.equal(await answer, false);
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), true);
    assert.equal(back(), 'consumed');
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), false);
    assert.equal(close.mock.callCount(), 0);
    assert.equal(back(), 'consumed');
    assert.equal(close.mock.callCount(), 1);
    assert.equal(original.mock.callCount(), 0);
    assert.equal(window.__lukerHandleBack, original);
});

test('Luker back yields to native dialogs, survives reset and respects a later extension hook', t => {
    const fixture = installFixture(t);
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const original = window.__lukerHandleBack = function (key) { return this[key]; };
    const receiver = { result: 'noop' };
    openDiagnosticsWorkspace();
    const previous = window.__lukerHandleBack;
    assert.notEqual(previous, original);
    fixture.elements['dialog[open]'] = new FakeElement('native-dialog');
    try {
        assert.equal(previous.call(receiver, 'result'), 'noop');
        assert.equal(isModalOpen('#blai-diagnostics-workspace'), true);
    } finally { delete fixture.elements['dialog[open]']; }
    const later = window.__lukerHandleBack = () => previous.call(receiver, 'result');
    resetModalState();
    assert.equal(window.__lukerHandleBack, later);
    openDiagnosticsWorkspace();
    assert.equal(later(), 'noop');
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), true);
    resetModalState();
    assert.equal(window.__lukerHandleBack, later);
});

test('non-Luker hosts and missing native back handlers are left untouched', t => {
    const fixture = installFixture(t);
    t.after(installGlobals({ Luker: undefined }));
    const original = window.__lukerHandleBack = () => 'unhandled';
    openDiagnosticsWorkspace();
    assert.equal(window.__lukerHandleBack, original);
    closeDiagnosticsWorkspace();
    globalThis.Luker = { getContext() {} };
    delete window.__lukerHandleBack;
    openDiagnosticsWorkspace();
    assert.equal('__lukerHandleBack' in window, false);
});

test('Tab reaches the advanced request summary when its fields are collapsed', t => {
    const fixture = installFixture(t);
    const panel = new FakeElement('blai-purifier-popup');
    const first = new FakeElement('theme');
    const lastField = new FakeElement('blai-ai-max-context');
    const summary = new FakeElement('advanced-summary');
    const controls = [first, lastField, summary];
    for (const control of controls) control.style.display = '';
    panel.contains = node => controls.includes(node);
    panel.querySelectorAll = selector => selector.includes('summary') ? controls : [first, lastField];
    openModal(panel);
    lastField.focus();
    fixture.tab();
    assert.equal(document.activeElement, lastField, 'native Tab should advance to the summary without wrapping');
    summary.focus();
    fixture.tab();
    assert.equal(document.activeElement, first);
    fixture.tab(true);
    assert.equal(document.activeElement, summary);
});

test('diagnostics traps Tab and restores the opener after Escape', t => {
    const fixture = installFixture(t);
    const opener = getElement('blai-tools-diagnostics-open');
    opener.focus();
    openDiagnosticsWorkspace();
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), true);
    assert.equal(document.activeElement.id, 'blai-diagnostics-close');
    const last = getElement('blai-diagnostics-clear-deep-clean');
    last.focus();
    fixture.tab();
    assert.equal(document.activeElement.id, 'blai-diagnostics-close');
    fixture.tab(true);
    assert.equal(last, document.activeElement);
    getElement('blai-diagnostics-workspace').focus();
    fixture.tab();
    assert.equal(document.activeElement.id, 'blai-diagnostics-close');
    fixture.tab(true);
    assert.equal(last, document.activeElement);
    fixture.escape();
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), false);
    assert.equal(opener, document.activeElement);
});

test('workspace Escape dismisses only the top dialog and keeps the source focused', t => {
    const fixture = installFixture(t);
    openDiagnosticsWorkspace();
    openModal('#blai-risk-confirm-modal', { focusSelector: '#blai-risk-confirm-cancel' });
    fixture.escape();
    assert.equal(isModalOpen('#blai-risk-confirm-modal'), false);
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), true);
    assert.equal(document.activeElement.id, 'blai-diagnostics-close');
    closeDiagnosticsWorkspace();
});

test('Deep Clean Escape clears initial selection but never stops a frozen run', t => {
    const previous = { ...deepCleanRuntimeState };
    t.after(() => Object.assign(deepCleanRuntimeState, previous));
    const fixture = installFixture(t);
    const openSelection = () => openDeepCleanInitialSelection({
        onRequestClose() { cancelDeepCleanInitialSelection(); closeDeepCleanWorkspace(); },
    });
    deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
    deepCleanRuntimeState.deepCleanSelection = { chatKeys: ['chat'] };
    openSelection();
    assert.equal(document.activeElement.id, 'blai-deep-clean-workspace');
    for (const shiftKey of [false, true]) {
        fixture.tab(shiftKey);
        assert.equal(document.activeElement.id, 'blai-deep-clean-workspace');
    }
    fixture.escape();
    assert.equal(isModalOpen('#blai-deep-clean-workspace'), false);
    assert.equal(deepCleanRuntimeState.deepCleanPhase, null);
    for (const phase of ['frozen', 'scan-result', 'batch-processing', 'review', 'apply', 'stopping']) {
        const selection = { run: { contentItems: [] } };
        deepCleanRuntimeState.deepCleanPhase = phase;
        deepCleanRuntimeState.deepCleanSelection = selection;
        openSelection();
        fixture.escape();
        assert.equal(isModalOpen('#blai-deep-clean-workspace'), false);
        assert.equal(deepCleanRuntimeState.deepCleanPhase, phase);
        assert.equal(deepCleanRuntimeState.deepCleanSelection, selection);
    }
});

test('closing the main window dismisses all registered child dialogs', t => {
    const fixture = installFixture(t);
    openModal('#blai-diff-modal');
    openEditModal(0);
    openSingleRuleModal(0);
    closeAllModals();
    for (const id of ['blai-subrule-edit-modal', 'blai-rule-edit-modal', 'blai-diff-modal']) {
        assert.equal(isModalOpen(`#${id}`), false);
    }
});

test('Escape and Luker back dismiss a preview before leaving the active workspace', t => {
    const fixture = installFixture(t);
    t.after(installGlobals({ Luker: { getContext() {} } }));
    window.__lukerHandleBack = () => 'unhandled';
    openDiagnosticsWorkspace();
    const root = getElement('blai-diagnostics-workspace');
    const button = getElement('blai-diagnostics-log-help-toggle');
    const panel = getElement('blai-diagnostics-log-help');
    const query = root.querySelector.bind(root);
    root.querySelector = selector => selector.includes('blai-inline-help-toggle')
        ? (button.attributes['aria-expanded'] === 'true' ? button : null) : query(selector);
    button.setAttribute('aria-controls', panel.id);
    for (const dismiss of [fixture.escape, window.__lukerHandleBack]) {
        button.setAttribute('aria-expanded', 'true');
        panel.hidden = false;
        dismiss();
        assert.equal(panel.hidden, true);
        assert.equal(button.attributes['aria-expanded'], 'false');
        assert.ok(isModalOpen('#blai-diagnostics-workspace'));
    }
    fixture.escape();
    assert.equal(isModalOpen('#blai-diagnostics-workspace'), false);
});
