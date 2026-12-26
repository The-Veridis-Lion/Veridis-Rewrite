/**
 * 容器内定位：只改目标容器自己的 scrollTop。
 *
 * 不用 Element.scrollIntoView：它会继续滚动所有可滚动祖先，并在手机上连带滚动
 * visualViewport，可能导致整块界面被顶出屏幕、露出宿主黑底（净化对比 / 新建分组曾踩过）。
 * 手机端视口高度用原生 100dvh（见 styles/tokens/03-scale.css 集中说明），不锁高度。
 *
 * 所有「把某项滚到可见位置」的需求统一走这里，滚动Owner由调用方明确指定。
 */

/**
 * @param {Element|null|undefined} target 要露出的元素
 * @param {Element|null|undefined} container 唯一允许滚动的容器
 * @param {{block?: 'center'|'start'|'nearest', behavior?: ScrollBehavior}} [options]
 * @returns {boolean} 是否发生了滚动
 */
export function scrollIntoContainer(target, container, options = {}) {
    if (!target || !container || target.nodeType !== 1 || container.nodeType !== 1) return false;

    const block = options.block === 'start' || options.block === 'nearest' ? options.block : 'center';
    const behavior = options.behavior === 'auto' || options.behavior === 'smooth' ? options.behavior : 'smooth';

    const targetRect = target.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const current = container.scrollTop;
    const offset = targetRect.top - containerRect.top + current;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);

    let next;
    if (block === 'start') {
        next = offset;
    } else if (block === 'nearest') {
        if (targetRect.top < containerRect.top) next = offset;
        else if (targetRect.bottom > containerRect.bottom) next = offset - (container.clientHeight - targetRect.height);
        else return false;
    } else {
        next = offset - (container.clientHeight - targetRect.height) / 2;
    }

    const top = Math.min(Math.max(0, next), max);
    if (Math.abs(top - current) < 0.5) return false;
    if (typeof container.scrollTo === 'function') container.scrollTo({ top, behavior });
    else container.scrollTop = top;
    return true;
}
