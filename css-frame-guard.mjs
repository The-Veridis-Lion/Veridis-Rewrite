#!/usr/bin/env node
/**
 * CSS 控件边框守卫：同一套规则，审计 + 提交钩子两种模式。
 *
 * 规则：
 *   - 默认禁止控件出现可见边框。
 *   - 白名单：输入框 / 文本框 / 下拉框、弹窗底部按钮，允许「有边框、无底色」。
 *   - 组合豁免：输入框 / 下拉框旁的 prefix/suffix/addon/arrow 等控件允许边框；
 *     命名不符的相邻按钮在 CSS 里写 `/* css-frame-guard: allow .selector *\/` 登记，
 *     审计模式的运行时判定负责核对它是否真的紧邻带背景框的输入框 / 下拉框。
 *   - 卡片、容器等结构性边框默认不纳入清理；加 --include-structural 才计入违规。
 *   - 交互态（:hover / :active / :focus）的圆角高亮底是反馈，不是常驻背景框，
 *     不计入「新增背景框」违规；常驻态仍受约束。
 *   - 独立危险按钮（底部 / 工具栏 / 图标按钮）用 --blai-state-danger-solid-bg
 *     做常驻红底，是明确的语义色而不是装饰性背景框，允许通过；菜单里的删除项
 *     只染红字、不用红底；可见边框仍受约束。
 *
 * 用法：
 *   node css-frame-guard.mjs                          # 提交钩子：只看暂存 CSS 的新增行
 *   node css-frame-guard.mjs --audit [插件目录]        # 全量静态审计
 *   node css-frame-guard.mjs --audit [目录] --runtime  # 加 9224 运行时相邻判定
 *   node css-frame-guard.mjs --audit [目录] --json     # 结构化输出
 *   node css-frame-guard.mjs --audit [目录] --strict   # 有违规则非零退出
 *   node css-frame-guard.mjs --self-test               # 内置用例自检
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const SELF_TEST = has('--self-test');
const AUDIT = has('--audit');
const JSON_OUT = has('--json');
const ALL = has('--all');
const STRICT = has('--strict');
const RUNTIME = has('--runtime');
const INCLUDE_STRUCTURAL = has('--include-structural');
const REVEAL_MODALS = has('--reveal-modals');
const CDP_WS = argv.find((a) => a.startsWith('--cdp-ws='))?.slice('--cdp-ws='.length) || '';
const auditIndex = argv.indexOf('--audit');
const auditArg = auditIndex >= 0 ? argv[auditIndex + 1] : '';
const AUDIT_DIR = auditArg && !auditArg.startsWith('--') ? path.resolve(auditArg) : process.cwd();

const BORDER_PROP_RE = /^border(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?(?:-width|-style)?$/i;
const BACKGROUND_PROPS = new Set(['background', 'background-color']);
const NO_BORDER_VALUE_RE = /^(?:0(?:px|em|rem|%)?(?:\s|$)|none|hidden|unset|initial|inherit|revert|revert-layer)$/i;
const NO_BG_VALUE_RE = /^(?:transparent|none|unset|initial|revert|revert-layer)$/i;
const DANGER_SOLID_BG_RE = /^var\(\s*--blai-state-danger-solid(?:-active)?-bg\s*\)$/i;

const ROOT_WORDS = ['input', 'textarea', 'select', 'dropdown', 'field', 'control'];
const SIDE_WORDS = ['prefix', 'suffix', 'affix', 'addon', 'arrow', 'left', 'right', 'leading', 'trailing', 'icon'];
const FOOTER_WORDS = ['footer', 'actions', 'actionbar', 'bottom', 'submit', 'confirm', 'save', 'apply', 'cancel'];
const CONTROL_WORDS = ['button', 'btn', 'icon', 'close', 'action', 'trigger', 'gear', 'filter', 'toggle', 'switch', 'tab', 'chip', 'item', 'link', 'search'];
const STRONG_CONTROL_WORDS = ['button', 'btn', 'icon', 'close', 'trigger', 'gear', 'toggle', 'switch', 'chip', 'link'];
const BLOCKER_WORDS = ['wrap', 'wrapper', 'container', 'group', 'label', 'hint', 'title', 'row', 'cell', 'shell', 'card', 'body', 'header', 'list', 'panel'];

function git(args) {
    return spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function stripImportant(value) {
    return value.replace(/\s*!important\s*$/i, '').trim();
}

function isNoBorderValue(value) {
    const clean = stripImportant(value);
    if (NO_BORDER_VALUE_RE.test(clean)) return true;
    return /^var\(\s*--[^)]*(?:border-0|border-none|zero|none)[^)]*\)$/i.test(clean);
}

function isVisibleBorder(decl) {
    if (!BORDER_PROP_RE.test(decl.prop)) return false;
    if (decl.prop.toLowerCase().endsWith('-style')) {
        return !NO_BORDER_VALUE_RE.test(stripImportant(decl.value));
    }
    return !isNoBorderValue(decl.value);
}

function isTransparentBackground(decl) {
    if (!BACKGROUND_PROPS.has(decl.prop)) return false;
    const clean = stripImportant(decl.value);
    if (NO_BG_VALUE_RE.test(clean)) return true;
    if (/^rgba?\(\s*(?:0|0%)\s*,\s*(?:0|0%)\s*,\s*(?:0|0%)\s*(?:,\s*(?:0|0%)\s*)?\)$/i.test(clean)) return true;
    return /^var\(\s*--[^)]*(?:transparent|none|no-bg)[^)]*\)$/i.test(clean);
}

function hasOpaqueBackground(decl) {
    return BACKGROUND_PROPS.has(decl.prop) && !isTransparentBackground(decl);
}

/* 危险动作的统一语义实心色：不是「顺手加个背景框」，因此不按装饰性底色拦截。 */
function isSemanticDangerSolid(decl) {
    return BACKGROUND_PROPS.has(decl.prop) && DANGER_SOLID_BG_RE.test(stripImportant(decl.value));
}

/* 交互态的底色是瞬时反馈，不是控件的常驻背景框。
   插件统一用 --blai-state-hover-bg 给裸图标控件做 hover 高亮，闸门不应拦这类规则。 */
function isInteractionState(selector) {
    return /:(?:hover|active|focus(?:-visible|-within)?)\b/i.test(selector);
}

function backgroundState(decls) {
    if (decls.some(hasOpaqueBackground)) return 'opaque';
    if (decls.some(isTransparentBackground)) return 'none';
    return 'unspecified';
}

function selectorTokens(selector) {
    return (selector.toLowerCase().match(/[a-z0-9_-]+/g) || []);
}

function hasWord(tokens, words) {
    return tokens.some((token) => words.some((word) => token.includes(word)));
}

function isInputLike(tokens, selector) {
    const root = hasWord(tokens, ROOT_WORDS);
    const blocked = hasWord(tokens, BLOCKER_WORDS);
    return (root && !blocked) || /^input\b/i.test(selector) || /\binput\[type/i.test(selector);
}

function isFooterButton(tokens) {
    return hasWord(tokens, FOOTER_WORDS) && hasWord(tokens, CONTROL_WORDS);
}

function isComposite(tokens) {
    return hasWord(tokens, ROOT_WORDS) && hasWord(tokens, SIDE_WORDS);
}

function isUiControl(tokens) {
    if (hasWord(tokens, STRONG_CONTROL_WORDS)) return true;
    if (hasWord(tokens, BLOCKER_WORDS)) return false;
    return hasWord(tokens, CONTROL_WORDS) || (tokens.includes('menu') && tokens.includes('item'));
}

function classify(selector, borders = []) {
    if (/scrollbar|::(?:before|after|placeholder|marker)/i.test(selector)) {
        return { kind: 'structural', reason: '滚动条/伪元素' };
    }
    if (borders.some((decl) => /dropdown/i.test(decl.value))) {
        return { kind: 'input', reason: '下拉框面板（--blai-dropdown-border）' };
    }
    const tokens = selectorTokens(selector);
    if (isComposite(tokens)) return { kind: 'composite', reason: '输入框/下拉框旁的组合控件（运行时核对）' };
    if (isInputLike(tokens, selector)) return { kind: 'input', reason: '输入框/文本框/下拉框' };
    if (isFooterButton(tokens)) return { kind: 'footer', reason: '弹窗底部按钮' };
    if (isUiControl(tokens)) return { kind: 'control', reason: '其他 UI 控件' };
    return { kind: 'structural', reason: '结构性边框（默认不清理）' };
}

function registeredSelectors(css) {
    const out = [];
    const re = /css-frame-guard:\s*allow(?:-adjacent)?\s+([A-Za-z0-9_.#[\]:-]+)/g;
    let match;
    while ((match = re.exec(css)) !== null) out.push(match[1]);
    return out;
}

function stripCommentsPreserveLines(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function lineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
    return starts;
}

function lineOf(starts, index) {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= index) lo = mid;
        else hi = mid - 1;
    }
    return lo + 1;
}

function findColon(text) {
    let quote = null;
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === '\\') i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '(') depth += 1;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ':' && depth === 0) return i;
    }
    return -1;
}

function splitDeclarations(text, baseOffset) {
    const parts = [];
    let start = 0;
    let quote = null;
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === '\\') i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '(') depth += 1;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ';' && depth === 0) {
            parts.push({ text: text.slice(start, i), at: start });
            start = i + 1;
        }
    }
    parts.push({ text: text.slice(start), at: start });

    const decls = [];
    for (const part of parts) {
        const raw = part.text;
        const leading = raw.length - raw.trimStart().length;
        const body = raw.trim();
        if (!body) continue;
        const colon = findColon(body);
        if (colon < 1) continue;
        const prop = body.slice(0, colon).trim();
        const value = body.slice(colon + 1).trim();
        if (!prop || !value) continue;
        const startOffset = baseOffset + part.at + leading;
        decls.push({ prop, value, start: startOffset, end: startOffset + body.length });
    }
    return decls;
}

function parseRules(css) {
    const clean = stripCommentsPreserveLines(css);
    const starts = lineStarts(clean);
    const rules = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = re.exec(clean)) !== null) {
        const selector = match[1].trim();
        if (!selector || selector.startsWith('@')) continue;
        const declStart = match.index + match[1].length + 1;
        const decls = splitDeclarations(match[2], declStart);
        if (decls.length) rules.push({ selector, decls, starts });
    }
    return rules;
}

function wasAdded(decl, addedLines, starts) {
    const from = lineOf(starts, decl.start);
    const to = lineOf(starts, Math.max(decl.start, decl.end - 1));
    for (let line = from; line <= to; line += 1) if (addedLines.has(line)) return true;
    return false;
}

const ALLOWED_KINDS = new Set(['input', 'footer']);

export function analyzeCss(rel, css, addedLines) {
    const rules = parseRules(css);
    const registrations = registeredSelectors(css);
    const entries = [];
    const violations = [];

    for (const rule of rules) {
        const borders = rule.decls.filter(isVisibleBorder);
        const { kind, reason } = classify(rule.selector, borders);
        const registered = registrations.some((token) => rule.selector.includes(token));
        const bg = backgroundState(rule.decls);
        const ruleHasVisibleBorder = borders.length > 0;
        if (ruleHasVisibleBorder) {
            const line = lineOf(rule.starts, borders[0].start);
            entries.push({
                file: rel,
                line,
                selector: rule.selector,
                kind: registered ? 'registered' : kind,
                reason: registered ? '登记豁免' : reason,
                background: bg,
                noBackground: bg !== 'opaque',
                borders: borders.map((d) => `${d.prop}: ${d.value}`),
            });
        }

        for (const decl of rule.decls) {
            if (!addedLines.has(decl.start) && !wasAdded(decl, addedLines, rule.starts)) continue;
            const at = lineOf(rule.starts, decl.start);
            if (isVisibleBorder(decl) && !ALLOWED_KINDS.has(kind) && kind !== 'composite' && !registered) {
                violations.push(`${rel}:${at} 新增可见边框 ${decl.prop}: ${decl.value}；仅输入框/文本框/下拉框、底部按钮，或登记的组合控件允许边框。`);
            }
            if (isTransparentBackground(decl) && ruleHasVisibleBorder && !ALLOWED_KINDS.has(kind) && kind !== 'composite' && !registered) {
                violations.push(`${rel}:${at} 新增无背景色 ${decl.prop}: ${decl.value}，但该规则带可见边框；请删掉边框或补齐背景。`);
            }
            const shadowDecl = decl.prop.toLowerCase() === 'box-shadow' && !/^\s*none\s*$/i.test(stripImportant(decl.value));
            if (!isInteractionState(rule.selector) && (hasOpaqueBackground(decl) || shadowDecl) && isUiControl(selectorTokens(rule.selector)) && !ALLOWED_KINDS.has(kind) && !registered && !isSemanticDangerSolid(decl)) {
                violations.push(`${rel}:${at} 非白名单控件新增背景框 ${decl.prop}: ${decl.value}；请删掉背景框。`);
            }
        }
    }
    return { entries, violations: [...new Set(violations)] };
}

function collectCssFiles(root) {
    const base = fs.existsSync(path.join(root, 'styles')) ? path.join(root, 'styles') : root;
    const out = [];
    const walk = (dir) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) {
                if (['node_modules', 'dist', '.git'].includes(item.name)) continue;
                walk(full);
            } else if (item.isFile() && item.name.toLowerCase().endsWith('.css') && item.name.toLowerCase() !== 'style.css') {
                out.push(full);
            }
        }
    };
    walk(base);
    return out.sort();
}

function auditDirectory(root) {
    const files = collectCssFiles(root);
    const entries = [];
    for (const file of files) {
        const rel = path.relative(root, file).replace(/\\/g, '/');
        const css = fs.readFileSync(file, 'utf8');
        entries.push(...analyzeCss(rel, css, new Set()).entries);
    }
    return { root, files: files.length, entries };
}

function summarize(entries) {
    const counts = { input: 0, footer: 0, composite: 0, registered: 0, control: 0, structural: 0 };
    for (const entry of entries) counts[entry.kind] = (counts[entry.kind] || 0) + 1;
    const violations = entries.filter((e) => e.kind === 'control' || (INCLUDE_STRUCTURAL && e.kind === 'structural'));
    return { counts, violations };
}

function printAudit(result) {
    const { counts, violations } = summarize(result.entries);
    const lines = [];
    lines.push(`CSS 边框审计：${path.basename(result.root)}（扫描 ${result.files} 个源码 CSS）`);
    lines.push(`可见边框规则 ${result.entries.length}`);
    lines.push(`  允许：输入框/文本框/下拉框 ${counts.input || 0}；底部按钮 ${counts.footer || 0}；登记豁免 ${counts.registered || 0}`);
    lines.push(`  组合候选（需运行时确认）：${counts.composite || 0}`);
    lines.push(`  违规（控件边框）：${counts.control || 0}`);
    lines.push(`  结构性边框（默认不清理）：${counts.structural || 0}`);
    if (violations.length) {
        lines.push(`违规清单${ALL ? '' : `（前 60 条；--all 输出全部）`}：`);
        for (const e of violations.slice(0, ALL ? undefined : 60)) {
            lines.push(`  ${e.file}:${e.line}  ${e.selector}  [${e.background === 'opaque' ? '有底色' : '无底色'}]  ${e.borders.join(' | ')}`);
        }
    }
    console.log(lines.join('\n'));
}

function printJson(result) {
    const { counts, violations } = summarize(result.entries);
    console.log(JSON.stringify({ files: result.files, counts, violations, entries: result.entries }, null, 2));
}

function stagedCssFiles() {
    const listed = git(['diff', '--cached', '--name-only', '--diff-filter=ACM', '-z']);
    if (listed.status !== 0) throw new Error('无法读取暂存文件：' + (listed.stderr || '').trim());
    // 与 collectCssFiles() 一致：style.css 是构建产物（minified），不是源码，
    // 逐选择器 token 分析会把它误判成违规。只检查 styles/ 下的源码。
    return listed.stdout.split('\0').filter((rel) => rel.toLowerCase().endsWith('.css') && path.basename(rel).toLowerCase() !== 'style.css');
}

function addedLinesFor(rel) {
    const diff = git(['diff', '--cached', '--unified=0', '--no-color', '--', rel]).stdout;
    const added = new Set();
    let newLine = 0;
    for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith('@@')) {
            const match = line.match(/@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
            newLine = match ? Number(match[1]) : 0;
            continue;
        }
        if (line.startsWith('+++') || line.startsWith('---')) continue;
        if (line.startsWith('+')) { added.add(newLine); newLine += 1; }
        else if (line.startsWith(' ')) newLine += 1;
    }
    return added;
}

function stagedContent(rel) {
    const shown = git(['show', ':' + rel]);
    if (shown.status !== 0) throw new Error('无法读取暂存内容：' + rel);
    return shown.stdout;
}

export function runHook() {
    let violations = [];
    try {
        for (const rel of stagedCssFiles()) {
            const addedLines = addedLinesFor(rel);
            if (!addedLines.size) continue;
            violations.push(...analyzeCss(rel, stagedContent(rel), addedLines).violations);
        }
    } catch (error) {
        console.error('CSS 边框闸门读取失败：' + error.message);
        process.exit(1);
    }
    if (violations.length) {
        console.error('提交被 CSS 边框闸门拦下：\n' + violations.map((v) => '  ' + v).join('\n'));
        process.exit(1);
    }
}

async function cdpSession() {
    let wsUrl = CDP_WS;
    if (!wsUrl) {
        const res = await fetch('http://127.0.0.1:9224/json/list');
        const pages = await res.json();
        const page = pages.find((p) => p.type === 'page' && /127\.0\.0\.1|localhost/i.test(p.url)) || pages.find((p) => p.type === 'page');
        if (!page) throw new Error('9224 没有可用页面');
        wsUrl = page.webSocketDebuggerUrl;
    }
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            msg.error ? p.reject(msg.error) : p.resolve(msg.result);
        }
    };
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject });
        ws.send(JSON.stringify({ id: n, method, params }));
    });
    return { ws, send };
}

function runtimeExpression(selectors) {
    return `(() => {
  const selectors = ${JSON.stringify(selectors)};
  const alpha = (value) => {
    const m = value && value.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return 0;
    const p = m[1].split(',').map((x) => parseFloat(x));
    return p.length === 4 ? p[3] : 1;
  };
  const visibleBorder = (cs) => {
    const w = parseFloat(cs.borderTopWidth) || 0;
    const s = cs.borderTopStyle;
    return w > 0 && s !== 'none' && alpha(cs.borderTopColor) > 0;
  };
  const opaqueBg = (cs) => alpha(cs.backgroundColor) > 0 || cs.backgroundImage !== 'none';
  const inputish = (el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)
    || /(input|select|dropdown|textarea)/i.test(String(el.className || ''));
  const inFooter = (el) => {
    let p = el;
    for (let i = 0; i < 6 && p; i += 1, p = p.parentElement) {
      if (/(footer|actions|actionbar|bottom)/i.test(String(p.className || ''))) return true;
    }
    return false;
  };
  const nextToBoxedInput = (el) => {
    const parent = el.parentElement;
    if (!parent) return false;
    const kids = Array.from(parent.children);
    const i = kids.indexOf(el);
    return [i - 1, i + 1].some((j) => {
      const s = kids[j];
      if (!s || s === el || !inputish(s)) return false;
      const sc = getComputedStyle(s);
      return opaqueBg(sc) || visibleBorder(sc);
    });
  };
  const out = [];
  for (const sel of selectors) {
    let els = [];
    try { els = Array.from(document.querySelectorAll(sel)); }
    catch (error) { out.push({ sel, error: String(error) }); continue; }
    const hits = [];
    for (const el of els.slice(0, 100)) {
      const cs = getComputedStyle(el);
      if (!visibleBorder(cs)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      hits.push({
        el: String(el.className || el.tagName).slice(0, 90),
        noBackground: !opaqueBg(cs),
        footer: inFooter(el),
        adjacent: nextToBoxedInput(el),
        rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)],
      });
    }
    out.push({ sel, matched: els.length, hits });
  }
  return { url: location.href, out };
})()`;
}

async function runtimeVerify(result) {
    const targets = result.entries.filter((e) => ['control', 'composite', 'registered'].includes(e.kind));
    const selectors = [...new Set(targets.map((e) => e.selector))];
    const { ws, send } = await cdpSession();
    try {
        if (REVEAL_MODALS) {
            await send('Runtime.evaluate', {
                expression: `(() => {
                    const roots = document.querySelectorAll('#blai-purifier-popup, .blai-modal-shell, #blai-tour-layer, #blai-deep-clean-workspace, #blai-loading-overlay');
                    roots.forEach((el) => {
                        el.classList.add('blai-is-open');
                        el.style.display = 'flex';
                        el.style.visibility = 'visible';
                        el.setAttribute('aria-hidden', 'false');
                        el.removeAttribute('hidden');
                    });
                    return roots.length;
                })()`,
                returnByValue: true,
            });
        }
        const response = await send('Runtime.evaluate', { expression: runtimeExpression(selectors), returnByValue: true, awaitPromise: true });
        if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
        const data = response.result.value;
        const bySelector = new Map(data.out.map((item) => [item.sel, item]));
        const confirmed = [];
        const footerExempt = [];
        const adjacentExempt = [];
        const notRendered = [];
        for (const entry of targets) {
            const item = bySelector.get(entry.selector);
            if (!item || item.error || !item.hits.length) {
                notRendered.push({ entry, reason: item?.error || '当前页面未渲染带边框实例' });
                continue;
            }
            for (const hit of item.hits) {
                const row = { ...entry, el: hit.el, rect: hit.rect };
                if (hit.footer) footerExempt.push(row);
                else if (hit.adjacent) adjacentExempt.push(row);
                else confirmed.push(row);
            }
        }
        console.log(`运行时核对：${data.url}`);
        console.log(`  弹窗底部按钮豁免：${footerExempt.length}`);
        console.log(`  相邻输入框/下拉框，组合豁免：${adjacentExempt.length}`);
        console.log(`  运行时确认违规：${confirmed.length}`);
        console.log(`  当前页面未渲染/无法判定：${notRendered.length}`);
        for (const row of confirmed.slice(0, ALL ? undefined : 60)) {
            console.log(`  VIOLATION ${row.file}:${row.line} ${row.selector} -> ${row.el} ${row.rect.join(',')}`);
        }
        for (const row of adjacentExempt.slice(0, ALL ? undefined : 30)) {
            console.log(`  ADJACENT  ${row.file}:${row.line} ${row.selector} -> ${row.el}`);
        }
        if (JSON_OUT) console.log(JSON.stringify({ confirmed, footerExempt, adjacentExempt, notRendered }, null, 2));
    } finally {
        ws.close();
    }
}

function runSelfTest() {
    const all = new Set([1, 2, 3]);
    const cases = [
        { name: '普通按钮新增边框应拦截', css: '.foo { border: 1px solid var(--border-color); background: transparent; }', expect: '新增可见边框' },
        { name: '输入框允许边框', css: 'input.foo { border: 1px solid var(--border-color); background: var(--bg-surface); }', expect: null },
        { name: '输入框允许无底色边框', css: 'input.foo { border: 1px solid var(--border-color); background: transparent; }', expect: null },
        { name: '底部按钮允许无底色边框', css: '.blai-modal-actions .blai-primary-btn { border: 1px solid var(--border-color); background: transparent; }', expect: null },
        { name: '文本框允许边框', css: '.blai-textarea { border: 1px solid var(--border-color); }', expect: null },
        { name: '下拉框允许边框', css: 'select.foo { border: 1px solid var(--border-color); }', expect: null },
        { name: '底部按钮允许边框', css: '.blai-modal-footer .blai-confirm-btn { border: 1px solid var(--border-color); }', expect: null },
        { name: '组合控件允许边框', css: '.blai-input-addon { border: 1px solid var(--border-color); }', expect: null },
        { name: '登记豁免允许边框', css: '/* css-frame-guard: allow .foo */\n.foo { border: 1px solid var(--border-color); }', expect: null },
        { name: 'UI 控件新增背景框应拦截', css: '.blai-icon-btn { background: var(--bg-surface); }', expect: '请删掉背景框' },
        { name: '危险实心按钮允许语义红底', css: '.blai-delete-btn--danger { border: 0; background: var(--blai-state-danger-solid-bg); color: var(--danger-contrast); }', expect: null },
        { name: '危险按钮按下态允许加深红底', css: '.blai-delete-btn--danger:active { background: var(--blai-state-danger-solid-active-bg); }', expect: null },
        { name: '危险按钮仍不能新增可见边框', css: '.blai-delete-btn--danger { border: 1px solid var(--border-color); background: var(--blai-state-danger-solid-bg); }', expect: '新增可见边框' },
        { name: 'hover 高亮底是反馈不拦截', css: '.blai-icon-btn:hover { background: var(--blai-state-hover-bg); }', expect: null },
        { name: 'active 按下底是反馈不拦截', css: '.blai-icon-btn:active { background: var(--blai-state-active-bg); }', expect: null },
        { name: 'box-shadow:none 是清除不是背景框', css: '.blai-icon-btn { box-shadow: none !important; }', expect: null },
        { name: '清除边框不应拦截', css: '.foo { border: 0 !important; background: transparent; }', expect: null },
    ];
    let failed = 0;
    for (const item of cases) {
        const found = analyzeCss('self-test.css', item.css, all).violations.join('\n');
        const ok = item.expect ? found.includes(item.expect) : found.length === 0;
        console.log((ok ? 'PASS' : 'FAIL') + '  ' + item.name + (found ? '\n      ' + found.replace(/\n/g, '\n      ') : ''));
        if (!ok) failed += 1;
    }
    if (failed) process.exit(1);
}

async function main() {
    if (SELF_TEST) return runSelfTest();
    if (AUDIT) {
        const result = auditDirectory(AUDIT_DIR);
        if (RUNTIME) await runtimeVerify(result);
        else if (JSON_OUT) printJson(result);
        else printAudit(result);
        if (STRICT && summarize(result.entries).violations.length) process.exit(1);
        return;
    }
    runHook();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((error) => { console.error(error.stack || String(error)); process.exit(1); });
