// 弹窗焦点管理：进入时把焦点移入弹窗，Tab 只在最上层弹窗内循环，关闭后回到触发元素。
// 导览层已有自己的 Tab 循环；这里服务统一对话框与未保存提醒，避免各弹窗各写一份。

const FOCUSABLE = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(',');

const sessions = [];

function focusableIn(card) {
    if (!card) return [];
    return [...card.querySelectorAll(FOCUSABLE)].filter((element) => element.getClientRects().length > 0);
}

function resolveInitialFocus(card, initialFocus) {
    if (typeof initialFocus === 'function') return initialFocus(card);
    if (typeof initialFocus === 'string') return card.querySelector(initialFocus);
    return null;
}

/**
 * 接管一个弹窗的焦点，返回释放函数。释放函数必须在弹窗移除时调用。
 * @param {HTMLElement} card 弹窗卡片（role="dialog" 的元素）
 * @param {{initialFocus?: string|function}} [options]
 */
export function withModalFocus(card, options = {}) {
    if (!(card instanceof HTMLElement)) return () => {};
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const session = { card, opener, onKeydown: null };
    session.onKeydown = (event) => {
        if (event.key !== 'Tab') return;
        if (sessions[sessions.length - 1] !== session) return;
        const items = focusableIn(card);
        if (!items.length) {
            event.preventDefault();
            return;
        }
        const active = document.activeElement;
        const index = items.indexOf(active);
        // 不能只在边界 preventDefault：宿主可能存在 tabindex > 0 的节点（如 mdHotkeys），
        // 从第一个按钮按 Tab 会被浏览器直接带出弹窗。全程接管移动，顺序只由弹窗内白名单决定。
        const nextIndex = event.shiftKey
            ? (index <= 0 ? items.length - 1 : index - 1)
            : (index === -1 || index === items.length - 1 ? 0 : index + 1);
        event.preventDefault();
        items[nextIndex].focus({ preventScroll: true });
    };
    sessions.push(session);
    document.addEventListener('keydown', session.onKeydown, true);
    const target = resolveInitialFocus(card, options.initialFocus) || focusableIn(card)[0];
    window.requestAnimationFrame(() => {
        if (document.contains(card) && target?.getClientRects().length) target.focus({ preventScroll: true });
    });
    return () => {
        document.removeEventListener('keydown', session.onKeydown, true);
        const index = sessions.indexOf(session);
        if (index >= 0) sessions.splice(index, 1);
        // 关闭弹窗后不要把手机页面带回触发按钮：新建分组这类操作会重排列表，
        // 焦点滚动会让用户误以为页面「自动滚动」到底部。
        if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
    };
}
