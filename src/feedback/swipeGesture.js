/** 手机端日志页左右滑动的纯手势判定：无 DOM 依赖，便于单测与双端复用。 */

export const FEEDBACK_SWIPE_VIEWS = ['runtime-log', 'ai-context', 'diagnostics', 'feedback'];

// 只排除真实交互控件与反馈表单；日志正文 <pre> 本身允许横滑切页，
// 仅当它还有原生横向滚动余量时才在 touchstart 动态让位（见 events.js）。
export const FEEDBACK_SWIPE_EXCLUDE = 'input, textarea, select, button, a, [contenteditable="true"], .blai-feedback-workspace-nav, #blai-feedback-rail';

export const SWIPE_LOCK_PX = 8;
export const SWIPE_HORIZONTAL_RATIO = 1.2;
export const SWIPE_COMMIT_PX = 42;
export const SWIPE_FLICK_PX = 18;
export const SWIPE_FLICK_SPEED = 0.35; // px/ms
export const SWIPE_DRAG_DAMPING = 0.85;
export const SWIPE_EDGE_RESISTANCE = 0.35;
export const SWIPE_MAX_OFFSET = 96;

/**
 * 方向锁：首次超过死区即锁定，纵向滚动交还浏览器；
 * 已锁 horizontal 时若起点落在可原生横滚且仍有余量的容器，同样让位。
 * @returns {'horizontal' | 'vertical' | null}
 */
export function resolveSwipeAxis(dx, dy, lockedAxis = null, yieldToScrollX = false) {
    if (lockedAxis) return lockedAxis === 'horizontal' && yieldToScrollX ? 'vertical' : lockedAxis;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < SWIPE_LOCK_PX && absY < SWIPE_LOCK_PX) return null;
    if (absX >= SWIPE_LOCK_PX && absX > absY * SWIPE_HORIZONTAL_RATIO) {
        return yieldToScrollX ? 'vertical' : 'horizontal';
    }
    return 'vertical';
}

/** 跟手位移：首/末页加边界阻力，并限制最大拖动距离，避免拖出空白。 */
export function computeSwipeOffset(dx, index, viewCount = FEEDBACK_SWIPE_VIEWS.length) {
    const atEdge = (dx > 0 && index <= 0) || (dx < 0 && index >= viewCount - 1);
    const damping = atEdge ? SWIPE_EDGE_RESISTANCE : SWIPE_DRAG_DAMPING;
    const offset = dx * damping;
    return Math.max(-SWIPE_MAX_OFFSET, Math.min(SWIPE_MAX_OFFSET, offset));
}

/**
 * 松手判定：位移过阈值，或短距离快甩（速度达标）即切页；否则回弹。
 * @returns {-1 | 0 | 1} 负值为上一页，正值为下一页，0 为回弹
 */
export function shouldCommitSwipe(dx, elapsedMs, index, viewCount = FEEDBACK_SWIPE_VIEWS.length) {
    const absX = Math.abs(dx);
    if (absX < SWIPE_FLICK_PX) return 0;
    const direction = dx < 0 ? 1 : -1;
    const next = index + direction;
    if (next < 0 || next >= viewCount) return 0;
    const speed = absX / Math.max(Number(elapsedMs) || 1, 1);
    if (absX >= SWIPE_COMMIT_PX || (absX >= SWIPE_FLICK_PX && speed >= SWIPE_FLICK_SPEED)) {
        return direction;
    }
    return 0;
}
