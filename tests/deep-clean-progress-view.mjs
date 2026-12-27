import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import {
    renderDeepCleanApplyProgress,
    renderDeepCleanBatchProgress,
    renderDeepCleanLookaheadProgress,
    renderDeepCleanReview,
    renderDeepCleanScanProgress,
    renderDeepCleanScanResult,
} from '../src/deepClean/view.js';
import { installViewFixture } from './helpers/deep-clean-view.mjs';

function installProgressFixture(t) {
    const { register, content } = installViewFixture(t);
    const nodes = {};
    for (const [name, selector, tag] of [
        ['detail', '[data-deep-clean-progress-detail]', 'p'],
        ['stage', '[data-deep-clean-progress-stage]', 'span'],
        ['progress', '[data-deep-clean-progress-value]', 'progress'],
        ['summary', '[data-deep-clean-batch-summary]', 'aside'],
        ['status', '.blai-deep-clean-batch-status', 'p'],
        ['lookahead', '#blai-deep-clean-lookahead', 'aside'],
    ]) {
        nodes[name] = register(selector, tag);
        nodes[name].parent = content;
        const attribute = selector.match(/^\[([^\]]+)\]$/u)?.[1];
        if (attribute) nodes[name].setAttribute(attribute, '');
    }
    nodes.status.parent = nodes.summary;
    nodes.summary.ancestors = [content];
    nodes.status.ancestors = [content, nodes.summary];
    nodes.lookahead.parent = null;
    const syncSummary = () => {
        const key = content.html.match(/data-deep-clean-batch-key="([^"]*)"/u)?.[1] || '';
        nodes.summary.setAttribute('data-deep-clean-batch-key', key);
    };
    return { content, nodes, syncSummary };
}

function progressRun() {
    return {
        input: { processingMode: 'program-ai', programApplyPolicy: 'review' },
        contentItems: [
            { kind: 'character-description', locator: { characterKey: 'char-a' }, originalText: 'first' },
            { kind: 'character-description', locator: { characterKey: 'char&b' }, originalText: 'second' },
        ],
    };
}

test('scan progress patches fixed fields and rebuilds for a new stage', t => {
    const { content, nodes, syncSummary } = installProgressFixture(t);
    const run = progressRun();
    let sourceReads = 0;
    run.contentItems = run.contentItems.map(item => ({
        ...item,
        get originalText() { sourceReads++; return item.originalText; },
    }));
    deepCleanRuntimeState.deepCleanSelection = { run };
    renderDeepCleanScanProgress({ stage: 'analyze', current: 0, total: 2 });
    assert.match(content.html, /aria-label="深度清理扫描进度"/u);
    syncSummary();
    const initialHtml = content.html;
    nodes.detail.text = '';
    renderDeepCleanScanProgress({ stage: 'analyze', current: 1, total: 2 });
    assert.equal(sourceReads, 2);
    assert.equal(content.html, initialHtml);
    assert.equal(nodes.stage.text, '50%');
    assert.equal(nodes.detail.text, '1 / 2');
    assert.equal(nodes.progress.getAttribute('value'), '1');
    assert.equal(nodes.progress.getAttribute('max'), '2');
    renderDeepCleanScanProgress({ stage: 'summarize' });
    assert.notEqual(content.html, initialHtml);
    assert.match(content.html, /汇总结果/u);
});

test('the scan checkpoint clears progress and reflects the frozen apply policy', t => {
    const { content } = installProgressFixture(t);
    for (const direct of [false, true]) {
        const run = progressRun();
        if (direct) run.input = { processingMode: 'program', programApplyPolicy: 'direct' };
        deepCleanRuntimeState.deepCleanSelection = { run };
        renderDeepCleanScanProgress({ stage: 'summarize' });
        assert.ok(content.getAttribute('data-deep-clean-progress-key'));
        renderDeepCleanScanResult({ scannedItemCount: 2, affectedItemCount: 1, programHitCount: 1, affectedByType: { Character: 1 } });
        assert.equal(content.getAttribute('data-deep-clean-progress-key'), null);
        assert.equal($('#blai-deep-clean-title').text(), '扫描结果');
        assert.match(content.html, /角色卡内容<\/dt><dd>1 项<\/dd>/u);
        assert.match(content.html, direct ? /开始处理并保存/u : /开始处理并审核/u);
    }
});

test('the review and next batch share escaped resource labels and the workspace actions', t => {
    const { content, nodes } = installProgressFixture(t);
    const run = progressRun();
    deepCleanRuntimeState.deepCleanSelection = { run };
    const next = { stage: 'prepared', itemIndexes: [1] };
    renderDeepCleanReview({ reviewItemIndexes: [] }, next);
    assert.match(content.html, /aria-label="深度清理审核"/u);
    renderDeepCleanLookaheadProgress(next);
    assert.ok(content.html.includes(nodes.lookahead.html));
    assert.match(nodes.lookahead.html, /角色 · char&amp;b · 描述/u);
    renderDeepCleanLookaheadProgress({ ...next, stage: 'failed', error: 'Deep Clean 下一批读取失败' });
    assert.match(nodes.lookahead.html, /深度清理 · 下一批读取失败/u);
    renderDeepCleanReview({
        processedRun: run, reviewItemIndexes: [1], currentItemIndex: 1,
        reviewItems: [{ itemIndex: 1, blocks: [] }],
    });
    assert.match(content.html, /<h3>角色 · char&amp;b · 描述<\/h3>/u);
    assert.match(content.html, /内容审核[\s\S]*对照编辑[\s\S]*原始内容[\s\S]*改写结果[\s\S]*保存预览/u);
    assert.match(content.html, /默认采用改写结果[\s\S]*划线[\s\S]*直接编辑/u);
    assert.match(content.html, /更多操作[\s\S]*本项保留原文[\s\S]*重新采用改写结果/u);
    assert.match(content.html, /下一个[\s\S]*blai-deep-clean-lookahead[\s\S]*保存本批修改（1 项）/u);
    assert.match(content.html, /id="blai-deep-clean-apply"/u);
    assert.match($('#blai-deep-clean-header-actions').html(), /id="blai-deep-clean-stop"/u);
});

test('long review source remains available without hiding the message position', t => {
    const { content } = installProgressFixture(t);
    const source = '<story>'.repeat(16);
    const run = progressRun();
    run.contentItems[0] = { kind: 'assistant-swipe', locator: { chatId: source, messageIndex: 18, swipeIndex: 1 } };
    renderDeepCleanReview({
        processedRun: run, reviewItemIndexes: [0], currentItemIndex: 0, reviewItems: [{ itemIndex: 0, blocks: [] }],
    });
    assert.match(content.html, /<details class="blai-deep-clean-source"[\s\S]*消息 19 · Swipe 2/u);
    assert.ok(content.html.includes('&lt;story&gt;'.repeat(16)));
    assert.doesNotMatch(content.html, /<story>/u);
});

test('batch details group adjacent messages, preserve order and escape labels', t => {
    const { content } = installProgressFixture(t);
    const run = progressRun();
    run.contentItems = Array.from({ length: 11 }, (_, i) => ({
        kind: 'assistant-swipe',
        locator: { characterKey: 'a', chatId: i === 9 ? 'other' : '<branch>', messageIndex: i, swipeIndex: 0 },
    }));
    deepCleanRuntimeState.deepCleanSelection = { run };
    renderDeepCleanBatchProgress({ stage: 'ai-processing', completed: 1, planned: 4,
        itemIndexes: run.contentItems.map((_, i) => i), itemCount: 11, sourceCharacterCount: 4520 });
    assert.match(content.html, /处理进度[\s\S]*25%[\s\S]*已完成 1 \/ 4 组 AI 请求/u);
    assert.doesNotMatch(content.html, /<branch>|id="blai-deep-clean-stop"/u);
    assert.equal(content.html.match(/&lt;branch&gt;/gu).length, 2);
    assert.match(content.html, /消息 6[\s\S]*展开其余 3 项[\s\S]*消息 7[\s\S]*other[\s\S]*消息 11/u);
    assert.match($('#blai-deep-clean-header-actions').html(), /停止处理/u);
});

test('direct batches distinguish success, partial failure and total failure in the active step and announcement', t => {
    const { content } = installProgressFixture(t);
    const run = progressRun();
    run.input = { processingMode: 'program', programApplyPolicy: 'direct' };
    deepCleanRuntimeState.deepCleanSelection = { run };
    for (const [stage, expected] of [
        ['batch-applied', '批次已应用'],
        ['batch-partial', '批次部分失败'],
        ['batch-failed', '批次应用失败'],
    ]) {
        renderDeepCleanBatchProgress({ stage, itemIndexes: [0], completedBatchCount: 1 });
        const active = content.html.match(/<li\b[^>]*aria-current="step"[^>]*>([\s\S]*?)<\/li>/u)?.[1];
        assert.equal(active?.match(/<strong>([^<]+)<\/strong>/u)?.[1], expected, stage);
        assert.equal($('#blai-deep-clean-live').text().split(' · ')[0], expected, stage);
        if (stage !== 'batch-applied') assert.doesNotMatch(content.html, /批次已应用/u);
        assert.doesNotMatch(content.html, /进入审核/u);
    }
});

function renderInitialBatch(t, progress = {
    stage: 'ai-processing', completed: 0, planned: 2, itemIndexes: [0, 1], itemCount: 2, sourceCharacterCount: 11,
}) {
    const { content, nodes, syncSummary } = installProgressFixture(t);
    const run = progressRun();
    deepCleanRuntimeState.deepCleanSelection = { run };
    renderDeepCleanBatchProgress(progress);
    syncSummary();
    return { run, content, nodes, progress, initialHtml: content.html };
}

test('batch progress reuses AI stage nodes and rejects a different batch', t => {
    const { content, nodes, progress, initialHtml } = renderInitialBatch(t);
    const waiting = { ...progress, completed: 1, rateLimitWaitMs: 3800 };
    renderDeepCleanBatchProgress(waiting);
    assert.match(nodes.detail.text, /AI 请求限流，等待约 4 秒/u);
    assert.equal(nodes.stage.text, '50%');
    renderDeepCleanLookaheadProgress(waiting);
    assert.match(nodes.lookahead.html, /AI 请求限流，等待约 4 秒/u);
    renderDeepCleanBatchProgress({ ...progress, completed: 1 });
    assert.equal(content.html, initialHtml);
    assert.equal(nodes.detail.text, '已完成 1 / 2 组 AI 请求');
    assert.equal(nodes.stage.text, '50%');
    assert.equal(nodes.progress.getAttribute('value'), '1');
    renderDeepCleanBatchProgress({ ...progress, completed: 1, itemIndexes: [0] });
    assert.notEqual(content.html, initialHtml);
    assert.match(content.html, /data-deep-clean-batch-key="\[0\]"/u);
});

test('apply updates real unit counts and unchanged lookahead skips DOM writes', t => {
    const { content, nodes, syncSummary } = installProgressFixture(t);
    deepCleanRuntimeState.deepCleanSelection = {
        run: progressRun(),
        currentReviewSession: { processedRun: { ...progressRun(), reviewBatch: { itemIndexes: [0, 1], sourceCharacterCount: 11 } } },
    };
    renderDeepCleanApplyProgress({ completed: 0, total: 2 });
    syncSummary();
    const initialHtml = content.html;
    renderDeepCleanApplyProgress({ completed: 1, total: 2, resourceType: 'world-book', resourceKey: 'book', status: 'applied' });
    assert.equal(content.html, initialHtml);
    assert.equal(nodes.detail.text, '1 / 2 · 世界书 · book · 已应用');
    assert.equal(nodes.stage.text, '50%');
    const lookaheadProgress = { stage: 'program-processing', itemIndexes: [0, 1], sourceCharacterCount: 11 };
    renderDeepCleanLookaheadProgress(lookaheadProgress);
    assert.equal(nodes.lookahead.htmlWrites, 1);
    renderDeepCleanLookaheadProgress(lookaheadProgress);
    assert.equal(nodes.lookahead.htmlWrites, 1);
    renderDeepCleanLookaheadProgress({ ...lookaheadProgress, stage: 'failed', error: 'partial failure' });
    assert.equal(nodes.lookahead.htmlWrites, 2);
    assert.match(nodes.lookahead.html, /partial failure/u);
});

test('a replacement run cannot patch the previous run progress view', t => {
    const { content, progress, initialHtml } = renderInitialBatch(t);
    deepCleanRuntimeState.deepCleanSelection = { run: progressRun() };
    renderDeepCleanBatchProgress({ ...progress, completed: 1 });
    assert.notEqual(content.html, initialHtml);
    assert.match(content.html, /50%[\s\S]*已完成 1 \/ 2 组 AI 请求/u);
});

test('a mode change rebuilds the pipeline instead of reusing its fields', t => {
    const { run, content, progress, initialHtml } = renderInitialBatch(t, {
        stage: 'program-processing', itemIndexes: [0, 1], itemCount: 2, sourceCharacterCount: 11,
    });
    run.input = { processingMode: 'program', programApplyPolicy: 'direct' };
    renderDeepCleanBatchProgress(progress);
    assert.notEqual(content.html, initialHtml);
    assert.match(content.html, /正在处理并直接应用/u);
});

test('incomplete progress fields fall back to a full projection', t => {
    const { content, nodes, progress, initialHtml } = renderInitialBatch(t, {
        stage: 'ai-processing', completed: 0, planned: 2, itemIndexes: [0], itemCount: 1, sourceCharacterCount: 5,
    });
    nodes.progress.parent = null;
    renderDeepCleanBatchProgress({ ...progress, completed: 1 });
    assert.notEqual(content.html, initialHtml);
    assert.match(content.html, /50%[\s\S]*已完成 1 \/ 2 组 AI 请求/u);
});

test('unchanged lookahead skips both identity projection and DOM writes', t => {
    const { nodes } = installProgressFixture(t);
    const run = progressRun();
    let identityReads = 0;
    run.contentItems = run.contentItems.map(item => ({
        ...item,
        get kind() { identityReads++; return item.kind; },
    }));
    deepCleanRuntimeState.deepCleanSelection = { run };
    const progress = { stage: 'program-processing', itemIndexes: [0, 1], sourceCharacterCount: 11 };
    renderDeepCleanLookaheadProgress(progress);
    const readsAfterRender = identityReads;
    renderDeepCleanLookaheadProgress(progress);
    assert.equal(identityReads, readsAfterRender);
    assert.equal(nodes.lookahead.htmlWrites, 1);
});
