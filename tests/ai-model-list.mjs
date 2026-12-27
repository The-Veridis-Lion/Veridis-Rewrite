import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestAiModelListViaProxy } from '../src/aiRewrite/isolatedRequest.js';
import { deferred } from './helpers/async.mjs';
import { installGlobals } from './helpers/globals.mjs';
import { installFakeHost, installRewriteHost, rewriteHosts } from './helpers/host.mjs';
import { bindLukerSettings, bindModelSettings, bindSavedSettings } from './helpers/ai-settings.mjs';

test('switching API presets with the same connection discards a pending Luker model response', async t => {
    const { settings, host, ui, apiSelect, model } = bindSavedSettings(t);
    installRewriteHost(t, { luker: true }, host);
    const pending = deferred();
    t.mock.method(globalThis, 'fetch', () => pending.promise);
    const refresh = ui.refresh();
    assert.equal(ui.state, 'checking');
    ui.input('#blai-ai-api-preset', 'other', 'change');
    pending.resolve(Response.json({ data: [{ id: 'stale' }] }));
    assert.equal(await refresh, false);
    assert.equal(ui.state, 'idle');
    assert.equal(apiSelect.selectedOptions[0].text, 'other');
    assert.equal(model.value, 'beta');
    assert.deepEqual(settings.aiRewrite.modelOptions, ['alpha', 'beta']);
});

test('switching provider invalidates an in-flight Luker model list even with the same address and key', async t => {
    const { settings, host, ui } = bindSavedSettings(t);
    installRewriteHost(t, { luker: true }, host);
    ui.input('#blai-ai-base-url', 'https://api.openai.com/v1', 'change');
    const pending = deferred();
    t.mock.method(globalThis, 'fetch', () => pending.promise);
    const refresh = ui.refresh();
    assert.equal(ui.state, 'checking');
    const switching = ui.input('#blai-ai-provider', 'openai', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    ui.input('#blai-ai-api-key', 'fixture-key');
    pending.resolve(Response.json({ data: [{ id: 'stale' }] }));
    assert.equal(await refresh, false);
    assert.equal(ui.state, 'idle');
    assert.equal(settings.aiRewrite.providerId, 'openai');
    assert.deepEqual(settings.aiRewrite.modelOptions, []);
    assert.equal(settings.aiRewrite.model, '');
});

test('Luker templates leave model choice explicit, preserve manual input on an empty list and keep custom auto-selection', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'first' }] }));
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'deepseek', 'change');
    ui.input('#blai-ai-api-key', 'fixture-key');
    assert.equal(await ui.refresh(), true);
    assert.deepEqual(settings.aiRewrite.modelOptions, ['first']);
    assert.equal(settings.aiRewrite.model, '');
    assert.match(ui.field('#blai-ai-model').selectedOptions[0].text, /请选择模型/u);
    assert.equal(ui.field('#blai-ai-model-manual').hidden, false);
    fetch.mock.mockImplementationOnce(async () => Response.json({ data: [{ id: 'alpha' }, { id: 'deepseek-flash' }] }));
    assert.equal(await ui.refresh(), true);
    const model = ui.field('#blai-ai-model');
    assert.equal(model.options[0].value, 'deepseek-flash');
    assert.match(model.options[0].text, /推荐/u);
    assert.equal(settings.aiRewrite.model, '');
    assert.equal(model.options[1].value, 'alpha');
    ui.input('#blai-ai-model-manual', 'manual', 'change');
    fetch.mock.mockImplementationOnce(async () => Response.json({ data: [] }));
    assert.equal(await ui.refresh(), false);
    assert.equal(ui.state, 'failed');
    assert.equal(settings.aiRewrite.model, 'manual');
    const switching = ui.input('#blai-ai-provider', 'custom', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    ui.input('#blai-ai-base-url', 'https://fixture.invalid');
    ui.input('#blai-ai-api-key', 'fixture-key', 'change');
    assert.equal(await ui.refresh(), true);
    assert.equal(settings.aiRewrite.model, 'first');
});

test('Kimi sites isolate keys, saved connections and pending status requests', async t => {
    t.after(installGlobals({ prompt: () => 'domestic' }));
    const { settings, ui } = bindLukerSettings(t);
    const site = '#blai-ai-endpoint';
    await ui.input('#blai-ai-provider', 'moonshot', 'change');
    assert.equal(ui.field(site).value, 'https://api.moonshot.cn/v1');
    assert.match(ui.field('#blai-ai-endpoint-help').text, /Kimi Code/u);
    ui.input('#blai-ai-model-manual', 'kimi-k3.2-flash', 'change');
    ui.input('#blai-ai-thinking-mode', 'xhigh', 'change');
    ui.input('#blai-ai-api-key', 'fixture');
    await ui.click('#blai-ai-api-preset-new');
    const pending = deferred();
    const fetch = t.mock.method(globalThis, 'fetch', () => pending.promise);
    const refresh = ui.refresh();
    assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).chat_completion_source, 'moonshot');
    const overseas = 'https://api.moonshot.ai/v1';
    const cancel = ui.input(site, overseas, 'change');
    ui.click('#blai-risk-confirm-cancel');
    await cancel;
    assert.equal(ui.field(site).value, 'https://api.moonshot.cn/v1');
    assert.equal(settings.aiRewrite.apiKey, 'fixture');
    const change = ui.input(site, overseas, 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    pending.resolve(Response.json({ data: [{ id: 'kimi-k3' }] }));
    assert.equal(await refresh, false);
    assert.equal(settings.aiRewrite.baseUrl, overseas);
    assert.equal(settings.aiRewrite.apiKey, '');
    assert.equal(settings.aiRewrite.model, '');
    assert.deepEqual(settings.aiRewrite.modelOptions, []);
    assert.equal(settings.aiRewrite.activeApiPreset, '');
    await ui.input('#blai-ai-api-preset', 'domestic', 'change');
    assert.equal(ui.field(site).value, 'https://api.moonshot.cn/v1');
    assert.equal(settings.aiRewrite.apiKey, 'fixture');
    assert.equal(settings.aiRewrite.thinkingMode, 'xhigh');
});

test('late Vertex model results cannot cross project, region or authentication changes on a replaced connection', async t => {
    const { settings, ui } = bindLukerSettings(t);
    await ui.input('#blai-ai-provider', 'vertexai', 'change');
    ui.input('#blai-ai-vertex-project', 'fixture-project', 'change');
    ui.input('#blai-ai-api-key', 'fixture-key');
    const original = settings.aiRewrite;
    let pending;
    t.mock.method(globalThis, 'fetch', () => pending.promise);
    for (const change of [{ vertexProject: 'other-project' }, { vertexRegion: 'europe-west4' }, { vertexAuth: 'express' }]) {
        settings.aiRewrite = structuredClone(original);
        pending = deferred();
        const refresh = ui.refresh();
        settings.aiRewrite = { ...original, ...change, modelOptions: [] };
        pending.resolve(Response.json({ data: [{ id: 'gemini-2.5-flash' }] }));
        assert.equal(await refresh, false);
        assert.deepEqual(settings.aiRewrite.modelOptions, []);
    }
});

test('Vertex auth switches clear credentials and manual model entry works without unsupported discovery', async t => {
    const { settings, ui } = bindLukerSettings(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'gemini-2.5-flash' }] }));
    await ui.input('#blai-ai-provider', 'vertexai', 'change');
    assert.equal(ui.field('.blai-ai-vertex-project').hidden, false);
    ui.input('#blai-ai-vertex-project', 'fixture-project', 'change');
    ui.input('#blai-ai-vertex-region', 'us-central1', 'change');
    ui.input('#blai-ai-api-key', 'fixture-key');
    assert.equal(await ui.refresh(), true);
    const change = ui.input('#blai-ai-vertex-auth', 'express', 'change');
    ui.click('#blai-risk-confirm-ok');
    await change;
    assert.equal(settings.aiRewrite.apiKey, '');
    assert.deepEqual(settings.aiRewrite.modelOptions, []);
    assert.equal(ui.field('.blai-ai-vertex-project').hidden, true);
    ui.input('#blai-ai-api-key', 'new-fixture');
    assert.equal(ui.field('#blai-ai-model-fetch').disabled, true);
    assert.equal(await ui.refresh(), false);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(ui.field('#blai-ai-model-manual').hidden, false);
    assert.match(ui.field('#blai-ai-provider-protocol').text, /generateContent/u);
});

test('plain SillyTavern discovers Gemini models through TavernHelper with the compatible address', async t => {
    const { host } = installFakeHost({ t });
    const getModelList = t.mock.fn(async () => ['fixture-model']);
    installRewriteHost(t, { hasHelper: true }, host, { getModelList });
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
    const ui = bindModelSettings(t);
    await ui.input('#blai-ai-provider', 'gemini', 'change');
    ui.input('#blai-ai-api-key', 'fixture-key');
    assert.equal(getModelList.mock.callCount(), 0);
    assert.equal(await ui.refresh(), true);
    assert.deepEqual(getModelList.mock.calls.map(call => call.arguments), [
        [{ apiurl: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'fixture-key' }],
    ]);
    assert.equal(fetch.mock.callCount(), 0);
});

test('manual model entry keeps focus on partial matches and connection edits invalidate the list only once', t => {
    const { settings, ui, model, apiSelect, badge } = bindSavedSettings(t);
    const [api] = apiSelect.selectedOptions;
    const options = model.options;
    const manual = ui.field('#blai-ai-model-manual');
    const writes = badge.writes;
    ui.input('#blai-ai-model', '', 'change');
    ui.input('#blai-ai-model-manual', 'beta');
    assert.equal(manual.hidden, false);
    ui.input('#blai-ai-model-manual', 'beta-extra');
    assert.equal(settings.aiRewrite.model, 'beta-extra');
    assert.equal(api.text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input('#blai-ai-model', 'alpha', 'change');
    assert.equal(manual.hidden, true);
    assert.equal(api.text, 'test');
    assert.equal(model.options, options);
    ui.input('#blai-ai-api-key', 'fixture-key', 'change');
    assert.deepEqual(settings.aiRewrite.modelOptions, ['alpha', 'beta']);
    ui.input('#blai-ai-api-key', '');
    assert.equal(ui.state, 'missing');
    assert.deepEqual(settings.aiRewrite.modelOptions, []);
    assert.equal(model.hidden, true);
    assert.equal(manual.hidden, false);
    assert.equal(manual.value, 'alpha');
    const cleared = model.options;
    ui.input('#blai-ai-api-key', 'new-key');
    ui.input('#blai-ai-base-url', 'http://fixture.invalid');
    assert.equal(ui.field('#blai-ai-http-warning').hidden, false);
    assert.equal(ui.state, 'idle');
    assert.equal(model.options, cleared);
    assert.equal(apiSelect.selectedOptions[0], api);
    assert.equal(api.text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    assert.equal(badge.writes, writes);
});

for (const [name, environment] of rewriteHosts) {
    const { luker } = environment;
    test(`${name} refreshes models via ${luker ? 'the host' : 'TavernHelper'} while the prompt and model are edited`, async t => {
        const { host, settings } = installFakeHost({ t });
        const baseUrl = 'https://fixture.invalid/v1/';
        const apiKey = 'fixture-key';
        Object.assign(settings.aiRewrite, { enabled: true, baseUrl, apiKey, modelOptions: ['stale'] });
        const getModelList = t.mock.fn(async () => ['helper-model']);
        const reads = installRewriteHost(t, environment, host, { getModelList });
        const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'host-model' }] }));
        const ui = bindModelSettings(t);
        const refresh = ui.refresh();
        assert.equal(ui.state, 'checking');
        ui.input('#blai-ai-prompt', 'edited prompt');
        ui.input('#blai-ai-model-manual', 'manual-model');
        await refresh;
        assert.equal(ui.state, 'ok');
        assert.equal(settings.aiRewrite.promptTemplate, 'edited prompt');
        assert.equal(settings.aiRewrite.model, 'manual-model');
        assert.deepEqual(settings.aiRewrite.modelOptions, [luker ? 'host-model' : 'helper-model']);
        assert.match(ui.title, /manual-model/u);
        if (luker) {
            assert.equal(reads(), 0);
            assert.equal(fetch.mock.callCount(), 1);
            assert.equal(fetch.mock.calls[0].arguments[0], '/api/backends/chat-completions/status');
        } else {
            assert.equal(fetch.mock.callCount(), 0);
            assert.equal(getModelList.mock.callCount(), 1);
            assert.deepEqual(getModelList.mock.calls[0].arguments, [{ apiurl: baseUrl, key: apiKey }]);
        }
    });
}

test('a late Luker model list cannot overwrite a newer connection or its status', async t => {
    const { host, settings } = installFakeHost({ t });
    Object.assign(settings.aiRewrite, { enabled: true, baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-key' });
    installRewriteHost(t, { luker: true }, host);
    const first = deferred();
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'current' }] }));
    fetch.mock.mockImplementationOnce(() => first.promise);
    const ui = bindModelSettings(t);
    const olderRequest = ui.refresh();
    ui.input('#blai-ai-api-key', 'other-key');
    assert.equal(ui.state, 'idle');
    await ui.refresh();
    assert.deepEqual(settings.aiRewrite.modelOptions, ['current']);
    first.resolve(Response.json({ data: [{ id: 'stale' }, { id: 'other' }] }));
    await olderRequest;
    assert.deepEqual(settings.aiRewrite.modelOptions, ['current']);
    assert.equal(ui.state, 'ok');
    assert.match(ui.title, /1 个模型/u);

    const pending = ui.refresh();
    settings.aiRewrite = { ...settings.aiRewrite, baseUrl: 'https://other.invalid', modelOptions: [] };
    await pending;
    assert.equal(ui.state, 'idle');
    assert.deepEqual(settings.aiRewrite.modelOptions, []);
});

test('model proxy normalizes model IDs and sends custom authorization with host headers', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
        return Response.json({ data: [{ id: ' model-b ' }, { name: 'model-a' }, { id: 'model-b' }, {}, null] });
    });
    const models = await requestAiModelListViaProxy(
        { apiurl: 'https://fixture.invalid/v1/', key: 'fixture-key' },
        { getRequestHeaders: () => ({ 'X-Test': 'fixture-csrf' }) },
    );
    assert.deepEqual(models, ['model-a', 'model-b']);
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, '/api/backends/chat-completions/status');
    assert.equal(options.method, 'POST');
    assert.equal(options.cache, 'no-cache');
    assert.deepEqual(options.headers, { 'X-Test': 'fixture-csrf' });
    const body = JSON.parse(options.body);
    assert.equal(body.chat_completion_source, 'custom');
    assert.equal(body.custom_url, 'https://fixture.invalid/v1');
    assert.equal(JSON.parse(body.custom_include_headers).Authorization, 'Bearer fixture-key');
    assert.equal(Object.hasOwn(body, 'proxy_password'), false);
});

test('Luker model discovery rejects unsuccessful or malformed responses', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Network failure fixture-key'); });
    const request = () => requestAiModelListViaProxy(
        { apiurl: 'https://fixture.invalid/v1', key: 'fixture-key' },
        { getRequestHeaders() { return {}; } },
    );
    fetch.mock.mockImplementationOnce(async () => new Response('', { status: 403 }));
    await assert.rejects(request(), /HTTP 403/u);
    fetch.mock.mockImplementationOnce(async () => Response.json({ data: 'invalid' }));
    await assert.rejects(request(), /模型列表格式/u);
    await assert.rejects(request(), /模型列表拉取失败/u);
});

for (const [name, env, transport] of rewriteHosts) {
    test(name + ' tests only a fixed example after confirmation, without enabling rewriting or touching chat', async t => {
        const { ui, host, settings } = bindSavedSettings(t);
        settings.aiRewrite.enabled = false;
        settings.aiRewrite.promptTemplate = 'private-prompt';
        const before = structuredClone(settings);
        const response = '{"probe":"天晴了。"}';
        const generateRaw = t.mock.fn(async () => response);
        installRewriteHost(t, env, host, { generateRaw, stopGenerationById() {} });
        const send = t.mock.method(globalThis, 'fetch', async () => Response.json({
            choices: [{ message: { content: response }, finish_reason: 'stop' }],
        }));
        const click = () => ui.click('#blai-ai-test');
        const cancelled = click();
        assert.match(ui.field('#blai-risk-confirm-text').text, /内置.*不.*聊天.*费用/su);
        ui.click('#blai-risk-confirm-cancel');
        await cancelled;
        assert.equal(send.mock.callCount() + generateRaw.mock.callCount(), 0);
        const started = click();
        ui.click('#blai-risk-confirm-ok');
        await started;
        assert.equal(send.mock.callCount(), transport === 'proxy' ? 1 : 0);
        assert.equal(generateRaw.mock.callCount(), transport === 'helper' ? 1 : 0);
        const config = transport === 'proxy' ? JSON.parse(send.mock.calls[0].arguments[1].body) : generateRaw.mock.calls[0].arguments[0];
        if (transport === 'helper') {
            assert.equal(config.should_silence, true);
            assert.match(config.generation_id, /^veridis-ai-rewrite-probe-/u);
        } else assert.equal(config.type, 'quiet');
        const input = config.messages || config.ordered_prompts;
        assert.equal(input.length, 1);
        assert.match(input[0].content, /probe/u);
        assert.doesNotMatch(input[0].content, /private-prompt|fixture-key/u);
        assert.deepEqual(settings, before);
        const status = ui.field('#blai-ai-test-status');
        assert.match(status.text, /测试通过.*秒/u);
        ui.input('#blai-ai-temperature', '0.8');
        assert.doesNotMatch(status.text, /通过/u);
    });
}

test('model refresh works with rewriting off and never claims a successful generation', async t => {
    const { settings, ui, host } = bindSavedSettings(t);
    installRewriteHost(t, { luker: true }, host);
    ui.field('#blai-ai-enabled').checked = false;
    ui.input('#blai-ai-enabled', '', 'change');
    t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'alpha' }] }));
    assert.equal(await ui.refresh(), true);
    assert.equal(settings.aiRewrite.enabled, false);
    assert.match(ui.field('#blai-ai-connection-status').text, /1 个模型/u);
    assert.doesNotMatch(ui.field('#blai-ai-test-status').text, /通过/u);
    assert.match(ui.field('#blai-ai-api-preset-state').text, /模型列表/u);
    ui.input('#blai-ai-model-manual', 'other', 'change');
    assert.match(ui.field('#blai-ai-connection-status').text, /当前模型不在列表/u);
    ui.input('#blai-ai-model', 'alpha', 'change');
    assert.equal(ui.field('#blai-ai-connection-status').text, '已获取 1 个模型');
});

test('connection checks reject bad output, hide provider errors, invalidate pending responses and confirmations', async t => {
    const { ui, host } = bindSavedSettings(t);
    const late = deferred();
    const answers = [new Response('secret-echo', { status: 401 }),
        Response.json({ choices: [{ message: { content: '{"other":"secret-echo"}' } }] }), late.promise];
    installRewriteHost(t, { luker: true }, host);
    const send = t.mock.method(globalThis, 'fetch', () => Promise.resolve(answers.shift()));
    const status = ui.field('#blai-ai-test-status');
    const start = () => {
        const request = ui.click('#blai-ai-test');
        ui.click('#blai-risk-confirm-ok');
        return request;
    };
    for (const reason of [/401.*密钥/u, /格式/u]) {
        await start();
        assert.match(status.text, reason);
        assert.doesNotMatch(status.text, /secret-echo|fixture-key/u);
    }
    const pending = start();
    await Promise.resolve();
    ui.input('#blai-ai-model', 'beta', 'change');
    late.resolve(Response.json({ choices: [{ message: { content: '{"probe":"ok"}' } }] }));
    await pending;
    assert.doesNotMatch(status.text, /测试通过/u);
    const confirm = ui.click('#blai-ai-test');
    ui.input('#blai-ai-api-key', 'next');
    ui.click('#blai-risk-confirm-ok');
    await confirm;
    assert.equal(send.mock.callCount(), 3);
});

test('connection timeout stops only the test generation and restores the button', async t => {
    const { ui, host, settings } = bindSavedSettings(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const late = deferred();
    const stopGenerationById = t.mock.fn();
    installRewriteHost(t, { hasHelper: true }, host, { generateRaw: () => late.promise, stopGenerationById });
    const run = ui.click('#blai-ai-test');
    ui.click('#blai-risk-confirm-ok');
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(settings.aiRewrite.timeoutMs);
    await run;
    assert.equal(stopGenerationById.mock.callCount(), 1);
    assert.match(stopGenerationById.mock.calls[0].arguments[0], /^veridis-ai-rewrite-probe-/u);
    assert.equal(ui.field('#blai-ai-test').disabled, false);
    assert.match(ui.field('#blai-ai-test-status').text, /超时/u);
    late.resolve('{}');
});

test('incomplete configuration and missing ordinary SillyTavern helper never produce an outgoing test', async t => {
    const { ui, host } = bindSavedSettings(t);
    installRewriteHost(t, {}, host);
    const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
    await ui.click('#blai-ai-test');
    assert.match(ui.field('#blai-ai-test-status').text, /酒馆助手/u);
    ui.input('#blai-ai-api-key', '');
    await ui.click('#blai-ai-test');
    assert.match(ui.field('#blai-ai-test-status').text, /API Key/u);
    assert.equal(network.mock.callCount(), 0);
});
