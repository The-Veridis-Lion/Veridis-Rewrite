import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { initAppContext } from '../src/host/appContext.js';
import { defaultSettings, extensionName } from '../src/settings/defaults.js';
import { compileRegexTarget } from '../src/rules/regex.js';

test('recommended import is deferred, preserves the active settings and assigns an unused preset name', async t => {
    const binding = '#blai-preset-recommended-import';
    const previousGlobals = { $: globalThis.$, document: globalThis.document, HTMLElement: globalThis.HTMLElement, fetch: globalThis.fetch };
    const asset = new URL('../vendor/veridis-recommended-rules.json', import.meta.url);
    const actions = [];
    const handlers = new Map();
    let dataLoads = 0;
    let assetAvailable = false;
    globalThis.fetch = async url => {
        assert.equal(url.href, asset.href);
        dataLoads++;
        if (!assetAvailable) return new Response(null, { status: 404 });
        return new Response(await readFile(asset));
    };
    t.after(() => Object.assign(globalThis, previousGlobals));
    globalThis.document = { getElementById: () => null };
    globalThis.HTMLElement = class {};
    globalThis.$ = selector => {
        const $element = new Proxy({ length: 0 }, {
            get(target, property) {
                if (property === 'length') return target.length;
                if (property === 'attr') return (...args) => args.length === 1 ? selector?.result : $element;
                if (property === 'on') {
                    return (event, targetSelector, handler) => {
                        if (event === 'click touchend' && targetSelector === 'button') {
                            actions.push(result => handler.call({ result }, { type: 'click' }));
                        }
                        if (typeof handler === 'function') handlers.set(event + ':' + targetSelector, handler);
                        return $element;
                    };
                }
                return () => $element;
            },
        });
        return $element;
    };

    const settings = structuredClone(defaultSettings);
    const activeRules = [{ name: '当前组', enabled: true, subRules: [] }];
    const legacyPreset = structuredClone(activeRules);
    settings.rules = activeRules;
    settings.activePreset = '推荐规则';
    settings.defaultPreset = '推荐规则';
    settings.presets = { 推荐规则: legacyPreset, '推荐规则 (2)': null };
    Object.assign(settings.aiRewrite, {
        baseUrl: 'https://fixture.invalid',
        apiKey: 'fixture-key',
        apiPresets: { fixture: { model: 'fixture-model' } },
        activeApiPreset: 'fixture',
    });
    const aiBefore = structuredClone(settings.aiRewrite);
    let saves = 0;
    initAppContext({
        extension_settings: { [extensionName]: settings },
        saveSettingsDebounced: () => saves++,
    });

    const { bindPresetEvents } = await import('../src/presets/events.js');
    bindPresetEvents();
    assert.equal(dataLoads, 0);
    const click = handlers.get('click:' + binding);
    const cancelled = click();
    actions.shift()('cancel');
    await cancelled;
    assert.equal(dataLoads, 0);
    assert.equal(saves, 0);
    assert.deepEqual(Object.keys(settings.presets), ['推荐规则', '推荐规则 (2)']);

    const unavailable = click();
    actions.shift()('ok');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(actions.length, 1);
    actions.shift()('ok');
    await unavailable;
    assert.equal(dataLoads, 1);
    assert.equal(saves, 0);
    assert.deepEqual(Object.keys(settings.presets), ['推荐规则', '推荐规则 (2)']);
    assert.equal(settings.rules, activeRules);
    assert.deepEqual(settings.aiRewrite, aiBefore);

    assetAvailable = true;
    const importing = click();
    await click();
    assert.equal(actions.length, 1);
    assert.equal(dataLoads, 1);
    actions.shift()('ok');
    await importing;
    assert.equal(dataLoads, 2);
    assert.equal(saves, 1);
    assert.equal(settings.rules, activeRules);
    assert.deepEqual(settings.rules, [{ name: '当前组', enabled: true, subRules: [] }]);
    assert.equal(settings.activePreset, '推荐规则');
    assert.equal(settings.defaultPreset, '推荐规则');
    assert.equal(settings.presets.推荐规则, legacyPreset);
    assert.equal(settings.presets['推荐规则 (2)'], null);
    assert.deepEqual(settings.aiRewrite, aiBefore);

    const imported = settings.presets['推荐规则 (3)'];
    assert.deepEqual(Object.keys(imported), ['rules', 'aiRewrite']);
    assert.deepEqual(Object.keys(imported.aiRewrite), ['promptTemplate', 'promptProtocolVersion']);
    assert.ok(imported.aiRewrite.promptTemplate);
    assert.equal(imported.rules.length, 23);
    assert.ok(imported.rules.some(group => group.activationWarningEnabled));
    assert.ok(imported.rules.every(group => !group.activationWarningEnabled || group.enabled === false));
    const rules = imported.rules.flatMap(group => group.subRules);
    assert.equal(rules.length, 303);
    assert.ok(rules.some(rule => rule.rewriteMode === 'ai' && rule.aiPromptTemplate));
    for (const rule of rules.filter(rule => rule.mode === 'regex')) {
        for (const target of rule.targets) {
            assert.equal(compileRegexTarget(target).ok, true, rule.remark);
        }
    }
});
