import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { freezeDeepCleanRun } from '../src/deepClean/lifecycle/selection.js';
import { deepCleanRuntimeState } from '../src/deepClean/state.js';
import { initAppContext } from '../src/host/appContext.js';
import { applyPresetByName, syncActivePresetSnapshot } from '../src/presets/application.js';
import { buildCurrentPresetEntry, buildPresetExportPayload, importPresetAndSwitch, importPresetOnly } from '../src/presets/importExport.js';
import { buildPresetEntry, getPresetAiRewriteSettings, normalizeStoredPresetAiRewriteSettings } from '../src/presets/model.js';
import { presetsRuntimeState } from '../src/presets/state.js';
import { setActivePresetSyncHook } from '../src/rules/state.js';
import { aiRewritePromptProtocolVersion, defaultAiRewriteSettings, extensionName } from '../src/settings/defaults.js';

const dailyPrompt = '日常提示 {{annotatedSource}}';
const firstPrompt = '规则甲提示 {{annotatedSource}}';
const secondPrompt = '规则乙提示 {{annotatedSource}}';
const globalApi = {
    provider: 'openai', providerThinking: 'enabled', baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-key', model: 'fixture-model',
    temperature: 0.65, timeoutMs: 29000, topP: 0.7, maxRetries: 4, maxItemsPerRequest: 12,
    maxContextChars: 9000, maxTokens: 900, streamingEnabled: true,
    additionalParameters: 'seed: 12', customIncludeHeaders: 'x-fixture: harmless',
    apiPresets: { fixture: { provider: 'custom', model: 'other-model' } }, activeApiPreset: 'fixture',
};
const rules = name => [{ name, subRules: [{ mode: 'text', targets: ['示例'], aiPromptTemplate: '单条规则要求' }] }];
function assertApi(settings) {
    for (const [key, value] of Object.entries(globalApi)) assert.deepEqual(settings.aiRewrite[key], value, key);
}

let settings;
let values;
beforeEach(() => {
    settings = {
        logLevel: 0, activePreset: '甲', rules: rules('甲'),
        aiRewrite: { ...defaultAiRewriteSettings, ...structuredClone(globalApi), promptTemplate: dailyPrompt },
        presets: {
            甲: buildPresetEntry(rules('甲'), { temperature: 1.9, timeoutMs: 17000, promptTemplate: firstPrompt }),
            乙: buildPresetEntry(rules('乙'), { temperature: 1.6, timeoutMs: 21100, promptTemplate: secondPrompt }),
        },
    };
    initAppContext({
        extension_settings: { [extensionName]: settings }, saveSettingsDebounced: () => {},
        getSillyTavernContext: () => ({ loadWorldInfo: () => { throw new Error('意外读取世界书'); } }),
    });
    setActivePresetSyncHook(syncActivePresetSnapshot);
    values = new Map([['#blai-import-preset-name', '导入']]);
    globalThis.$ = selector => {
        const field = new Proxy({ length: 0 }, {
            get(target, key) {
                if (key === 'val') return (...args) => args.length ? (values.set(selector, args[0]), field) : values.get(selector);
                if (key === 'attr') return (...args) => args.length > 1 ? field : undefined;
                return key === 'length' ? target.length : () => field;
            },
        });
        return field;
    };
});

afterEach(() => {
    setActivePresetSyncHook(null);
    delete globalThis.$;
    presetsRuntimeState.importPresetDraft = null;
    deepCleanRuntimeState.deepCleanSelection = null;
});

test('legacy mode leaves the live AI prompt and API configuration alone on rule switches', () => {
    delete settings.aiRewrite.independentApiPreset;
    const stored = structuredClone(settings.presets.乙);
    applyPresetByName('乙', { skipRender: true });
    assert.deepEqual(settings.presets.乙, stored);
    assert.equal(settings.aiRewrite.promptTemplate, dailyPrompt);
    assertApi(settings);
    assert.equal(buildPresetExportPayload(settings).aiRewrite.temperature, globalApi.temperature);
});

test('independent rule switches and prompt saves preserve each legacy generation snapshot', () => {
    settings.aiRewrite.independentApiPreset = true;
    const before = structuredClone(settings.presets);
    applyPresetByName('乙', { skipRender: true });
    assert.equal(settings.aiRewrite.promptTemplate, secondPrompt);
    assert.equal(values.get('#blai-ai-prompt, #blai-ai-prompt-expanded'), secondPrompt);
    assertApi(settings);
    assert.deepEqual(settings.presets, before);

    settings.aiRewrite.promptTemplate = '修改后的规则乙提示';
    settings.aiRewrite.temperature = 0.3;
    syncActivePresetSnapshot();
    assert.deepEqual(settings.presets.乙.aiRewrite, { ...before.乙.aiRewrite, promptTemplate: settings.aiRewrite.promptTemplate });
    applyPresetByName('甲', { skipRender: true });
    assert.equal(settings.aiRewrite.promptTemplate, firstPrompt);
    assert.equal(settings.aiRewrite.temperature, 0.3);
});

test('independent rule export and newly saved rule groups store prompts without API configuration', () => {
    settings.aiRewrite.independentApiPreset = true;
    const prompt = { promptTemplate: dailyPrompt, promptProtocolVersion: aiRewritePromptProtocolVersion };
    const subRule = settings.rules[0].subRules[0];
    subRule.legacy = { ...globalApi, custom_include_headers: 'Authorization: Fixture' };
    const payload = buildPresetExportPayload(settings);
    assert.deepEqual(payload.aiRewrite, prompt);
    assert.deepEqual(payload.rules[0].subRules[0].legacy, {});
    assert.equal(payload.rules[0].subRules[0].aiPromptTemplate, subRule.aiPromptTemplate);
    assert.equal(subRule.legacy.apiKey, globalApi.apiKey);
    assert.deepEqual(buildCurrentPresetEntry([]), { rules: [], aiRewrite: prompt });
    assert.deepEqual(normalizeStoredPresetAiRewriteSettings(payload.aiRewrite), prompt);
    assert.equal(getPresetAiRewriteSettings(payload).temperature, defaultAiRewriteSettings.temperature);
});

test('only importing preserves the working prompt, switching uses the import and preserves its original snapshot', async (t) => {
    t.mock.method(globalThis, 'setTimeout', () => 0);
    settings.aiRewrite.independentApiPreset = true;
    const aiRewrite = { temperature: 1.7, promptTemplate: '导入文件的提示' };
    presetsRuntimeState.importPresetDraft = { rules: rules('导入文件'), aiRewrite };
    await importPresetOnly();
    assert.equal(settings.activePreset, '甲');
    assert.equal(settings.aiRewrite.promptTemplate, dailyPrompt);
    assert.equal(settings.presets.导入.aiRewrite.temperature, 1.7);

    values.set('#blai-import-preset-name', '另存');
    presetsRuntimeState.importPresetDraft = { rules: rules('导入文件'), aiRewrite };
    await importPresetAndSwitch();
    assert.equal(settings.activePreset, '另存');
    assert.equal(settings.aiRewrite.promptTemplate, aiRewrite.promptTemplate);
    assert.equal(settings.presets.另存.aiRewrite.temperature, 1.7);
    assertApi(settings);
});

for (const independent of [false, true]) {
    test(`deep clean freezes ${independent ? 'global' : 'legacy'} generation fields and the selected prompt`, async (t) => {
        settings.aiRewrite.independentApiPreset = independent;
        deepCleanRuntimeState.deepCleanPhase = 'initial-selection';
        deepCleanRuntimeState.deepCleanSelection = {
            presetName: '乙', processingMode: 'program-ai', programApplyPolicy: 'review',
            characterKeys: [], chatKeys: [], personaKeys: [], worldBookKeys: [],
        };
        const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('意外请求'); });
        const original = structuredClone(settings.presets.乙);
        const lifecycle = await freezeDeepCleanRun();
        const { input } = lifecycle.run;
        assert.ok(Object.isFrozen(input.preset.aiRewrite));
        assert.equal(input.aiConnection.provider, globalApi.provider);
        assert.equal(input.aiConnection.providerThinking, globalApi.providerThinking);
        assert.equal(input.aiConnection.streamingEnabled, true);
        assert.equal(input.aiConnection.model, globalApi.model);
        assert.equal(input.preset.aiRewrite.promptTemplate, secondPrompt);
        assert.equal(input.preset.aiRewrite.timeoutMs, independent ? globalApi.timeoutMs : original.aiRewrite.timeoutMs);
        assert.equal(input.preset.aiRewrite.temperature, independent ? globalApi.temperature : original.aiRewrite.temperature);
        assert.deepEqual(settings.presets.乙, original);
        assert.equal(fetch.mock.calls.length, 0);
        settings.aiRewrite.temperature = 0.8;
        assert.equal(input.preset.aiRewrite.temperature, independent ? globalApi.temperature : original.aiRewrite.temperature);
    });
}
