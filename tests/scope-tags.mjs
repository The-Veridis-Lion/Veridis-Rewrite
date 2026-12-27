import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRewriteItems, collectAiMatches } from '../src/aiRewrite/matching.js';
import { renderPromptPure } from '../src/aiRewrite/planning.js';
import { planDeepCleanAiRequests, renderDeepCleanAiRequest } from '../src/deepClean/aiPlanning.js';
import { processDeepCleanProgramCandidates } from '../src/deepClean/programProcessing.js';
import { scanDeepCleanContentItems } from '../src/deepClean/scan.js';
import { applyScopedCompiledReplacementsWithTrackedRanges, compileProcessors } from '../src/rules/engine.js';
import { initAppContext } from '../src/host/appContext.js';
import { bindScopeEvents } from '../src/scope/events.js';
import { closeScopeTagsModal, renderScopeTagsModal } from '../src/scope/view.js';
import { installDocumentStub, installFakeHost, makeSettings } from './helpers/host.mjs';
import { installGlobals } from './helpers/globals.mjs';

const scopeTags = [{ startTag: '<keep>' }, { startTag: '<note>' }];
const rules = (rewriteMode, targets = ['X']) => [{ subRules: [{ mode: 'text', rewriteMode, targets, replacements: ['Z'] }] }];
const aiSettings = { xmlScopeTag: '', protectXmlComments: true };

function installScopeEditor(t, overrides) {
    const { settings } = installFakeHost({ t, settings: makeSettings(overrides) });
    const save = t.mock.fn();
    initAppContext({ saveSettingsDebounced: save });
    t.after(installDocumentStub());
    const handlers = new Map();
    const fields = new Map();
    const $ = selector => {
        if (fields.has(selector)) return fields.get(selector);
        const values = new Map();
        const classes = new Set();
        const field = {
            length: selector === '#blai-purifier-popup' ? 0 : 1,
            on(event, target, listener) {
                if (selector === document) {
                    for (const id of target.split(', ')) handlers.set(event + ':' + id, listener);
                } else if (event === 'click.blaiRiskConfirm') handlers.set('click:' + selector, target);
                return this;
            },
            off() { return this; },
            attr(key, value) { if (value === undefined) return values.get(key); values.set(key, value); return this; },
            removeAttr(key) { values.delete(key); return this; },
            val(value) { return this.attr('value', value); },
            text(value) { return this.attr('text', value); },
            html(value) { return this.attr('html', value); },
            prop(key, value) { return this.attr(key, value); },
            data(key, value) { return this.attr('data-' + key, value); },
            addClass(key) { classes.add(key); return this; },
            removeClass(key) { classes.delete(key); return this; },
            hasClass(key) { return classes.has(key); },
            toggleClass(key, add = !this.hasClass(key)) { return add ? this.addClass(key) : this.removeClass(key); },
            find: $, closest: $, trigger(type) { this.lastEvent = type; return this; }, empty() { return this; },
            append() {}, appendTo() {}, remove() {},
        };
        fields.set(selector, field);
        return field;
    };
    t.after(installGlobals({ $, window: { setTimeout() {} } }));
    bindScopeEvents();
    const fire = (selector, type = 'click', key) => handlers.get(type + ':' + selector).call(selector, {
        type, key, target: selector, preventDefault() {}, stopPropagation() {},
    });
    return { settings, fire, saves: () => save.mock.callCount() };
}

test('scope editor retains a disabled tag when moving groups and rejects duplicate names without saving', t => {
    const { settings, fire, saves } = installScopeEditor(t, {
        scopeTagGroups: [{ id: 'custom', name: 'Custom' }],
        scopeTags: [{ id: 'note', startTag: '<note>', enabled: false }],
    });
    $('#blai-scope-quick-input').val('keep//one//two');
    fire('#blai-scope-quick-input', 'keydown', 'Enter');
    assert.equal(settings.scopeTags.find(tag => tag.startTag === '<keep>').label, 'one//two');
    assert.equal($('#blai-scope-quick-input').val(), '');
    $('.blai-clean-tag-edit').attr('data-id', 'note');
    fire('.blai-clean-tag-edit');
    const input = $('#blai-scope-tag-input');
    assert.equal(input.val(), 'note');
    input.val('keep');
    fire('#blai-scope-tag-save');
    assert.equal(input.attr('aria-invalid'), 'true');
    assert.equal(saves(), 1);
    input.val('<memo>//inline');
    $('#blai-scope-tag-label-input').val('edited');
    $('#blai-scope-tag-group-select').val('custom');
    fire('#blai-scope-tag-label-input', 'keydown', 'Enter');
    const tag = settings.scopeTags.find(tag => tag.id === 'note');
    assert.deepEqual([tag.startTag, tag.label, tag.groupId, tag.enabled], ['<memo>', 'edited', 'custom', false]);
    assert.equal(input.attr('aria-invalid'), undefined);
    assert.equal(input.data('scope-edit-id'), '');
    assert.equal(saves(), 2);
});

test('quick tag errors stay visible without moving focus to the hidden editor', t => {
    const { fire, saves } = installScopeEditor(t, { scopeTags: [{ startTag: '<keep>' }] });
    const quick = $('#blai-scope-quick-input').val('keep');
    fire('#blai-scope-quick-input', 'keydown', 'a');
    assert.equal(quick.lastEvent, undefined);
    fire('#blai-scope-tag-add-quick');
    assert.match($('.blai-toast-text').text(), /已存在/u);
    assert.equal(quick.val(), 'keep');
    assert.equal(quick.lastEvent, 'focus');
    quick.val('bad tag');
    fire('#blai-scope-quick-input', 'keydown', 'Enter');
    assert.match($('.blai-toast-text').text(), /标签名/u);
    assert.equal(quick.val(), 'bad tag');
    assert.equal($('#blai-scope-tag-input').lastEvent, undefined);
    assert.equal(saves(), 0);
});

test('scope group actions keep tag ownership and mode switches save only when changed', async t => {
    const { settings, fire, saves } = installScopeEditor(t, {
        scopeTagGroups: [{ id: 'custom', name: 'Custom' }], scopeTagCollapsedGroups: ['custom'],
        scopeTags: [{ id: 'note', startTag: '<note>', groupId: 'custom' }],
    });
    $('.blai-clean-group-action').attr('data-group-id', 'custom').attr('data-enable', 'false');
    fire('.blai-clean-group-action');
    assert.equal(settings.scopeTags.find(tag => tag.id === 'note').enabled, false);
    assert.match($('#blai-scope-tags-list').html(), /aria-expanded="false"[\s\S]*0 \/ 1 已启用[\s\S]*class="blai-clean-tag-group-body" hidden/u);
    fire('#blai-scope-group-manage-open');
    assert.doesNotMatch($('#blai-scope-tags-list').html(), /class="blai-clean-tag-group-body" hidden/u);
    $('.blai-clean-group-move-up').attr('data-group-id', 'custom');
    fire('.blai-clean-group-move-up');
    assert.equal(settings.scopeTagGroups[0].id, 'custom');
    $('.blai-clean-group-delete').attr('data-group-id', 'custom');
    const pending = fire('.blai-clean-group-delete');
    assert.equal(saves(), 2);
    fire('#blai-risk-confirm-ok');
    await pending;
    assert.equal(settings.scopeTags.find(tag => tag.id === 'note').groupId, 'default');
    assert.deepEqual(settings.scopeTagCollapsedGroups, []);
    $('#blai-scope-mode-cleanse').data('mode', 'cleanse-inside');
    fire('#blai-scope-mode-cleanse');
    fire('#blai-scope-mode-cleanse');
    assert.equal(settings.scopeTagMode, 'cleanse-inside');
    assert.equal($('#blai-scope-mode-protect').attr('aria-checked'), 'false');
    assert.equal($('#blai-scope-mode-cleanse').attr('aria-checked'), 'true');
    closeScopeTagsModal({ reset: true });
    assert.equal($('#blai-scope-group-manage-open').attr('aria-pressed'), 'false');
    assert.equal(saves(), 4);
});

test('scope mode confirmation counts visible rows and partial groups offer both explicit actions', async t => {
    const { fire, saves } = installScopeEditor(t);
    const list = () => $('#blai-scope-tags-list').html();
    const hint = () => $('#blai-scope-tags-hint').text();
    renderScopeTagsModal();
    assert.equal($('#blai-scope-tag-total-count').text(), '0 / 5 已启用');
    assert.match(list(), /0 \/ 5 已启用/u);
    assert.match(list(), /AI 思考内容[\s\S]*&lt;think&gt;[\s\S]*&lt;thinking&gt;/u);
    assert.match(list(), /Horae 记忆表格[\s\S]*Horae 事件记录/u);
    assert.match($('#blai-scope-quick-input').attr('placeholder'), /status/u);
    assert.match(hint(), /未启用.*不限制/u);

    $('.blai-clean-tag-toggle-input').attr('data-id', 'builtin-scope-tag-5').prop('checked', true);
    fire('.blai-clean-tag-toggle-input', 'change');
    assert.match(list(), /1 \/ 5 已启用/u);
    assert.match(list(), /全部启用[\s\S]*全部关闭/u);
    assert.match(hint(), /1 项保护/u);
    $('#blai-scope-mode-cleanse').data('mode', 'cleanse-inside');
    const pending = fire('#blai-scope-mode-cleanse');
    assert.match($('#blai-risk-confirm-text').text(), /1 项.*改写对象/su);
    assert.equal(saves(), 1);
    fire('#blai-risk-confirm-ok');
    await pending;
    assert.match(hint(), /仅改写.*1 项/u);
    assert.match($('#blai-scope-quick-input').attr('placeholder'), /content/u);

    $('.blai-clean-group-action').attr('data-group-id', 'default').attr('data-enable', 'false');
    fire('.blai-clean-group-action');
    assert.match(list(), /0 \/ 5 已启用/u);
    assert.match(hint(), /未启用.*不会改写/u);
    $('.blai-clean-group-action').attr('data-enable', 'true');
    fire('.blai-clean-group-action');
    assert.match(list(), /5 \/ 5 已启用/u);
    assert.match(hint(), /仅改写.*5 项/u);
    assert.equal(saves(), 4);
});

test('the shared COT control toggles both built-ins and deletion keeps both dismissed', async t => {
    const { settings, fire, saves } = installScopeEditor(t);
    $('.blai-clean-tag-toggle-input').attr('data-id', 'builtin-scope-tag-5').prop('checked', true);
    fire('.blai-clean-tag-toggle-input', 'change');
    const enabledTags = () => settings.scopeTags.filter(tag => tag.enabled).map(tag => tag.startTag);
    assert.deepEqual(enabledTags(), ['<think>', '<thinking>']);
    $('.blai-clean-tag-delete').attr('data-id', 'builtin-scope-tag-5');
    const pending = fire('.blai-clean-tag-delete');
    assert.match($('#blai-risk-confirm-text').text(), /2 种.*<think>.*<thinking>/su);
    fire('#blai-risk-confirm-ok');
    await pending;
    assert.deepEqual(enabledTags(), []);
    assert.deepEqual(settings.scopeTagBuiltinDismissed, ['<think>', '<thinking>']);
    assert.equal(saves(), 2);
});

test('cancelled and stale mode requests never reverse the meaning of another selection', async t => {
    const { settings, fire, saves } = installScopeEditor(t, { scopeTags: [{ startTag: '<content>' }] });
    renderScopeTagsModal();
    assert.match($('#blai-scope-conflict-message').text(), /<content>/u);
    assert.match($('#blai-scope-ai-range').text(), /<content>/u);
    assert.equal($('#blai-scope-conflict').prop('hidden'), false);
    $('#blai-scope-mode-cleanse').data('mode', 'cleanse-inside');
    for (const stale of [false, true]) {
        const pending = fire('#blai-scope-mode-cleanse');
        if (stale) settings.scopeTags[0].startTag = '<different>';
        fire(stale ? '#blai-risk-confirm-ok' : '#blai-risk-confirm-cancel');
        await pending;
        assert.equal(settings.scopeTagMode, 'protect');
        assert.equal(saves(), 0);
    }
    assert.equal($('#blai-scope-conflict').prop('hidden'), true);
    settings.aiRewrite.xmlScopeTag = '';
    renderScopeTagsModal();
    assert.match($('#blai-scope-ai-range').text(), /整条消息/u);
});

test('editing a merged thought row validates both names and moves both real members together', t => {
    const { settings, fire, saves } = installScopeEditor(t, { scopeTagGroups: [{ id: 'g', name: 'G' }] });
    $('.blai-clean-tag-edit').attr('data-id', 'builtin-scope-tag-5');
    fire('.blai-clean-tag-edit');
    assert.equal($('#blai-scope-tag-second').val(), 'thinking');
    $('#blai-scope-tag-group-select').val('g');
    $('#blai-scope-tag-label-input').val('Notes');
    $('#blai-scope-tag-input').val('inner');
    $('#blai-scope-tag-second').val('inner');
    fire('#blai-scope-tag-save');
    assert.equal($('#blai-scope-tag-second').attr('aria-invalid'), 'true');
    assert.equal($('#blai-scope-tag-input').attr('aria-invalid'), undefined);
    assert.equal(saves(), 0);
    $('#blai-scope-tag-second').val('outer');
    fire('#blai-scope-tag-save');
    const pair = () => settings.scopeTags.filter(tag => tag.groupId === 'g');
    assert.deepEqual(pair().map(tag => [tag.startTag, tag.label, tag.enabled]), [['<inner>', 'Notes', false], ['<outer>', 'Notes', false]]);
    assert.match($('#blai-scope-tags-list').html(), /Notes[\s\S]*&lt;inner&gt;[\s\S]*&lt;outer&gt;/u);
    assert.doesNotMatch($('#blai-scope-tags-list').html(), /&lt;thinking&gt;/u);
    $('.blai-clean-group-action').attr('data-group-id', 'g').attr('data-enable', 'true');
    fire('.blai-clean-group-action');
    assert.equal(pair().filter(tag => tag.enabled).length, 2);
    assert.equal(saves(), 2);
});

test('restore only missing built-ins, retain custom edits and show partial thought state accurately', async t => {
    const { fire, settings, saves } = installScopeEditor(t, {
        scopeTagBuiltinDismissed: ['<think>', '<horae>'],
        scopeTags: [{ id: 'mine', startTag: '<mine>', enabled: true }, { id: 'old', startTag: '<thinking>', label: 'My label', enabled: true }],
    });
    fire('#blai-scope-group-manage-open');
    assert.equal($('#blai-scope-restore').prop('disabled'), false);
    assert.doesNotMatch($('#blai-scope-tags-list').html(), /&lt;think&gt;/u);
    const cancel = fire('#blai-scope-restore');
    fire('#blai-risk-confirm-cancel');
    await cancel;
    assert.equal(saves(), 0);
    assert.equal(settings.scopeTagBuiltinDismissed.length, 2);
    const pending = fire('#blai-scope-restore');
    fire('#blai-risk-confirm-ok');
    await pending;
    assert.deepEqual(settings.scopeTagBuiltinDismissed, []);
    assert.equal(settings.scopeTags.find(tag => tag.id === 'old').label, 'My label');
    assert.deepEqual(settings.scopeTags.filter(tag => tag.enabled).map(tag => tag.id), ['mine', 'old']);
    assert.match($('#blai-scope-tags-list').html(), /部分启用/u);
    assert.equal($('#blai-scope-restore').prop('disabled'), true);
    await fire('#blai-scope-restore');
    assert.equal(saves(), 1);
});

test('restoration counts only genuinely missing built-ins even when an old dismissal is stale', async t => {
    const { fire, settings, saves } = installScopeEditor(t, {
        scopeTagBuiltinDismissed: ['<think>', '<horae>'],
        scopeTags: [{ id: 'renamed', startTag: '<inner>', builtinKey: '<think>', label: 'Custom' }],
    });
    renderScopeTagsModal();
    assert.match($('#blai-scope-tags-list').html(), /Custom/u);
    const pending = fire('#blai-scope-restore');
    assert.match($('#blai-risk-confirm-text').text(), /补回 1 种/u);
    fire('#blai-risk-confirm-ok');
    await pending;
    assert.equal(saves(), 1);
    assert.equal(settings.scopeTags.find(tag => tag.builtinKey === '<think>').startTag, '<inner>');
    assert.equal(settings.scopeTags.find(tag => tag.builtinKey === '<horae>').enabled, false);
    settings.scopeTagBuiltinDismissed = ['<think>'];
    renderScopeTagsModal();
    assert.equal($('#blai-scope-restore').prop('disabled'), true);
    assert.equal(saves(), 1);
});

test('inspection action escapes labels and dismisses the snapshot when scope changes', t => {
    const { fire, saves } = installScopeEditor(t, { scopeTags: [{ startTag: '<keep>', label: '<img onerror=bad>' }] });
    initAppContext({ chat: [{ is_user: false, mes: '<keep>privateText</keep>' }] });
    fire('#blai-scope-inspect');
    const snapshot = $('#blai-scope-report');
    assert.match(snapshot.html(), /&lt;img.*&gt;/u);
    assert.doesNotMatch(snapshot.html(), /<img|privateText/u);
    assert.equal(snapshot.prop('hidden'), false);
    assert.equal($('#blai-scope-inspect-label').text(), '收起检查结果');
    fire('#blai-scope-inspect');
    assert.equal(snapshot.prop('hidden'), true);
    assert.match($('#blai-scope-inspect-label').text(), /检查最近回复/u);
    fire('#blai-scope-inspect');
    assert.equal(saves(), 0);
    renderScopeTagsModal();
    assert.equal(snapshot.prop('hidden'), true);
});

// Each X marks a potential hit. Expected Z positions independently specify the allowed offsets.
for (const [name, originalText, protect, inside] of [
    ['same tag nested',
        'X<keep><keep>X</keep>X</keep>X',
        'Z<keep><keep>X</keep>X</keep>Z',
        'X<keep><keep>Z</keep>Z</keep>X'],
    ['different tags nested',
        '<note>X<keep>X</keep>X</note>',
        '<note>X<keep>X</keep>X</note>',
        '<note>Z<keep>Z</keep>Z</note>'],
    ['unclosed then paired', 'X<note>X<keep>X</keep>X', 'Z<note>Z<keep>X</keep>Z', 'X<note>X<keep>Z</keep>X'],
    ['adjacent and empty', '<keep></keep>X<note>X</note>', '<keep></keep>Z<note>X</note>', '<keep></keep>X<note>Z</note>'],
]) {
    for (const [scopeTagMode, expected] of [['protect', protect], ['cleanse-inside', inside]]) {
        test(`${scopeTagMode}: Deep Clean scan, Program edits and AI targets agree for ${name}`, async () => {
            const settings = { scopeTags, scopeTagMode };
            const input = { processingMode: 'program', preset: { rules: rules('program') }, processingSemantics: settings };
            const items = [{ kind: 'assistant-swipe', programEligible: true, originalText }];
            const offsets = [...expected.matchAll(/Z/g)].map(match => match.index);
            const scan = await scanDeepCleanContentItems(input, items);
            assert.equal(scan.programHitCount, offsets.length);
            assert.deepEqual(scan.affectedItemIndexes, offsets.length ? [0] : []);
            const results = processDeepCleanProgramCandidates(input, items, scan);
            assert.deepEqual(results, offsets.length ? [{ itemIndex: 0, programCandidate: expected }] : []);

            const matches = collectAiMatches(originalText, { ...settings, rules: rules('ai') }, aiSettings);
            assert.deepEqual(matches.map(hit => hit.start), offsets);
            const targets = buildRewriteItems(originalText, matches, settings, aiSettings);
            assert.deepEqual(targets.map(({ start, end }) => originalText.slice(start, end)), offsets.map(() => 'X'));
        });
    }
}

test('nested protected text is redacted through the outer close in the AI prompt', () => {
    const source = 'X<keep><keep>inner</keep>privateTail</keep>visible';
    const settings = { scopeTags, scopeTagMode: 'protect', rules: rules('ai') };
    const matches = collectAiMatches(source, settings, aiSettings);
    const items = buildRewriteItems(source, matches, settings, aiSettings);
    const prompt = renderPromptPure(source, items, settings, aiSettings);
    assert.doesNotMatch(prompt, /inner|privateTail/u);
    assert.match(prompt, /<keep>\[已保护内容\]<\/keep>visible/u);
});

test('Deep Clean body projection keeps outer protection across XML segments and preserves target offsets', async () => {
    const originalText = '<keep><content>privateFirst</content></keep>'
        + '<keep><content>privatePrefix</keep>X<keep>privateSuffix</content></keep>'
        + '<content>visible</content>';
    const input = {
        processingMode: 'program-ai', messageAiScope: 'body',
        preset: { rules: rules('ai'), aiRewrite: { promptTemplate: '{{annotatedSource}}' } },
        processingSemantics: { scopeTags, scopeTagMode: 'protect' },
    };
    const contentItems = [{ kind: 'assistant-swipe', aiEligible: true, programEligible: true, originalText }];
    const scan = await scanDeepCleanContentItems(input, contentItems);
    const programProposedResults = processDeepCleanProgramCandidates(input, contentItems, scan);
    const run = { input, contentItems, programProposedResults };
    const [request] = planDeepCleanAiRequests(run).requests;
    const { prompt, requestItems } = renderDeepCleanAiRequest(run, request);
    assert.doesNotMatch(prompt, /private/u);
    assert.match(prompt, /visible/u);
    assert.match(prompt, /<rewrite_target id="item-0-hit-1">X<\/rewrite_target>/u);
    const [target] = requestItems[0].rewriteItems;
    assert.equal(requestItems[0].sourceSegments[target.segmentIndex].start + target.relativeStart, originalText.indexOf('X'));
});

test('Deep Clean binds only projected matches after program edits, deletions and XML cropping', async () => {
    const input = {
        processingMode: 'program-ai', messageAiScope: 'body',
        preset: { rules: [{ subRules: [
            { targets: ['前'], replacements: ['前缀'] },
            { targets: ['旧'], replacements: ['新词'] },
            { targets: ['删'], replacements: [] },
            { targets: ['旧', '删'], rewriteMode: 'ai', aiPromptTemplate: '审阅目标' },
        ] }], aiRewrite: { promptTemplate: '{{annotatedSource}}' } },
    };
    const contentItems = ['外部<content>前旧删。</content>', '外部<content>旧。</content>']
        .map(originalText => ({ kind: 'assistant-swipe', aiEligible: true, programEligible: true, originalText }));
    const scan = await scanDeepCleanContentItems(input, contentItems);
    const programProposedResults = processDeepCleanProgramCandidates(input, contentItems, scan);
    const run = { input, contentItems, programProposedResults };
    const [request] = planDeepCleanAiRequests(run).requests;
    const { prompt } = renderDeepCleanAiRequest(run, request);
    assert.deepEqual(JSON.parse(prompt.match(/<rewrite_matches>(.*?)<\/rewrite_matches>/u)?.[1] ?? 'null'), {
        'item-0-hit-1': { r1: [[2, 4, '新词']] },
        'item-1-hit-1': { r1: [[0, 2, '新词']] },
    });
    assert.doesNotMatch(prompt, /外部|旧/u);
});

test('cleanse-inside preserves nested delimiters and projects changed lengths onto the original ranges', () => {
    const source = 'a<keep>aa<note>aa</note>aa</keep>a';
    const { dataProcessors } = compileProcessors([{ subRules: [{ targets: ['aa', 'note'], replacements: ['b'] }] }]);
    const start = source.lastIndexOf('aa');
    const result = applyScopedCompiledReplacementsWithTrackedRanges(source, dataProcessors,
        { scopeTags, scopeTagMode: 'cleanse-inside' }, [{ start, end: start + 2 }]);
    assert.equal(result.text, 'a<keep>b<note>b</note>b</keep>a');
    assert.equal(result.valid, true);
    assert.deepEqual(result.ranges, [{ start: start - 2, end: start - 1 }]);
});

test('AI scope ignores delimiters in protected comments and variable updates and excludes code and MVU placeholders', () => {
    const source = '<keep><!-- </keep> --><UpdateVariable></keep></UpdateVariable>X</keep>`X`<StatusPlaceHolderImpl/>X';
    const settings = { scopeTags, scopeTagMode: 'protect', rules: rules('ai', ['X', 'StatusPlaceHolderImpl']) };
    const matches = collectAiMatches(source, settings, aiSettings);
    assert.deepEqual(matches.map(match => match.start), [source.lastIndexOf('X')]);
    const items = buildRewriteItems(source, matches, settings, aiSettings);
    assert.deepEqual(items.map(item => item.text), ['X']);
});
