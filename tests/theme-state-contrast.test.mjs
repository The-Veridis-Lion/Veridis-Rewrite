import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readCss = (rel) => fs.readFileSync(path.join(ROOT, 'styles', rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 提取平铺规则块，按选择器文本收集声明。 */
function parseBlocks(css) {
    const blocks = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    for (const match of css.matchAll(re)) {
        const selector = match[1].trim();
        const decls = new Map();
        for (const decl of match[2].split(';')) {
            const idx = decl.indexOf(':');
            if (idx < 0) continue;
            const key = decl.slice(0, idx).trim();
            if (key.startsWith('--')) decls.set(key, decl.slice(idx + 1).trim());
        }
        if (decls.size) blocks.push({ selector, decls });
    }
    return blocks;
}

function parseColor(raw) {
    const s = String(raw).trim();
    if (/^#[0-9a-f]{3}$/i.test(s)) {
        return [1, 2, 3].map((i) => parseInt(s[i] + s[i], 16));
    }
    if (/^#[0-9a-f]{6}$/i.test(s)) {
        return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
    }
    const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (rgb) return rgb.slice(1, 4).map(Number);
    return null;
}

/** 只解析构建期可静态求值的颜色表达式，避免复刻色表导致测试与源码漂移。 */
function evaluate(raw, vars, seen = new Set()) {
    const s = String(raw).trim();
    const direct = parseColor(s);
    if (direct) return direct;
    const varRef = s.match(/^var\(\s*(--[\w-]+)\s*\)$/);
    if (varRef) {
        const name = varRef[1];
        if (seen.has(name) || !vars.has(name)) return null;
        return evaluate(vars.get(name), vars, new Set(seen).add(name));
    }
    const mix = s.match(/^color-mix\(\s*in srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+?)\s*\)$/i);
    if (mix) {
        const a = evaluate(mix[1], vars, seen);
        const b = evaluate(mix[3], vars, seen);
        if (!a || !b) return null;
        const wa = Number(mix[2]) / 100;
        return a.map((v, i) => Math.round(v * wa + b[i] * (1 - wa)));
    }
    return null;
}

const luminance = ([r, g, b]) => [r, g, b]
    .map((v) => v / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

const THEMES = ['light', 'warm', 'dark', 'dim'];
const blocks = [...parseBlocks(readCss('tokens/01-palette.css')), ...parseBlocks(readCss('tokens/02-themes.css'))];

function themeVars(theme) {
    const vars = new Map();
    const isBase = (sel) => sel === '.blai-scope';
    const isTheme = (sel) => sel.includes(`[data-theme="${theme}"]`)
        || (sel.includes(':is([data-theme="dark"]') && (theme === 'dark' || theme === 'dim'))
        || (sel.includes(':is([data-theme="light"]') && (theme === 'light' || theme === 'warm'));
    // 先铺裸 .blai-scope 兜底（含 02-themes.css 尾部），再按主题块覆盖。
    for (const block of blocks.filter((b) => isBase(b.selector))) {
        for (const [k, v] of block.decls) vars.set(k, v);
    }
    for (const block of blocks.filter((b) => isTheme(b.selector))) {
        for (const [k, v] of block.decls) vars.set(k, v);
    }
    return vars;
}

const PAIRS = [
    ['主按钮常态', '--accent-color', '--accent-contrast'],
    ['主按钮悬停', '--blai-state-primary-hover-bg', '--accent-contrast'],
    ['主按钮按压', '--blai-state-primary-active-bg', '--accent-contrast'],
    ['选中态常态', '--blai-state-selected-bg', '--blai-state-selected-ink'],
    ['选中态按压', '--blai-state-selected-active-bg', '--blai-state-selected-ink'],
    ['危险按钮常态', '--blai-state-danger-solid-bg', '--danger-contrast'],
    ['危险按钮按压', '--blai-state-danger-solid-active-bg', '--danger-contrast'],
    ['中性按压', '--blai-state-active-bg', '--text-main'],
];

for (const theme of THEMES) {
    test(`${theme} 主题交互态文字对比度 ≥4.5:1`, () => {
        const vars = themeVars(theme);
        for (const [label, bgVar, inkVar] of PAIRS) {
            const bg = evaluate(vars.get(bgVar), vars);
            const ink = evaluate(vars.get(inkVar), vars);
            assert.ok(bg && ink, `${label} 颜色无法静态求值：${bgVar}=${vars.get(bgVar)} / ${inkVar}=${vars.get(inkVar)}`);
            const ratio = contrast(bg, ink);
            assert.ok(ratio >= 4.5, `${theme} ${label} 对比度 ${ratio.toFixed(2)}:1 < 4.5:1（${bgVar} vs ${inkVar}）`);
        }
    });
}

test('主按钮状态层方向按底色明暗翻转：浅底压暗、深底提亮', () => {
    for (const theme of THEMES) {
        const vars = themeVars(theme);
        const base = luminance(evaluate(vars.get('--accent-color'), vars));
        const hover = luminance(evaluate(vars.get('--blai-state-primary-hover-bg'), vars));
        const active = luminance(evaluate(vars.get('--blai-state-primary-active-bg'), vars));
        const expectDarker = theme === 'light' || theme === 'warm';
        assert.ok(expectDarker ? hover < base && active < base : hover > base && active > base,
            `${theme} 方向不符合预期：base=${base.toFixed(3)} hover=${hover.toFixed(3)} active=${active.toFixed(3)}`);
        assert.ok(expectDarker ? active < hover : active > hover,
            `${theme} 按压应比悬停更重：hover=${hover.toFixed(3)} active=${active.toFixed(3)}`);
    }
});

test('手机端脉冲时长比退场过渡更从容', () => {
    const scale = readCss('tokens/03-scale.css');
    const pulse = Number(scale.match(/--blai-duration-pulse:\s*(\d+)ms/)?.[1]);
    const pressOut = Number(scale.match(/--blai-duration-press-out:\s*(\d+)ms/)?.[1]);
    assert.ok(pulse >= 300, `--blai-duration-pulse=${pulse}ms 偏短`);
    assert.ok(pulse > pressOut * 1.5, `脉冲 ${pulse}ms 应明显长于退场 ${pressOut}ms`);
});
