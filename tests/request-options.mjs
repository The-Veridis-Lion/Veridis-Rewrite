import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAiRequestOptions } from '../src/aiRewrite/requestOptions.js';
import { buildAiRewriteGenerateRawConfig } from '../src/aiRewrite/generation.js';
import { formatAiSamplingPreview } from '../src/aiRewrite/samplingPreview.js';
import { installAppContext, installFakeHost, installRewriteHost } from './helpers/host.mjs';
import { getAiConfigIssue, snapshotAiRewriteTaskSettings } from '../src/aiRewrite/task.js';
import { getCurrentPresetAiRewriteSettings } from '../src/presets/model.js';
import { normalizeAiApiPresetEntry } from '../src/aiRewrite/apiPresets.js';
import { initAppContext } from '../src/host/appContext.js';
import { defaultSettings } from '../src/settings/defaults.js';
import { ensureSettingsShape } from '../src/settings/migration.js';
import { aiProviders } from '../src/aiRewrite/providers.js';
import { connection } from './helpers/request-options.mjs';

test('empty settings preserve existing request body and non-streaming behavior', () => {
    assert.deepEqual(parseAiRequestOptions(), { additional: {}, excluded: [] });
    const config = buildAiRewriteGenerateRawConfig('Prompt', connection);
    assert.deepEqual(config.custom_api.custom_include_body, { response_format: { type: 'json_object' } });
    assert.equal(Object.hasOwn(config.custom_api, 'custom_exclude_body'), false);
    assert.equal(config.should_stream, false);
});

test('provider values including false and zero are retained; excluded fields win', () => {
    const settings = { ...connection, temperature: 0.4, repetitionPenalty: 1.2,
        additionalParameters: '{"reasoning_effort":"none","thinking":{"enabled":false,"budget_tokens":0},"temperature":0,"repetition_penalty":1.1,"frequency_penalty":0.8}',
        excludedParameters: 'frequency_penalty, presence_penalty\nfrequency_penalty，top_k repetition_penalty' };
    const config = buildAiRewriteGenerateRawConfig('Prompt', settings);
    assert.deepEqual(config.custom_api.custom_exclude_body, ['frequency_penalty', 'presence_penalty', 'top_k', 'repetition_penalty']);
    assert.deepEqual(config.custom_api.custom_include_body, { response_format: { type: 'json_object' },
        reasoning_effort: 'none', thinking: { enabled: false, budget_tokens: 0 }, temperature: 0 });
});

test('sampling preview shows only request numbers after overrides and exclusions', () => {
    const ai = {
        ...connection, maxTokens: 10000, temperature: 0.9, repetitionPenalty: 1.2,
        additionalParameters: '{"max_tokens":4096,"temperature":0,"top_p":0.8,"top_k":"private","note":"private"}',
        excludedParameters: 'frequency_penalty presence_penalty',
    };
    assert.equal(formatAiSamplingPreview(ai), 'Max Tokens 4096 · 温度 0 · Top P 0.8 · 重复惩罚 1.2');
    assert.equal(formatAiSamplingPreview({ ...ai, excludedParameters: 'max_tokens temperature top_p frequency_penalty presence_penalty repetition_penalty' }), 'Max Tokens 接口默认');
    assert.match(formatAiSamplingPreview({ maxTokens: 0 }), /^Max Tokens 接口默认/u);
    assert.match(formatAiSamplingPreview({ additionalParameters: '{"max_completion_tokens":512}' }), /Max Completion Tokens 512/u);
    assert.match(formatAiSamplingPreview({ additionalParameters: '{' }), /请检查/u);
    assert.match(formatAiSamplingPreview({ providerId: 'gemini' }), /Max Tokens 接口默认/u);
});

test('Luker sampling preview omits neutral proxy fields but keeps explicit additional parameters', t => {
    const reads = installRewriteHost(t, { luker: true });
    assert.equal(formatAiSamplingPreview({ temperature: 1, maxTokens: 4096, additionalParameters: '{"top_p":1}' }),
        'Max Tokens 4096 · Top P 1');
    assert.equal(reads(), 0);
});

for (const raw of ['{', '{"x":1,}', '[]', 'null', '"text"', '1', '{"nested":{"__proto__":{"polluted":true}}}']) {
    test(`reject malformed or unsafe provider options: ${raw}`, () => {
        const settings = { ...connection, additionalParameters: raw };
        assert.throws(() => buildAiRewriteGenerateRawConfig('Prompt', settings));
        assert.equal({}.polluted, undefined);
    });
}

test('stream field is controlled by the toggle and incompatible values fail early', () => {
    const enabled = buildAiRewriteGenerateRawConfig('P', { ...connection, streamingEnabled: true });
    assert.equal(enabled.should_stream, true);
    assert.throws(() => buildAiRewriteGenerateRawConfig('P', { ...connection, additionalParameters: '{"stream":true}' }), /stream/);
    assert.throws(() => buildAiRewriteGenerateRawConfig('P', { ...connection, streamingEnabled: true, excludedParameters: 'stream' }), /stream/);
    const matching = buildAiRewriteGenerateRawConfig('P', { ...connection, additionalParameters: '{"stream":false}' });
    assert.equal(matching.should_stream, false);
});

test('YAML parsing is used only through the injected host parser', t => {
    installAppContext(t, { parseYaml: raw => raw === 'reasoning_effort: none' ? { reasoning_effort: 'none' } : ['top_k'] });
    assert.deepEqual(parseAiRequestOptions({ additionalParameters: 'reasoning_effort: none' }), {
        additional: { reasoning_effort: 'none' }, excluded: [],
    });
    assert.deepEqual(parseAiRequestOptions({ excludedParameters: '- top_k' }), { additional: {}, excluded: ['top_k'] });
    initAppContext({ parseYaml: null });
    assert.throws(() => parseAiRequestOptions({ additionalParameters: 'reasoning_effort: none' }), /未提供 YAML/u);
});

test('task snapshots freeze request options at request creation', () => {
    const ai = { ...connection, excludedParameters: 'top_k', additionalParameters: '{"reasoning_effort":"none"}', streamingEnabled: true };
    const frozen = snapshotAiRewriteTaskSettings({ rules: [] }, ai);
    ai.additionalParameters = '{}'; ai.excludedParameters = ''; ai.streamingEnabled = false;
    assert.equal(frozen.aiSettings.excludedParameters, 'top_k');
    assert.equal(frozen.aiSettings.additionalParameters, '{"reasoning_effort":"none"}');
    assert.equal(frozen.aiSettings.streamingEnabled, true);
});

test('API presets and ordinary requests use the same generation parameters without importing rule prompts or overrides', () => {
    const input = { temperature: 0.6, maxTokens: 0, timeoutMs: 45000, maxRetries: 0,
        maxItemsPerRequest: 12, maxContextChars: 3000, promptTemplate: 'rule prompt',
        samplingOverrides: { temperature: 1, maxTokens: 10000 } };
    const api = normalizeAiApiPresetEntry(input);
    const task = snapshotAiRewriteTaskSettings({}, input).aiSettings;
    for (const key of ['temperature', 'maxTokens', 'timeoutMs', 'maxRetries', 'maxItemsPerRequest', 'maxContextChars']) {
        assert.equal(api[key], input[key], key);
        assert.equal(task[key], input[key], key);
    }
    assert.equal('promptTemplate' in api, false);
    assert.equal('samplingOverrides' in api, false);
    const limited = normalizeAiApiPresetEntry({ timeoutMs: 1, maxRetries: 7, maxItemsPerRequest: 0, maxContextChars: 90000 });
    assert.equal(limited.timeoutMs, 1000);
    assert.equal(limited.maxRetries, 5);
    assert.equal(limited.maxItemsPerRequest, 1);
    assert.equal(limited.maxContextChars, 60000);
});

test('old and current API preset snapshots normalize new fields with compatible defaults', t => {
    const settings = structuredClone(defaultSettings);
    settings.aiRewrite.apiPresets = {
        fixture: { additionalParameters: '{"reasoning_effort":"none"}', excludedParameters: 'top_k', streamingEnabled: true },
        old: {},
    };
    settings.aiRewrite.activeApiPreset = 'fixture';
    installFakeHost({ t, settings });
    ensureSettingsShape();
    const fixture = settings.aiRewrite.apiPresets.fixture;
    const old = settings.aiRewrite.apiPresets.old;
    assert.equal(fixture.additionalParameters, '{"reasoning_effort":"none"}');
    assert.equal(fixture.excludedParameters, 'top_k');
    assert.equal(fixture.streamingEnabled, true);
    assert.equal(old.additionalParameters, '');
    assert.equal(old.excludedParameters, '');
    assert.equal(old.streamingEnabled, false);
});

test('old DeepSeek batch flags retire without changing the AI target count or saved preset', t => {
    const settings = structuredClone(defaultSettings);
    const saved = { providerId: 'deepseek', preferStableBatch: true, maxItemsPerRequest: 7 };
    settings.aiRewrite = { ...saved, maxItemsPerRequest: 9, activeApiPreset: 'ds', apiPresets: { ds: saved } };
    installFakeHost({ t, settings });
    ensureSettingsShape();
    const ai = settings.aiRewrite;
    assert.equal(ai.activeApiPreset, 'ds');
    assert.equal(ai.maxItemsPerRequest, 9);
    assert.equal(ai.apiPresets.ds.maxItemsPerRequest, 7);
    for (const entry of [ai, ai.apiPresets.ds]) {
        assert.equal(entry.providerId, 'deepseek');
        assert.equal(Object.hasOwn(entry, 'preferStableBatch'), false);
    }
});

test('legacy connections stay custom even on official domains and API presets keep their own provider', t => {
    const settings = structuredClone(defaultSettings);
    const legacy = { ...connection, baseUrl: 'https://api.deepseek.com/v1' };
    settings.aiRewrite = { ...legacy, apiPresets: {
        legacy, unknown: { ...legacy, providerId: 'constructor' },
        official: { providerId: 'openai', apiKey: 'fixture', model: 'model' },
        mismatch: { ...connection, providerId: 'deepseek' },
    } };
    installFakeHost({ t, settings });
    ensureSettingsShape();
    const { apiPresets } = settings.aiRewrite;
    for (const ai of [settings.aiRewrite, apiPresets.legacy, apiPresets.unknown]) {
        assert.equal(ai.providerId, 'custom');
        assert.equal(ai.baseUrl, legacy.baseUrl);
        assert.equal(ai.apiKey, legacy.apiKey);
    }
    assert.equal(apiPresets.official.providerId, 'openai');
    assert.equal(apiPresets.official.baseUrl, 'https://api.openai.com/v1');
    assert.equal(apiPresets.official.apiKey, 'fixture');
    assert.equal(apiPresets.mismatch.apiKey, '');
    assert.equal(Object.hasOwn(getCurrentPresetAiRewriteSettings(apiPresets.official), 'providerId'), false);
});

test('connection snapshots bind the provider, endpoint and key without passing extra fields to the helper', () => {
    const ai = { ...connection, providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', apiKey: ' fixture ' };
    const { aiSettings } = snapshotAiRewriteTaskSettings({}, ai);
    Object.assign(ai, { providerId: 'openai', baseUrl: 'https://api.openai.com/v1' });
    assert.equal(aiSettings.providerId, 'deepseek');
    const { custom_api: api } = buildAiRewriteGenerateRawConfig('P', aiSettings);
    assert.equal(api.apiurl, 'https://api.deepseek.com');
    assert.equal(api.key, 'fixture');
    assert.equal(Object.hasOwn(api, 'providerId'), false);
    assert.equal(getAiConfigIssue({ ...ai, apiKey: '  ' }).code, 'incomplete-config');
    assert.throws(() => buildAiRewriteGenerateRawConfig('P', { ...ai, baseUrl: connection.baseUrl }), /API Key/);
});

test('official API connections reject recognizable subscription credentials without retargeting existing custom connections', t => {
    installRewriteHost(t, { luker: true });
    for (const providerId of Object.keys(aiProviders).filter(id => id !== 'custom')) {
        const model = { gemini: 'gemini-flash', vertexai: 'gemini-flash', minimax: 'MiniMax-M4', moonshot: 'kimi-k3',
            bailian: 'qwen-plus', qwencloud: 'qwen-plus', zai: 'glm-5.4', xai: 'grok-4.6', volcengine: 'doubao-seed-2-0-pro-260215',
            openrouter: 'openrouter/auto', siliconflow: 'Qwen/Qwen3-32B' }[providerId] || 'model';
        for (const prefix of ['sk-sp-', 'sk-kimi-', 'sk-ant-oat01-', 'sk-cp-']) {
            if (prefix === 'sk-cp-' && providerId === 'minimax') continue;
            const apiKey = prefix + 'fixture';
            const ai = { providerId, model, apiKey, vertexProject: 'fixture-project' };
            assert.throws(() => buildAiRewriteGenerateRawConfig('P', ai), /API Key/, providerId);
            assert.equal(normalizeAiApiPresetEntry(ai).apiKey, '', providerId);
            const legacy = normalizeAiApiPresetEntry({ ...connection, apiKey });
            assert.equal(legacy.apiKey, apiKey);
            assert.equal(legacy.baseUrl, connection.baseUrl);
        }
    }
});
