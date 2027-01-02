/**
 * 首页顶栏与「更多」菜单的单一动作清单（token 化集中管理）。
 *
 * 每个动作只定义一次：topbar 声明它上顶栏的端位（both / desktop / none），
 * 该端位不显示时自动进入「更多」菜单；按 600px 断点重挂 DOM，
 * 任一端的顶栏控件都不会在「更多」菜单里重复出现，也不留隐藏副本。
 */
import { closeMenuPopover } from './popover.js';

export const HOME_MOBILE_BREAKPOINT = '(max-width: 600px)';

const SORT_ACTIONS = Object.freeze([
    { token: 'sort-mode', label: '分组排序', icon: 'arrow-up-down', sortAction: 'mode' },
    { token: 'sort-reverse', label: '分组反序', icon: 'arrow-down-wide-narrow', sortAction: 'reverse' },
]);

export const HOME_TOPBAR_ACTIONS = Object.freeze([
    { token: 'preset-new', label: '新建预设', topbarLabel: '新建', icon: 'plus', proxy: '#blai-preset-new', topbar: 'desktop', slot: 'dataset', group: 'preset' },
    { token: 'preset-rename', label: '重命名预设', topbarLabel: '重命名', icon: 'square-pen', proxy: '#blai-preset-rename', topbar: 'desktop', slot: 'dataset', group: 'preset' },
    { token: 'preset-import', label: '导入预设', icon: 'file-input', proxy: '#blai-preset-import', topbar: 'none', group: 'preset' },
    { token: 'preset-recommended-import', label: '导入推荐规则', icon: 'file-input', proxy: '#blai-preset-recommended-import', topbar: 'none', group: 'preset' },
    { token: 'preset-export', label: '导出预设', icon: 'file-output', proxy: '#blai-preset-export', topbar: 'none', group: 'preset' },
    { token: 'preset-delete', label: '删除预设', icon: 'trash-2', proxy: '#blai-preset-delete', topbar: 'none', group: 'preset', danger: true },
    { token: 'new-rule', label: '新建', title: '新建分组', icon: 'folder-plus-corner', id: 'blai-open-new-rule-btn', topbar: 'both', slot: 'toolbar', primary: true },
    { token: 'search', label: '搜索', title: '搜索规则', menuLabel: '搜索规则', icon: 'search', id: 'blai-preset-search', menuAction: 'search', topbar: 'desktop', slot: 'toolbar', group: 'rules' },
    { token: 'batch', label: '编辑', title: '批量编辑', icon: 'list-check', id: 'blai-batch-toggle', topbar: 'both', slot: 'toolbar', expandedControl: 'blai-batch-operations' },
    { token: 'sort', label: '排序', title: '排序', icon: 'arrow-up-down', id: 'blai-home-sort-toggle', menuId: 'blai-home-sort-menu', topbar: 'desktop', slot: 'toolbar', children: SORT_ACTIONS, group: 'rules' },
    { token: 'more', label: '更多', title: '更多操作', icon: 'ellipsis-vertical', id: 'blai-home-more-toggle', menuId: 'blai-home-more-menu', topbar: 'both', slot: 'toolbar', more: true },
]);

export function isHomeMobileLayout(win = globalThis.window) {
    return Boolean(win?.matchMedia?.(HOME_MOBILE_BREAKPOINT)?.matches);
}

export function isActionInTopbar(action, mobile) {
    return action.topbar === 'both'
        || (action.topbar === 'desktop' && !mobile)
        || (action.topbar === 'mobile' && mobile);
}

const iconHtml = (name) => `<i class="blai-ico blai-ico-${name}" aria-hidden="true"></i>`;
const safeAttr = (value) => String(value).replace(/"/g, '&quot;');

function datasetButtonHtml(action) {
    return `<button type="button" title="${safeAttr(action.title || action.label)}" aria-label="${safeAttr(action.title || action.label)}" data-blai-click-proxy="${safeAttr(action.proxy)}">${iconHtml(action.icon)}<span>${action.topbarLabel || action.label}</span></button>`;
}

function toolbarButtonHtml(action, batchActive, mobile) {
    const idAttr = action.id ? ` id="${action.id}"` : '';
    const primaryClass = action.primary ? ' blai-home-toolbar-button-primary' : '';
    const activeClass = action.token === 'batch' && batchActive ? ' blai-active' : '';
    const expandedAttr = action.expandedControl
        ? ` aria-expanded="${batchActive ? 'true' : 'false'}" aria-controls="${action.expandedControl}"`
        : '';
    const titleAttr = action.title ? ` title="${safeAttr(action.title)}" aria-label="${safeAttr(action.title)}"` : '';
    const button = `<button${idAttr} type="button" class="blai-home-toolbar-button${primaryClass}${activeClass}"${titleAttr}${expandedAttr}${action.more || action.children ? ' aria-haspopup="menu" aria-expanded="false"' : ''}>${iconHtml(action.icon)}<span>${action.label}</span></button>`;
    if (action.menuId) {
        const menuHtml = action.more ? buildMoreMenuHtml(mobile) : buildSortMenuHtml();
        return `<div class="blai-home-${action.token}-wrap blai-home-normal-action">${button}<div id="${action.menuId}" class="blai-preset-menu blai-home-${action.token}-menu" role="menu" aria-label="${safeAttr(action.title || action.label)}" hidden>${menuHtml}</div></div>`;
    }
    return button;
}

function buildSortMenuHtml() {
    return SORT_ACTIONS.map((item) => `<button type="button" class="blai-home-sort-menu-item" data-sort-action="${item.sortAction}" role="menuitem">${iconHtml(item.icon)}<span>${item.label}</span></button>`).join('');
}

function moreMenuItemHtml(action) {
    const extraClass = action.danger ? ' blai-preset-action-danger' : '';
    const actionAttr = action.proxy
        ? ` data-blai-click-proxy="${safeAttr(action.proxy)}"`
        : action.sortAction || action.menuAction ? ` data-sort-action="${action.sortAction || action.menuAction}"` : '';
    return `<button type="button" class="blai-home-more-item${extraClass}" role="menuitem"${actionAttr}>${iconHtml(action.icon)}<span>${action.menuLabel || action.label}</span></button>`;
}

/** 更多菜单只收当前端位未上顶栏的动作；顶栏已有的控件绝不重复。 */
export function buildMoreMenuHtml(mobile) {
    const items = [];
    for (const action of HOME_TOPBAR_ACTIONS) {
        if (isActionInTopbar(action, mobile)) continue;
        if (action.children) {
            for (const child of action.children) items.push({ ...child, group: action.group });
        } else {
            items.push(action);
        }
    }
    const parts = [];
    let lastGroup = '';
    for (const item of items) {
        if (lastGroup && item.group && item.group !== lastGroup) {
            parts.push('<div class="blai-home-more-separator" role="separator"></div>');
        }
        parts.push(moreMenuItemHtml(item));
        if (item.group) lastGroup = item.group;
    }
    return parts.join('');
}

/** 纯生成函数：返回双端顶栏容器 HTML，便于无 DOM 回归。 */
export function buildHomeTopbarHtml({ mobile = false, batchActive = false } = {}) {
    const dataset = HOME_TOPBAR_ACTIONS
        .filter((action) => action.slot === 'dataset' && isActionInTopbar(action, mobile))
        .map(datasetButtonHtml)
        .join('');
    const toolbar = HOME_TOPBAR_ACTIONS
        .filter((action) => action.slot === 'toolbar' && isActionInTopbar(action, mobile))
        .map((action) => toolbarButtonHtml(action, batchActive, mobile))
        .join('');
    return { dataset, toolbar };
}

/** 按当前断点把每个动作挂到唯一容器；断点切换时重挂，不留隐藏副本。 */
export function renderHomeTopbarActions(doc = document) {
    const dataset = doc.getElementById('blai-home-dataset-actions');
    const toolbar = doc.getElementById('blai-home-toolbar-actions');
    if (!dataset || !toolbar) return false;

    // portal 化菜单常驻 body；重挂前先关掉并移除旧节点，避免留下孤立菜单副本。
    for (const menuId of ['blai-home-sort-menu', 'blai-home-more-menu']) {
        const existing = doc.getElementById(menuId);
        if (existing && !toolbar.contains(existing)) {
            closeMenuPopover(existing);
            existing.remove();
        }
    }

    const mobile = isHomeMobileLayout(doc.defaultView);
    const batchActive = doc.getElementById('blai-purifier-popup')?.classList.contains('blai-is-batch-mode') === true;
    const html = buildHomeTopbarHtml({ mobile, batchActive });
    dataset.innerHTML = html.dataset;
    toolbar.innerHTML = html.toolbar;
    return true;
}

export function initHomeTopbarActions(doc = document) {
    renderHomeTopbarActions(doc);
    const mql = doc.defaultView?.matchMedia?.(HOME_MOBILE_BREAKPOINT);
    if (!mql || typeof mql.addEventListener !== 'function') return;
    let lastMobile = mql.matches;
    mql.addEventListener('change', (event) => {
        if (event.matches === lastMobile) return;
        lastMobile = event.matches;
        renderHomeTopbarActions(doc);
    });
}
