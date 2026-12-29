import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultAiRewriteSettings as defaults } from '../src/settings/defaults.js';
import { aiProviders } from '../src/aiRewrite/providers.js';
import { normalizeApiProfile, applyApiProfile, currentApiProfile, hasPendingProfileChanges, setIndependentMode, saveIndependentPrompt } from '../src/aiRewrite/apiProfiles.js';
import { getAiRewriteTransport, buildAiRewriteGenerateRawConfig } from '../src/aiRewrite/generation.js';
import { buildAiRewriteProxyBody } from '../src/aiRewrite/isolatedRequest.js';

const legacy = normalizeApiProfile({
    baseUrl: 'https://api.deepseek.com', apiKey: 'fixture-old', model: 'user-chosen',
    manualModels: ['manual'], temperature: 0.45, customIncludeHeaders: 'X-Fixture: sample',
    customIncludeBody: 'top_k: 2', streamingEnabled: true,
});

test('custom connections keep their transport and old API snapshots survive toggling independent limits', () => {
    const ai = { ...defaults, ...legacy, timeoutMs: 43000, promptTemplate: 'global',
        apiPresets: { existing: structuredClone(legacy), fresh: normalizeApiProfile() }, activeApiPreset: 'existing' };
    const settings = { aiRewrite: ai, activePreset: 'group', presets: { group: { rules: [], aiRewrite: { temperature: 1.2, promptTemplate: 'local' } } } };
    assert.equal(getAiRewriteTransport(ai), 'tavern-helper-custom-api');
    assert.ok(!('provider' in ai.apiPresets.existing));
    assert.equal(ai.additionalParameters, 'top_k: 2');
    setIndependentMode(settings, true);
    assert.equal(ai.promptTemplate, 'local');
    assert.equal(ai.temperature, 0.45);
    assert.equal(hasPendingProfileChanges(ai), false);
    assert.doesNotMatch(JSON.stringify(ai.beforeIndependent), /fixture-old|apiKey|baseUrl/);
    ai.promptTemplate = 'edited';
    saveIndependentPrompt(settings);
    assert.equal(settings.presets.group.aiRewrite.temperature, 1.2);
    assert.equal(settings.presets.group.aiRewrite.promptTemplate, 'edited');
    const choose = name => { applyApiProfile(ai, ai.apiPresets[name]); ai.activeApiPreset = name; };
    choose('fresh');
    assert.equal(ai.apiKey, '');
    ai.timeoutMs = 99000;
    assert.equal(hasPendingProfileChanges(ai), true);
    ai.apiPresets.fresh = currentApiProfile(ai);
    assert.equal(hasPendingProfileChanges(ai), false);
    assert.ok(!('promptTemplate' in ai.apiPresets.fresh));
    choose('existing');
    assert.equal(ai.timeoutMs, 43000);
    assert.equal(ai.promptTemplate, 'edited');
    assert.deepEqual(ai.apiPresets.existing, legacy);
    choose('fresh');
    assert.equal(ai.timeoutMs, 99000);
    setIndependentMode(settings, false);
    assert.equal(ai.timeoutMs, 43000);
    assert.equal(ai.promptTemplate, 'global');
    assert.equal(hasPendingProfileChanges(ai), false);
    ai.apiPresets.fresh = currentApiProfile(ai);
    setIndependentMode(settings, true);
    assert.equal(ai.timeoutMs, 99000);
    assert.equal(ai.promptTemplate, 'edited');
});

test('each site has its own URL and credentials, switching back removes provider fields', () => {
    assert.equal(new Set(aiProviders.map(site => site.id)).size, 17);
    const ai = { ...defaults, ...legacy };
    for (const site of aiProviders) {
        applyApiProfile(ai, { provider: site.id, baseUrl: site.baseUrl });
        assert.equal(ai.apiKey, '');
        assert.equal(ai.customIncludeHeaders, '');
        assert.deepEqual(ai.manualModels, []);
        assert.throws(() => buildAiRewriteGenerateRawConfig('p', ai), /API Key/);
        Object.assign(ai, { model: 'fixture', apiKey: 'fixture-new', providerThinking: 'disabled' });
        const build = settings => buildAiRewriteProxyBody(buildAiRewriteGenerateRawConfig('p', settings));
        assert.throws(() => build({ ...ai, baseUrl: 'https://example.invalid' }), /地址/);
        const body = build(ai);
        assert.equal(body.type, 'quiet');
        assert.equal(body.reverse_proxy || body.custom_url, site.baseUrl);
        assert.equal(body.proxy_password || JSON.parse(body.custom_include_headers).Authorization, site.id === 'anthropic' ? 'fixture-new' : 'Bearer fixture-new');
        assert.doesNotMatch(JSON.stringify(body), /fixture-old/);
        if (site.thinking === 'boolean') assert.equal(JSON.parse(body.custom_include_body).enable_thinking, false);
        if (site.thinking === 'object') assert.equal(JSON.parse(body.custom_include_body).thinking.type, 'disabled');
        applyApiProfile(ai, legacy);
        assert.deepEqual(currentApiProfile(ai), legacy);
        assert.equal(ai.provider, undefined);
        assert.equal(ai.providerThinking, undefined);
    }
});
