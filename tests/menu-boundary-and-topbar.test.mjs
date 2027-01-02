import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOVE_BOUNDARY_ATTR, MOVE_BOUNDARY, getMoveBoundary, moveBoundaryAttr } from '../src/ui/menuBoundary.js';
import { HOME_TOPBAR_ACTIONS, buildHomeTopbarHtml, buildMoreMenuHtml, isActionInTopbar } from '../src/ui/homeTopbarActions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const countMatches = (text, re) => (text.match(re) || []).length;

test('排序菜单边界：首尾隐藏，其余不隐藏；外显按钮禁用', () => {
    assert.equal(getMoveBoundary(0, 3, 'up'), MOVE_BOUNDARY.START);
    assert.equal(getMoveBoundary(2, 3, 'down'), MOVE_BOUNDARY.END);
    assert.equal(getMoveBoundary(1, 3, 'up'), '');
    assert.equal(getMoveBoundary(1, 3, 'down'), '');
    assert.equal(getMoveBoundary(0, 1, 'up'), MOVE_BOUNDARY.START);
    assert.equal(getMoveBoundary(0, 1, 'down'), MOVE_BOUNDARY.END);

    assert.equal(moveBoundaryAttr(0, 3, 'up'), ` ${MOVE_BOUNDARY_ATTR}="start" hidden`);
    assert.equal(moveBoundaryAttr(2, 3, 'down'), ` ${MOVE_BOUNDARY_ATTR}="end" hidden`);
    assert.equal(moveBoundaryAttr(1, 3, 'up'), '');
    assert.equal(moveBoundaryAttr(0, 3, 'up', { mode: 'button' }), ` ${MOVE_BOUNDARY_ATTR}="start" disabled`);
    assert.equal(moveBoundaryAttr(2, 3, 'down', { mode: 'button' }), ` ${MOVE_BOUNDARY_ATTR}="end" disabled`);
});

test('所有排序菜单/按钮视图都走统一边界 token，不再散落首尾判断', () => {
    const views = [
        'src/rules/view/modal.js',
        'src/rules/view/panels.js',
        'src/rules/view/groupSortModal.js',
        'src/scope/view.js',
    ];
    for (const rel of views) {
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        assert.match(text, /moveBoundaryAttr\(/, `${rel} 未使用统一边界 token`);
        assert.doesNotMatch(text, /=== 0 \? ['"]hidden['"]/, `${rel} 仍有手写首项隐藏`);
        assert.doesNotMatch(text, /=== .*length - 1 \? ['"]hidden['"]/, `${rel} 仍有手写末项隐藏`);
    }
    const css = fs.readFileSync(path.join(ROOT, 'styles/components/07-menu-fill.css'), 'utf8');
    assert.match(css, /button\[data-blai-move-boundary\]\[hidden\]\s*\{\s*display:\s*none/);
});

test('首页顶栏单一清单：桌面端控件不在「更多」菜单重复', () => {
    const { dataset, toolbar } = buildHomeTopbarHtml({ mobile: false });
    const more = buildMoreMenuHtml(false);
    const all = `${dataset}${toolbar}`;

    assert.match(toolbar, /id="blai-preset-search"/);
    assert.match(toolbar, /id="blai-home-sort-toggle"/);
    assert.match(dataset, /data-blai-click-proxy="#blai-preset-new"/);
    assert.match(dataset, /data-blai-click-proxy="#blai-preset-rename"/);

    assert.equal(countMatches(more, /blai-home-more-item/g), 4);
    assert.match(more, /data-blai-click-proxy="#blai-preset-recommended-import"/);
    assert.doesNotMatch(more, /data-blai-click-proxy="#blai-preset-(new|rename)"/);
    assert.doesNotMatch(more, /data-sort-action=/);
    assert.doesNotMatch(more, /搜索规则/);

    for (const action of HOME_TOPBAR_ACTIONS) {
        assert.equal(isActionInTopbar(action, false), action.topbar === 'both' || action.topbar === 'desktop');
    }
    // 每个可点击动作在桌面 DOM 中只挂一次（代理入口或排序下拉子项）。
    const proxies = [...all.matchAll(/data-blai-click-proxy="#([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(proxies).size, proxies.length);
    assert.equal(countMatches(all, /data-sort-action="mode"/g), 1);
    assert.equal(countMatches(all, /data-sort-action="reverse"/g), 1);
});

test('首页顶栏单一清单：手机端顶栏控件不在「更多」菜单重复', () => {
    const { dataset, toolbar } = buildHomeTopbarHtml({ mobile: true });
    const more = buildMoreMenuHtml(true);
    const all = `${dataset}${toolbar}`;

    assert.equal(dataset, '');
    assert.doesNotMatch(toolbar, /id="blai-preset-search"/);
    assert.doesNotMatch(toolbar, /id="blai-home-sort-toggle"/);
    assert.match(toolbar, /id="blai-open-new-rule-btn"/);
    assert.match(toolbar, /id="blai-batch-toggle"/);
    assert.match(toolbar, /id="blai-home-more-toggle"/);

    assert.equal(countMatches(more, /blai-home-more-item/g), 9);
    assert.match(more, /data-blai-click-proxy="#blai-preset-recommended-import"/);
    assert.equal(countMatches(more, /blai-home-more-separator/g), 1);
    assert.match(more, /data-blai-click-proxy="#blai-preset-new"/);
    assert.match(more, /data-blai-click-proxy="#blai-preset-rename"/);
    assert.match(more, /data-sort-action="search"/);
    assert.equal(countMatches(more, /data-sort-action="mode"/g), 1);
    assert.equal(countMatches(more, /data-sort-action="reverse"/g), 1);

    const proxies = [...all.matchAll(/data-blai-click-proxy="#([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(proxies).size, proxies.length);
    assert.equal(countMatches(all, /data-sort-action="mode"/g), 1);
    assert.equal(countMatches(all, /data-sort-action="reverse"/g), 1);
});

test('模板不再维护重复的顶栏 / 更多菜单按钮，也不再使用 .blai-more-mobile-only', () => {
    const template = fs.readFileSync(path.join(ROOT, 'templates/purifier-page-overview.html'), 'utf8');
    assert.match(template, /id="blai-home-dataset-actions"/);
    assert.match(template, /id="blai-home-toolbar-actions"/);
    assert.doesNotMatch(template, /blai-more-mobile-only|blai-home-more-menu|blai-home-sort-menu/);
    for (const rel of ['styles/pages/home/home-toolbar.css', 'styles/pages/99-mobile-split.css']) {
        assert.doesNotMatch(fs.readFileSync(path.join(ROOT, rel), 'utf8'), /blai-more-mobile-only/);
    }
});
