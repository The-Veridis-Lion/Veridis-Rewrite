#!/usr/bin/env node
/**
 * 双端布局分端闸门：防止改手机端时把桌面端形式带跑，或把手机规则漏到桌面。
 *
 * 两道检查（任一失败即非零退出）：
 *  1) split.css 的每一条「带声明的规则」都必须位于 @media (max-width: 600px) 内；
 *     块外出现任何声明即拦截。注释与 @media 外壳不算规则。
 *  2) 桌面基线：split-layout-baseline.json 登记的「选择器 + 声明」组合必须在源 CSS 里
 *     仍然存在。改掉桌面关键布局（两栏、画布底、透明内容区等）会被拦下；
 *     确属有意的桌面改动需同步更新基线文件再跑本闸门。
 *
 * 用法：node mobile-layout-guard.mjs [插件根目录]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const STYLES = path.join(ROOT, 'styles');
const SPLIT_REL = 'pages/99-mobile-split.css';
const BASELINE_REL = path.join(STYLES, 'split-layout-baseline.json');

const errors = [];
const fail = (msg) => errors.push(msg);

/** 去注释但保留换行占位，避免把注释里的 } 当成规则结束。 */
function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

const MOBILE_MEDIA_RE = /@media[^{]*max-width\s*:\s*600px/i;

/**
 * 栈式扫描：返回块外声明所在行、全部规则 [{selector, decls}]。
 * @media 外壳本身不计规则；声明块（含嵌套在 @media 内的）都计规则。
 */
function parse(css) {
    const text = stripComments(css);
    const lines = text.split('\n');
    const outsideDeclarations = [];
    const rules = [];
    const stack = [];
    let buf = '';
    let lineNo = 1;

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '\n') lineNo += 1;
        if (ch === '{') {
            const header = buf.trim();
            const isAt = header.startsWith('@');
            stack.push({
                selector: header,
                isAt,
                mobile: MOBILE_MEDIA_RE.test(header),
                line: lineNo,
            });
            buf = '';
            continue;
        }
        if (ch === '}') {
            const ctx = stack.pop();
            if (ctx && !ctx.isAt && /[a-z-]+\s*:/i.test(buf)) {
                const insideMobile = stack.some((frame) => frame.mobile);
                if (!insideMobile) outsideDeclarations.push(ctx.line);
                rules.push({ selector: ctx.selector, decls: buf.trim() });
            }
            buf = '';
            continue;
        }
        buf += ch;
    }
    return { outsideDeclarations, rules };
}

/* 1) 手机专用样式不得有块外声明 */
const splitPath = path.join(STYLES, SPLIT_REL);
if (!fs.existsSync(splitPath)) {
    fail(`缺少手机专用样式 ${SPLIT_REL}`);
} else {
    const { outsideDeclarations } = parse(fs.readFileSync(splitPath, 'utf8'));
    if (outsideDeclarations.length) {
        fail(`${SPLIT_REL} 有 ${outsideDeclarations.length} 条规则位于 @media (max-width: 600px) 之外（行 ${outsideDeclarations.join(', ')}），会漏到桌面端`);
    }
}

/* 2) 桌面基线：登记的「选择器 + 声明」组合必须仍在源 CSS 里 */
let baselineCount = 0;
if (!fs.existsSync(BASELINE_REL)) {
    fail(`缺少桌面基线 ${path.relative(ROOT, BASELINE_REL)}`);
} else {
    const baseline = JSON.parse(fs.readFileSync(BASELINE_REL, 'utf8'));
    baselineCount = (baseline.items || []).length;
    const cache = new Map();
    for (const item of baseline.items || []) {
        let rules = cache.get(item.file);
        if (!rules) {
            const full = path.join(STYLES, item.file);
            if (!fs.existsSync(full)) {
                fail(`基线引用的文件不存在：styles/${item.file}`);
                continue;
            }
            rules = parse(fs.readFileSync(full, 'utf8')).rules;
            cache.set(item.file, rules);
        }
        const hit = rules.some((rule) => rule.selector.includes(item.selector) && rule.decls.includes(item.decls));
        if (!hit) fail(`桌面基线被改动：styles/${item.file} 中 ${item.selector} 不再含 ${item.decls}（有意改动请更新基线）`);
    }
}

if (errors.length) {
    console.error('分端闸门未通过：');
    for (const e of errors) console.error('  ✗ ' + e);
    process.exit(1);
}
console.log(`分端闸门通过：手机规则全部收在 @media (max-width: 600px)，桌面基线 ${baselineCount} 项未变`);
