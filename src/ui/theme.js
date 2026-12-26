/**
 * 负责把持久化的 Veridis 主题应用到当前 UI 表面，以及主题下拉选择。
 */
import { extensionName } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { openMenuPopover, closeMenuPopover } from './popover.js';

// 主题清单是显示名/图标的唯一来源；settings 层的合法值校验见 migration.js。
export const THEME_MODES = [
    { mode: 'auto', label: '跟随酒馆', icon: 'blai-ico-sun-moon' },
    { mode: 'light', label: '素白', icon: 'blai-ico-sun' },
    { mode: 'warm', label: '暖米', icon: 'blai-ico-sprout' },
    { mode: 'dark', label: '墨夜', icon: 'blai-ico-moon' },
    { mode: 'dim', label: '柔灰', icon: 'blai-ico-cloud' },
];

const SURFACES = '.blai-scope';
const themeByMode = new Map(THEME_MODES.map((item) => [item.mode, item]));

export function normalizeThemeMode(mode) {
    return themeByMode.has(mode) ? mode : 'auto';
}

/**
 * auto 跟随酒馆时判定宿主底色的明暗，给各 UI 表面挂 data-scheme=light|dark，
 * 供 02-themes.css 切换语法高亮的浅底/深底固定色表。
 * 纯 CSS 无法读取宿主底色取反色，只能由 JS 读一次酒馆变量算相对亮度。
 * 读不到或非 auto 时移除标记，回退到 palette 默认浅底档。
 */
export function refreshAutoColorScheme() {
    const mode = $(SURFACES).first().attr('data-theme');
    if (mode !== 'auto') {
        $(SURFACES).removeAttr('data-scheme');
        return;
    }
    const raw = getComputedStyle(document.body).getPropertyValue('--SmartThemeBlurTintColor').trim();
    const rgb = String(raw).match(/[\d.]+/g)?.slice(0, 3).map(Number);
    if (!rgb || rgb.length < 3 || rgb.some((n) => !Number.isFinite(n))) {
        $(SURFACES).removeAttr('data-scheme');
        return;
    }
    // WCAG 相对亮度；0.5 附近最易误判，按深浅底的典型取值取 0.35 阈值。
    const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    $(SURFACES).attr('data-scheme', luminance < 0.35 ? 'dark' : 'light');
}

export function bindThemeEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];

    const applyThemeMode = (mode) => {
        const normalized = normalizeThemeMode(mode);
        const theme = themeByMode.get(normalized);
        settings.themeMode = normalized;
        $(SURFACES).attr('data-theme', normalized);
        refreshAutoColorScheme();
        $('#blai-theme-toggle, #blai-purifier-popup [data-blai-click-proxy="#blai-theme-toggle"]')
            .attr('title', `当前主题：${theme.label}，点击选择`)
            .attr('aria-label', `当前主题：${theme.label}，点击选择`);
        $('#blai-theme-toggle i, #blai-purifier-popup [data-blai-click-proxy="#blai-theme-toggle"] i')
            .attr('class', `blai-ico ${theme.icon}`);
        $('#blai-theme-menu [data-theme-mode]').each(function () {
            const active = this.dataset.themeMode === normalized;
            $(this).toggleClass('is-active', active).attr('aria-checked', String(active));
        });
    };

    applyThemeMode(settings.themeMode);

    // 点图标只开菜单，不再循环切换；菜单由 popover.js 挂到 body，点击外部/滚动自动关闭。
    $(document).off('click', '#blai-theme-toggle').on('click', '#blai-theme-toggle', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const menu = document.getElementById('blai-theme-menu');
        if (!menu) return;
        if (!menu.hidden) closeMenuPopover(menu);
        else {
            this.setAttribute('aria-expanded', 'true');
            openMenuPopover(this, menu);
        }
    });

    $(document).off('click', '#blai-theme-menu [data-theme-mode]').on('click', '#blai-theme-menu [data-theme-mode]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const mode = String(this.dataset.themeMode || 'auto');
        applyThemeMode(mode);
        closeMenuPopover(document.getElementById('blai-theme-menu'));
        saveSettingsDebounced();
    });
}
