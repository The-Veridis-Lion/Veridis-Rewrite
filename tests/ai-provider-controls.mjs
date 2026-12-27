import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiProviders } from '../src/aiRewrite/providers.js';
import { installGlobals } from './helpers/globals.mjs';
import { installFakeHost, installRewriteHost } from './helpers/host.mjs';
import { bindLukerSettings, bindModelSettings, bindSavedSettings } from './helpers/ai-settings.mjs';

test('DeepSeek options reset on provider changes, follow API presets and leave rules untouched', async t => {
    const { settings, ui, apiSelect, badge } = bindSavedSettings(t);
    t.after(installGlobals({ prompt: () => 'ds' }));
    const fields = ui.field('.blai-ai-thinking-option');
    assert.equal(fields.hidden, false);
    assert.equal(ui.field('#blai-ai-thinking-mode').value, 'default');
    const stream = ui.field('#blai-ai-streaming-enabled');
    stream.checked = true;
    ui.input('#blai-ai-streaming-enabled', '', 'change');
    const switching = ui.input('#blai-ai-provider', 'deepseek', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.equal(fields.hidden, false);
    assert.equal(stream.checked, false);
    assert.equal(settings.aiRewrite.streamingEnabled, false);
    assert.equal(Object.hasOwn(settings.aiRewrite, 'preferStableBatch'), false);
    const thinking = '#blai-ai-thinking-mode', json = '#blai-ai-json-mode';
    assert.deepEqual(ui.field(thinking).options.map(option => option.value), ['off', 'low', 'high', 'max']);
    assert.equal(ui.field(thinking).value, 'off');
    assert.equal(ui.field(json).value, 'json_object');
    ui.input(thinking, 'high', 'change');
    ui.input(json, 'prompt', 'change');
    stream.checked = true;
    ui.input('#blai-ai-streaming-enabled', '', 'change');
    await ui.click('#blai-ai-api-preset-new');
    const saved = settings.aiRewrite.apiPresets.ds;
    assert.equal(Object.hasOwn(saved, 'preferStableBatch'), false);
    assert.equal(saved.thinkingMode, 'high');
    assert.equal(saved.jsonMode, 'prompt');
    const writes = badge.writes;
    ui.input(thinking, 'max', 'change');
    assert.equal(apiSelect.selectedOptions[0].text, 'ds');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input(thinking, 'high', 'change');
    assert.equal(apiSelect.selectedOptions[0].text, 'ds');
    ui.input(json, 'json_object', 'change');
    assert.equal(apiSelect.selectedOptions[0].text, 'ds');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input(json, 'prompt', 'change');
    assert.equal(badge.writes, writes);
    await ui.input('#blai-ai-provider', 'openai', 'change');
    assert.equal(fields.hidden, false);
    assert.equal(ui.field(thinking).disabled, true);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    assert.equal(settings.aiRewrite.jsonMode, 'json_object');
    assert.equal(Object.hasOwn(settings.aiRewrite, 'preferStableBatch'), false);
    ui.input(thinking, 'low', 'change');
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    await ui.input('#blai-ai-api-preset', 'ds', 'change');
    assert.equal(fields.hidden, false);
    assert.equal(stream.checked, true);
    assert.equal(Object.hasOwn(settings.aiRewrite, 'preferStableBatch'), false);
    assert.equal(ui.field(thinking).value, 'high');
    assert.equal(ui.field(json).value, 'prompt');
    assert.equal(apiSelect.selectedOptions[0].text, 'ds');
});

test('provider picker keeps custom separate and groups each official provider by origin and name', t => {
    const { ui } = bindSavedSettings(t);
    const select = ui.field('#blai-ai-provider');
    assert.deepEqual(select.children.map(node => node.label ?? node.text), ['自定义', '国内', '国外', '第三方']);
    assert.deepEqual(select.children.slice(1).map(group => group.children.map(option => option.text)), [
        ['阿里云百炼（Qwen）', 'DeepSeek', '火山方舟（豆包 Doubao）', 'MiniMax', 'QwenCloud', '月之暗面（Kimi）', '智谱 / Z.AI（GLM）'],
        ['Anthropic', 'Google AI Studio', 'Google Vertex AI', 'OpenAI', 'xAI（Grok）'],
        ['OpenRouter', 'SiliconFlow（硅基流动）'],
    ]);
    assert.deepEqual(select.options.map(option => option.value).sort(), Object.keys(aiProviders).sort());
    for (const option of select.options) assert.equal(option.text, aiProviders[option.value].label);
});

test('restoring a GLM preset selects its domestic provider and retains the international site and effort', async t => {
    t.after(installGlobals({ prompt: () => 'glm' }));
    const { settings, ui } = bindLukerSettings(t);
    const provider = '#blai-ai-provider';
    const site = 'https://api.z.ai/api/paas/v4';
    await ui.input(provider, 'zai', 'change');
    await ui.input('#blai-ai-endpoint', site, 'change');
    ui.input('#blai-ai-model-manual', 'glm-5.2', 'change');
    ui.input('#blai-ai-thinking-mode', 'high', 'change');
    ui.input('#blai-ai-api-key', 'fixture');
    await ui.click('#blai-ai-api-preset-new');
    const change = ui.input(provider, 'openai', 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.apiKey, '');
    await ui.input('#blai-ai-api-preset', 'glm', 'change');
    const select = ui.field(provider);
    assert.equal(select.value, 'zai');
    assert.ok(select.children.find(group => group.label === '国内').children.includes(select.selectedOptions[0]));
    assert.equal(ui.field('#blai-ai-endpoint').value, site);
    assert.equal(ui.field('#blai-ai-thinking-mode').value, 'high');
    assert.equal(settings.aiRewrite.apiKey, 'fixture');
    assert.equal(settings.aiRewrite.model, 'glm-5.2');
});

test('Bailian allows verified workspace hosts and restores the old site when the switch is cancelled', async t => {
    let entry = 'llm-fixture.ap-northeast-1.maas.aliyuncs.com';
    t.after(installGlobals({ prompt: () => entry }));
    const { settings, ui } = bindLukerSettings(t);
    const site = '#blai-ai-endpoint';
    await ui.input('#blai-ai-provider', 'bailian', 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    assert.match(ui.field('#blai-ai-endpoint-help').text, /Coding Plan/u);
    await ui.input(site, 'workspace', 'change');
    const selected = 'https://' + entry + '/compatible-mode/v1';
    assert.equal(ui.field(site).selectedOptions[0].value, selected);
    assert.equal(ui.field('#blai-ai-base-url').value, selected);
    assert.equal(ui.field('#blai-ai-base-url').readOnly, true);
    ui.input('#blai-ai-api-key', 'fixture');
    ui.input('#blai-ai-model-manual', 'qwen4-max', 'change');
    ui.input('#blai-ai-thinking-mode', 'xhigh', 'change');
    assert.match(ui.field('#blai-ai-sampling-preview').text, /思考\u00a0极高/u);
    entry = 'llm-other.cn-beijing.maas.aliyuncs.com';
    const cancel = ui.input(site, 'workspace', 'change');
    ui.click('#blai-risk-confirm-cancel');
    await cancel;
    assert.equal(ui.field(site).value, selected);
    assert.equal(settings.aiRewrite.apiKey, 'fixture');
    const change = ui.input('#blai-ai-provider', 'qwencloud', 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.apiKey, '');
    assert.equal(ui.field(site).options.length, 6);
    assert.match(settings.aiRewrite.baseUrl, /ap-southeast-1\.maas\.qwencloudapi\.com/u);
});

test('both Google templates distinguish off, minimal and model-specific effort modes', async t => {
    const { ui } = bindLukerSettings(t);
    for (const provider of ['gemini', 'vertexai']) {
        await ui.input('#blai-ai-provider', provider, 'change');
        ui.input('#blai-ai-model-manual', 'gemini-2.5-flash', 'change');
        assert.deepEqual(ui.thinkingModes, ['default', 'none', 'low', 'medium', 'high']);
        ui.input('#blai-ai-thinking-mode', 'none', 'change');
        assert.match(ui.field('#blai-ai-sampling-preview').text, /思考\u00a0关闭|项目 ID/u);
        ui.input('#blai-ai-model-manual', 'gemini-3-flash-preview', 'change');
        assert.deepEqual(ui.thinkingModes, ['default', 'minimal', 'low', 'medium', 'high']);
        ui.input('#blai-ai-model-manual', 'gemini-3-pro-preview', 'change');
        assert.deepEqual(ui.thinkingModes, ['default', 'low', 'high']);
        ui.input('#blai-ai-model-manual', '', 'change');
    }
});

test('SiliconFlow site changes clear credentials and reset thinking levels for the selected model', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'siliconflow', 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://api.siliconflow.cn/v1');
    ui.input('#blai-ai-model-manual', 'Pro/zai-org/GLM-5.2', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled', 'high', 'max']);
    ui.input('#blai-ai-thinking-mode', 'max', 'change');
    ui.input('#blai-ai-model-manual', 'Qwen/Qwen3-32B', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled']);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    ui.input('#blai-ai-model-manual', 'deepseek-ai/DeepSeek-R1', 'change');
    assert.deepEqual(ui.thinkingModes, ['default']);
    assert.equal(ui.field('.blai-ai-json-option').hidden, true);
    ui.input('#blai-ai-api-key', 'fixture');
    const site = 'https://api.siliconflow.com/v1';
    const change = ui.input('#blai-ai-endpoint', site, 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.baseUrl, site);
    assert.equal(settings.aiRewrite.apiKey, '');
    assert.equal(settings.aiRewrite.model, '');
});

test('OpenRouter refreshes full model slugs on SillyTavern and preserves the selected variant in a preset', async t => {
    const { host, settings } = installFakeHost({ t });
    const apiurl = 'https://openrouter.ai/api/v1';
    const model = 'deepseek/deepseek-v4-flash:free';
    const getModelList = t.mock.fn(async () => ['openai/text-embedding-3-small', model, 'openrouter/auto']);
    installRewriteHost(t, { hasHelper: true }, host, { getModelList });
    t.after(installGlobals({ prompt: () => 'router' }));
    const ui = bindModelSettings(t);
    await ui.input('#blai-ai-provider', 'openrouter', 'change');
    assert.equal(ui.field('#blai-ai-base-url').readOnly, true);
    ui.input('#blai-ai-api-key', 'fixture');
    await ui.refresh();
    assert.deepEqual(getModelList.mock.calls[0].arguments[0], { apiurl, key: 'fixture' });
    assert.deepEqual(settings.aiRewrite.modelOptions, [model, 'openrouter/auto']);
    assert.equal(settings.aiRewrite.model, '');
    ui.input('#blai-ai-model', model, 'change');
    ui.input('#blai-ai-thinking-mode', 'max', 'change');
    await ui.click('#blai-ai-api-preset-new');
    assert.equal(settings.aiRewrite.apiPresets.router.model, model);
    assert.equal(settings.aiRewrite.apiPresets.router.thinkingMode, 'max');
    assert.equal(settings.aiRewrite.apiPresets.router.providerId, 'openrouter');
});

test('Doubao accepts a manual endpoint ID and adjusts reasoning choices for known Seed models', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'volcengine', 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://ark.cn-beijing.volces.com/api/v3');
    assert.match(ui.field('#blai-ai-provider-protocol').text, /Coding Plan/u);
    assert.doesNotMatch(ui.field('#blai-ai-provider-protocol').text, /。$/u);
    ui.input('#blai-ai-model-manual', 'doubao-seed-2-2-turbo-261215', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled', 'low', 'high', 'max']);
    ui.input('#blai-ai-thinking-mode', 'max', 'change');
    ui.input('#blai-ai-model-manual', 'doubao-seed-2-0-pro-260215', 'change');
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled', 'low', 'medium', 'high']);
    ui.input('#blai-ai-model-manual', 'ep-20260401-abcde', 'change');
    assert.equal(settings.aiRewrite.model, 'ep-20260401-abcde');
    assert.match(ui.field('#blai-ai-thinking-help').text, /接入点/u);
    assert.doesNotMatch(ui.field('#blai-ai-thinking-help').text, /。$/u);
});

test('Grok offers only model-specific effort levels and never reuses a key on the alternate site', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'xai', 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://api.x.ai/v1');
    ui.input('#blai-ai-model-manual', 'grok-4.7-latest', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'low', 'medium', 'high', 'xhigh']);
    ui.input('#blai-ai-thinking-mode', 'xhigh', 'change');
    ui.input('#blai-ai-model-manual', 'grok-4.3', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'low', 'medium']);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    ui.input('#blai-ai-api-key', 'fixture');
    const change = ui.input('#blai-ai-endpoint', 'https://api.grok.com/v1', 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.baseUrl, 'https://api.grok.com/v1');
    assert.equal(settings.aiRewrite.apiKey, '');
});

test('OpenAI official selector refreshes efforts and clears unsupported selections on model changes', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'openai', 'change');
    ui.input('#blai-ai-model-manual', 'gpt-5.4', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'low', 'medium', 'high', 'xhigh']);
    ui.input('#blai-ai-thinking-mode', 'xhigh', 'change');
    assert.match(ui.field('#blai-ai-sampling-preview').text, /思考\u00a0极高/u);
    ui.input('#blai-ai-model-manual', 'o3-mini', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'low', 'medium', 'high']);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    ui.input('#blai-ai-model-manual', 'gpt-4o-mini', 'change');
    assert.deepEqual(ui.thinkingModes, ['default']);
    assert.equal(ui.field('#blai-ai-thinking-mode').disabled, true);
});

test('MiniMax shows shared subscription sites and only offers thinking controls supported by the model', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'minimax', 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://api.minimax.cn/v1');
    assert.match(ui.field('#blai-ai-endpoint-help').text, /M Plan/u);
    assert.equal(ui.field('.blai-ai-json-option').hidden, true);
    ui.input('#blai-ai-model-manual', 'MiniMax-M3', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled']);
    ui.input('#blai-ai-model-manual', 'MiniMax-M4', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'low', 'medium', 'high', 'xhigh', 'max']);
    ui.input('#blai-ai-thinking-mode', 'medium', 'change');
    assert.match(ui.field('#blai-ai-sampling-preview').text, /思考\u00a0中/u);
    ui.input('#blai-ai-model-manual', 'MiniMax-M4-Highspeed', 'change');
    ui.input('#blai-ai-api-key', 'sk-cp-' + 'fixture', 'change');
    assert.match(ui.field('#blai-ai-sampling-preview').text, /仅支持按量/u);
    ui.click('#blai-ai-api-key-clear');
    assert.doesNotMatch(ui.field('#blai-ai-sampling-preview').text, /仅支持按量/u);
});

test('direct API hints distinguish subscriptions and incompatible key input never reaches discovery', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
    const { settings, ui } = bindLukerSettings(t);
    const field = '#blai-ai-api-key';
    for (const [provider, hint] of [['openai', /ChatGPT/], ['anthropic', /Claude Code/], ['gemini', /AI Studio/]]) {
        await ui.input('#blai-ai-provider', provider, 'change');
        assert.match(ui.field('#blai-ai-provider-protocol').text, hint);
        const invalid = 'sk-sp-' + 'fixture';
        ui.input(field, invalid, 'input');
        assert.equal(settings.aiRewrite.apiKey, '');
        assert.equal(await ui.refresh(), false);
        ui.input(field, invalid, 'change');
        assert.equal(ui.field(field).value, '');
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test('GLM site selector, thinking and JSON controls follow host and model changes', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'zai', 'change');
    const site = '#blai-ai-endpoint';
    const coding = 'https://api.z.ai/api/coding/paas/v4';
    assert.equal(ui.field(site).options.find(o => o.value === coding).disabled, true);
    await ui.input(site, coding, 'change');
    assert.equal(settings.aiRewrite.baseUrl, 'https://open.bigmodel.cn/api/paas/v4');
    ui.input('#blai-ai-model-manual', 'glm-4.7-flash', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled']);
    assert.equal(ui.field('.blai-ai-json-option').hidden, true);
    ui.input('#blai-ai-model-manual', 'glm-5.2', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'enabled', 'high', 'max']);
    ui.input('#blai-ai-thinking-mode', 'none', 'change');
    ui.input('#blai-ai-model-manual', 'glm-5.3-flash', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'low', 'high', 'max']);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    assert.equal(ui.field('.blai-ai-json-option').hidden, false);
    Object.assign(settings.aiRewrite, { baseUrl: coding, apiKey: 'fixture' });
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
    assert.equal(await ui.refresh(), false);
    assert.match(ui.title, /SillyTavern/);
    assert.equal(fetch.mock.callCount(), 0);
});

test('SillyTavern explicitly selects the Z.AI Coding Plan site and never carries over a standard API key', async t => {
    const { host, settings } = installFakeHost({ t });
    const getModelList = t.mock.fn(async () => ['glm-5.2', 'embedding-3']);
    installRewriteHost(t, { hasHelper: true }, host, { getModelList });
    const ui = bindModelSettings(t);
    const site = '#blai-ai-endpoint';
    const apiurl = 'https://api.z.ai/api/coding/paas/v4';
    await ui.input('#blai-ai-provider', 'zai', 'change');
    assert.ok(!ui.field(site).options.find(o => o.value === apiurl).disabled);
    ui.input('#blai-ai-api-key', 'standard');
    const change = ui.input(site, apiurl, 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.apiKey, '');
    ui.input('#blai-ai-api-key', 'plan');
    await ui.refresh();
    assert.deepEqual(getModelList.mock.calls[0].arguments[0], { apiurl, key: 'plan' });
    assert.deepEqual(settings.aiRewrite.modelOptions, ['glm-5.2']);
});

test('Luker identifies the direct API separately from the provider and restores Google AI Studio presets', async t => {
    t.after(installGlobals({ prompt: () => 'gem' }));
    const { settings, ui, reads } = bindLukerSettings(t);
    const protocol = ui.field('#blai-ai-provider-protocol');
    await ui.input('#blai-ai-provider', 'deepseek', 'change');
    assert.match(protocol.text, /^DeepSeek API .*OpenAI 兼容对话补全/u);
    await ui.input('#blai-ai-provider', 'openai', 'change');
    assert.match(protocol.text, /^OpenAI API .*对话补全/u);
    await ui.input('#blai-ai-provider', 'gemini', 'change');
    assert.match(protocol.text, /^Gemini Developer API .*generateContent/u);
    ui.input('#blai-ai-model-manual', 'models/gemini-2.5-flash', 'change');
    ui.input('#blai-ai-json-mode', 'prompt', 'change');
    await ui.click('#blai-ai-api-preset-new');
    assert.equal(settings.aiRewrite.apiPresets.gem.model, 'gemini-2.5-flash');
    const switching = ui.input('#blai-ai-provider', 'anthropic', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.match(protocol.text, /^Claude API .*Messages.*提示词/u);
    assert.equal(ui.field('.blai-ai-json-option').hidden, true);
    await ui.input('#blai-ai-api-preset', 'gem', 'change');
    assert.equal(ui.field('#blai-ai-provider').selectedOptions[0].text, 'Google AI Studio');
    assert.equal(ui.field('#blai-ai-base-url').value, 'https://generativelanguage.googleapis.com');
    assert.equal(settings.aiRewrite.providerId, 'gemini');
    assert.match(protocol.text, /^Gemini Developer API .*generateContent/u);
    assert.equal(ui.field('#blai-ai-json-mode').value, 'prompt');
    assert.equal(ui.field('.blai-ai-json-option').hidden, false);
    assert.equal(reads(), 0);
});

test('custom profiles show the matched format and keep settings in the API preset without changing the connection', async t => {
    t.after(installGlobals({ prompt: () => 'custom-options' }));
    const { settings, ui } = bindLukerSettings(t);
    const profile = '#blai-ai-custom-profile';
    const thinking = '#blai-ai-thinking-mode';
    assert.equal(ui.field(profile).value, 'raw');
    for (const id of ['xai', 'volcengine', 'openrouter', 'siliconflow']) {
        assert.ok(ui.field(profile).options.some(option => option.value === id), id);
    }
    assert.equal(ui.field('.blai-ai-json-option').hidden, false);
    ui.input('#blai-ai-base-url', 'https://fixture.invalid/v1');
    ui.input('#blai-ai-api-key', 'fixture');
    ui.input('#blai-ai-model-manual', 'proxy/deepseek-v4-pro', 'change');
    ui.input(profile, 'auto', 'change');
    assert.match(ui.field('#blai-ai-custom-help').text, /DeepSeek/);
    assert.doesNotMatch(ui.field('#blai-ai-custom-help').text, /。$/u);
    assert.deepEqual(ui.field(thinking).options.map(option => option.value), ['default', 'none', 'low', 'high', 'max']);
    ui.input(thinking, 'max', 'change');
    ui.input('#blai-ai-json-mode', 'prompt', 'change');
    ui.input('#blai-ai-custom-token-field', 'max_completion_tokens', 'change');
    ui.input('#blai-ai-max-tokens', '2500', 'change');
    assert.match(ui.field('#blai-ai-sampling-preview').text, /Max\u00a0Completion\u00a0Tokens\u00a02500/u);
    await ui.click('#blai-ai-api-preset-new');
    ui.input(profile, 'anthropic', 'change');
    assert.equal(ui.field('.blai-ai-json-option').hidden, true);
    assert.equal(settings.aiRewrite.apiKey, 'fixture');
    assert.equal(settings.aiRewrite.model, 'proxy/deepseek-v4-pro');
    assert.equal(settings.aiRewrite.baseUrl, 'https://fixture.invalid/v1');
    assert.equal(settings.aiRewrite.apiPresets['custom-options'].customProfile, 'auto');
    assert.equal(settings.aiRewrite.apiPresets['custom-options'].thinkingMode, 'max');
    assert.equal(settings.aiRewrite.apiPresets['custom-options'].jsonMode, 'prompt');
    const switching = ui.input('#blai-ai-provider', 'gemini', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.equal(ui.field('.blai-ai-custom-option').hidden, true);
    assert.equal(settings.aiRewrite.customProfile, 'raw');
    assert.equal(settings.aiRewrite.customTokenField, 'auto');
    await ui.input('#blai-ai-api-preset', 'custom-options', 'change');
    assert.equal(ui.field(profile).value, 'auto');
    assert.equal(ui.field('#blai-ai-custom-token-field').value, 'max_completion_tokens');
    assert.equal(ui.field(thinking).value, 'max');
});

test('Claude thinking controls follow the model and host, reset invalid strengths and preserve presets', async t => {
    t.after(installGlobals({ prompt: () => 'claude' }));
    const { settings, ui } = bindLukerSettings(t);
    const menu = '#blai-ai-thinking-mode';
    await ui.input('#blai-ai-provider', 'anthropic', 'change');
    ui.input('#blai-ai-model-manual', 'claude-opus-4-7', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max']);
    ui.input(menu, 'xhigh', 'change');
    await ui.click('#blai-ai-api-preset-new');
    assert.equal(settings.aiRewrite.apiPresets.claude.thinkingMode, 'xhigh');
    ui.input('#blai-ai-model-manual', 'claude-sonnet-4-5', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'none', 'low', 'medium', 'high']);
    assert.equal(settings.aiRewrite.thinkingMode, 'default');
    assert.match(ui.field('#blai-ai-thinking-help').text, /预算/u);
    delete globalThis.Luker;
    ui.input('#blai-ai-model-manual', 'claude-opus-4-7', 'change');
    assert.deepEqual(ui.thinkingModes, ['default', 'enabled']);
    ui.input('#blai-ai-model-manual', 'claude-opus-5', 'change');
    assert.deepEqual(ui.thinkingModes, ['default']);
    assert.match(ui.field('#blai-ai-thinking-help').text, /兼容/u);
});

test('unsupported saved thinking mode shows the actual fallback outside optional help', t => {
    const { settings } = installFakeHost({ t });
    Object.assign(settings.aiRewrite, { providerId: 'deepseek', thinkingMode: 'xhigh' });
    const ui = bindModelSettings(t);
    const warning = ui.field('#blai-ai-thinking-warning');
    assert.equal(warning.hidden, false);
    assert.equal(ui.field('#blai-ai-thinking-mode').value, 'off');
    assert.match(warning.text, /不支持.*关闭/u);
    assert.equal(settings.aiRewrite.thinkingMode, 'xhigh');
    ui.input('#blai-ai-thinking-mode', 'low', 'change');
    assert.equal(warning.hidden, true);
});
