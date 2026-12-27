import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { planDeepCleanAiRequests, renderDeepCleanAiRequest } from '../src/deepClean/aiPlanning.js';
import { scanDeepCleanContentItems } from '../src/deepClean/scan.js';
import { planDeepCleanBatch, processDeepCleanBatch } from '../src/deepClean/batches.js';
import { executeDeepCleanAiRequests, resolveDeepCleanFinalProposedText } from '../src/deepClean/aiProcessing.js';
import {
    getDeepCleanReviewItemIndexes, resolveDeepCleanReviewedText, selectDeepCleanReviewBlock, setDeepCleanReviewCurrentItem,
} from '../src/deepClean/review.js';
import { persistDeepCleanReview } from '../src/deepClean/apply/index.js';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import { freezeDeepCleanInput } from '../src/deepClean/selection.js';
import { getSettings, snapshotAiRewriteTaskSettings } from '../src/aiRewrite/task.js';
import { deferred } from './helpers/async.mjs';
import { builtinPlanningRun, planningRun } from './helpers/deep-clean-planning.mjs';
import { installFakeHost, installTavernHelper } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { clearAiCommunicationRecords, getAiCommunicationExportRecords, renderAiCommunicationMonitor } from '../src/aiRewrite/communicationMonitor.js';
import { diagnosticList } from './helpers/diagnostics.mjs';

function aiConnection(overrides = {}) {
    return { baseUrl: 'https://fixture.invalid', apiKey: 'fixture', model: 'fixture', ...overrides };
}

function recoveryRun(sources, maxRetries = 2) {
    const run = planningRun(sources);
    run.input.aiConnection = aiConnection({ maxRetries });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    return run;
}

test('an empty fallback scan warning leaves AI successes intact and deletion applies only on failure or oversize', async t => {
    installFakeHost({ t });
    let calls = 0;
    t.after(installTavernHelper(async () => {
        calls++;
        return '{"item-0-hit-1":"成功。"}';
    }));
    const large = '丙X。'.padEnd(50_000, 'a');
    const { input, contentItems } = planningRun(['甲X。', '乙X。', large]);
    input.aiConnection = aiConnection({ maxRetries: 0 });
    input.preset.rules = [{ subRules: [{ targets: ['X'], rewriteMode: 'ai', replacements: [] }] }];
    const scanResult = await scanDeepCleanContentItems(input, contentItems);
    assert.equal(scanResult.emptyFallbackHitCount, 3);
    assert.equal(calls, 0);
    const run = { input, contentItems, scanResult };
    const { processedRun } = await processDeepCleanBatch(run, planDeepCleanBatch(run, 0), { shouldStop: () => false });
    assert.equal(calls, 1);
    assert.deepEqual(processedRun.aiFailedItemIndexes, [1]);
    assert.deepEqual(processedRun.aiRequestPlan.oversizedItemIndexes, [2]);
    assert.equal(resolveDeepCleanFinalProposedText(processedRun, 0), '成功。');
    assert.equal(resolveDeepCleanFinalProposedText(processedRun, 1), '乙。');
    assert.equal(resolveDeepCleanFinalProposedText(processedRun, 2), large.replace('X', ''));
});

test('one recovery per failed group, two extra calls across all batches of the same frozen input', async t => {
    installFakeHost({ t });
    const run = recoveryRun(['A'], 5);
    const replies = ['   ', '{', '', '{"item-0-hit-1":"X"}', ' ', ' ', '{"item-0-hit-1":"A"}'];
    const ids = [];
    t.after(installTavernHelper(async config => {
        ids.push(config.generation_id);
        return replies.shift();
    }));
    const first = await executeDeepCleanAiRequests(run);
    assert.equal(first.aiAttemptCount, 2);
    assert.equal(first.aiRecoveryCount, 1);
    assert.deepEqual(first.aiFailedRequestIndexes, [0]);
    assert.deepEqual(first.aiFailureCounts, { whitespace_response: 1, invalid_json: 1 });
    const second = await executeDeepCleanAiRequests({ ...run });
    assert.equal(second.aiAttemptCount, 2);
    assert.equal(second.aiRecoveredRequestCount, 1);
    assert.deepEqual(second.aiFailedItemIndexes, []);
    assert.equal(second.aiProposedResults[0].aiCandidate, 'X');
    const third = await executeDeepCleanAiRequests({ ...run });
    assert.equal(third.aiAttemptCount, 1);
    assert.equal(third.aiRecoveryCount, 0);
    const fresh = await executeDeepCleanAiRequests({ ...run, input: { ...run.input } });
    assert.equal(fresh.aiUnchangedItemCount, 1);
    assert.equal(fresh.aiRecoveredRequestCount, 1);
    assert.equal(new Set(ids).size, 7);
});

test('partial recovery resends only rejected items and leaves both changed and unchanged successes alone', async t => {
    installFakeHost({ t });
    const run = recoveryRun(['A', 'B', 'C']);
    run.programProposedResults[1].rewriteItems[0].matches.push({ projectedStart: 0, projectedEnd: 1, programFallbackText: 'F' });
    const prompts = [], progress = [];
    t.after(installTavernHelper(async config => {
        prompts.push(config.ordered_prompts[0].content);
        return prompts.length === 1 ? '{"item-0-hit-1":"X","item-2-hit-1":"C"}' : '{"item-1-hit-1":"Y"}';
    }));
    const result = await executeDeepCleanAiRequests(run, { onProgress: event => progress.push(event.completed) });
    assert.deepEqual(progress, [0, 1]);
    assert.equal(prompts.length, 2);
    assert.equal(prompts[1], renderDeepCleanAiRequest(run, { requestItems: [run.aiRequestPlan.requests[0].requestItems[1]] }).prompt);
    assert.deepEqual(result.aiFailedRequestIndexes, []);
    assert.deepEqual(result.aiPartialRequestIndexes, []);
    assert.deepEqual(result.aiFailedItemIndexes, []);
    assert.equal(result.aiUnchangedItemCount, 1);
    assert.deepEqual(result.aiProposedResults.map(item => item.aiCandidate), ['X', 'Y']);
    assert.equal(result.programProposedResults, run.programProposedResults);
    assert.equal(result.aiRecoveredRequestCount, 1);
    assert.deepEqual(result.aiFailureCounts, { id_mismatch: 1 });
});

test('failed recovery preserves the first valid item and only falls back the rejected item', async t => {
    installFakeHost({ t });
    const run = recoveryRun(['A', 'B']);
    const replies = ['{"item-1-hit-1":"Y"}', '{'];
    t.after(installTavernHelper(async () => replies.shift()));
    const result = await executeDeepCleanAiRequests(run);
    assert.deepEqual(result.aiPartialRequestIndexes, [0]);
    assert.deepEqual(result.aiFailedRequestIndexes, []);
    assert.deepEqual(result.aiFailedItemIndexes, [0]);
    assert.deepEqual(result.aiProposedResults, [{ itemIndex: 1, aiCandidate: 'Y' }]);
    assert.equal(result.aiRecoveredRequestCount, 0);
    assert.equal(result.recentAiFailures[0].recovery, true);
    assert.equal(getAiCommunicationExportRecords('deep-clean')[0].diagnostics.recovery, true);
});

function installProxyReplies(t, answers) {
    installFakeHost({ t });
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const bodies = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        const reply = answers.shift();
        if (typeof reply === 'number') return new Response(null, { status: reply });
        return Response.json({ choices: [reply] });
    });
    return bodies;
}

const proxyReply = (content, finish_reason = 'stop') => ({ finish_reason, message: { content } });

test('Vertex project mode keeps frozen routing and validates Deep Clean candidate IDs', async t => {
    const bodies = installProxyReplies(t, [proxyReply('{"item-0-hit-1":"X"}')]);
    const run = recoveryRun(['A']);
    Object.assign(run.input.aiConnection, { providerId: 'vertexai', vertexProject: 'fixture-project',
        model: 'gemini-2.5-flash', baseUrl: 'https://aiplatform.googleapis.com' });
    const success = await executeDeepCleanAiRequests(run);
    assert.deepEqual(success.aiProposedResults.map(entry => entry.aiCandidate), ['X']);
    assert.match(bodies[0].base_url, /fixture-project\/locations\/global\/endpoints\/openapi$/u);
    assert.equal(bodies[0].model, 'google/gemini-2.5-flash');
});

test('native Gemini and Anthropic validate Deep Clean IDs and reject filtered or refused candidates', async t => {
    installFakeHost({ t });
    t.after(installGlobals({ Luker: { getContext() {} } }));
    const text = '{"item-0-hit-1":"X"}';
    const replies = [
        { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] },
        { candidates: [{ content: { parts: [{ text }] }, finishReason: 'SAFETY' }] },
        { content: [{ type: 'text', text }], stop_reason: 'end_turn' },
        { content: [{ type: 'text', text }], stop_reason: 'refusal' },
    ];
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
    for (const providerId of ['gemini', 'anthropic']) {
        const run = recoveryRun(['A']);
        Object.assign(run.input.aiConnection, { providerId, baseUrl: providerId === 'gemini'
            ? 'https://generativelanguage.googleapis.com' : 'https://api.anthropic.com/v1' });
        const success = await executeDeepCleanAiRequests(run);
        assert.deepEqual(success.aiProposedResults.map(entry => entry.aiCandidate), ['X']);
        const rejected = await executeDeepCleanAiRequests(run);
        assert.deepEqual(rejected.aiFailedItemIndexes, [0]);
        assert.equal(rejected.aiRecoveryCount, 0);
        assert.equal(rejected.recentAiFailures[0].reason, providerId === 'gemini' ? 'content_filtered' : 'refusal');
    }
    assert.equal(fetch.mock.callCount(), 4);
});

test('truncation recovers with two serial requests, consumes the run budget and never splits an item', async t => {
    const bodies = installProxyReplies(t, [
        proxyReply('{"item-0-hit-1":"ignore"}', 'length'),
        proxyReply('{"item-0-hit-1":"X","item-1-hit-1":"B"}'),
        proxyReply('{"item-2-hit-1":"Z"}'),
        proxyReply('', 'length'),
        proxyReply('', 'length'),
    ]);
    const run = recoveryRun(['A', 'B', 'C']);
    Object.assign(run.input.aiConnection, { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', thinkingMode: 'high' });
    const result = await executeDeepCleanAiRequests(run);
    assert.equal(bodies.length, 3);
    assert.ok(bodies.every(body => body.chat_completion_source === 'deepseek' && body.reasoning_effort === 'high'));
    const items = run.aiRequestPlan.requests[0].requestItems;
    assert.deepEqual(bodies.slice(1).map(body => body.messages[0].content),
        [items.slice(0, 2), items.slice(2)].map(requestItems => renderDeepCleanAiRequest(run, { requestItems }).prompt));
    assert.equal(result.aiRecoveryCount, 2);
    assert.equal(result.aiRecoveredRequestCount, 1);
    assert.equal(result.aiAttemptCount, 3);
    assert.equal(result.aiUnchangedItemCount, 1);
    assert.deepEqual(result.aiFailedRequestIndexes, []);
    assert.deepEqual(result.aiProposedResults.map(entry => entry.aiCandidate), ['X', 'Z']);
    assert.equal((await executeDeepCleanAiRequests({ ...run })).aiAttemptCount, 1);
    assert.equal((await executeDeepCleanAiRequests(recoveryRun(['X']))).aiAttemptCount, 1);
});

test('split failures cannot recurse or discard a valid sibling', async t => {
    const bodies = installProxyReplies(t, [
        proxyReply('', 'length'), proxyReply('', 'length'), proxyReply('{"item-2-hit-1":"C","item-3-hit-1":"D"}'),
    ]);
    const result = await executeDeepCleanAiRequests(recoveryRun(['A', 'B', 'C', 'D']));
    assert.equal(bodies.length, 3);
    assert.deepEqual(result.aiFailedItemIndexes, [0, 1]);
    assert.deepEqual(result.aiPartialRequestIndexes, [0]);
    assert.deepEqual(result.aiFailedRequestIndexes, []);
    assert.equal(result.aiUnchangedItemCount, 2);
    assert.equal(result.aiRecoveredRequestCount, 0);
    assert.deepEqual(result.aiFailureCounts, { output_truncated: 2 });
});

test('a split requires both budget slots, and refusal, filtering or reasoning alone never trigger recovery', async t => {
    const bodies = installProxyReplies(t, [
        proxyReply(' '), proxyReply(' '), proxyReply('', 'length'),
        { message: { refusal: 'private' } }, proxyReply('', 'content_filter'), { message: { reasoning_content: 'private' } },
    ]);
    const run = recoveryRun(['A', 'B']);
    assert.equal((await executeDeepCleanAiRequests(run)).aiRecoveryCount, 1);
    const truncated = await executeDeepCleanAiRequests({ ...run });
    assert.equal(truncated.aiRecoveryCount, 0);
    assert.deepEqual(truncated.aiFailedItemIndexes, [0, 1]);
    for (const reason of ['refusal', 'content_filtered', 'reasoning_only']) {
        const result = await executeDeepCleanAiRequests(recoveryRun(['A', 'B']));
        assert.deepEqual(result.aiFailureCounts, { [reason]: 1 });
        assert.equal(result.aiAttemptCount, 1);
    }
    assert.equal(bodies.length, 6);
});

test('stop or authentication failure during a split prevents sending its second half', async t => {
    const bodies = installProxyReplies(t, [
        proxyReply('', 'length'), proxyReply('{"item-0-hit-1":"X"}'), proxyReply('', 'length'), 401,
    ]);
    const stopped = await executeDeepCleanAiRequests(recoveryRun(['A', 'B']), { shouldStop: () => bodies.length === 2 });
    assert.equal(stopped.stopped, true);
    assert.equal(bodies.length, 2);
    const blocked = await executeDeepCleanAiRequests(recoveryRun(['C', 'D']));
    assert.equal(blocked.aiAttemptCount, 2);
    assert.equal(blocked.aiRecoveryCount, 1);
    assert.deepEqual(blocked.aiFailedItemIndexes, [0, 1]);
    assert.equal(bodies.length, 4);
});

test('a length finish cannot override an explicit refusal or a reasoning-only reply for recovery', async t => {
    const bodies = installProxyReplies(t, [
        { finish_reason: 'length', message: { content: null, refusal: 'private' } },
        { finish_reason: 'length', message: { content: '', reasoning_content: 'private' } },
    ]);
    for (const type of ['refusal', 'reasoning_only']) {
        const result = await executeDeepCleanAiRequests(recoveryRun(['A', 'B']));
        assert.equal(result.aiRecoveryCount, 0);
        assert.equal(result.recentAiFailures[0].contentType, type);
        assert.equal(result.recentAiFailures[0].finishReason, 'length');
    }
    assert.equal(bodies.length, 2);
});

test('a verified reasoning-only truncation explains the exhausted output budget without changing recovery', async t => {
    installFakeHost({ t });
    t.after(installGlobals({ Luker: { getContext() {} } }));
    clearAiCommunicationRecords('deep-clean');
    t.after(() => clearAiCommunicationRecords('deep-clean'));
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'private' } }],
        usage: { completion_tokens: 80, completion_tokens_details: { reasoning_tokens: 80 } },
    }));
    const result = await executeDeepCleanAiRequests(recoveryRun(['A', 'B']));
    assert.deepEqual(result.aiFailureCounts, { output_truncated: 1 });
    assert.equal(result.aiRecoveryCount, 0);
    const [record] = getAiCommunicationExportRecords('deep-clean');
    assert.match(record.error.message, /思考耗尽.*关闭思考/);
    assert.doesNotMatch(JSON.stringify(record), /private/);
});

test('local target errors stay out of recovery even when a sibling is missing an ID, in either order', async t => {
    const bodies = installProxyReplies(t, [
        proxyReply('{"item-0-hit-1":"X"}'), proxyReply('{"item-1-hit-1":"Y"}'),
        proxyReply('{"item-1-hit-1":"Y"}'), proxyReply('{"item-0-hit-1":"X"}'),
    ]);
    for (const broken of [0, 1]) {
        const run = recoveryRun(['A', 'B']);
        const { requestItems } = run.aiRequestPlan.requests[0];
        requestItems[broken].sourceSegments = [];
        const result = await executeDeepCleanAiRequests(run);
        assert.equal(result.aiRecoveryCount, 1);
        assert.deepEqual(result.aiFailedItemIndexes, [broken]);
        assert.deepEqual(result.aiPartialRequestIndexes, [0]);
        assert.equal(bodies.at(-1).messages[0].content, renderDeepCleanAiRequest(run, { requestItems: [requestItems[1 - broken]] }).prompt);
    }
});

test('zero retries and explicit cancellation prevent recovery', async t => {
    installFakeHost({ t });
    let calls = 0;
    t.after(installTavernHelper(async () => { calls++; return '   '; }));
    const disabled = await executeDeepCleanAiRequests(recoveryRun(['A'], 0));
    assert.equal(disabled.aiAttemptCount, 1);
    assert.equal(disabled.aiRecoveryCount, 0);
    const stopped = await executeDeepCleanAiRequests(recoveryRun(['A']), { shouldStop: () => calls === 2 });
    assert.equal(stopped.stopped, true);
    assert.equal(calls, 2);
});

test('Deep Clean records actual proxy calls independently and keeps only safe failed request metrics', async t => {
    installFakeHost({ t });
    t.after(installGlobals({ Luker: { getContext() {} } }));
    clearAiCommunicationRecords('deep-clean');
    t.after(() => clearAiCommunicationRecords('deep-clean'));
    const run = planningRun(['A', 'B']);
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection = aiConnection({ apiKey: 'privateKey', maxRetries: 0, maxItemsPerRequest: 1 });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const prompts = run.aiRequestPlan.requests.map(request => renderDeepCleanAiRequest(run, request).prompt);
    const reply = '{"item-0-hit-1":"X"}';
    const answers = [reply, '    '];
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [{ finish_reason: 'stop', message: { content: answers.shift(), reasoning_content: 'privateReasoning' } }],
        usage: { completion_tokens: 51, completion_tokens_details: { reasoning_tokens: 20 } },
    }));
    const result = await executeDeepCleanAiRequests(run);
    assert.deepEqual(result.aiFailureCounts, { whitespace_response: 1 });
    assert.equal(result.aiAttemptCount, 2);
    const records = getAiCommunicationExportRecords('deep-clean');
    assert.deepEqual(records.map(record => record.prompt), prompts.reverse());
    assert.deepEqual(records.map(record => record.status), ['failed', 'succeeded']);
    assert.equal(records[1].response, reply);
    assert.equal(records[0].diagnostics.reason, 'whitespace_response');
    assert.equal(records[0].diagnostics.finishReason, 'stop');
    assert.equal(records[0].diagnostics.contentLength, 4);
    assert.equal(records[0].diagnostics.completionTokens, 51);
    assert.equal(records[0].diagnostics.reasoningTokenCount, 20);
    assert.deepEqual(result.recentAiFailures, [records[0].diagnostics]);
    assert.doesNotMatch(JSON.stringify([records, result.recentAiFailures]), /private/);
    assert.deepEqual(getAiCommunicationExportRecords(), []);
});

test('ordinary and Deep Clean requests freeze the same API settings while the selected ruleset supplies its own prompt', async t => {
    const calls = installProxyReplies(t, [proxyReply('{"item-0-hit-1":"B"}')]);
    const settings = getSettings();
    settings.activePreset = 'active';
    settings.presets = {
        active: { aiRewrite: { maxTokens: 10000 } },
        other: { aiRewrite: { promptTemplate: 'selected prompt', topK: 17, maxRetries: 4 } },
    };
    const ai = settings.aiRewrite;
    const generation = { maxTokens: 0, temperature: 0, topP: 0.7, topK: 8, frequencyPenalty: 0.2, presencePenalty: 0.1,
        repetitionPenalty: 1.2, timeoutMs: 32000, maxRetries: 0, maxItemsPerRequest: 9, maxContextChars: 6400 };
    Object.assign(ai, aiConnection(generation));
    const ordinary = snapshotAiRewriteTaskSettings(settings, ai).aiSettings;
    const run = planningRun(['A']);
    const freeze = presetName => freezeDeepCleanInput({ ...run.input, presetName, characterKeys: [], chatKeys: [], personaKeys: [], worldBookKeys: [] });
    const active = freeze('active');
    run.input = freeze('other');
    ai.topP = 0.4;
    ai.maxTokens = 200;
    settings.presets.other.aiRewrite.promptTemplate = 'edited';
    for (const snapshot of [ordinary, active.aiConnection, run.input.aiConnection]) {
        for (const [key, value] of Object.entries(generation)) assert.equal(snapshot[key], value, key);
    }
    assert.equal('temperature' in run.input.preset.aiRewrite, false);
    assert.equal(settings.presets.active.aiRewrite.maxTokens, 10000);
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const result = await executeDeepCleanAiRequests(run);
    assert.equal(result.aiRequestSettings.configuredMaxTokens, 0);
    assert.equal(result.aiRequestSettings.requestMaxTokens, 'unset');
    const [body] = calls;
    assert.match(body.messages[0].content, /selected prompt/);
    assert.equal(body.top_p, 0.7);
    assert.equal(body.temperature, 0);
});

test('Deep Clean diagnostics report the API output limit separately from request overrides and exclusions', async t => {
    const preset = { aiRewrite: { maxTokens: 10000 } };
    const aiRewrite = aiConnection({ providerId: 'deepseek', baseUrl: 'https://api.deepseek.com',
        thinkingMode: 'max', maxTokens: 0, apiKey: 'private' });
    installFakeHost({ t, settings: { presets: { fixture: preset }, aiRewrite } });
    t.after(installGlobals({ Luker: { getContext() {} } }));
    clearAiCommunicationRecords('deep-clean');
    t.after(() => clearAiCommunicationRecords('deep-clean'));
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_, options) => {
        calls.push(JSON.parse(options.body));
        return Response.json({ choices: [proxyReply('{"item-0-hit-1":"B"}')] });
    });
    for (const [maxTokens, additional, excluded, expected] of [
        [10000, '', '', 10000], [0, '', '', 'unset'],
        [0, '{"max_tokens":400,"max_completion_tokens":77}', '', 400],
        [10000, '{"max_tokens":400}', 'max_tokens', 'unset'],
    ]) {
        Object.assign(aiRewrite, { maxTokens, additionalParameters: additional, excludedParameters: excluded });
        const run = planningRun(['A']);
        run.input = freezeDeepCleanInput({ ...run.input, presetName: 'fixture', characterKeys: [], chatKeys: [], personaKeys: [], worldBookKeys: [] });
        run.aiRequestPlan = planDeepCleanAiRequests(run);
        const result = await executeDeepCleanAiRequests(run);
        const body = calls.at(-1);
        assert.equal(JSON.parse(body.custom_include_body).max_tokens ?? body.max_tokens ?? 'unset', expected);
        const [record] = getAiCommunicationExportRecords('deep-clean');
        assert.equal(record.status, 'succeeded');
        assert.equal(record.diagnostics.configuredMaxTokens, maxTokens);
        assert.equal(record.diagnostics.requestMaxTokens, expected);
        assert.equal(record.diagnostics.thinkingMode, 'max');
        assert.equal(record.diagnostics.requestMaxCompletionTokens, undefined);
        assert.doesNotMatch(JSON.stringify(result.aiRequestSettings), /private|fixture/);
    }
});

test('Claude adaptive effort is reflected in Deep Clean diagnostics without exposing extra parameters', async t => {
    const bodies = installProxyReplies(t, [proxyReply('x', 'length')]);
    const run = recoveryRun(['A']);
    Object.assign(run.input.aiConnection, { providerId: 'anthropic', model: 'claude-opus-4-7', thinkingMode: 'xhigh',
        baseUrl: 'https://api.anthropic.com/v1', additionalParameters: '{"metadata":{"user_id":"private"}}' });
    const result = await executeDeepCleanAiRequests(run);
    assert.equal(JSON.parse(bodies[0].custom_include_body).output_config.effort, 'xhigh');
    assert.equal(result.recentAiFailures[0].thinkingMode, 'xhigh');
    assert.doesNotMatch(JSON.stringify(result.recentAiFailures), /private/);
});

test('custom thinking and completion limits reflect explicit request fields without leaking extras', async t => {
    const bodies = installProxyReplies(t, [proxyReply('x', 'length'), proxyReply('x', 'length')]);
    for (const [extra, mode] of [['{}', 'default'], ['{"thinking":{"type":"disabled"},"max_completion_tokens":350,"secret":"private"}', 'off']]) {
        const run = recoveryRun(['A']);
        Object.assign(run.input.aiConnection, { providerId: 'custom', thinkingMode: 'off', additionalParameters: extra });
        const result = await executeDeepCleanAiRequests(run);
        const [failure] = result.recentAiFailures;
        assert.equal(failure.thinkingMode, mode);
        assert.equal(failure.requestMaxCompletionTokens, JSON.parse(extra).max_completion_tokens);
        assert.doesNotMatch(JSON.stringify(failure), /private|secret/);
    }
    assert.equal(bodies.length, 2);
});

for (const stop of ['abort', 'after-response']) {
    test('Deep Clean releases pending requests without recording a failure on ' + stop, async t => {
        installFakeHost({ t });
        clearAiCommunicationRecords('deep-clean');
        t.after(() => clearAiCommunicationRecords('deep-clean'));
        const pending = deferred(), sent = deferred();
        t.after(installTavernHelper(async () => { sent.resolve(); return pending.promise; }));
        const output = diagnosticList(), clear = {}, download = {};
        const nodes = {
            'blai-ai-monitor-output': output, 'blai-ai-monitor-deep': { checked: true },
            'blai-ai-monitor-export': download, 'blai-ai-monitor-clear': clear,
        };
        const render = () => renderAiCommunicationMonitor({ getElementById: id => nodes[id] });
        let stopping = false;
        const job = executeDeepCleanAiRequests(recoveryRun(['A']), { shouldStop: () => stopping });
        await sent.promise;
        render();
        assert.match(output.textContent, /等待 AI 回复/u);
        let immediately;
        if (stop === 'abort') {
            deepCleanRuntimeState.deepCleanAiController.abort('deep-clean-stopped');
            render();
            immediately = { message: output.textContent, disabled: clear.disabled };
        } else stopping = true;
        pending.resolve('{"item-0-hit-1":"late"}');
        assert.equal((await job).stopped, true);
        if (immediately) {
            assert.match(immediately.message, /已取消/u);
            assert.equal(immediately.disabled, true);
        }
        render();
        assert.match(output.textContent, /已取消/u);
        assert.doesNotMatch(output.textContent, /等待|请求中|失败|late/u);
        assert.equal(clear.disabled, true);
        assert.equal(download.disabled, true);
        assert.deepEqual(getAiCommunicationExportRecords('deep-clean'), []);
    });
}

test('clearing Deep Clean during a helper request hides the late response and skips unsent requests', async t => {
    installFakeHost({ t });
    const pending = deferred();
    const sent = deferred();
    t.after(installTavernHelper(async () => { sent.resolve(); return pending.promise; }));
    const run = planningRun(['A']);
    run.input.aiConnection = aiConnection();
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const job = executeDeepCleanAiRequests(run);
    await sent.promise;
    clearAiCommunicationRecords('deep-clean');
    pending.resolve('{"item-0-hit-1":"X"}');
    assert.equal((await job).aiProposedResults[0].aiCandidate, 'X');
    run.input.aiConnection.apiKey = '';
    assert.equal((await executeDeepCleanAiRequests(run)).aiAttemptCount, 0);
    assert.deepEqual(getAiCommunicationExportRecords('deep-clean'), []);
});

test('balanced Deep Clean packs 1232 targets in order and bounds the impact of one failed request', async t => {
    installFakeHost({ t });
    const run = builtinPlanningRun([...Array(202).fill(3), ...Array(313).fill(2)]);
    run.input.aiBatchMode = 'balanced';
    run.input.aiConnection = aiConnection({ maxRetries: 0, maxItemsPerRequest: 10 });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const { requests } = run.aiRequestPlan;
    assert.equal(requests.length, 32);
    assert.deepEqual(requests.flatMap(request => request.itemIndexes), run.contentItems.map((_, index) => index));
    let calls = 0;
    t.after(installTavernHelper(async () => {
        const request = requests[calls++];
        if (calls === 1) return '{';
        return JSON.stringify(Object.fromEntries(request.requestItems.flatMap(item => item.rewriteItems.map(({ id }) => [id, 'B']))));
    }));
    const result = await executeDeepCleanAiRequests(run);
    assert.equal(calls, requests.length);
    assert.equal(result.aiRequestMax.itemCount, 20);
    assert.equal(result.aiRequestMax.targetCount, 40);
    assert.deepEqual(result.aiFailedItemIndexes, requests[0].itemIndexes);
    assert.equal(result.aiProposedResults.length, 515 - requests[0].itemIndexes.length);
    assert.deepEqual(result.aiFailureCounts, { invalid_json: 1 });
    assert.equal(run.input.aiConnection.maxItemsPerRequest, 10);
});

test('output grouping honors frozen provider overrides and exclusions without changing the sent limits', async t => {
    installFakeHost({ t });
    const run = planningRun(['A', 'B']);
    run.input.aiConnection = aiConnection({ maxTokens: 100 });
    const groups = (additionalParameters, excludedParameters = '') => {
        Object.assign(run.input.aiConnection, { additionalParameters, excludedParameters });
        run.aiRequestPlan = planDeepCleanAiRequests(run);
        return run.aiRequestPlan.requests.map(request => request.itemIndexes);
    };
    assert.deepEqual(groups('{"max_tokens":25}'), [[0], [1]]);
    assert.deepEqual(groups('{"max_completion_tokens":25}'), [[0], [1]]);
    assert.deepEqual(groups('{"max_completion_tokens":25}', 'max_tokens'), [[0], [1]]);
    assert.deepEqual(groups('{"max_completion_tokens":25}', 'max_completion_tokens'), [[0, 1]]);
    run.input.aiConnection.maxTokens = 25;
    assert.deepEqual(groups('{"max_completion_tokens":100}'), [[0], [1]]);
    assert.deepEqual(groups('{"max_tokens":25}', 'max_tokens'), [[0, 1]]);
    assert.deepEqual(groups('{"max_tokens":100}'), [[0, 1]]);
    const calls = [];
    t.after(installTavernHelper(async config => {
        calls.push(config.custom_api);
        return '{"item-0-hit-1":"X","item-1-hit-1":"Y"}';
    }));
    const result = await executeDeepCleanAiRequests(run);
    assert.deepEqual(result.aiFailedItemIndexes, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].max_tokens, 25);
    assert.equal(calls[0].custom_include_body.max_tokens, 100);
});

test('an indivisible item above the target limit runs alone and its failure stays in that request', async t => {
    installFakeHost({ t });
    const run = planningRun(['A', 'BC', 'D']);
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection = aiConnection({ maxRetries: 0, maxItemsPerRequest: 1 });
    const { rewriteItems } = run.programProposedResults[1];
    rewriteItems[0].matches.push({ projectedStart: 0, projectedEnd: 1, programFallbackText: 'F' });
    rewriteItems.push({ id: 'item-1-hit-2', text: 'C', start: 1, end: 2, matches: [] });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    assert.deepEqual(run.aiRequestPlan.requests.map(request => request.itemIndexes), [[0], [1], [2]]);
    assert.deepEqual(run.aiRequestPlan.oversizedItemIndexes, []);
    const responses = ['{"item-0-hit-1":"X"}', '{"item-1-hit-1":"Y"}', '{"item-2-hit-1":"Z"}'];
    t.after(installTavernHelper(async () => responses.shift()));
    const progress = [];
    const result = await executeDeepCleanAiRequests(run, {
        onProgress: ({ completed, planned }) => progress.push([completed, planned]),
    });
    assert.deepEqual(progress, [[0, 3], [1, 3], [2, 3], [3, 3]]);
    assert.deepEqual(result.aiFailedRequestIndexes, [1]);
    assert.deepEqual(result.aiFailedItemIndexes, [1]);
    assert.deepEqual(result.aiFailureCounts, { id_mismatch: 1 });
    assert.equal(result.aiRequestMax.targetCount, 2);
    assert.equal(result.aiRequestMax.itemCount, 1);
    assert.deepEqual([0, 1, 2].map(index => resolveDeepCleanFinalProposedText({ ...run, ...result }, index)), ['X', 'FC', 'Z']);
});

for (const failure of ['missing connection', 'rejection', 'timeout', 'stop']) {
    test('AI batch fallback and progress on ' + failure, async t => {
        installFakeHost({ t });
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const run = planningRun(['A', 'B', 'C'.repeat(50_000)]);
        if (failure !== 'missing connection') {
            run.input.aiConnection = aiConnection({ timeoutMs: 1000 });
        }
        for (const entry of run.programProposedResults) {
            entry.rewriteItems[0].matches.push({ projectedStart: 0, projectedEnd: 1, programFallbackText: 'F' });
        }
        run.aiRequestPlan = planDeepCleanAiRequests(run);
        let calls = 0;
        const reply = deferred();
        t.after(installTavernHelper(async () => {
            calls++;
            if (failure === 'rejection') throw new Error('fixture failure');
            return reply.promise;
        }));
        const progress = [];
        const pending = executeDeepCleanAiRequests(run, { onProgress: event => progress.push(event.completed) });
        if (failure === 'timeout' || failure === 'stop') {
            await settle();
            if (failure === 'stop') deepCleanRuntimeState.deepCleanAiController.abort('deep-clean-stopped');
            else t.mock.timers.tick(1000);
            reply.resolve('{"item-0-hit-1":"late","item-1-hit-1":"late"}');
        }
        const result = await pending;
        const stopped = failure === 'stop';
        assert.equal(calls, failure === 'missing connection' ? 0 : 1);
        assert.equal(deepCleanRuntimeState.deepCleanAiController, null);
        assert.deepEqual(progress, stopped ? [0] : [0, 1]);
        assert.equal(Boolean(result.stopped), stopped);
        assert.deepEqual(result.aiFailedRequestIndexes, stopped ? [] : [0]);
        const reason = { 'missing connection': 'missing_connection', rejection: 'request_error', timeout: 'timeout' }[failure];
        assert.deepEqual(result.aiFailureCounts, stopped ? {} : { [reason]: 1 });
        assert.deepEqual(result.aiPartialRequestIndexes, []);
        assert.deepEqual(result.aiFailedItemIndexes, stopped ? [] : [0, 1]);
        assert.deepEqual(result.aiProposedResults, []);
        assert.deepEqual(result.programProposedResults.map(entry => entry.itemIndex), stopped ? [0, 1, 2] : [2, 0, 1]);
        assert.deepEqual(result.programProposedResults.map(entry => entry.programCandidate[0]),
            stopped ? ['A', 'B', 'F'] : ['F', 'F', 'F']);
        assert.equal(run.programProposedResults[0].programCandidate, 'A');
    });
}

for (const status of [401, 403]) {
    test('HTTP ' + status + ' stops later AI calls across batches of the same run only', async t => {
        installFakeHost({ t });
        const run = planningRun(['A', 'B']);
        run.input.aiBatchMode = 'preset';
        run.input.aiConnection = aiConnection({ maxItemsPerRequest: 1 });
        run.programProposedResults[1].rewriteItems[0].matches.push({ projectedStart: 0, projectedEnd: 1, programFallbackText: 'F' });
        run.aiRequestPlan = planDeepCleanAiRequests(run);
        let calls = 0;
        t.after(installTavernHelper(async () => {
            calls++;
            throw Object.assign(new Error('private'), { status });
        }));
        const first = await executeDeepCleanAiRequests(run);
        assert.equal(first.aiAttemptCount, 1);
        assert.deepEqual(first.aiFailureCounts, { ['http_' + status]: 1, auth_blocked: 1 });
        assert.deepEqual(first.aiFailedRequestIndexes, [0, 1]);
        assert.deepEqual(first.aiFailedItemIndexes, [0, 1]);
        assert.equal(resolveDeepCleanFinalProposedText({ ...run, ...first }, 1), 'F');
        const next = await executeDeepCleanAiRequests({ ...run });
        assert.equal(next.aiAttemptCount, 0);
        assert.deepEqual(next.aiFailureCounts, { auth_blocked: 2 });
        assert.equal(calls, 1);
        assert.equal((await executeDeepCleanAiRequests({ ...run, input: { ...run.input } })).aiAttemptCount, 1);
        assert.equal(calls, 2);
    });
}

test('helper 429 backoff doubles up to 8 seconds and resets after a different response', async t => {
    installFakeHost({ t });
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const run = planningRun(Array(9).fill('A'));
    run.input.aiBatchMode = 'preset';
    run.input.aiConnection = aiConnection({ maxRetries: 0, maxItemsPerRequest: 1 });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const times = [];
    t.after(installTavernHelper(async () => {
        times.push(Date.now());
        if (times.length === 6) return '{';
        if (times.length === 8) return '{"item-7-hit-1":"B"}';
        if (times.length === 9) return '{"item-8-hit-1":"C"}';
        throw Object.assign(new Error('fixture'), { response: { status: 429 } });
    }));
    const pending = executeDeepCleanAiRequests(run);
    await settle();
    assert.deepEqual(times, [0]);
    // A single full tick would also release an early timer at the expected timestamp.
    for (const delay of [1000, 2000, 4000, 8000, 8000, 1000]) {
        const sent = times.length;
        t.mock.timers.tick(delay - 1);
        await settle();
        assert.equal(times.length, sent, `request after #${sent} started before ${delay} ms`);
        t.mock.timers.tick(1);
        await settle();
        assert.ok(times.length > sent, `request after #${sent} did not start at ${delay} ms`);
    }
    assert.deepEqual(times, [0, 1000, 3000, 7000, 15000, 23000, 23000, 24000, 24000]);
    const result = await pending;
    assert.deepEqual(result.aiFailureCounts, { http_429: 6, invalid_json: 1 });
    assert.deepEqual(result.aiFailedItemIndexes, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(result.aiProposedResults.map(item => item.itemIndex), [7, 8]);
});

test('AI failure diagnostics distinguish transport, provider, response and target errors without retaining text', async t => {
    installFakeHost({ t });
    const run = planningRun(['A', 'B']);
    run.input.aiConnection = aiConnection({ apiKey: 'fixture-secret', maxRetries: 0 });
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const prompt = renderDeepCleanAiRequest(run, run.aiRequestPlan.requests[0]).prompt;
    let reply;
    t.after(installTavernHelper(async () => {
        if (reply instanceof Error) throw reply;
        return reply;
    }));
    for (const [response, reason, partial = false] of [
        [Object.assign(new Error('fixture-secret'), { response: { status: 429 } }), 'http_429'],
        [Object.assign(new Error('fixture-secret'), { status: 999, reason: 'fixture-secret' }), 'request_error'],
        ['[API 错误] fixture-secret', 'provider_error'],
        ['', 'empty_response'],
        ['   ', 'whitespace_response'],
        [{ content: 'fixture-secret' }, 'unsupported_response'],
        ['{"fixture-secret":', 'invalid_json'],
        ['{"fixture-secret":}', 'invalid_json'],
        ['{"item-0-hit-1":"X","item-1-hit-1":"Y","hit-1":"fixture-secret"}', 'id_mismatch'],
        ['{}', 'id_mismatch'],
        ['{"item-0-hit-1":"X","item-1-wrong":"fixture-secret"}', 'id_mismatch', true],
        ['{"item-0-hit-1":"X","item-1-hit-1":{}}', 'invalid_value', true],
    ]) {
        reply = response;
        const result = await executeDeepCleanAiRequests({ ...run, input: { ...run.input } });
        assert.deepEqual(result.aiFailureCounts, { [reason]: 1 });
        const [record] = getAiCommunicationExportRecords('deep-clean');
        assert.equal(record.diagnostics.reason, reason);
        assert.equal(Boolean(record.diagnostics.partial), partial);
        if (reason === 'whitespace_response') assert.equal(record.diagnostics.contentType, 'whitespace');
        if (reason === 'unsupported_response') assert.equal(record.diagnostics.contentType, 'non_string');
        assert.doesNotMatch(JSON.stringify(record), /fixture-secret/);
        assert.deepEqual(result.aiFailedRequestIndexes, partial ? [] : [0]);
        assert.deepEqual(result.aiPartialRequestIndexes, partial ? [0] : []);
        assert.deepEqual(result.aiRequestMax, {
            itemCount: 2, targetCount: 2, promptLength: prompt.length,
            responseLength: typeof response === 'string' ? response.length : 0,
        });
        assert.doesNotMatch(JSON.stringify(result), /fixture-secret/);
    }
    run.input.aiConnection.additionalParameters = '{';
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    assert.deepEqual((await executeDeepCleanAiRequests(run)).aiFailureCounts, { configuration: 1 });
});

test('fallback reads candidates once per batch, keeps unchanged originals out and preserves result order', async () => {
    const count = 100;
    const run = planningRun(Array(count).fill('A'));
    let reads = 0;
    run.programProposedResults.forEach((entry, index) => {
        Object.defineProperty(entry, 'itemIndex', { get() { reads++; return index; } });
        if (index % 2) entry.rewriteItems[0].matches.push({ projectedStart: 0, projectedEnd: 1, programFallbackText: 'X' });
        Object.freeze(entry);
    });
    Object.freeze(run.programProposedResults);
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const result = await executeDeepCleanAiRequests(run);
    assert.deepEqual(result.programProposedResults.map(entry => entry.itemIndex), Array.from({ length: 50 }, (_, i) => i * 2 + 1));
    assert.ok(result.programProposedResults.every(entry => entry.programCandidate === 'X'));
    assert.ok(reads <= count * 2, 'candidate reads: ' + reads);
});

test('review and final text reuse frozen candidates with AI priority, empty edits and no cross-batch state', () => {
    let reads = 0;
    const candidate = (index, fields) => Object.freeze({ get itemIndex() { reads++; return index; }, ...fields });
    const run = {
        contentItems: ['a', 'b', 'c', 'd'].map(originalText => ({ originalText })),
        programProposedResults: Object.freeze([candidate(1, { programCandidate: 'B' }), candidate(0, { programCandidate: 'A' })]),
        aiProposedResults: Object.freeze([candidate(0, { aiCandidate: '' }), candidate(2, { aiCandidate: 'C' })]),
    };
    assert.deepEqual(getDeepCleanReviewItemIndexes(run), [0, 1, 2]);
    assert.deepEqual([0, 1, 2, 3].map(i => resolveDeepCleanFinalProposedText(run, i)), ['', 'B', 'C', 'd']);
    assert.ok(reads <= 8, 'candidate reads: ' + reads);
    const another = { ...run, aiProposedResults: [{ itemIndex: 0, aiCandidate: 'other' }] };
    assert.equal(resolveDeepCleanFinalProposedText(another, 0), 'other');
    another.aiProposedResults.length = 0;
    assert.equal(resolveDeepCleanFinalProposedText(another, 0), 'A');
});

test('review navigation and apply resolve sparse items linearly and keep live block choices', async () => {
    let reads = 0;
    const order = Object.freeze(Array.from({ length: 200 }, (_, i) => 400 - i * 2));
    const session = {
        processedRun: { contentItems: Array.from({ length: 401 }, (_, i) => ({ originalText: String(i) })) },
        reviewItemIndexes: order,
        reviewItems: order.map(index => ({
            get itemIndex() { reads++; return index; },
            blocks: [{ type: 'diff', active: 'new', oldRuns: [{ text: String(index) }], newRuns: [] }],
        })),
    };
    for (const index of order) {
        setDeepCleanReviewCurrentItem(session, index);
        assert.equal(session.currentItemIndex, index);
        assert.equal(resolveDeepCleanReviewedText(session, index), '');
        selectDeepCleanReviewBlock(session, index, 0, 'old');
    }
    setDeepCleanReviewCurrentItem(session, 3);
    assert.equal(session.currentItemIndex, 2);
    const options = { context: {}, fetchImpl: () => assert.fail('unexpected write') };
    assert.deepEqual((await persistDeepCleanReview(session, options)).unitResults, []);
    assert.ok(reads <= order.length * 5, 'review entry reads: ' + reads);
    const other = { ...session, reviewItems: session.reviewItems.slice(1) };
    await assert.rejects(persistDeepCleanReview(other, options), /cannot be resolved: 400/);
});

test('successful AI requests keep the frozen program batch intact for review', async t => {
    installFakeHost({ t });
    t.after(installTavernHelper(async () => '{"item-0-hit-1":"ok"}'));
    const run = planningRun(['A']);
    run.input.aiConnection = aiConnection();
    Object.freeze(run.programProposedResults);
    run.aiRequestPlan = planDeepCleanAiRequests(run);
    const result = await executeDeepCleanAiRequests(run);
    assert.equal(result.programProposedResults, run.programProposedResults);
    assert.equal(resolveDeepCleanFinalProposedText({ ...run, ...result }, 0), 'ok');
});
