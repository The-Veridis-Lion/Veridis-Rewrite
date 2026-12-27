import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertControl, attribute, contents, markup, page, readStyle, tagById } from './helpers/markup.mjs';

const aiPage = page('ai');
const aiCss = readStyle('ai');
const generationFields = [
    'temperature', 'top-p', 'top-k', 'frequency-penalty', 'presence-penalty', 'repetition-penalty',
    'max-tokens', 'timeout', 'max-retries', 'max-items', 'max-context',
];

test('generation controls appear once and no longer offer rule-level overrides', () => {
    for (const field of generationFields) assertControl('blai-ai-' + field, 'input', { type: 'number' }, aiPage);
    assert.doesNotMatch(markup, /规则集覆盖|全部跟随 API|-override"|规则集请求设置/u);
    tagById('blai-ai-sampling-preview', aiPage);
    const rules = page('overview');
    assert.match(rules, /AI 改写提示词/u);
    tagById('blai-ai-prompt', rules);
});

test('the provider selector describes its protocol and the refresh button keeps its place beside both model inputs', () => {
    assertControl('blai-ai-provider', 'select', { 'aria-describedby': 'blai-ai-provider-protocol' }, aiPage);
    assertControl('blai-ai-provider-protocol', 'span', { 'aria-live': 'polite' }, aiPage);
    const refresh = aiCss.match(/\.blai-ai-model-row \.blai-ai-icon-button\s*\{([^}]*)\}/u)?.[1];
    assert.match(refresh, /grid-area:\s*1\s*\/\s*2/u);
});

test('DeepSeek explains both output modes and the shared format check next to the selector', () => {
    assertControl('blai-ai-thinking-mode', 'select', { 'aria-describedby': 'blai-ai-thinking-help' }, aiPage);
    const selector = assertControl('blai-ai-json-mode', 'select', { 'aria-label': '模型返回格式', 'aria-describedby': 'blai-ai-json-mode-help' }, aiPage);
    const options = contents(selector).match(/<option\b[^>]*>/gu);
    assert.deepEqual(options.map(tag => attribute(tag, 'value')), ['json_object', 'prompt']);
    const help = contents(assertControl('blai-ai-json-mode-help', 'small', {}, aiPage));
    assert.match(help, /接口约束 JSON.*接口/su);
    assert.match(help, /提示词约束 JSON.*文字/su);
    assert.match(help, /两种方式.*检查.*格式/su);
    assert.equal(help.match(/<span\b/gu)?.length, 3);
    assert.deepEqual([...help.matchAll(/<b>([^<]+)<\/b>/gu)].map(match => match[1]), ['接口约束 JSON', '提示词约束 JSON']);
    assert.match(aiCss, /#blai-ai-json-mode-help b\s*\{[^}]*white-space:\s*nowrap\b/u);
    const lines = aiCss.match(/#blai-ai-json-mode-help > span\s*\{([^}]*)\}/u)?.[1];
    assert.match(lines, /display:\s*block\b/u);
    assert.match(lines, /text-wrap:\s*balance\b/u);
});

test('API presets have one toolbar above the AI columns with a named save action and separate live state', () => {
    const bars = [...aiPage.matchAll(/<section\b[^>]*aria-labelledby="blai-ai-api-preset-title"[^>]*>(.*?)<\/section>/gsu)];
    assert.equal(bars.length, 1);
    const bar = bars[0][1];
    assert.ok(bars[0].index < aiPage.indexOf('blai-ai-connection-title'));
    assert.deepEqual([...bar.matchAll(/<button\b[^>]*id="blai-ai-api-preset-(\w+)"/gu)].map(match => match[1]),
        ['new', 'edit', 'delete', 'save']);
    assertControl('blai-ai-api-preset-state', 'span', { role: 'status' }, bar);
    assert.match(contents(tagById('blai-ai-api-preset-save', bar)), /保存为预设/u);
    assert.doesNotMatch(bar, /<label[^>]*>(?:(?!<\/label>)[\s\S])*<button/u);
});

test('ruleset instructions start open with a compact editor and an independent fullscreen action', () => {
    assertControl('blai-ai-prompt-toggle', 'button', { 'aria-controls': 'blai-ai-prompt', 'aria-expanded': 'false' });
    assertControl('blai-ai-prompt', 'textarea', { rows: '3', 'aria-labelledby': 'blai-ai-prompt-title' });
    assert.match(contents(tagById('blai-ai-prompt-expand')), /全屏编辑/u);
});

test('advanced request overrides start collapsed', () => {
    const tag = assertControl('blai-ai-request-options', 'details', { open: undefined }, aiPage);
    assert.ok(attribute(tag, 'class').split(/\s+/u).includes('blai-ai-request-options'));
    const advanced = contents(tag);
    assert.match(advanced, /<summary[^>]*>.*高级请求参数.*blai-ai-request-options-state/su);
    for (const id of ['blai-ai-additional-parameters', 'blai-ai-excluded-parameters', 'blai-ai-request-options-error']) {
        tagById(id, advanced);
    }
    assert.doesNotMatch(advanced, /type="number"/u);
});

test('AI controls stay in the page on phones and share the settings cards and switches', () => {
    assert.deepEqual([...aiPage.matchAll(/<h2\b[^>]*id="blai-ai-([\w-]+)-title"/gu)].map(match => match[1]),
        ['api-preset', 'connection', 'generation', 'request']);
    const clean = page('clean');
    assert.doesNotMatch(aiPage, /blai-ai-(?:enabled|auto-trigger-enabled|xml-scope)"/u);
    assert.match(clean, /日常 AI 改写[\s\S]*仅正文标签内[\s\S]*整条消息[\s\S]*blai-ai-xml-scope/u);
    assert.match(clean, /标签外文字.*上下文/u);
    assert.match(aiPage, /模型列表[\s\S]*流式接收[\s\S]*测试连接/u);
    assert.match(aiPage, /生效参数预览/u);
    assert.doesNotMatch(aiPage, /边生成边预览|本次请求/u);
    for (const id of ['enabled', 'auto-trigger-enabled', 'streaming-enabled']) {
        const panel = id === 'streaming-enabled' ? aiPage : clean;
        const tag = assertControl('blai-ai-' + id, 'input', { type: 'checkbox' }, panel);
        assert.match(panel.slice(panel.indexOf(tag) + tag.length), /^\s*<span[^>]*class="blai-switch-track"/u);
    }
    assert.match(readStyle('foundation'), /:is\(\.blai-tools-section, \.blai-clean-section, \.blai-ai-section, \.blai-home-section\)/u);
    assert.match(aiPage, /<header[^>]*>\s*<h2[^>]*id="blai-ai-connection-title"[^>]*>API 连接<\/h2>.*?id="blai-ai-test-status"/su);
    assertControl('blai-ai-connection-status', 'span', { role: 'status' }, aiPage);
    const open = assertControl('blai-ai-generation-open', 'button', { 'aria-controls': 'blai-ai-generation-modal' }, aiPage);
    assert.match(contents(open), /参数说明/u);
    assertControl('blai-ai-generation-modal-body', 'dl', { tabindex: '0' });
    const events = readFileSync(new URL('../src/aiRewrite/settingsEvents.js', import.meta.url), 'utf8');
    assert.doesNotMatch(events, /syncAiResponsiveLayout|aiMobileLayoutMedia|\.appendTo\('#blai-ai-generation-modal-body'\)/u);
    assert.doesNotMatch(aiCss, /\.blai-ai-secondary-column\s*\{[^}]*display:\s*none/u);
});

test('AI fields avoid the legacy mobile select width cap and keep a dropdown indicator', () => {
    assert.doesNotMatch(aiPage, /class="[^"]*\bblai-(?:select-box|input|textarea)\b/u);
    assert.match(aiCss, /\.blai-ai-settings select\s*\{[^}]*appearance:\s*auto/u);
});

test('all numeric controls share accessible descriptions with the parameter dialog without focus popups', () => {
    const section = aiPage.slice(aiPage.indexOf(tagById('blai-ai-generation-section', aiPage)));
    const descriptions = contents(tagById('blai-ai-generation-modal-body'));
    assert.equal(descriptions.match(/<dt>/gu)?.length, generationFields.length);
    const hints = new Map();
    for (const [, label, content] of section.matchAll(/(<label\b[^>]*>)(.*?)<\/label>/gsu)) {
        const input = content.match(/<input\b[^>]*>/u)?.[0];
        if (!input || attribute(input, 'type') !== 'number') continue;
        const field = attribute(input, 'id').replace(/^blai-ai-/u, '');
        assert.doesNotMatch(label + input, /\btitle=/u);
        const term = content.match(/class="blai-ai-control-label">([^<]+)/u)[1];
        const definition = assertControl(attribute(input, 'aria-describedby'), 'dd', {}, descriptions);
        assert.ok(descriptions.slice(0, descriptions.indexOf(definition)).trimEnd().endsWith('<dt>' + term + '</dt>'), field);
        const hint = contents(definition);
        assert.ok(hint?.trim(), field);
        assert.doesNotMatch(hint, /。$/u);
        hints.set(field, hint);
    }
    assert.deepEqual(new Set(hints.keys()), new Set(generationFields));
    assert.match(hints.get('max-tokens'), /0.*默认/u);
    assert.match(hints.get('max-retries'), /0.*深度清理.*不自动恢复/u);
    assert.match(hints.get('max-items'), /目标.*跟随 AI 配置/u);
    assert.match(hints.get('max-context'), /日常改写.*字符/u);
    assert.doesNotMatch(aiCss, /content:\s*attr\(title\)/u);
    assert.doesNotMatch(readFileSync(new URL('../src/aiRewrite/settingsEvents.js', import.meta.url), 'utf8'), /label\[title\]/u);
});

test('unreferenced AI component styles stay removed', () => {
    assert.doesNotMatch(aiCss, /blai-ai-rewrite-badge|blai-ai-inline-option|blai-ai-copy-button/u);
});
