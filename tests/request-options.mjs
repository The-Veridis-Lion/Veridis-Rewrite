import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { normalizeApiProfile } from '../src/aiRewrite/apiProfiles.js';
import { parseAiRequestOptions } from '../src/aiRewrite/requestOptions.js';
import { buildAiRewriteGenerateRawConfig, callTavernHelperGenerateRaw } from '../src/aiRewrite/generation.js';
import { buildAiRewriteProxyBody } from '../src/aiRewrite/isolatedRequest.js';
import { getAiConfigIssue, snapshotAiRewriteTaskSettings } from '../src/aiRewrite/task.js';
import { initAppContext } from '../src/host/appContext.js';
import { executeDeepCleanAiRequests } from '../src/deepClean/aiProcessing.js';

const connection = { enabled: true, baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-key', model: 'fixture-model' };
test('blank request options preserve the existing helper request', () => {
    assert.deepEqual(parseAiRequestOptions(), { additional: {}, excluded: [] });
    const config = buildAiRewriteGenerateRawConfig('Prompt', connection);
    assert.deepEqual(config.custom_api.custom_include_body, { response_format: { type: 'json_object' } });
    assert.equal(Object.hasOwn(config.custom_api, 'custom_exclude_body'), false);
    assert.equal(Object.hasOwn(buildAiRewriteProxyBody(config), 'custom_exclude_body'), false);
});
test('additional provider objects, false and zero survive, exclusion wins and deduplicates', () => {
    const settings = { ...connection, temperature: 0.4, repetitionPenalty: 1.2,
        additionalParameters: '{"reasoning_effort":"none","thinking":{"enabled":false,"budget_tokens":0},"temperature":0,"repetition_penalty":1.1,"frequency_penalty":0.8}',
        excludedParameters: 'frequency_penalty, presence_penalty\nfrequency_penalty，top_k repetition_penalty' };
    const config = buildAiRewriteGenerateRawConfig('Prompt', settings, 'test');
    assert.deepEqual(config.custom_api.custom_exclude_body, ['frequency_penalty', 'presence_penalty', 'top_k', 'repetition_penalty']);
    assert.deepEqual(config.custom_api.custom_include_body, { response_format: { type: 'json_object' },
        reasoning_effort: 'none', thinking: { enabled: false, budget_tokens: 0 }, temperature: 0 });
    const proxy = buildAiRewriteProxyBody(config);
    assert.deepEqual(JSON.parse(proxy.custom_exclude_body), config.custom_api.custom_exclude_body);
    assert.deepEqual(JSON.parse(proxy.custom_include_body), config.custom_api.custom_include_body);
    assert.equal(Object.hasOwn(proxy, 'frequency_penalty'), false);
    assert.equal(Object.hasOwn(proxy, 'presence_penalty'), false);
    assert.equal(proxy.stream, false);
    assert.deepEqual(proxy.messages, [{ role: 'user', content: 'Prompt' }]);
});
for (const raw of ['{', '{"x":1,}', '[]', 'null', '"text"', '1', '{"stream":true}', '{"nested":{"__proto__":{"polluted":true}}}']) {
    test('invalid request options stop before transport: ' + raw, () => {
        const settings = { ...connection, additionalParameters: raw };
        assert.throws(() => buildAiRewriteGenerateRawConfig('Prompt', settings));
        assert.equal(getAiConfigIssue(settings).code, 'invalid-request-options');
        assert.equal({}.polluted, undefined);
    });
}
test('valid stream false and overridden response format are supported', () => {
    const api = buildAiRewriteGenerateRawConfig('P', { ...connection, additionalParameters: '{"stream":false,"response_format":{"type":"text"}}' }).custom_api;
    assert.deepEqual(api.custom_include_body.response_format, { type: 'text' });
});
test('explicit exclusion removes an otherwise unsupported additional stream override', () => {
    assert.deepEqual(parseAiRequestOptions({ additionalParameters: '{"stream":true}', excludedParameters: 'stream' }),
        { additional: {}, excluded: ['stream'] });
});
test('manual and automatic task snapshots freeze connection options without changing rules', () => {
    const ai = { ...connection, excludedParameters: 'top_k', additionalParameters: '{"reasoning_effort":"none"}' };
    const frozen = snapshotAiRewriteTaskSettings({ rules: [] }, ai);
    ai.additionalParameters = '{}'; ai.excludedParameters = '';
    assert.equal(frozen.aiSettings.excludedParameters, 'top_k');
    assert.equal(frozen.aiSettings.additionalParameters, '{"reasoning_effort":"none"}');
});
test('API preset migration preserves both fields and gives old presets blank defaults', () => {
    const fixture = { additionalParameters: '{"reasoning_effort":"none"}', excludedParameters: 'top_k', streamingEnabled: true };
    const result = normalizeApiProfile(fixture);
    const old = normalizeApiProfile({});
    assert.equal(result.additionalParameters, fixture.additionalParameters);
    assert.equal(result.excludedParameters, 'top_k');
    assert.equal(old.additionalParameters, ''); assert.equal(old.excludedParameters, '');
    assert.equal(result.streamingEnabled, true); assert.equal(old.streamingEnabled, false);
});
test('helper transport receives native include/exclude fields', async () => {
    let received;
    const previous = globalThis.TavernHelper;
    globalThis.TavernHelper = { generateRaw: async config => { received = config; return '{}'; } };
    try {
        const config = buildAiRewriteGenerateRawConfig('P', { ...connection, excludedParameters: 'top_k', additionalParameters: '{"reasoning_effort":"none"}' });
        await callTavernHelperGenerateRaw(config, undefined, 'tavern-helper-custom-api');
        assert.deepEqual(received.custom_api.custom_exclude_body, ['top_k']);
        assert.equal(received.custom_api.custom_include_body.reasoning_effort, 'none');
    } finally { globalThis.TavernHelper = previous; }
});
test('proxy mirrors effective JSON mode without imposing a schema or restoring excluded fields', () => {
    for (const options of [{}, { excludedParameters: 'response_format' },
        { additionalParameters: '{"response_format":{"type":"text"}}' }]) {
        const config = buildAiRewriteGenerateRawConfig('prompt', { ...connection, ...options });
        const body = buildAiRewriteProxyBody(config);
        const nested = JSON.parse(body.custom_include_body).response_format;
        assert.deepEqual(body.response_format, nested?.type === 'json_object' ? nested : undefined);
        assert.equal(body.json_schema, undefined);
    }
});

test('helper JSON marker is scoped to this request and removed on completion or abort', async () => {
    const eventSource = new EventEmitter();
    const event = 'ready';
    const previous = globalThis.TavernHelper;
    initAppContext({ eventSource, event_types: { CHAT_COMPLETION_SETTINGS_READY: event } });
    const pending = [];
    globalThis.TavernHelper = { generateRaw: () => new Promise(resolve => pending.push(resolve)) };
    const start = (prompt, signal) => callTavernHelperGenerateRaw(
        buildAiRewriteGenerateRawConfig(prompt, connection), signal, 'tavern-helper-custom-api');
    const emit = (content, extra = {}) => {
        const body = { chat_completion_source: 'custom', model: connection.model,
            messages: [{ role: 'user', content }], custom_include_body: 'response_format:\n  type: json_object', ...extra };
        eventSource.emit(event, body);
        return body.response_format;
    };
    try {
        const controller = new AbortController();
        const first = start('first', controller.signal);
        const second = start('second');
        assert.equal(emit('unrelated'), undefined);
        assert.equal(emit('first', { model: 'other' }), undefined);
        assert.equal(emit('first', { custom_include_body: '{}' }), undefined);
        assert.equal(emit('first', { json_schema: { name: 'other' } }), undefined);
        assert.deepEqual(emit('first', { response_format: { type: 'text' } }), { type: 'text' });
        assert.deepEqual(emit('first'), { type: 'json_object' });
        controller.abort();
        assert.equal(emit('first'), undefined);
        assert.deepEqual(emit('second'), { type: 'json_object' });
        pending[1]('{}');
        await second;
        assert.equal(eventSource.listenerCount(event), 0);
        pending[0]('{}');
        await first;
    } finally {
        initAppContext({ eventSource: null, event_types: null });
        globalThis.TavernHelper = previous;
    }
});

test('Deep Clean forwards its frozen connection options to the isolated transport', async () => {
    const previous = { fetch: globalThis.fetch, router: globalThis.CultivationRuleRouter };
    globalThis.CultivationRuleRouter = {};
    initAppContext({ getSillyTavernContext: () => ({ getRequestHeaders: () => ({}) }) });
    let body;
    globalThis.fetch = async (_url, options) => { body = JSON.parse(options.body); return { ok: true, json: async () => ({ choices: [{ message: { content: '{}' } }] }) }; };
    try {
        const run = { input: { preset: { aiRewrite: {} }, aiConnection: { ...connection,
            excludedParameters: 'top_k', additionalParameters: '{"reasoning_effort":"none"}' }, processingSemantics: {} },
            contentItems: [], programProposedResults: [], aiRequestPlan: { requests: [{ requestItems: [{ itemIndex: 0, requestSource: "示例", rewriteItems: [{ id: "item-0-hit-1", text: "示例", start: 0, end: 2, matches: [] }] }] }] } };
        await executeDeepCleanAiRequests(run);
        assert.deepEqual(JSON.parse(body.custom_exclude_body), ['top_k']);
        assert.equal(JSON.parse(body.custom_include_body).reasoning_effort, 'none');
    } finally { globalThis.fetch = previous.fetch; globalThis.CultivationRuleRouter = previous.router; }
});
