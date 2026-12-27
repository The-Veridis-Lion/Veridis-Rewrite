import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { showResponsivePage } from '../src/ui/shell.js';
import { installGlobals } from './helpers/globals.mjs';
import { assertControl, attribute, contents, markup, page, readStyle, tagById } from './helpers/markup.mjs';

const css = readStyle('foundation');
const shellCss = readStyle('shell');
const homeCss = readStyle('home');
const toolsCss = readStyle('tools');

test('short setting explanations balance their lines and omit terminal full stops', () => {
    for (const name of ['ai', 'clean', 'tools']) {
        const panel = page(name);
        assert.doesNotMatch(panel, /。<\/(?:p|small)>/u, name);
    }
    assert.match(readStyle('ai'), /\.blai-ai-settings small\s*\{[^}]*text-wrap:\s*balance/u);
    assert.match(readStyle('clean'), /\.blai-deep-clean-option small\s*\{[^}]*text-wrap:\s*balance/u);
    for (const [style, id] of [['ai', 'ai'], ['clean', 'deep-clean']]) {
        const rule = readStyle(style).split('#blai-' + id + '-sampling-preview {')[1]?.split('}')[0];
        assert.match(rule, /word-break:\s*keep-all/u);
    }
    assert.match(toolsCss, /\.blai-tools-setting-copy p\s*\{[^}]*text-wrap:\s*balance/u);
});

test('the replacement field is labelled and linked to its mode-specific hint', () => {
    assertControl('blai-modal-sub-rep-label', 'label', { for: 'blai-modal-sub-rep' });
    assertControl('blai-modal-sub-rep', 'textarea', { 'aria-describedby': 'blai-modal-sub-rep-hint' });
    assertControl('blai-modal-sub-rep-hint', 'div', { 'aria-live': 'polite' });
    assert.doesNotMatch(markup, /留空则只使用规则集提示词/u);
});

test('navigation, daily controls and Difference actions share rewrite terminology', () => {
    assert.doesNotMatch(markup, /净化|改动明细|普通改写|启用改写|「规则」/u);
    for (const label of ['标签改写范围', '启用 AI 改写', '改写明细保留数量', '撤回改写', 'Shujuku 自动改写', '程序替换', '手动修改']) {
        assert.ok(markup.includes(label), label);
    }
});

test('desktop and mobile share compact titles and a single save action inside Rules', t => {
    const pages = [['overview', '规则配置'], ['ai', 'AI 配置'], ['clean', '改写配置'], ['tools', '设置']];
    const buttons = [...markup.matchAll(/<button\b[^>]*data-page-target="(\w+)"[^>]*>\s*<svg[^>]*>.*?<\/svg>\s*<span>([^<]+)<\/span>/gsu)];
    assert.deepEqual(buttons.map(([, key, text]) => [key, text]), [...pages, ...pages]);
    assert.match(markup, /id="blai-responsive-title"[^>]*>规则配置<\/strong>/u);
    const fields = {};
    t.after(installGlobals({ $: () => ({
        length: 1,
        find: selector => ({
            each() {},
            text(value) { fields[selector] = value; },
            prop(name, value) { fields[selector + '.' + name] = value; },
        }),
    }) }));
    for (const [key, text] of [...pages, pages[0]]) {
        showResponsivePage(key);
        assert.equal(fields['[data-title], #blai-responsive-title'], text);
    }
    const overview = page('overview');
    tagById('blai-preset-save', overview);
    assert.match(overview, /blai-preset-bar[\s\S]*id="blai-preset-save-state"[\s\S]*id="blai-preset-save"[^>]*>.*更新规则集<\/button>/u);
    assert.doesNotMatch(markup, /blai-responsive-description/u);
    const tour = readFileSync(new URL('../src/ui/tour.js', import.meta.url), 'utf8');
    assert.doesNotMatch(tour, /首页|工具页/u);
});

test('the rules toolbar labels enabled counts separately from AI readiness and local inspection', () => {
    assert.match(markup, /AI 改写规则 <b id="blai-ai-rule-count">0<\/b>/u);
    assert.match(markup, /<button [^>]*id="blai-check-ai-rules"[^>]*>检查规则命中<\/button>/u);
    assert.doesNotMatch(markup, /AI 启用中|反序排序|保存合集|规则组合集名称/u);
    for (const id of ['blai-rule-display-sort', 'blai-btn-batch-enable', 'blai-btn-batch-disable',
        'blai-rule-filter-kind', 'blai-rule-filter-state', 'blai-rule-filter-risk', 'blai-match-sample',
        'blai-rule-report-details', 'blai-rule-scope-conflict']) {
        assert.equal(markup.split('id="' + id + '"').length, 2, id);
    }
    assert.match(homeCss, /@container blai-home[^{}]+\{[^{}]*\.blai-rule-order\[open\]/u);
    assert.match(homeCss, /\.blai-rule-filters\s*\{[^}]+minmax\(0, 1fr\)/u);
    assert.match(homeCss, /\.blai-rule-preview-row\s*\{[^}]+minmax\(0, 1fr\)/u);
});

test('local rule updates have a collapsed summary and two explicit actions', () => {
    const details = markup.match(/<details id="blai-builtin-update"[^>]*hidden>[\s\S]*?<\/details>/u)?.[0];
    assert.match(details, /<summary id="blai-builtin-summary">/u);
    assert.match(details, /id="blai-builtin-backup-update">备份并恢复推荐规则/u);
    assert.match(details, /id="blai-builtin-restore">直接恢复推荐规则/u);
});

const modals = [
    { id: 'blai-ai-generation-modal', card: 'blai-ai-generation-modal-card', title: 'blai-ai-generation-modal-title' },
    { id: 'blai-rule-edit-modal', card: 'blai-edit-modal-card', title: 'blai-edit-modal-title' },
    { id: 'blai-risk-confirm-modal', card: 'blai-risk-confirm-card', title: 'blai-risk-confirm-title' },
    { id: 'blai-risk-info-modal', card: 'blai-risk-info-card', title: 'blai-risk-info-title' },
    { id: 'blai-ai-prompt-modal', card: 'blai-ai-prompt-modal-card', title: 'blai-ai-prompt-modal-title' },
    { id: 'blai-rule-transfer-modal', card: 'blai-transfer-content', title: 'blai-transfer-title' },
    { id: 'blai-preset-import-choice-modal', card: 'blai-import-choice-card', title: 'blai-import-choice-title' },
    { id: 'blai-rule-search-modal', card: 'blai-rule-search-card', title: 'blai-rule-search-title' },
    { id: 'blai-scope-tag-editor-modal', card: 'blai-scope-tag-editor-card', title: 'blai-scope-tag-editor-title' },
    { id: 'blai-diff-modal', card: 'blai-diff-modal-card', title: 'blai-diff-modal-title' },
    { id: 'blai-diff-related-modal', card: 'blai-diff-related-card', title: 'blai-diff-related-title' },
    { id: 'blai-subrule-edit-modal', card: 'blai-subrule-modal-card', title: 'blai-subrule-modal-title' },
];

function readCardTag(card) {
    const match = markup.match(new RegExp(`<div[^>]*class="[^"]*${card}[^"]*"[^>]*>`));
    assert.ok(match, `missing modal card ${card}`);
    return match[0];
}

test('Difference keeps the approved detail viewer structure and direct display controls', () => {
    const modal = markup.slice(markup.indexOf('id="blai-diff-modal"'), markup.indexOf('id="blai-diff-related-modal"'));
    assert.match(modal, /class="blai-diff-title-text">改写明细<\/span>/u);
    assert.match(modal, /class="blai-diff-readonly-tag">只读对比<\/span>/u);
    assert.match(modal, /aria-label="改写明细来源筛选"/u);
    const filters = modal.match(/<button\b[^>]*data-blai-diff-filter-source=[^>]*>/gu);
    assert.deepEqual(filters.map(tag => attribute(tag, 'data-blai-diff-filter-source')), ['program', 'ai', 'manual']);
    for (const filter of filters) assert.equal(attribute(filter, 'aria-pressed'), 'false');
    for (const mode of ['sentence', 'snippet', 'full']) {
        assertControl('blai-diff-mode-' + mode, 'button', {
            'data-blai-diff-mode': mode, 'aria-pressed': String(mode === 'snippet'),
        }, modal);
    }
    tagById('blai-diff-nav-summary', modal);
    assertControl('blai-diff-only-matches', 'input', { checked: '' }, modal);
    assert.doesNotMatch(modal, /净化前文透视|blai-diff-filter-panel|blai-diff-filter-toggle|blai-diff-mode-text/u);
    assert.doesNotMatch(markup, /前文透视/u);
});

test('Difference centers inside an explicit viewport even when the mobile host fixes body', () => {
    const diff = readStyle('diff');
    // A transformed html with a fixed body can give an inset-only overlay zero available height.
    const overlay = diff.match(/#blai-diff-modal\s*\{([^}]*)\}/u)?.[1] || '';
    assert.match(overlay, /position:\s*fixed\b/u);
    assert.match(overlay, /^\s*height:\s*var\(--doc-height,\s*100dvh\)/mu);
    assert.match(overlay, /box-sizing:\s*border-box\b/u);
    for (const edge of ['top', 'right', 'bottom', 'left']) {
        assert.ok(overlay.includes('env(safe-area-inset-' + edge + ', 0px)'), edge);
    }

    const cards = [...diff.matchAll(/\.blai-diff-modal-card\s*\{([^}]*)\}/gu)].map(match => match[1]).join('\n');
    assert.match(cards, /^\s*height:\s*100%/mu);
    assert.doesNotMatch(cards, /(?:^|;)\s*height:[^;]*vh/mu, 'mobile overrides must respect the padded overlay');
    assert.match(diff, /\.blai-diff-modal-header\s*\{[^}]*flex-shrink:\s*0/u);
    assert.match(diff, /\.blai-diff-modal-content\s*\{[^}]*overflow-y:\s*auto/u);
});

test('Mobile Difference keeps paired actions, three sources and navigation together', () => {
    const group = name => markup.split('class="blai-diff-' + name + '"')[1]?.split('</div>')[0] || '';
    const actions = group('message-actions');
    for (const id of ['blai-diff-revert-toggle', 'blai-diff-ai-rewrite']) {
        assert.doesNotMatch(tagById(id, actions), /\bblai-icon-btn\b/u, 'shared icon-only styles override the text button padding and border');
    }
    assert.doesNotMatch(actions, /blai-diff-menu-toggle|blai-diff-modal-close/u);
    const sources = group('source-list');
    assert.equal(sources.match(/<button\b/gu)?.length, 3, 'reset must not wrap onto a fourth grid cell');
    assert.doesNotMatch(sources, /blai-diff-filter-clear/u);
    assertControl('blai-diff-filter-clear', 'button', { 'aria-label': '查看全部来源，清空来源筛选' }, markup);
    assert.match(markup, /class="blai-diff-nav-tools">\s*<div class="blai-diff-nav"[^]*?<\/div>\s*<span[^>]*><\/span>\s*<button[^>]*id="blai-diff-search-toggle"/u);

    const diff = readStyle('diff');
    const mobile = diff.slice(diff.indexOf('@media (max-width: 760px)'));
    assert.match(mobile, /\.blai-diff-message-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/u);
    assert.match(mobile, /\.blai-diff-source-list\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/u);
    assert.match(mobile, /\.blai-diff-filter-clear\s*\{[^}]*grid-row:\s*1\b/u);
    assert.doesNotMatch(mobile, /\.blai-diff-unchanged-key\s*\{[^}]*width:\s*100%|\.blai-diff-filter-clear span\s*\{[^}]*display:\s*none/u);
    assert.doesNotMatch(diff, /#blai-diff-modal \.blai-diff-filter-chip\s*\{[^}]*--blai-diff-chip-color\s*:/u, 'a more specific default would mask all three source colors');
});

test('every modal card declares an accessible labelled dialog', () => {
    assert.equal((markup.match(/role="dialog"/gu) || []).length, modals.length + 3);
    for (const { id, card, title } of modals) {
        assert.match(markup, new RegExp(`id="${id}"`), `missing ${id}`);
        const tag = readCardTag(card);
        assert.match(tag, /role="dialog"/u, `${card} is missing role`);
        assert.match(tag, /aria-modal="true"/u, `${card} is missing aria-modal`);
        assert.match(tag, new RegExp(`aria-labelledby="${title}"`), `${card} is missing aria-labelledby`);
        assert.match(markup, new RegExp(`id="${title}"`), `missing title ${title}`);
    }
});

test('deep clean uses the shared workspace header and theme switch', () => {
    const workspace = markup.split('id="blai-deep-clean-workspace"')[1].split('id="blai-deep-clean-content"')[0];
    assert.match(workspace, /blai-global-header/u);
    assert.match(workspace, /blai-theme-button/u);
    assert.match(workspace, /id="blai-deep-clean-tour-help"/u);
    assert.match(css, /\.blai-deep-clean-panel/u);
});

test('diagnostics reuses the app header, theme and responsive section surfaces', () => {
    const workspace = markup.split('id="blai-diagnostics-workspace"')[1].split('id="blai-diagnostics-workspace-content"')[0];
    assert.match(workspace, /blai-global-header/u);
    assert.match(workspace, /blai-theme-button/u);
    assert.doesNotMatch(workspace, /id="blai-diagnostics-help"/u);
    assert.match(workspace, /id="blai-diagnostics-workspace-title"[^>]*>诊断中心</u);
    assert.match(css, /\.blai-diagnostics-panel\s*\{[^}]*var\(--blai-panel-line\)/u);
    const diagnostics = readStyle('diagnostics');
    assert.match(diagnostics, /\.blai-diagnostics-log\s*\{[^}]*grid-column:\s*1 \/ -1/u);
    assert.match(diagnostics, /@container blai-diagnostics [^{]*\{\s*[^{}]*\.blai-diagnostics-page\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/u);
    assert.doesNotMatch(diagnostics, /#[a-f0-9]{3,8}\b/iu);
});

test('full workspaces are labelled modal dialogs with a programmatic focus target', () => {
    for (const id of ['blai-purifier-popup', 'blai-deep-clean-workspace', 'blai-diagnostics-workspace']) {
        const tag = tagById(id);
        assert.match(tag, /^<(?:div|section)\b/u);
        assert.equal(attribute(tag, 'role'), 'dialog');
        assert.equal(attribute(tag, 'aria-modal'), 'true');
        assert.equal(attribute(tag, 'tabindex'), '-1');
        tagById(attribute(tag, 'aria-labelledby'));
    }
});

test('icon-only modal controls expose an accessible name', () => {
    const editClose = assertControl('blai-edit-cancel-x', 'button', { style: undefined });
    assert.ok(attribute(editClose, 'aria-label')?.trim());
    assert.match(attribute(editClose, 'class'), /blai-modal-close-icon/u);

    for (const id of [
        'blai-import-choice-close', 'blai-diff-related-close', 'blai-diff-revert-toggle',
        'blai-diff-ai-rewrite', 'blai-diff-search-toggle', 'blai-rule-search-back',
        'blai-rule-search-clear', 'blai-modal-sub-cancel',
    ]) {
        const tag = assertControl(id, 'button', {});
        assert.ok(attribute(tag, 'aria-label')?.trim(), id);
    }
});

test('modal selects and the rule risk indicator have visible keyboard outlines', () => {
    const select = css.match(/\.blai-modal-shell select:focus-visible[^{]*\{([^}]*)\}/u);
    const risk = homeCss.match(/\.blai-home-card-risk:focus-visible\s*\{([^}]*)\}/u);
    for (const [name, rule] of [['modal select', select], ['risk indicator', risk]]) {
        assert.match(rule?.[1] ?? '', /(?:^|;)\s*outline:\s*[1-9]\d*px\s+solid\s+(?!transparent\b)\S+/u, name);
    }
});

test('an open modal locks body scrolling', () => {
    assert.match(css, /body\.blai-modal-open\s*\{[^}]*\boverflow:\s*hidden\b/u);
});

test('purification separates scope, tags, protection and deep clean in reading order', () => {
    const panel = page('clean');
    assert.deepEqual([...panel.matchAll(/<h2[^>]*id="blai-clean-([\w-]+)-title"/gu)].map(match => match[1]),
        ['scope', 'list', 'daily', 'protection', 'danger']);
    assert.match(panel, /本页设置自动保存[\s\S]*跳过标签内[\s\S]*仅处理标签内/u);
    assert.match(panel, /检查最近回复的改写范围[\s\S]*保护用户输入与发言[\s\S]*保护用户人设[\s\S]*AI 改写保护注释/u);
    assert.match(panel, /只.*改写范围|上下文发给 AI/u);
    assert.match(panel, /恢复缺失的内置标签/u);
    assert.match(panel, /blai-scope-inspect-label[\s\S]*本地检查.*不修改消息/u);
    assert.match(panel, /普通程序替换仍可能修改注释/u);
    assert.doesNotMatch(panel, /危险操作|发送框和编辑区|保护特定标签|应用标签列表/u);
    for (const name of ['mode', 'tags', 'body']) {
        const id = 'blai-clean-' + name + '-help';
        tagById(id + '-slot', panel);
        assert.equal(attribute(tagById(id, panel), 'hidden'), '');
    }
    assert.match(panel, /自动保存.*role="radiogroup"/su);
    const group = panel.match(/<div\b[^>]*role="radiogroup"[^>]*>/u)[0];
    assert.equal(attribute(group, 'aria-describedby'), 'blai-scope-tags-hint');
    assert.equal(panel.match(/role="radio"/gu).length, 2);
    for (const id of ['blai-scope-tags-hint', 'blai-scope-tag-total-count']) {
        assert.equal(attribute(tagById(id, panel), 'aria-live'), 'polite');
    }
    const danger = panel.slice(panel.indexOf(tagById('blai-clean-danger-title', panel)), panel.indexOf(tagById('blai-deep-clean-btn', panel)));
    for (const warning of ['深度清理', '批量操作', 'blai-clean-danger-content', '扫描不会修改', '建议先备份', '按批保存', '不会撤销已保存']) {
        assert.ok(danger.includes(warning), warning);
    }
});

test('purification uses settings theme switches and lets XML wrap in narrow columns', () => {
    const cleanCss = readStyle('clean');
    assert.equal(page('clean').match(/class="blai-clean-column"/gu)?.length, 2);
    assert.match(cleanCss, /grid-template-areas:\s*"scope"\s*"daily"\s*"protection"\s*"list"\s*"danger"/u);
    assert.match(cleanCss, /\.blai-clean-column\s*\{[^}]*display: contents/u);
    assert.match(cleanCss, /@container blai-clean \(min-width:[\s\S]*?\.blai-clean-column\s*\{[^}]*display: flex;\s*flex-direction: column/u);
    for (const id of ['blai-skip-user-toggle', 'blai-ai-protect-comments', 'blai-composer-button-toggle']) {
        assert.match(markup.slice(markup.indexOf('id="' + id + '"')), /^[^>]*>\s*<span class="blai-switch-track"/u);
    }
    assert.match(css, /\.blai-switch-track\s*\{[^}]*background:\s*var\(--accent-color\)/u);
    assert.match(cleanCss, /\.blai-clean-mode-card\.is-active[^{]*\{[^}]*var\(--accent-color\)/u);
    assert.match(cleanCss, /\.blai-clean-tag-code\s*\{[^}]*overflow-wrap:\s*anywhere/u);
    assert.match(cleanCss, /\.blai-clean-tag-heading\s*\{[^}]*flex-wrap:\s*wrap/u);
    assert.doesNotMatch(cleanCss, /\.blai-clean-group-list\s*\{[^}]*(?:max-height|overflow-y)/u);
});

test('settings use one responsive grid in reading order with diagnostics spanning the last row', () => {
    const panel = page('tools');
    assert.deepEqual([...panel.matchAll(/<h2[^>]*id="blai-tools-([\w-]+)-title"/gu)].map(match => match[1]),
        ['binding', 'integration', 'compatibility', 'legacy', 'diagnostics']);
    assert.doesNotMatch(panel, /blai-tools-(?:primary-column|secondary-column|columns)/u);
    assert.match(toolsCss, /\.blai-tools-page\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*\d+em\),\s*1fr\)\)/u);
    assert.match(toolsCss, /\.blai-tools-diagnostics-section\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/u);
    assert.equal(panel.match(/诊断中心<\/h2>/gu)?.length, 1);
    assert.match(panel, /打开诊断中心/u);
    assert.match(panel, /诊断记录不会自动上传.*AI 请求记录可能包含私人内容/u);
    assert.doesNotMatch(panel, /不会自动读取或附加|AI 上下文/u);
    assert.match(panel, /显示 AI 改写按钮/u);
    assert.match(panel, /本页设置自动保存[\s\S]*规则集.*API 预设.*单独保存/u);
    assert.match(panel, /最近 3 条[\s\S]*调大.*无法恢复/u);
    assert.match(panel, /role="status"[^>]*>[\s\S]*blai-tools-binding-source/u);
    assert.match(panel, /最新回复.*数据库更新.*程序规则/u);
    assert.match(panel, /直接写回.*不调用 AI/u);
    assert.match(panel, /id="blai-tools-legacy"[^>]*hidden/u);
    assert.match(panel, /<details[^>]*>\s*<summary[^>]*>[\s\S]*旧版维护[\s\S]*新安装.*无需操作/u);
    assert.equal(panel.match(/本页设置自动保存/gu)?.length, 1);
    for (const id of ['blai-ui-font-scale', 'blai-diff-font-scale', 'blai-diff-limit-input']) {
        assert.ok(panel.includes('for="' + id + '"') && panel.includes('id="' + id + '"'), id);
    }
    assert.match(toolsCss, /\.blai-tools-font-scale-row\s*\{[^}]*flex-wrap:\s*wrap/u);
    assert.doesNotMatch(toolsCss, /font-size:\s*(?:calc\()?9px/u);
});

test('binding actions and disclosure buttons remain separate, with the active ruleset in view', () => {
    const panel = page('tools');
    assert.match(panel, /当前使用\s*<strong id="blai-tools-active-preset"/u);
    assert.match(panel, /角色绑定.*对话补全预设绑定.*全局默认/u);
    assert.match(panel, /不能同时绑定.*两种类型/u);
    assert.match(panel, /blai-bind-current-character[\s\S]*blai-bind-current-chat-preset[\s\S]*blai-default-toggle/u);
    for (const target of ['character', 'chat']) {
        const id = 'blai-tools-' + target;
        const action = target === 'chat' ? 'chat-preset' : target;
        const button = contents(assertControl('blai-bind-current-' + action, 'button', {}));
        assert.ok(button.includes(id + '-action') && !button.includes(id + '-context'));
        tagById(id + '-context', panel);
        tagById(id + '-status', panel);
        tagById(id + '-count', panel);
        const detail = assertControl(id + '-detail', 'details', { hidden: '' });
        assert.match(attribute(detail, 'class'), /blai-tools-binding-detail/u);
    }
    assert.match(toolsCss, /\.blai-tools-binding-copy\s*\{[^}]*overflow-wrap:\s*anywhere/u);
    assert.doesNotMatch(contents(tagById('blai-default-toggle')), /blai-tools-global-preset/u);
    assert.match(toolsCss, /@container blai-tools/u);
});

test('mobile tools stack cleanup and diagnostics buttons below their descriptions', () => {
    const rows = markup.matchAll(/<div class="[^"]*\bblai-tools-action-row\b[^"]*">\s*<div[^>]*>[\s\S]*?<\/div>\s*<button id="([^"]+)"/gu);
    const actions = Array.from(rows, match => match[1]);
    for (const id of ['blai-legacy-composer-cleanup', 'blai-tools-diagnostics-open']) {
        assert.ok(actions.includes(id), id + ' needs a responsive action row');
    }
    const mobileRow = toolsCss.match(/@media\s*\(max-width:\s*600px\)\s*\{\s*#blai-purifier-popup \.blai-tools-action-row\s*\{([^}]*)\}/u);
    assert.match(mobileRow?.[1] ?? '', /flex-direction:\s*column/u);
    assert.match(mobileRow?.[1] ?? '', /align-items:\s*stretch/u);
});

test('the full-screen shell owns its bounds without the retired floating window and model pill', () => {
    assert.doesNotMatch(markup, /blai-responsive-model-pill/u);
    assert.doesNotMatch(shellCss, /#blai-purifier-popup\s*\{|\.blai-global-model-label/u);
    const shell = shellCss.match(/#blai-purifier-popup\.blai-app-shell\s*\{([^}]*)\}/u)?.[1];
    assert.match(shell, /position:\s*fixed/u);
    assert.match(shell, /width:\s*100vw/u);
    assert.match(shell, /\sheight:\s*var\(--doc-height,\s*100dvh\)/u);
    assert.match(shell, /max-height:\s*var\(--doc-height,\s*100dvh\)/u);
    for (const edge of ['top', 'right', 'bottom', 'left']) {
        assert.ok(shell.includes('env(safe-area-inset-' + edge + ', 0px)'), edge);
    }
    assert.match(shell, /display:\s*grid/u);
    assert.match(shell, /z-index:\s*\d+/u);
});

test('mobile navigation scales from 12px and fits four characters per tab', () => {
    assert.match(shellCss, /--blai-mobile-type-small:\s*calc\(12px \* var\(--blai-ui-font-scale, 1\)\)/u);
    assert.match(shellCss, /\.bottom-nav \.nav-item\s*\{[^}]*font-size:\s*min\(var\(--blai-mobile-type-small\), calc\(6\.25vw - 2px\)\)[^}]*white-space: nowrap/u);
});

test('the rail can scroll and uses a smaller logo on short screens', () => {
    assert.match(shellCss, /\.rail\s*\{[^}]*overflow-y:\s*auto/u);
    const shortLogo = shellCss.match(/@media [^{]*\(max-height:\s*\d+px\)\s*\{[^@]*\.brand img\s*\{[^}]*width:\s*(\d+)px/u);
    assert.ok(Number(shortLogo?.[1]) < 30);
});

test('retired confirmation and batch checkbox styles do not shadow current controls', () => {
    assert.doesNotMatch(css, /\.blai-confirm-|\.blai-warning-callout|\.blai-icon-group|\.blai-square\b/u);
    assert.doesNotMatch(homeCss, /\.blai-square-2px|\.edit-field\b/u);
    assert.match(css, /\.blai-checkbox-label input:checked \+ \.blai-custom-checkbox::after/u);
    assert.match(homeCss, /\.blai-home-selection-indicator/u);
});

test('removed Chinese dictionary UI and styles stay absent', () => {
    assert.doesNotMatch(markup, /blai-zh-|简繁转换|OpenCC/u);
    assert.doesNotMatch(toolsCss, /blai-zh-|blai-loading-|blai-tools-opencc|blai-tools-primary-button/u);
});

test('question buttons have a single owner, with no redundant static hints or ambiguous tour icons', () => {
    assert.doesNotMatch(markup, /fa-(?:circle-)?question|class="blai-ai-help"|id="blai-deep-clean-help"/u);
    for (const id of ['blai-tour-help', 'blai-deep-clean-tour-help']) {
        assert.match(contents(tagById(id)), /fa-compass/u);
    }
    const slots = [...markup.matchAll(/id="blai-([\w-]+)-help-slot"/gu)].map(m => m[1]);
    assert.deepEqual(slots, ['home-preset', 'ai-preset', 'ai-thinking', 'ai-json-mode', 'clean-mode',
        'clean-tags', 'clean-body', 'tools-binding', 'tools-retention']);
    const bodies = [...markup.matchAll(/<small class="blai-inline-help" id="blai-([\w-]+)-help" hidden>/gu)];
    assert.deepEqual(bodies.map(m => m[1]), slots);
    assert.match(css, /\.blai-preset-bar > \.blai-inline-help\s*\{[^}]*grid-column:\s*1 \/ -1/u);
    assert.match(css, /\.blai-inline-help-toggle:focus-visible\s*\{[^}]*outline:/u);
    assert.match(css, /@media \(pointer: coarse\)[^{]*\{[^{}]*\.blai-inline-help-toggle\s*\{[^}]*44px/u);
    assert.match(css, /\.blai-inline-help:not\(\[hidden\]\)\s*\{[^}]*overflow-wrap: anywhere/u);
    assert.match(page('tools'), /已停用.*不影响内置/u);
    assert.match(page('ai'), /id="blai-ai-thinking-warning"[^>]*hidden/u);
});
