import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { installGlobals } from './helpers/globals.mjs';
import { getTextDiffOperations } from '../src/diff/compare.js';
import { resolveDeepCleanReviewedText } from '../src/deepClean/review.js';
import { renderDeepCleanReview } from '../src/deepClean/reviewView.js';
import { deferred } from './helpers/async.mjs';
import { getAppContext, initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import { bindDeepCleanEvents } from '../src/deepClean/events.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';

test('stopping a review save shows the pending state, previous receipts and escaped failures once', async t => {
    const fixture = installViewFixture(t);
    const { content } = fixture;
    bindDeepCleanEvents();
    const stop = fixture.register('#blai-deep-clean-stop', 'button');
    const apply = fixture.register('#blai-deep-clean-apply', 'button');
    initAppContext({ getSillyTavernContext: () => ({}), setWorldInfoCache() {} });
    const run = {
        input: { processingMode: 'program', programApplyPolicy: 'review', characterKeys: [], chats: [] },
        scanResult: { affectedItemIndexes: [0, 1, 2], affectedItemCount: 3, scannedItemCount: 3 },
        contentItems: [{
            kind: 'external-world-book-entry', originalText: 'old',
            locator: { worldBookKey: '<book>', entryKey: 'a' },
        }],
    };
    deepCleanRuntimeState.deepCleanPhase = 'review';
    deepCleanRuntimeState.deepCleanSelection = {
        run, aiBatchSummaries: [],
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [1] }] }],
        currentReviewSession: {
            processedRun: run, reviewItemIndexes: [0], viewedItemIndexes: new Set([0]),
            reviewItems: [{ itemIndex: 0, blocks: [{ type: 'equal', runs: [{ text: 'new' }] }] }],
        },
    };
    let pendingText;
    let pendingWrites;
    t.mock.method(globalThis, 'fetch', async path => {
        if (path === '/api/worldinfo/get') return { ok: true, json: async () => ({ entries: { a: { content: 'old' } } }) };
        fixture.handlers.get('click:#blai-deep-clean-stop').call(stop);
        pendingText = stop.text;
        pendingWrites = content.htmlWrites;
        return { ok: false, status: 409 };
    });
    await fixture.handlers.get('click:#blai-deep-clean-apply').call(apply);
    assert.match(pendingText, /正在停止/);
    assert.equal(content.htmlWrites, pendingWrites + 1);
    assert.match(content.html, /已停止/);
    assert.match(content.html, /已保存<\/dt>\s*<dd>1 项/);
    assert.match(content.html, /需复核<\/dt>\s*<dd>1 项/);
    assert.match(content.html, /&lt;book&gt;.*409/);
    assert.doesNotMatch(content.html, /<book>|所有批次均已处理|保持原文|NaN/);
});

function installReviewFixture(t, WorkerOverride, confirmReview = () => assert.fail('unexpected confirmation')) {
    const { content, handlers, register } = installViewFixture(t);
    getAppContext().extension_settings[extensionName].logLevel = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const workers = [];
    class Worker {
        constructor() { workers.push(this); }
        postMessage({ pairs: [{ oldText, newText }] }) {
            const reply = this.onmessage;
            this.finish = () => reply({ data: { result: [getTextDiffOperations(oldText, newText)] } });
        }
        terminate() { this.terminated = true; }
    }
    t.after(installGlobals({ Worker: WorkerOverride ?? Worker, HTMLElement: class {} }));
    bindDeepCleanEvents({ confirmReview });
    const blocks = [
        { type: 'equal', runs: [{ source: 'original', text: 'old' }] },
        { type: 'diff', active: 'new', oldRuns: [{ text: 'A' }], newRuns: [{ text: 'B' }] },
    ];
    const session = {
        processedRun: {
            contentItems: [{ originalText: 'oldA' }, { originalText: 'next' }],
            programProposedResults: [{ itemIndex: 0, programCandidate: 'oldB' }],
        },
        currentItemIndex: 0, reviewItemIndexes: [0, 1], viewMode: 'review',
        reviewItems: [{ itemIndex: 0, blocks }, { itemIndex: 1, blocks: [{ type: 'equal', runs: [{ text: 'next' }] }] }],
    };
    deepCleanRuntimeState.deepCleanPhase = 'review';
    deepCleanRuntimeState.deepCleanSelection = {
        run: {
            input: { processingMode: 'program', characterKeys: [], chats: [] },
            scanResult: { affectedItemIndexes: [0, 1, 2], affectedItemCount: 3, scannedItemCount: 3 },
        },
        aiBatchSummaries: [],
        applyResults: [{ unitResults: [{ status: 'applied', itemIndexes: [2] }] }],
        currentReviewSession: session,
    };
    const equal = register('review-equal');
    const branch = register('review-branch');
    for (const block of [equal, branch]) {
        block.parent = content;
        block.setAttribute('contenteditable', 'plaintext-only');
    }
    equal.setAttribute('data-deep-clean-review-equal-block-index', '0');
    branch.setAttribute('data-deep-clean-review-block-index', '1');
    const edit = (text, block = equal) => {
        block.innerText = text;
        const selector = block === equal ? '[data-deep-clean-review-equal-block-index]' : '[data-deep-clean-review-block-branch].is-active';
        handlers.get('input:' + selector).call(block);
    };
    const click = (selector, button = register(selector, 'button')) => handlers.get('click:' + selector).call(button);
    return { workers, content, click, register, session, blocks, equal, branch, edit };
}

test('only displayed items count once per batch, only comparison is editable', async t => {
    const { content, click, register, session, blocks } = installReviewFixture(t);
    register('#blai-deep-clean-help', 'button');
    const view = register('view', 'button');
    const switchTo = mode => {
        view.setAttribute('data-deep-clean-review-view', mode);
        return click('[data-deep-clean-review-view]', view);
    };
    renderDeepCleanReview(session);
    assert.match(content.html, /本批共 2 项[\s\S]*已查看 1 项[\s\S]*未查看 1 项/u);
    assert.match(content.html, /保存本批修改（2 项）/u);
    assert.match(content.html, /划线[\s\S]*手动修改[\s\S]*全文差异审核/u);
    assert.match(content.html, /blai-deep-clean-review-help-toggle[\s\S]*aria-controls="blai-deep-clean-review-help"/u);
    assert.equal($('#blai-deep-clean-help').prop('hidden'), true);
    assert.match(content.html, /id="blai-deep-clean-review-help" hidden>[\s\S]*切换视图[\s\S]*不会保存/u);
    blocks[1].newRuns = [{ source: 'manual', text: '手改' }];
    for (const [mode, text, hint] of [
        ['original', 'oldA', '清理前'],
        ['cleaned', 'oldB', '不含手动修改'],
        ['final', 'old手改', '准备保存'],
    ]) {
        await switchTo(mode);
        assert.match(content.html, new RegExp('role="document"[^>]*>' + text + '</div>', 'u'));
        assert.ok(content.html.includes(hint));
        assert.doesNotMatch(content.html, /contenteditable|data-deep-clean-review-reset|blai-deep-clean-review-legend/u);
        assert.match(content.html, /已查看 1 项/u);
    }
    await switchTo('review');
    assert.match(content.html, /contenteditable="plaintext-only"[\s\S]*手改/u);
    const nav = register('nav', 'button');
    for (const direction of ['next', 'previous']) {
        nav.setAttribute('data-deep-clean-review-nav', direction);
        await click('[data-deep-clean-review-nav]', nav);
        assert.match(content.html, /已查看 2 项[\s\S]*未查看 0 项/u);
    }
    renderDeepCleanReview({ ...session, viewedItemIndexes: new Set() });
    assert.match(content.html, /已查看 1 项[\s\S]*未查看 1 项/u);
});

test('hidden reviews stay unviewed, and mobile tools show pending deletion and insertion choices', async t => {
    const { content, session, blocks, click, register } = installReviewFixture(t);
    blocks[1].newRuns = [];
    blocks.push({ type: 'diff', active: 'new', oldRuns: [], newRuns: [{ text: '新增' }] });
    $('#blai-deep-clean-workspace').attr('aria-hidden', 'true');
    renderDeepCleanReview(session);
    assert.match(content.html, /已查看 0 项/u);
    $('#blai-deep-clean-workspace').attr('aria-hidden', 'false');
    renderDeepCleanReview(session);
    assert.match(content.html, /将删除[\s\S]*放弃新增[\s\S]*已查看 1 项/u);
    const more = register('#blai-deep-clean-review-more', 'button');
    more.setAttribute('aria-expanded', 'false');
    const writes = content.htmlWrites;
    for (const state of ['true', 'false']) {
        click('#blai-deep-clean-review-more', more);
        assert.equal(more.getAttribute('aria-expanded'), state);
    }
    assert.equal(content.htmlWrites, writes);
    const reset = register('reset', 'button');
    reset.setAttribute('data-deep-clean-review-reset', 'original');
    await click('[data-deep-clean-review-reset]', reset);
    assert.match(content.html, /删除此处[\s\S]*不保留新增/u);
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'oldA');
});

test('item shortcuts flush edits, protect manual deletions and restore both branches without touching other items', async t => {
    const prompts = [];
    const { workers, click, register, session, edit, branch, blocks } = installReviewFixture(t, undefined, message => {
        prompts.push(message);
        return prompts.length > 1;
    });
    session.reviewItems[1].blocks[0].runs = [{ text: 'kept' }];
    const button = register('reset', 'button');
    const reset = target => {
        button.setAttribute('data-deep-clean-review-reset', target);
        return click('[data-deep-clean-review-reset]', button);
    };
    edit('改');
    edit('', branch);
    const cancelled = reset('original');
    await settle();
    assert.equal(workers.length, 2);
    workers.forEach(worker => worker.finish());
    await cancelled;
    assert.match(prompts[0], /本项.*手动修改/u);
    assert.equal(resolveDeepCleanReviewedText(session, 0), '改');
    blocks[1].active = 'old';
    await reset('original');
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'oldA');
    await reset('cleaned');
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'oldB');
    assert.equal(resolveDeepCleanReviewedText(session, 1), 'kept');
    assert.equal(workers.length, 2);
    assert.equal(prompts.length, 2);
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'review');
});

test('declining unviewed items leaves edits and the batch intact without duplicate prompts', async t => {
    const confirmation = deferred();
    const prompts = [];
    const { content, click, session, register, equal } = installReviewFixture(t, undefined, (message, labels) => {
        prompts.push({ message, labels });
        return confirmation.promise;
    });
    renderDeepCleanReview(session);
    const button = register('#blai-deep-clean-apply', 'button');
    const pending = click('#blai-deep-clean-apply', button);
    await click('#blai-deep-clean-apply', button);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0].message, /1 项尚未查看[\s\S]*净化结果[\s\S]*本批/u);
    assert.deepEqual(prompts[0].labels, { cancelLabel: '继续审核', confirmLabel: '确认保存' });
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'review');
    confirmation.resolve(false);
    await pending;
    assert.equal(deepCleanRuntimeState.deepCleanSelection.currentReviewSession, session);
    assert.equal(equal.getAttribute('contenteditable'), 'plaintext-only');
    assert.ok(!button.properties.disabled);
    assert.match(content.html, /未查看 1 项/u);
});

test('confirmation cannot save a superseding session or reset a different item', async t => {
    const pending = deferred();
    const { click, session, register, workers, edit } = installReviewFixture(t, undefined, () => pending.promise);
    renderDeepCleanReview(session);
    const save = click('#blai-deep-clean-apply');
    deepCleanRuntimeState.deepCleanSelection.currentReviewSession = { ...session };
    pending.resolve(true);
    await save;
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'review');
    deepCleanRuntimeState.deepCleanSelection.currentReviewSession = session;
    const answer = deferred();
    bindDeepCleanEvents({ confirmReview: () => answer.promise });
    edit('保留');
    const button = register('reset', 'button');
    button.setAttribute('data-deep-clean-review-reset', 'original');
    const reset = click('[data-deep-clean-review-reset]', button);
    await settle();
    workers[0].finish();
    await settle();
    session.currentItemIndex = 1;
    answer.resolve(true);
    await reset;
    assert.equal(resolveDeepCleanReviewedText(session, 0), '保留B');
    assert.equal(resolveDeepCleanReviewedText(session, 1), 'next');
});

test('confirming unviewed items applies the current batch once through the existing lifecycle', async t => {
    let confirmations = 0;
    const { click, session, register } = installReviewFixture(t, undefined, () => { confirmations++; return true; });
    initAppContext({ getSillyTavernContext: () => ({}), setWorldInfoCache() {} });
    session.processedRun.contentItems[1] = {
        kind: 'external-world-book-entry', originalText: 'next',
        locator: { worldBookKey: 'book', entryKey: 'a' },
    };
    session.reviewItems[1].blocks = [
        { type: 'diff', active: 'new', oldRuns: [{ text: 'next' }], newRuns: [{ text: 'clean' }] },
    ];
    const writes = [];
    t.mock.method(globalThis, 'fetch', async (path, options) => {
        if (path === '/api/worldinfo/get') return { ok: true, json: async () => ({ entries: { a: { content: 'next' } } }) };
        writes.push([path, JSON.parse(options.body)]);
        return { ok: true, json: async () => ({ ok: true }) };
    });
    renderDeepCleanReview(session);
    const reset = register('reset', 'button');
    reset.setAttribute('data-deep-clean-review-reset', 'original');
    await click('[data-deep-clean-review-reset]', reset);
    assert.equal(writes.length, 0);
    await click('#blai-deep-clean-apply');
    assert.equal(confirmations, 1);
    assert.deepEqual(writes, [['/api/worldinfo/edit', { name: 'book', data: { entries: { a: { content: 'clean' } } } }]]);
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'complete');
});

test('rapid edits compare only the latest text after a pause and keep manual runs', async t => {
    const { workers, edit, blocks } = installReviewFixture(t);
    for (let i = 1; i <= 24; i++) {
        t.mock.timers.tick(40);
        edit('old' + i);
        await settle();
    }
    t.mock.timers.tick(119);
    await settle();
    assert.equal(workers.length, 0);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(workers.length, 1);
    workers[0].finish();
    await settle();
    assert.deepEqual(blocks[0].runs, [{ source: 'original', text: 'old' }, { source: 'manual', text: '24' }]);
});

test('branch and view switches flush pending edits and wait for the latest comparison', async t => {
    const { workers, edit, branch, blocks, content, click, register, session } = installReviewFixture(t);
    edit('edited', branch);
    branch.setAttribute('data-deep-clean-review-block-branch', 'old');
    branch.classList = { contains: () => false };
    click('[data-deep-clean-review-block-branch]', branch);
    await settle();
    assert.equal(blocks[1].active, 'new');
    workers[0].finish();
    await settle();
    assert.equal(blocks[1].active, 'old');
    assert.match(content.html, /edited/);

    edit('old!', branch);
    edit('first');
    const view = register('view', 'button');
    view.setAttribute('data-deep-clean-review-view', 'final');
    const switching = click('[data-deep-clean-review-view]', view);
    await settle();
    assert.equal(workers.length, 3);
    edit('latest');
    assert.equal(workers[2].terminated, true);
    workers[1].finish();
    workers[2].finish();
    await settle();
    assert.equal(session.viewMode, 'review');
    workers[3].finish();
    await switching;
    assert.match(content.html, /latestold!/);
});

test('navigation waits for the pending comparison without a timer delay', async t => {
    const { workers, edit, click, session } = installReviewFixture(t);
    edit('before-nav');
    const navigation = click('[data-deep-clean-review-nav]');
    await settle();
    assert.equal(session.currentItemIndex, 0);
    workers[0].finish();
    await navigation;
    assert.equal(session.currentItemIndex, 1);
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'before-navB');
});

test('apply locks both plaintext editors while flushing the edit that restores the original', async t => {
    const { workers, edit, click, equal, branch, session } = installReviewFixture(t);
    session.viewedItemIndexes = new Set(session.reviewItemIndexes);
    edit('A', branch);
    const apply = click('#blai-deep-clean-apply');
    for (const block of [equal, branch]) assert.equal(block.getAttribute('contenteditable'), 'false');
    await settle();
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'apply');
    workers[0].finish();
    await apply;
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'oldA');
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'complete');
});

test('stop cancels both a queued edit and a running comparison without a late update', async t => {
    const { workers, edit, click, branch, session } = installReviewFixture(t);
    edit('late');
    t.mock.timers.tick(120);
    await settle();
    edit('queued', branch);
    click('#blai-deep-clean-stop');
    assert.equal(workers[0].terminated, true);
    workers[0].finish();
    t.mock.timers.tick(500);
    await settle();
    assert.equal(workers.length, 1);
    assert.equal(resolveDeepCleanReviewedText(session, 0), 'oldB');
    assert.equal(deepCleanRuntimeState.deepCleanPhase, 'stopped');
});

for (const trigger of ['navigation', 'idle', 'apply']) {
    test(`a failed review edit on ${trigger} shows previous receipts once`, async t => {
        const { content, click, edit, session } = installReviewFixture(t, class { constructor() { throw new Error('comparison failed'); } });
        session.viewedItemIndexes = new Set(session.reviewItemIndexes);
        edit('edited');
        if (trigger === 'navigation') await click('[data-deep-clean-review-nav]');
        else if (trigger === 'apply') await click('#blai-deep-clean-apply');
        else t.mock.timers.tick(120);
        await settle();
        assert.match(content.html, /comparison failed/);
        assert.match(content.html, /已保存<\/dt>\s*<dd>1 项/);
        assert.match(content.html, /未确认<\/dt>\s*<dd>2 项/);
        assert.equal(content.htmlWrites, 1);
        assert.equal(deepCleanRuntimeState.deepCleanSelection, null);
    });
}
