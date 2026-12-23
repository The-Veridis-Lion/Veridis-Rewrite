/**
 * 「更多」菜单中的预设操作项：新建 / 重命名 / 导入 / 导出 / 删除。
 *
 * 菜单由 popover.js 挂到 body，委托选择器按菜单 ID 写，不能用
 * #blai-purifier-popup 前缀；也不能复用预设切换的 .blai-preset-menu-item，
 * 那条委托会读 data-preset 误切预设。开合交给「更多」按钮自身的委托，
 * 这里只负责点击后关闭浮层并触发目标按钮。
 */
import { closeMenuPopover } from '../ui/popover.js';

export function bindPresetActionsMenu() {
    const toggle = document.getElementById('blai-home-more-toggle');
    const menu = document.getElementById('blai-home-more-menu');
    if (!toggle || !menu) return;

    $(document).off('click', '#blai-home-more-menu [data-blai-preset-action]')
        .on('click', '#blai-home-more-menu [data-blai-preset-action]', function (e) {
            e.preventDefault();
            e.stopPropagation();
            const selector = String($(this).attr('data-blai-preset-action') || '');
            closeMenuPopover(menu);
            menu.setAttribute('hidden', '');
            toggle.setAttribute('aria-expanded', 'false');
            const target = selector ? document.querySelector(selector) : null;
            if (target && !target.disabled) target.click();
        });

    // 手机端菜单里的新建 / 重命名预设用代理属性转发到顶栏里的目标按钮；
    // 浮层已离位，不能依赖 popup 内的委托。
    const PROXY_SEL = '#blai-home-more-menu [data-blai-click-proxy]';
    $(document).off('click', PROXY_SEL).on('click', PROXY_SEL, function (e) {
        e.preventDefault();
        e.stopPropagation();
        const selector = String($(this).attr('data-blai-click-proxy') || '');
        closeMenuPopover(menu);
        menu.setAttribute('hidden', '');
        toggle.setAttribute('aria-expanded', 'false');
        const target = selector ? document.querySelector(selector) : null;
        if (target && !target.disabled) target.click();
    });
}
