import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planDeepCleanAiRequests, renderDeepCleanAiRequest } from '../src/deepClean/aiPlanning.js';
import { assertLateV1FitsOneApplyBatch, planDeepCleanBatch } from '../src/deepClean/batches.js';
import { builtinPresetName } from '../src/presets/builtin.js';
import { builtinPlanningRun, planningRun } from './helpers/deep-clean-planning.mjs';

test('review and direct batches keep scan order, exact limits and unsplit oversized items', () => {
    const run = {
        input: { processingMode: 'program', programApplyPolicy: 'review' },
        contentItems: [10_000, 90_000, 100_001, 1].map(length => ({ originalText: 'x'.repeat(length) })),
        scanResult: { affectedItemIndexes: [1, 0, 2, 3] },
    };
    assert.deepEqual(planDeepCleanBatch(run, 0).itemIndexes, [1]);
    run.input.programApplyPolicy = 'direct';
    const first = planDeepCleanBatch(run, 0);
    assert.deepEqual(first, { itemIndexes: [1, 0], sourceCharacterCount: 100_000 });
    assert.ok(Object.isFrozen(first) && Object.isFrozen(first.itemIndexes));
    assert.deepEqual(planDeepCleanBatch(run, 2).itemIndexes, [2]);
    assert.deepEqual(planDeepCleanBatch(run, 3).itemIndexes, [3]);
    assert.equal(planDeepCleanBatch(run, 4), null);
    run.input.processingMode = 'program-ai';
    assert.deepEqual(planDeepCleanBatch(run, 0).itemIndexes, [1]);
    assert.deepEqual(run.scanResult.affectedItemIndexes, [1, 0, 2, 3]);
});

test('V1 preflight uses the apply boundary for each chat and isolation key', () => {
    const run = {
        input: { processingMode: 'program', programApplyPolicy: 'direct' },
        contentItems: [90_000, 10_000].map(length => ({
            originalText: 'x'.repeat(length), kind: 'shujuku-cell', storageProtocol: 'v1',
            locator: { characterKey: 'fixture', chatId: 'chat', isolationKey: 'a' },
        })),
        scanResult: { affectedItemIndexes: [0, 1] },
    };
    assert.doesNotThrow(() => assertLateV1FitsOneApplyBatch(run));
    run.input.programApplyPolicy = 'review';
    assert.throws(() => assertLateV1FitsOneApplyBatch(run), /exceed one Apply batch/);
    run.contentItems[1].locator.isolationKey = 'b';
    assert.doesNotThrow(() => assertLateV1FitsOneApplyBatch(run));
});

test('source budget keeps exact fits, isolates long items and skips oversized prompts without splitting items', () => {
    const run = planningRun([20_000, 50_000, 20_000, 1, 40_001, 5].map(size => 'x'.repeat(size)));
    const plan = planDeepCleanAiRequests(run);
    assert.deepEqual(plan.requests.map(request => request.itemIndexes), [[0, 2], [3], [4], [5]]);
    assert.deepEqual(plan.oversizedItemIndexes, [1]);
    assert.deepEqual(plan.oversizedRequestItems.map(item => item.itemIndex), [1]);
    for (const request of plan.requests) assert.ok(renderDeepCleanAiRequest(run, request).prompt.length <= 50_000);
});

test('the output example uses the first target of this request and lists all required ids in order', () => {
    const run = planningRun(['A', 'B', 'C']);
    const [request] = planDeepCleanAiRequests(run, [2, 0]).requests;
    const { prompt } = renderDeepCleanAiRequest(run, request);
    assert.ok(prompt.includes('{"item-2-hit-1":"改写结果"}'));
    assert.ok(prompt.includes('本次 id：["item-2-hit-1","item-0-hit-1"]'));
    assert.ok(!prompt.includes('"hit-1"'));
});

test('the complete prompt limit includes repeated template fields, shared rules, escaping and response ids', () => {
    const template = '{{annotatedSource}} {{rewriteRulesJson}} {{annotatedSource}}';
    const run = planningRun(['A', 'B', 'C'], template);
    for (const result of run.programProposedResults) {
        result.rewriteItems[0].matches.push({
            aiPromptTemplate: 'line\n"quoted" 🌱', matchedText: result.programCandidate, relativeStart: 0,
        });
    }
    const pair = planDeepCleanAiRequests(run, [2, 0]).requests[0];
    const prompt = renderDeepCleanAiRequest(run, pair).prompt;
    assert.ok(prompt.includes('<rewrite_matches>'));
    run.input.preset.aiRewrite.promptTemplate += 'x'.repeat(50_000 - prompt.length);
    const exact = planDeepCleanAiRequests(run, [2, 0, 1]);
    assert.deepEqual(exact.requests.map(request => request.itemIndexes), [[2, 0], [1]]);
    assert.equal(renderDeepCleanAiRequest(run, exact.requests[0]).prompt.length, 50_000);
    run.input.preset.aiRewrite.promptTemplate += 'x';
    const over = planDeepCleanAiRequests(run, [2, 0, 1]);
    assert.deepEqual(over.requests.map(request => request.itemIndexes), [[2], [0], [1]]);
});

test('body scope projects the program candidate and skips protected or ineligible items', () => {
    const run = planningRun(['original', 'B', 'C', 'D']);
    run.input.messageAiScope = 'body';
    const candidate = run.programProposedResults[0];
    candidate.programCandidate = 'before<content>A</content>gap<content>Z</content>after';
    const start = candidate.programCandidate.indexOf('Z');
    Object.assign(candidate.rewriteItems[0], { start, end: start + 1, text: 'Z' });
    run.contentItems[1].protectionReason = 'ejs';
    run.contentItems[2].aiEligible = false;
    run.programProposedResults.reverse();
    const plan = planDeepCleanAiRequests(run);
    assert.deepEqual(plan.requests.map(request => request.itemIndexes), [[0]]);
    const [item] = plan.requests[0].requestItems;
    assert.equal(item.requestSource, '<content>A</content>\n<content>Z</content>');
    assert.equal(item.rewriteItems[0].segmentIndex, 1);
    assert.equal(item.rewriteItems[0].relativeStart, 0);
    assert.equal(item.sourceSegments[1].start, start);
});

test('requests count projected rewrite targets, not matches or source items, in the selected order', () => {
    const run = planningRun(['A', 'BC', 'D', 'EF', 'G']);
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection.maxItemsPerRequest = 3;
    for (const index of [1, 3]) {
        const { rewriteItems, programCandidate } = run.programProposedResults[index];
        rewriteItems.push({ id: 'item-' + index + '-hit-2', text: programCandidate[1], start: 1, end: 2, matches: [] });
    }
    run.programProposedResults[2].rewriteItems[0].matches.push({}, {}, {});
    const plan = planDeepCleanAiRequests(run, [3, 2, 1, 4, 0]);
    assert.deepEqual(plan.requests.map(request => request.itemIndexes), [[3, 2], [1, 4], [0]]);
    assert.deepEqual(plan.oversizedItemIndexes, []);
});

test('following AI settings falls back to the default target count without a fixed source count', () => {
    const run = planningRun(Array(41).fill('A'));
    run.input.aiBatchMode = 'preset';
    const plan = planDeepCleanAiRequests(run);
    assert.deepEqual(plan.requests.map(request => request.itemIndexes.length), [20, 20, 1]);
});

test('conservative groups at most five sources or ten targets and isolates a dense source', () => {
    const run = builtinPlanningRun([1, 1, 1, 1, 1, 1, 6, 3, 1, 11, 1, 1]);
    run.input.aiBatchMode = 'conservative';
    run.input.aiConnection.maxItemsPerRequest = 1;
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes);
    assert.deepEqual(groups(), [[0, 1, 2, 3, 4], [5, 6, 7], [8], [9], [10, 11]]);
    run.input.aiConnection.maxTokens = 1;
    assert.deepEqual(groups(), run.contentItems.map((_, index) => [index]));
});

test('balanced grouping limits sparse items, keeps dense items intact and respects smaller output budgets', () => {
    const run = builtinPlanningRun([...Array(21).fill(1), 41, 39, 1, 1]);
    run.input.aiBatchMode = 'balanced';
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes.length);
    assert.deepEqual(groups(), [20, 1, 1, 2, 1]);
    run.input.aiConnection.maxTokens = 25;
    assert.deepEqual(groups(), Array(25).fill(1));
});

test('stable grouping caps items and targets independently, preserves indivisible items and honors budgets', () => {
    const run = builtinPlanningRun([...Array(11).fill(1), 21, 19, 1, 1]);
    run.input.aiBatchMode = 'stable';
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes.length);
    assert.deepEqual(groups(), [10, 1, 1, 2, 1]);
    run.input.aiConnection.maxTokens = 25;
    assert.deepEqual(groups(), Array(15).fill(1));
    const long = planningRun(['x'.repeat(20_001), 'y'.repeat(20_000), 'z'.repeat(50_000)]);
    long.input.aiBatchMode = 'stable';
    const plan = planDeepCleanAiRequests(long);
    assert.deepEqual(plan.requests.map(request => request.itemIndexes), [[0], [1]]);
    assert.deepEqual(plan.oversizedItemIndexes, [2]);
});

test('all providers default to stable grouping, even with old flags or an unknown mode', () => {
    const run = builtinPlanningRun(Array(21).fill(1));
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes.length);
    for (const providerId of ['deepseek', 'custom', 'openai']) {
        for (const preferStableBatch of [true, false, undefined]) {
            run.input.aiConnection = { providerId, preferStableBatch, maxItemsPerRequest: 5 };
            assert.deepEqual(groups(), [10, 10, 1]);
        }
    }
    run.input.aiBatchMode = 'constructor';
    assert.deepEqual(groups(), [10, 10, 1]);
    run.input.aiBatchMode = 'balanced';
    assert.deepEqual(groups(), [20, 1]);
    run.input.aiBatchMode = 'preset';
    assert.deepEqual(groups(), [5, 5, 5, 5, 1]);
});

test('custom and built-in rulesets use the same frozen API target limit regardless of old settings', () => {
    const run = builtinPlanningRun(Array(21).fill(1));
    run.input.aiBatchMode = 'preset';
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes.length);
    run.input.preset.aiRewrite.maxItemsPerRequest = 3;
    run.input.aiConnection.maxItemsPerRequest = 4;
    run.input.presetName = 'copy';
    assert.deepEqual(groups(), [4, 4, 4, 4, 4, 1]);
    run.input.presetName = builtinPresetName;
    assert.deepEqual(groups(), [4, 4, 4, 4, 4, 1]);
    run.input.aiConnection.maxItemsPerRequest = 30;
    assert.deepEqual(groups(), [21]);
});

test('a run can opt in to balanced batching without overwriting the API settings or output budget', () => {
    const run = builtinPlanningRun(Array(21).fill(2));
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes.length);
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection.maxItemsPerRequest = 10;
    assert.deepEqual(groups(), [5, 5, 5, 5, 1]);
    run.input.aiConnection.maxItemsPerRequest = 2;
    run.input.aiBatchMode = 'balanced';
    assert.deepEqual(groups(), [20, 1]);
    run.input.aiConnection.additionalParameters = '{"max_completion_tokens":50}';
    assert.deepEqual(groups(), Array(21).fill(1));
    assert.equal(run.input.aiConnection.maxItemsPerRequest, 2);
});

test('custom batching follows the chosen token field, including explicit removal', () => {
    const run = planningRun(['A', 'B']);
    const ai = run.input.aiConnection;
    Object.assign(ai, { providerId: 'custom', model: 'gateway/gpt-5.2', customProfile: 'auto',
        maxTokens: 25, additionalParameters: '{"max_completion_tokens":100}' });
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes);
    ai.customTokenField = 'max_tokens';
    assert.deepEqual(groups(), [[0], [1]]);
    ai.customTokenField = 'max_completion_tokens';
    assert.deepEqual(groups(), [[0, 1]]);
    ai.additionalParameters = '';
    assert.deepEqual(groups(), [[0], [1]]);
    ai.customTokenField = 'omit';
    assert.deepEqual(groups(), [[0, 1]]);
});

test('OpenAI batching uses the same single completion limit as the request', () => {
    const run = planningRun(['A', 'B']);
    const ai = run.input.aiConnection;
    Object.assign(ai, { providerId: 'openai', model: 'o3-mini', maxTokens: 25, additionalParameters: '{"max_completion_tokens":100}' });
    const groups = () => planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes);
    assert.deepEqual(groups(), [[0, 1]]);
    ai.additionalParameters = '';
    assert.deepEqual(groups(), [[0], [1]]);
    ai.excludedParameters = 'max_completion_tokens';
    assert.deepEqual(groups(), [[0, 1]]);
});

test('output estimates include escaped target values, keys and separators but no locked context', () => {
    const run = planningRun(['"\n' + 'x'.repeat(10_000), '\\', 'Z']);
    run.programProposedResults[0].rewriteItems.push({
        id: 'item-0-hit-2', text: '\n', start: 1, end: 2, matches: [],
    });
    const exact = JSON.stringify({ 'item-0-hit-1': '"', 'item-0-hit-2': '\n', 'item-1-hit-1': '\\' }).length;
    const groups = maxTokens => {
        run.input.aiConnection.maxTokens = maxTokens;
        return planDeepCleanAiRequests(run).requests.map(request => request.itemIndexes);
    };
    assert.deepEqual(groups(exact), [[0, 1], [2]]);
    assert.deepEqual(groups(exact - 1), [[0], [1, 2]]);
    assert.deepEqual(groups(1), [[0], [1], [2]]);
    assert.deepEqual(groups(0), [[0, 1, 2]]);
});

test('many short items form maximal ordered prompts without rescanning every rejected suffix', () => {
    const count = 400;
    const run = planningRun(Array(count).fill('A'));
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection.maxItemsPerRequest = count;
    let ruleReads = 0;
    let candidateReads = 0;
    run.programProposedResults.forEach((candidate, index) => {
        Object.defineProperty(candidate, 'itemIndex', { get() { candidateReads++; return index; } });
        candidate.rewriteItems[0].matches.push({ get aiPromptTemplate() { ruleReads++; return 'shared'; } });
    });
    const { requests } = planDeepCleanAiRequests(run);
    assert.ok(ruleReads < count * 20, 'rule reads: ' + ruleReads);
    assert.ok(candidateReads <= count * 2, 'candidate index reads: ' + candidateReads);
    assert.deepEqual(requests.flatMap(request => request.itemIndexes), Array.from({ length: count }, (_, i) => i));
    assert.ok(requests.length > 1);
    for (const [index, request] of requests.entries()) {
        assert.ok(renderDeepCleanAiRequest(run, request).prompt.length <= 50_000);
        const next = requests[index + 1];
        if (!next) continue;
        const extended = { requestItems: [...request.requestItems, next.requestItems[0]] };
        assert.ok(renderDeepCleanAiRequest(run, extended).prompt.length > 50_000);
    }
});
