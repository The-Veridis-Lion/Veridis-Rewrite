import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(ROOT, 'styles', 'pages', '99-press-pulse.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

/** 展开 :where(...) 的零特异性内容后，估算剩余选择器特异性 (id, class/attr/pseudo-class)。 */
function specificity(selector) {
    let s = selector;
    while (/:where\(/.test(s)) {
        const start = s.indexOf(':where(');
        let depth = 0;
        let end = -1;
        for (let i = start + 6; i < s.length; i++) {
            if (s[i] === '(') depth++;
            else if (s[i] === ')') {
                depth--;
                if (depth === 0) { end = i; break; }
            }
        }
        if (end < 0) break;
        // 去掉整个 :where(...) 及其内部内容（特异性为 0，不留任何 ID/类计数）。
        s = s.slice(0, start) + s.slice(end + 1);
    }
    const ids = (s.match(/#[\w-]+/g) || []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[a-z-]+(?:\([^)]*\))?/gi) || []).length;
    return { ids, classes };
}

const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim(),
    decls: new Map(m[2].split(';').filter(Boolean).map((d) => {
        const idx = d.indexOf(':');
        return [d.slice(0, idx).trim(), d.slice(idx + 1).trim()];
    })),
}));

const generic = blocks.find((b) => b.decls.get('--blai-active-bg') === 'var(--blai-pulse-color)');
assert.ok(generic, '未找到通用脉冲入口');

test('通用脉冲入口使用 :where() 降特异性，不压死实心控件覆盖', () => {
    assert.match(generic.selector, /:where\(/, '通用入口必须包在 :where() 内');
    const spec = specificity(generic.selector);
    assert.equal(spec.ids, 0, `通用入口不应有 ID 特异性：${generic.selector}`);
    assert.ok(spec.classes <= 1, `通用入口特异性过高 (${spec.classes})：${generic.selector}`);
});

test('实心 / 选中控件脉冲终点回到自身底色，不淡到 transparent', () => {
    const overrides = blocks.filter((b) => b !== generic && b.decls.has('--blai-pulse-to'));
    assert.ok(overrides.length >= 8, '实心/选中控件的脉冲覆盖规则不应缺失');
    for (const block of overrides) {
        const solid = /blai-primary-btn|blai-danger-btn|is-danger|aria-pressed|is-active|aria-selected|blai-tour-primary/.test(block.selector);
        if (solid) assert.ok(block.decls.has('--blai-pulse-from'), `实心/选中控件缺少脉冲起点：${block.selector}`);
        assert.ok(specificity(block.selector).classes > specificity(generic.selector).classes
            || specificity(block.selector).ids > 0,
        `覆盖规则特异性不足：${block.selector}`);
        const to = block.decls.get('--blai-pulse-to');
        if (solid) assert.notEqual(to, 'transparent', `实心/选中控件不能淡到透明：${block.selector}`);
    }
});

test('手机端脉冲入口不写死 transition: 0s，松手走 press-out 过渡', () => {
    assert.ok(!/transition:\s*background-color\s+0s/.test(generic.decls.get('transition') || ''),
        '通用脉冲入口写死 transition: 0s 会让松手硬切');
});
