// 负责挂载到 body 的下拉菜单：逃出祖先的溢出裁剪，并在下方空间不足时翻转到锚点上方。
const PORTAL_CLASS = 'blai-portal-menu';
const ANCHOR_MARK = 'data-blai-popover-anchor';
const THEME_VARS = ['--bg-base', '--bg-surface', '--accent-color', '--text-main', '--text-secondary', '--border-color', '--status-danger', '--status-success', '--blai-state-hover-bg', '--blai-state-hover-ink', '--blai-state-active-bg', '--blai-state-selected-bg', '--blai-state-selected-ink', '--blai-state-selected-active-bg', '--blai-shadow-color', '--blai-shadow-sm', '--blai-dropdown-shadow', '--blai-scrollbar-thumb-color', '--blai-scrollbar-thumb-hover-color', '--blai-scrollbar-track', '--blai-scrollbar-size', '--blai-scrollbar-radius', '--blai-scrollbar-inset', '--blai-scrollbar-gutter'];
const CLEARED_STYLES = ['position', 'top', 'left', 'right', 'bottom', 'margin', 'transform', 'will-change', 'z-index', 'max-height'];
const IMPORTANT_POSITION_PROPS = ['position', 'left', 'top', 'right', 'bottom', 'transform', 'margin', 'max-height'];
const MENU_GAP = 6;
// 菜单统一挂到 body 并压在所有界面之上（仅次于 toast），避免被弹窗、面板、滚动容器裁剪或盖住。
// 层级真源是 --blai-z-menu；这里读一次缓存，字面量只作 CSS 未就绪时的兜底。
const PORTAL_Z_INDEX_FALLBACK = '2147483000';
let portalZIndex = PORTAL_Z_INDEX_FALLBACK;
function resolvePortalZIndex() {
    if (portalZIndex !== PORTAL_Z_INDEX_FALLBACK) return portalZIndex;
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--blai-z-menu').trim();
    if (raw && raw !== PORTAL_Z_INDEX_FALLBACK) portalZIndex = raw;
    return portalZIndex;
}
const VIEWPORT_PADDING = 8;
const openMenus = new Set();
let documentBound = false;
// 菜单自然尺寸缓存：同一份菜单在视口 / 主题不变时内容不会变，
// 重复打开不必再写 left/top/max-height 去强制同步布局重新量一遍。
const geometryCache = new WeakMap();
const dirtyGeometry = new WeakSet();
const geometryObservers = new WeakMap();

// 手机/触屏打开弹窗时不自动聚焦输入框，避免软键盘意外弹出。
export function focusOnFinePointer(target) {
    if (!target) return;
    if (window.matchMedia?.('(max-width: 600px), (pointer: coarse)').matches) return;
    if (typeof target.trigger === 'function') target.trigger('focus');
    else target.focus?.({ preventScroll: true });
}

function copyThemeVars(anchor, menu) {
    const computed = window.getComputedStyle(anchor);
    THEME_VARS.forEach((name) => {
        const value = String(computed.getPropertyValue(name) || '').trim();
        // 关闭菜单时不再清空主题变量（见 closeMenuPopover），这里只改真正变化的项，
        // 避免每次展开都重写这批自定义属性触发整棵菜单的样式重算。
        if (value && menu.style.getPropertyValue(name) !== value) menu.style.setProperty(name, value);
    });
}

/**
 * 纯计算：按锚点上下可用空间决定浮层方向与限高。
 * 不读 DOM，便于在没有浏览器的环境里直接回归。
 */
export function computeMenuPlacement({
    anchorRect,
    viewportWidth,
    viewportHeight,
    naturalWidth,
    naturalHeight,
    menuGap = MENU_GAP,
    viewportPadding = VIEWPORT_PADDING,
}) {
    const spaceBelow = viewportHeight - anchorRect.bottom - menuGap - viewportPadding;
    const spaceAbove = anchorRect.top - menuGap - viewportPadding;
    // 下方放得下就不翻；下方放不下时选更宽裕的一侧。
    const flipUp = spaceBelow < naturalHeight && spaceAbove > spaceBelow;
    const available = Math.max(0, Math.floor(flipUp ? spaceAbove : spaceBelow));
    const height = Math.min(naturalHeight, available);
    const left = Math.min(
        Math.max(viewportPadding, anchorRect.right - naturalWidth),
        Math.max(viewportPadding, viewportWidth - naturalWidth - viewportPadding),
    );
    const top = flipUp
        ? Math.max(viewportPadding, anchorRect.top - menuGap - height)
        : Math.min(anchorRect.bottom + menuGap, Math.max(viewportPadding, viewportHeight - height - viewportPadding));
    return { left, top, height, flipUp, available, spaceAbove, spaceBelow };
}

function geometryKey(menu) {
    // 只读属性，不读计算样式：打开菜单时任何 getComputedStyle 都会触发一次样式重算，
    // 对「点了要等一下」的体感反而更明显。主题 / 字号变化都会反映在这些属性上。
    const theme = menu.getAttribute('data-theme') || document.body?.dataset?.theme || '';
    const rootState = `${document.documentElement.className || ''}|${document.documentElement.getAttribute('style') || ''}`;
    return `${window.innerWidth}x${window.innerHeight}|${theme}|${rootState}`;
}

function observeMenuGeometry(menu) {
    if (geometryObservers.has(menu)) return;
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            // 菜单自身的 hidden/class 是每次开关都会变的，不算内容变化；
            // 子项增删、文案改动、子项 hidden 切换才让缓存失效。
            if (record.type !== 'attributes' || record.target !== menu) {
                dirtyGeometry.add(menu);
                return;
            }
        }
    });
    observer.observe(menu, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden', 'class'],
    });
    geometryObservers.set(menu, observer);
}

function measureNaturalSize(menu) {
    // 菜单已 portal 到 body，但仍带着原父容器的宽度 / min-width 约束。
    // 只在缓存失效时归位并解除高度上限，量到真实尺寸后立即写回终态。
    menu.style.setProperty('left', '0px', 'important');
    menu.style.setProperty('top', '0px', 'important');
    menu.style.setProperty('max-height', 'none', 'important');
    const rect = menu.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
}

function positionManually(anchor, menu) {
    // 菜单从原 wrap 移出后布局才回稳；重读锚点，避免量到被菜单撑开的位置。
    const anchorRect = anchor.getBoundingClientRect();
    observeMenuGeometry(menu);
    const key = geometryKey(menu);
    let size = geometryCache.get(menu);
    if (!size || size.key !== key || dirtyGeometry.has(menu)) {
        size = { ...measureNaturalSize(menu), key };
        geometryCache.set(menu, size);
        dirtyGeometry.delete(menu);
    }
    const placement = computeMenuPlacement({
        anchorRect,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        naturalWidth: size.width,
        naturalHeight: size.height,
    });
    menu.dataset.menuDirection = placement.flipUp ? 'up' : 'down';
    // 只按可用空间限高，不锁到测量高度：锁到自然高度会让亚像素误差变成假滚动条。
    // 短菜单拿到宽裕上限自然展开，只有真装不下时才滚；top 仍按内容高度贴锚点。
    // 说明气泡是长文本，双端各自限高并滚动；下拉菜单仍走通用菜单上限。
    const maxHeightVar = menu.classList.contains('blai-info-popover')
        ? '--blai-info-popover-max-height'
        : '--blai-dropdown-max-height';
    menu.style.setProperty('max-height', `min(var(${maxHeightVar}), ${placement.available}px)`, 'important');
    menu.style.setProperty('position', 'fixed', 'important');
    menu.style.setProperty('left', `${Math.round(placement.left)}px`, 'important');
    menu.style.setProperty('top', `${Math.round(placement.top)}px`, 'important');
    menu.style.setProperty('right', 'auto', 'important');
    menu.style.setProperty('bottom', 'auto', 'important');
}

// 定位只走手动计算，不再交给 Popper。
// 原因：Popper 用非 important 的内联 left/top 排版，而这里为了压过主题注入必须用 important，
// 两套优先级混在一起时会出现「菜单停在视口右上角」的错位（弹窗内必现，
// 因为 .blai-modal-shell 自带 backdrop-filter，会形成包含块）。手动计算没有这层依赖，
// 只有一处写 left/top，行为可预测。
function applyPosition(anchor, menu) {
    positionManually(anchor, menu);
    return null;
}

function bindDocumentClose() {
    if (documentBound) return;
    documentBound = true;
    document.addEventListener('mousedown', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(`.${PORTAL_CLASS}`)) return;
        if (target.closest(`[${ANCHOR_MARK}]`)) return;
        closeAllMenuPopovers();
    }, true);
    window.addEventListener('resize', () => closeAllMenuPopovers());
    // 菜单自身也在滚动容器里（长列表）。滚动菜单内部不能把自己关掉，
    // 否则「想滑到下面的分组 → 菜单消失」。只有外部滚动才关闭。
    document.addEventListener('scroll', (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest(`.${PORTAL_CLASS}`)) return;
        closeAllMenuPopovers();
    }, true);
}

// 菜单首次打开会被永久搬到 body（见下方 openMenuPopover），之后从锚点原来的容器里
// 再也 find 不到它——这正是「第一次能展开、之后点不动」的根因。
// 因此在 portal 时把菜单引用记到锚点上，getPortalMenu 优先从这里取，容器查找只作首次兜底。
const MENU_REF_KEY = '__blaiPortalMenu';
export function getPortalMenu(anchor, wrapSelector, menuSelector) {
    if (!anchor) return null;
    const cached = anchor[MENU_REF_KEY];
    if (cached && cached.isConnected) return cached;
    const found = anchor.closest(wrapSelector)?.querySelector(menuSelector) || null;
    if (found) anchor[MENU_REF_KEY] = found;
    return found;
}

export function openMenuPopover(anchor, menu) {
    if (!anchor || !menu) return;
    bindDocumentClose();
    closeAllMenuPopovers();
    // 首次打开留一个注释占位，菜单本身之后一直留在 body，只在隐藏/显示间切换。
    // 原先每次关闭都把菜单搬回原父容器、下次再搬出来，手机上这段 DOM 迁移是明显延迟。
    if (!menu.__blaiPortalized) {
        const placeholder = menu.parentNode ? document.createComment('blai-menu-anchor') : null;
        if (placeholder) menu.parentNode.insertBefore(placeholder, menu);
        menu.__blaiPlaceholder = placeholder;
        menu.__blaiPortalized = true;
    }
    menu.hidden = false;
    menu.classList.add(PORTAL_CLASS, 'blai-scope');
    // 锚点记住它控制的菜单：菜单搬到 body 后，开关各方仍能通过这个引用找回它。
    anchor[MENU_REF_KEY] = menu;
    anchor.setAttribute(ANCHOR_MARK, 'true');
    copyThemeVars(anchor, menu);
    menu.style.setProperty('position', 'fixed', 'important');
    menu.style.setProperty('right', 'auto', 'important');
    menu.style.setProperty('bottom', 'auto', 'important');
    menu.style.setProperty('margin', '0', 'important');
    menu.style.setProperty('z-index', resolvePortalZIndex(), 'important');
    if (menu.parentNode !== document.body) document.body.appendChild(menu);
    const instance = applyPosition(anchor, menu);
    // 只定位一次：锚点不随菜单位移，无需二次重定位。原先 animationend + 200ms 的补偿
    // 会在锚点归位后重算，导致菜单「弹出后又往上跳」，与用户期望的稳定位置冲突。
    const entry = { anchor, menu, instance };
    openMenus.add(entry);
}

export function closeMenuPopover(menu) {
    if (!menu) return;
    const entry = Array.from(openMenus).find((item) => item.menu === menu);
    if (!entry) {
        menu.classList.remove(PORTAL_CLASS, 'blai-scope');
        menu.hidden = true;
        return;
    }
    openMenus.delete(entry);
    try {
        entry.instance?.destroy?.();
    } catch (error) {
        // Popper 的销毁尽力而为。
    }
    entry.anchor?.removeAttribute(ANCHOR_MARK);
    if (entry.anchor instanceof Element && entry.anchor.hasAttribute('aria-expanded')) {
        entry.anchor.setAttribute('aria-expanded', 'false');
    }
    menu.classList.remove(PORTAL_CLASS, 'blai-scope');
    menu.hidden = true;
    // 不再搬回原父容器：菜单已 portal 化，下次打开只切 hidden 与定位。
    CLEARED_STYLES.forEach((name) => menu.style.removeProperty(name));
    // 主题变量保留在菜单上：菜单下次展开时只需覆盖变化项，不必每轮重写 19 个属性。
}

export function closeAllMenuPopovers() {
    Array.from(openMenus).forEach((entry) => closeMenuPopover(entry.menu));
}
