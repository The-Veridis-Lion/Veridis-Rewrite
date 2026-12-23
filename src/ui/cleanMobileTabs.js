// 净化页手机端标签栏：标签范围 / 净化设置。
// 桌面端标签栏由 CSS 隐藏，模块只负责切换手机端的两栏显隐与 aria 状态；
// 所有显隐规则只在 @media (max-width: 600px) 内生效，桌面两栏并行不受影响。
// 每次进净化页都从「标签范围」开始，不记忆上次选择（避免跨页状态带来意外）。

/** 把当前标签写回 DOM：data 属性驱动 CSS 显隐，aria 同步给辅助技术。 */
export function applyCleanMobileTab(tab = 'scope') {
    const page = document.querySelector('#blai-purifier-popup .blai-clean-page');
    if (!page) return;
    const normalized = tab === 'settings' ? 'settings' : 'scope';
    page.dataset.cleanMobileTab = normalized;
    page.querySelectorAll('[role="tab"][data-clean-mobile-tab]').forEach((button) => {
        const active = button.dataset.cleanMobileTab === normalized;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', String(active));
    });
}

export function bindCleanMobileTabs() {
    $(document).off('click', '#blai-purifier-popup [role="tab"][data-clean-mobile-tab]').on('click', '#blai-purifier-popup [role="tab"][data-clean-mobile-tab]', function() {
        applyCleanMobileTab(String($(this).attr('data-clean-mobile-tab') || 'scope'));
    });
    applyCleanMobileTab();
}
