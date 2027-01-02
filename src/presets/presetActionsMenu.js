/**
 * 「更多」菜单中的预设代理动作：新建 / 重命名 / 导入 / 导出 / 删除。
 *
 * 菜单由 popover.js 挂到 body，委托选择器按菜单 ID 写，不能用
 * #blai-purifier-popup 前缀；也不能复用预设切换的 .blai-preset-menu-item，
 * 那条委托会读 data-preset 误切预设。菜单项统一用 data-blai-click-proxy
 * 指向真实目标按钮，这里只负责关闭浮层并转发点击。
 */
import { closeMenuPopover } from '../ui/popover.js';

export function bindPresetActionsMenu() {
    // 断点切换会按单一清单重挂顶栏 / 菜单节点，闭包不能缓存 DOM 引用。
    $(document).off('click', '#blai-home-more-menu [data-blai-click-proxy]')
        .on('click', '#blai-home-more-menu [data-blai-click-proxy]', function (e) {
            e.preventDefault();
            e.stopPropagation();
            const selector = String($(this).attr('data-blai-click-proxy') || '');
            const menu = document.getElementById('blai-home-more-menu');
            const toggle = document.getElementById('blai-home-more-toggle');
            if (menu) {
                closeMenuPopover(menu);
                menu.setAttribute('hidden', '');
            }
            if (toggle) toggle.setAttribute('aria-expanded', 'false');
            const target = selector ? document.querySelector(selector) : null;
            if (target && !target.disabled) target.click();
        });
}
