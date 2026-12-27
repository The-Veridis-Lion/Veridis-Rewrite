import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncPresetPromptUI } from '../src/presets/view.js';
import { installGlobals } from './helpers/globals.mjs';
import { ensureSettingsShape } from '../src/settings/migration.js';
import { isActiveAiApiPresetDirty } from '../src/aiRewrite/apiPresets.js';
import { bindSavedSettings } from './helpers/ai-settings.mjs';

test('rules toolbar reflects AI configuration, automatic mode, scope and missing credentials without a request', t => {
    const { ui } = bindSavedSettings(t);
    const label = () => ui.field('#blai-ai-enabled-status').text;
    assert.match(label(), /AI 自动.*<content>/u);
    ui.field('#blai-ai-auto-trigger-enabled').checked = false;
    ui.input('#blai-ai-auto-trigger-enabled', '', 'change');
    assert.match(label(), /AI 手动/u);
    ui.input('#blai-ai-xml-scope', '', 'change');
    assert.match(label(), /整条消息/u);
    ui.input('#blai-ai-additional-parameters', '{');
    assert.match(label(), /请求参数有误/u);
    ui.input('#blai-ai-additional-parameters', '');
    ui.input('#blai-ai-api-key', '');
    assert.match(label(), /API 未配齐/u);
    ui.input('#blai-ai-api-key', 'fixture-key');
    assert.match(label(), /AI 手动/u);
    ui.field('#blai-ai-enabled').checked = false;
    ui.input('#blai-ai-enabled', '', 'change');
    assert.match(label(), /AI 已关闭/u);
});

test('collapsing and reopening the prompt preserves the draft and ruleset save state', t => {
    const { ui, badge, settings } = bindSavedSettings(t);
    const prompt = ui.field('#blai-ai-prompt');
    const toggle = ui.field('#blai-ai-prompt-toggle');
    ui.input('#blai-ai-prompt', 'draft');
    for (const hidden of [true, false]) {
        ui.click('#blai-ai-prompt-toggle');
        assert.equal(toggle['aria-expanded'], String(!hidden));
        assert.equal(prompt.hidden, hidden);
        assert.equal(settings.aiRewrite.promptTemplate, 'draft');
        assert.equal(badge.text, '规则集有修改');
    }
});

test('prompt, timeout and sampling edits update their own save indicators without rebuilding model or API options', t => {
    const { settings, ui, model, apiSelect, badge } = bindSavedSettings(t);
    const [api] = apiSelect.selectedOptions;
    const options = model.options;
    const validation = ui.field('#blai-ai-request-options-error');
    const validations = validation.writes;
    const state = ui.field('#blai-ai-api-preset-state');
    assert.equal(state.text, '与预设一致');
    const original = settings.aiRewrite.promptTemplate;
    ui.input('#blai-ai-prompt', 'edited');
    assert.equal(badge.text, '规则集有修改');
    assert.equal(api.text, 'test');
    ui.input('#blai-ai-prompt', original);
    assert.equal(badge.text, '与规则集一致');
    ui.input('#blai-ai-timeout', '15');
    assert.equal(settings.aiRewrite.timeoutMs, 15000);
    assert.equal(badge.text, '与规则集一致');
    assert.equal(api.text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input('#blai-ai-timeout', '120');
    ui.input('#blai-ai-temperature', '1.2');
    assert.equal(badge.text, '与规则集一致');
    assert.equal(api.text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input('#blai-ai-temperature', '0.3');
    assert.equal(badge.text, '与规则集一致');
    assert.equal(api.text, 'test');
    assert.equal(state.text, '与预设一致');
    assert.equal(validation.writes, validations);
    assert.equal(model.options, options);
    assert.equal(apiSelect.selectedOptions[0], api);
    settings.aiRewrite.promptTemplate = 'changed rule prompt';
    document.activeElement = null;
    syncPresetPromptUI(settings);
    assert.equal(ui.field('#blai-ai-prompt').value, 'changed rule prompt');
    assert.equal(api.text, 'test');
});

test('API presets own generation limits and switching profiles leaves the rule prompt intact', async t => {
    const { settings, ui, apiSelect, badge } = bindSavedSettings(t);
    const preview = ui.field('#blai-ai-sampling-preview');
    for (const [field, value] of [['max-tokens', 3100], ['timeout', 45], ['max-retries', 0], ['max-items', 14], ['max-context', 3500]]) {
        ui.input('#blai-ai-' + field, String(value), 'change');
        assert.equal(badge.text, '与规则集一致');
    }
    assert.match(preview.text, /Max\u00a0Tokens\u00a03100/u);
    assert.equal(apiSelect.selectedOptions[0].text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    await ui.click('#blai-ai-api-preset-save');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '与预设一致');
    const saved = settings.aiRewrite.apiPresets.test;
    assert.equal(saved.maxTokens, 3100);
    assert.equal(saved.timeoutMs, 45000);
    assert.equal(saved.maxRetries, 0);
    assert.equal(saved.maxItemsPerRequest, 14);
    assert.equal(saved.maxContextChars, 3500);
    ui.input('#blai-ai-prompt', 'custom prompt', 'change');
    await ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(settings.aiRewrite.promptTemplate, 'custom prompt');
    assert.equal(badge.text, '规则集有修改');
    assert.match(preview.text, /Max\u00a0Tokens\u00a0接口默认/u);
    assert.equal(ui.field('#blai-ai-timeout').value, 120);
    await ui.input('#blai-ai-api-preset', 'test', 'change');
    assert.equal(ui.field('#blai-ai-timeout').value, 45);
    assert.equal(ui.field('#blai-ai-max-retries').value, 0);
    assert.match(preview.text, /Max\u00a0Tokens\u00a03100/u);
    ui.input('#blai-ai-additional-parameters', '{"max_tokens":500}');
    assert.match(preview.text, /Max\u00a0Tokens\u00a0500/u);
    ui.input('#blai-ai-excluded-parameters', 'max_tokens');
    assert.match(preview.text, /Max\u00a0Tokens\u00a0接口默认/u);
});

test('committing normalized fields reflects stored values and switching API presets keeps a clean ruleset', async t => {
    const { settings, ui, model, apiSelect, badge } = bindSavedSettings(t);
    ui.input('#blai-ai-timeout', '150', 'change');
    assert.equal(Number(ui.field('#blai-ai-timeout').value), 120);
    ui.input('#blai-ai-temperature', '5', 'change');
    assert.equal(Number(ui.field('#blai-ai-temperature').value), 2);
    ui.input('#blai-ai-prompt', '', 'change');
    assert.equal(ui.field('#blai-ai-prompt').value, settings.aiRewrite.promptTemplate);
    const switching = ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(apiSelect.value, 'test');
    ui.click('#blai-risk-confirm-cancel');
    await switching;
    assert.equal(apiSelect.value, 'test');
    assert.equal(apiSelect.selectedOptions[0].text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.input('#blai-ai-temperature', '0.3');
    assert.equal(badge.text, '与规则集一致');
    ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(badge.text, '与规则集一致');
    assert.equal(apiSelect.selectedOptions[0].text, 'other');
    assert.equal(model.value, 'beta');
    assert.equal(ui.field('#blai-ai-temperature').value, 0.9);
});

test('switching away from an edited API preset only discards edits after confirmation', async t => {
    const { settings, ui, apiSelect } = bindSavedSettings(t);
    ui.input('#blai-ai-temperature', '0.7');
    const switching = ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(settings.aiRewrite.temperature, 0.7);
    assert.match(ui.field('#blai-risk-confirm-text').text, /test.*放弃/u);
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.equal(apiSelect.value, 'other');
    assert.equal(settings.aiRewrite.temperature, 0.9);
    assert.equal(settings.aiRewrite.apiPresets.test.temperature, 0.3);
});

test('saving under an existing API name requires explicit approval for that preset', async t => {
    const { settings, ui, apiSelect } = bindSavedSettings(t);
    t.after(installGlobals({ prompt: () => 'other' }));
    const { apiPresets } = settings.aiRewrite;
    for (const answer of ['cancel', 'ok']) {
        const saving = ui.click('#blai-ai-api-preset-new');
        assert.match(ui.field('#blai-risk-confirm-text').text, /other.*覆盖/u);
        assert.equal(apiSelect.value, 'test');
        assert.equal(apiPresets.other.model, 'beta');
        ui.click('#blai-risk-confirm-' + answer);
        await saving;
    }
    assert.equal(apiSelect.value, 'other');
    assert.equal(apiPresets.other.model, 'alpha');
});

test('an API confirmation cannot affect a replaced settings object or target preset', async t => {
    const { settings, ui } = bindSavedSettings(t);
    ui.input('#blai-ai-temperature', '0.7');
    const previous = settings.aiRewrite;
    const switching = ui.input('#blai-ai-api-preset', 'other', 'change');
    settings.aiRewrite = { ...previous };
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.equal(previous.activeApiPreset, 'test');
    assert.equal(settings.aiRewrite.activeApiPreset, 'test');

    t.after(installGlobals({ prompt: () => 'other' }));
    const saving = ui.click('#blai-ai-api-preset-new');
    const replacement = { ...previous.apiPresets.other, model: 'updated' };
    settings.aiRewrite.apiPresets.other = replacement;
    ui.click('#blai-risk-confirm-ok');
    await saving;
    assert.equal(settings.aiRewrite.apiPresets.other, replacement);
    assert.equal(settings.aiRewrite.activeApiPreset, 'test');

    const deleting = ui.click('#blai-ai-api-preset-delete');
    settings.aiRewrite.activeApiPreset = 'other';
    ui.click('#blai-risk-confirm-ok');
    await deleting;
    assert.equal(settings.aiRewrite.apiPresets.test.model, 'alpha');
    assert.equal(settings.aiRewrite.activeApiPreset, 'other');
});

test('renaming an API preset keeps edits separate from its saved snapshot until explicit save', t => {
    const { settings, ui, apiSelect, badge } = bindSavedSettings(t);
    const names = [' Copy ', 'other', 'Renamed'];
    t.after(installGlobals({ prompt: () => names.shift() }));
    ui.input('#blai-ai-prompt', 'local prompt');
    ui.input('#blai-ai-temperature', '0.7');
    ui.click('#blai-ai-api-preset-new');
    const { apiPresets } = settings.aiRewrite;
    assert.equal(apiSelect.value, 'Copy');
    assert.equal(apiPresets.test.temperature, 0.3);
    assert.equal(apiPresets.Copy.temperature, 0.7);
    assert.ok(!Object.hasOwn(apiPresets.Copy, 'promptTemplate'));
    ui.input('#blai-ai-model', 'beta', 'change');
    ui.click('#blai-ai-api-preset-edit');
    assert.equal(apiSelect.value, 'Copy');
    ui.click('#blai-ai-api-preset-edit');
    assert.equal(apiSelect.selectedOptions[0].text, 'Renamed');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    assert.equal(apiPresets.Renamed.model, 'alpha');
    assert.ok(!Object.hasOwn(apiPresets, 'Copy'));
    ui.click('#blai-ai-api-preset-save');
    assert.equal(apiSelect.selectedOptions[0].text, 'Renamed');
    assert.equal(apiPresets.Renamed.model, 'beta');
    assert.equal(badge.text, '规则集有修改');
    assert.equal(settings.aiRewrite.promptTemplate, 'local prompt');
});

test('provider changes require approval to clear connection inputs and leave both saved presets and rules intact', async t => {
    const { settings, ui, apiSelect, model } = bindSavedSettings(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
    const select = ui.field('#blai-ai-provider');
    const url = ui.field('#blai-ai-base-url');
    const key = ui.field('#blai-ai-api-key');
    assert.equal(select.value, 'custom');
    assert.equal(url.readOnly, false);
    ui.input('#blai-ai-temperature', '0.8');
    ui.input('#blai-ai-xml-scope', 'fixture', 'change');
    ui.input('#blai-ai-excluded-parameters', 'presence_penalty');
    ui.input('#blai-ai-additional-parameters', '{');
    ui.click('#blai-ai-api-key-reveal');
    assert.equal(key.type, 'text');
    const original = structuredClone(settings.aiRewrite);
    const cancelled = ui.input('#blai-ai-provider', 'deepseek', 'change');
    assert.match(ui.field('#blai-risk-confirm-text').text, /清空.*API Key/u);
    assert.equal(select.value, 'custom');
    ui.click('#blai-risk-confirm-cancel');
    await cancelled;
    assert.deepEqual(settings.aiRewrite, original);
    assert.equal(url.value, original.baseUrl);
    const confirmed = ui.input('#blai-ai-provider', 'deepseek', 'change');
    ui.click('#blai-risk-confirm-ok');
    await confirmed;
    assert.equal(select.value, 'deepseek');
    assert.equal(url.readOnly, true);
    assert.match(url.value, /^https:\/\/api\.deepseek\.com(\/v1)?$/u);
    assert.deepEqual(settings.aiRewrite, {
        ...original, activeApiPreset: '', providerId: 'deepseek', baseUrl: url.value, apiKey: '', model: '', modelOptions: [],
        excludedParameters: '', additionalParameters: '', thinkingMode: 'off', jsonMode: 'json_object',
    });
    assert.equal(apiSelect.value, '');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '未关联预设');
    assert.equal(key.type, 'password');
    assert.equal(key.value, '');
    assert.equal(model.hidden, true);
    assert.equal(ui.field('#blai-ai-model-manual').value, '');
    assert.equal(ui.field('#blai-ai-request-options-error').hidden, true);
    assert.equal(ui.state, 'missing');
    const officialUrl = url.value;
    ui.input('#blai-ai-base-url', 'https://other.invalid', 'change');
    assert.equal(settings.aiRewrite.baseUrl, officialUrl);
    assert.equal(url.value, officialUrl);
    for (const [id, api] of [['gemini', 'Gemini Developer API'], ['anthropic', 'Claude API']]) {
        await ui.input('#blai-ai-provider', id, 'change');
        assert.ok(ui.field('#blai-ai-provider-protocol').text.startsWith(api + ' · OpenAI 兼容对话补全'));
        assert.equal(ui.field('.blai-ai-json-option').hidden, id === 'anthropic');
    }
    await ui.input('#blai-ai-provider', 'custom', 'change');
    assert.equal(url.readOnly, false);
    assert.equal(url.value, '');
    await ui.input('#blai-ai-api-preset', 'test', 'change');
    assert.equal(key.value, original.apiKey);
    assert.equal(url.value, original.baseUrl);
    assert.equal(fetch.mock.callCount(), 0);
});

test('late provider confirmation cannot discard a replacement settings object', async t => {
    const { settings, ui } = bindSavedSettings(t);
    const original = settings.aiRewrite;
    const switching = ui.input('#blai-ai-provider', 'openai', 'change');
    settings.aiRewrite = structuredClone(original);
    ui.click('#blai-risk-confirm-ok');
    await switching;
    assert.equal(settings.aiRewrite.providerId, 'custom');
    assert.deepEqual(settings.aiRewrite, original);
});

test('restoring a preset after entering a new template key asks before dropping the unsaved connection', async t => {
    const { settings, ui } = bindSavedSettings(t);
    const switching = ui.input('#blai-ai-provider', 'deepseek', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    ui.input('#blai-ai-api-key', 'fixture-new');
    const restoring = ui.input('#blai-ai-api-preset', 'other', 'change');
    ui.click('#blai-risk-confirm-cancel');
    await restoring;
    assert.equal(settings.aiRewrite.providerId, 'deepseek');
    assert.equal(settings.aiRewrite.apiKey, 'fixture-new');
});

test('saved API presets restore their own provider, URL lock and masked key without leaving a pending edit', async t => {
    const { settings, ui, apiSelect } = bindSavedSettings(t);
    t.after(installGlobals({ prompt: () => 'official' }));
    const switching = ui.input('#blai-ai-provider', 'openai', 'change');
    ui.click('#blai-risk-confirm-ok');
    await switching;
    ui.input('#blai-ai-api-key', ' fixture-key ', 'change');
    await ui.click('#blai-ai-api-preset-new');
    assert.equal(apiSelect.selectedOptions[0].text, 'official');
    assert.equal(settings.aiRewrite.apiPresets.official.providerId, 'openai');
    assert.equal(ui.field('#blai-ai-api-key').value, 'fixture-key');
    await ui.input('#blai-ai-api-preset', 'test', 'change');
    assert.equal(ui.field('#blai-ai-provider').value, 'custom');
    assert.equal(ui.field('#blai-ai-base-url').readOnly, false);
    ui.click('#blai-ai-api-key-reveal');
    await ui.input('#blai-ai-api-preset', 'official', 'change');
    assert.equal(ui.field('#blai-ai-provider').value, 'openai');
    assert.equal(ui.field('#blai-ai-base-url').readOnly, true);
    assert.equal(ui.field('#blai-ai-base-url').value, 'https://api.openai.com/v1');
    assert.equal(ui.field('#blai-ai-api-key').type, 'password');
});

test('request option validation follows parameters and streaming without rewriting the ruleset status', t => {
    const { ui, apiSelect, badge } = bindSavedSettings(t);
    const writes = badge.writes;
    const [api] = apiSelect.selectedOptions;
    const extra = ui.field('#blai-ai-additional-parameters');
    const advanced = ui.field('#blai-ai-request-options');
    const state = ui.field('#blai-ai-request-options-state');
    assert.equal(state.text, '使用默认请求参数');
    assert.ok(!advanced.open);
    ui.input('#blai-ai-additional-parameters', '{"stream":true}');
    assert.equal(state.text, '参数格式有误');
    assert.equal(advanced.open, true);
    assert.equal(extra['aria-invalid'], 'true');
    assert.equal(api.text, 'test');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '预设有修改');
    ui.field('#blai-ai-streaming-enabled').checked = true;
    ui.input('#blai-ai-streaming-enabled', '', 'change');
    assert.equal(extra['aria-invalid'], 'false');
    assert.equal(state.text, '已自定义');
    assert.equal(advanced.open, true);
    advanced.open = false;
    ui.input('#blai-ai-excluded-parameters', 'stream');
    assert.equal(advanced.open, true);
    assert.equal(extra['aria-invalid'], 'false');
    assert.equal(ui.field('#blai-ai-excluded-parameters')['aria-invalid'], 'true');
    assert.equal(badge.writes, writes);
});

test('global body scope survives migration, API selection, updates and a second boot including explicit whole messages', async t => {
    const { settings, ui } = bindSavedSettings(t);
    const ai = settings.aiRewrite;
    ai.xmlScopeTag = '';
    ai.apiPresets.test.xmlScopeTag = 'game';
    ai.apiPresets.other.xmlScopeTag = '<story>';
    ensureSettingsShape();
    assert.equal(settings.aiRewrite.xmlScopeTag, '');
    assert.deepEqual(settings.aiRewrite.legacyXmlScopes, { test: 'game', other: 'story' });
    assert.equal('xmlScopeTag' in settings.aiRewrite.apiPresets.test, false);
    assert.equal(isActiveAiApiPresetDirty(settings.aiRewrite), false);
    ui.input('#blai-ai-xml-scope', 'body', 'change');
    assert.equal(isActiveAiApiPresetDirty(settings.aiRewrite), false);
    await ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(settings.aiRewrite.xmlScopeTag, 'body');
    await ui.click('#blai-ai-api-preset-save');
    assert.equal('xmlScopeTag' in settings.aiRewrite.apiPresets.other, false);
    ensureSettingsShape();
    assert.equal(settings.aiRewrite.xmlScopeTag, 'body');
    assert.deepEqual(settings.aiRewrite.legacyXmlScopes, { test: 'game', other: 'story' });
});

test('missing live tag is recovered from the active legacy profile only, without leaking other connection fields', t => {
    const { settings } = bindSavedSettings(t);
    delete settings.aiRewrite.xmlScopeTag;
    settings.aiRewrite.apiPresets.test.xmlScopeTag = '';
    settings.aiRewrite.apiPresets.other.xmlScopeTag = 'story';
    ensureSettingsShape();
    assert.equal(settings.aiRewrite.xmlScopeTag, '');
    assert.deepEqual(settings.aiRewrite.legacyXmlScopes, { test: '', other: 'story' });
    delete settings.aiRewrite.xmlScopeTag;
    ensureSettingsShape();
    assert.equal(settings.aiRewrite.xmlScopeTag, 'content');
});

test('disclosure shows only changed names and resetting one section preserves the active profile and unrelated values', async t => {
    const { settings, ui } = bindSavedSettings(t);
    const saved = structuredClone(settings.aiRewrite.apiPresets.test);
    ui.input('#blai-ai-api-key', 'private-new');
    ui.input('#blai-ai-temperature', '0.9');
    ui.input('#blai-ai-max-items', '5');
    ui.input('#blai-ai-additional-parameters', '{"private":"never-echo"}');
    const fields = ui.field('#blai-ai-changed-fields');
    assert.match(fields.text, /密钥/u);
    assert.match(fields.text, /温度/u);
    assert.doesNotMatch(fields.text, /private|never-echo/u);
    const reset = ui.click('#blai-ai-reset-generation');
    ui.click('#blai-risk-confirm-ok');
    await reset;
    assert.equal(settings.aiRewrite.temperature, 0.3);
    assert.equal(settings.aiRewrite.maxItemsPerRequest, 5);
    assert.doesNotMatch(fields.text, /温度/u);
    const requests = ui.click('#blai-ai-reset-request');
    ui.click('#blai-risk-confirm-ok');
    await requests;
    assert.equal(settings.aiRewrite.maxItemsPerRequest, 20);
    assert.match(settings.aiRewrite.additionalParameters, /never-echo/u);
    assert.equal(settings.aiRewrite.apiKey, 'private-new');
    assert.deepEqual(settings.aiRewrite.apiPresets.test, saved);
});

test('daily mode reports local fallback and changes scope without dirtying the API preset', t => {
    const { settings, ui } = bindSavedSettings(t);
    settings.rules = [{ subRules: [{ rewriteMode: 'ai', targets: ['X'], replacements: [''] }] }];
    ui.field('#blai-ai-enabled').checked = false;
    ui.input('#blai-ai-enabled', '', 'change');
    assert.match(ui.field('#blai-clean-daily-state').text, /不请求模型.*程序回退/u);
    assert.match(ui.field('#blai-clean-fallback-text').text, /1 条.*删除/u);
    ui.field('#blai-ai-auto-trigger-enabled').checked = false;
    ui.input('#blai-ai-auto-trigger-enabled', '', 'change');
    assert.match(ui.field('#blai-clean-daily-state').text, /普通程序/u);
    ui.input('#blai-ai-xml-scope', 'game', 'change');
    ui.click('#blai-clean-body-whole');
    assert.equal(settings.aiRewrite.xmlScopeTag, '');
    assert.equal(ui.field('#blai-clean-body-tag').hidden, true);
    ui.click('#blai-clean-body-only');
    assert.equal(settings.aiRewrite.xmlScopeTag, 'game');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '与预设一致');
});

test('legacy notice is dismissible and old names stay as inert text after switching', async t => {
    const { ui, settings } = bindSavedSettings(t);
    settings.aiRewrite.legacyXmlScopes = { '<custom>': '', other: 'game' };
    await ui.input('#blai-ai-api-preset', 'other', 'change');
    assert.equal(ui.field('#blai-clean-migration').hidden, false);
    assert.match(ui.field('#blai-clean-old-list').text, /<custom> · 整条消息\nother · <game>/u);
    ui.click('#blai-clean-migration-ok');
    await ui.input('#blai-ai-api-preset', 'test', 'change');
    assert.equal(ui.field('#blai-clean-migration').hidden, true);
    assert.equal(ui.field('#blai-clean-old-scopes').hidden, false);
    assert.equal(settings.aiRewrite.xmlScopeTag, 'content');
    assert.equal(settings.aiRewrite.apiPresets.test.scopeMigrationSeen, undefined);
});

test('advanced fields reset independently, invalid fields and their explanations agree', t => {
    const { ui, settings } = bindSavedSettings(t);
    ui.input('#blai-ai-additional-parameters', '{"top_k":3}');
    ui.input('#blai-ai-excluded-parameters', '{}');
    assert.equal(ui.field('#blai-ai-excluded-parameters')['aria-invalid'], 'true');
    assert.equal(ui.field('#blai-ai-additional-parameters')['aria-invalid'], 'false');
    ui.click('#blai-ai-clear-excluded');
    assert.equal(settings.aiRewrite.additionalParameters, '{"top_k":3}');
    assert.equal(ui.field('#blai-ai-request-options-error').hidden, true);
    ui.click('#blai-ai-clear-additional');
    assert.equal(settings.aiRewrite.additionalParameters, '');
    assert.equal(ui.field('#blai-ai-api-preset-state').text, '与预设一致');
});

test('daily warnings count enabled subrules once, hide disabled ones and respond to tag conflicts', t => {
    const { ui, settings } = bindSavedSettings(t);
    const risky = { rewriteMode: 'ai', targets: ['X', 'Y'], replacements: ['Z', ''] };
    settings.rules = [{ subRules: [risky, { ...risky, enabled: false }] }, { enabled: false, subRules: [risky] }];
    settings.scopeTags = [{ startTag: '<game>' }];
    ui.input('#blai-ai-xml-scope', 'game', 'change');
    assert.equal(ui.field('#blai-scope-conflict').hidden, false);
    assert.match(ui.field('#blai-clean-fallback-text').text, /^1 条/u);
    assert.match(ui.field('#blai-clean-fallback-list').text, /合集 1.*子规则 1/u);
    ui.click('#blai-clean-body-whole');
    assert.equal(ui.field('#blai-scope-conflict').hidden, true);
    settings.rules[0].enabled = false;
    ui.click('#blai-clean-body-only');
    assert.equal(ui.field('#blai-clean-fallback').hidden, true);
});
