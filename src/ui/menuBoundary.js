/**
 * 排序菜单首尾不可用项的统一口径（token 化集中管理）。
 *
 * 菜单里的上移 / 下移在首尾直接隐藏，不灰显占位；外显排序按钮仍用 disabled
 * 保持按钮列布局稳定。所有排序菜单共用本模块，不再逐处写 index === 0 / last。
 */

export const MOVE_BOUNDARY_ATTR = 'data-blai-move-boundary';
export const MOVE_BOUNDARY = Object.freeze({ START: 'start', END: 'end' });

/** 返回当前方向是否撞到首尾边界：'start' / 'end' / ''。 */
export function getMoveBoundary(index, total, direction) {
    if (direction === 'up') return index <= 0 ? MOVE_BOUNDARY.START : '';
    return index >= total - 1 ? MOVE_BOUNDARY.END : '';
}

/**
 * 生成写进 HTML 的属性串：菜单项用 hidden，外显按钮用 disabled，
 * 同时打上 MOVE_BOUNDARY_ATTR 供 CSS / 测试按统一 token 识别。
 */
export function moveBoundaryAttr(index, total, direction, { mode = 'menu' } = {}) {
    const boundary = getMoveBoundary(index, total, direction);
    if (!boundary) return '';
    return ` ${MOVE_BOUNDARY_ATTR}="${boundary}" ${mode === 'button' ? 'disabled' : 'hidden'}`;
}
