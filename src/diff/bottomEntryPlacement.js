/**
 * 净化对比「尾部入口」的定位与重投，集中在一处维护。
 *
 * 上轮位置修复散落在 view / observer / lifecycle 三个文件：同排锚点选择、
 * 流式期间的 class 放行、生成结束后的兜底重投。这里把这三件事以及尾部按钮
 * 的创建 / 偏移同步收成单一真源，三处调用方只保留薄接线。
 *
 * 两套形态：
 *   1. 原生尾部行可见（分支计数/箭头有布局盒）：按钮回到消息根节点，用绝对
 *      几何贴到计数左侧 8px，与箭头垂直居中，不会被 .mes_block 的 overflow 裁掉。
 *   2. 原生行隐藏（流式期间宿主切 class）：在正文末尾建插件专属独立行，静态
 *      右对齐，不再浮在代码块内侧。
 */
import { streamingRuntimeState } from '../host/streamingState.js';

// 宿主用这些节点上的 class 控制原生尾部行显隐；只有它们变化才需要重定入口位置。
const PLACEMENT_CLASS_SELECTORS = '.mes, .swipeRightBlock, .swipe_right, .swipes-counter';

// 图标放在按钮内部的 <i>，外层只做容器与 hover 底色。
// 若把 blai-ico 直接挂在按钮自身，hover 的 background 简写会覆盖 mask 图标的
// 填充色 currentColor，悬停时图标会「消失」；拆成子元素后两层互不干扰。
export function ensureDiffIcon(button) {
    if (!button.querySelector(':scope > .blai-ico')) {
        button.insertAdjacentHTML('afterbegin', '<i class="blai-ico blai-ico-history" aria-hidden="true"></i>');
    }
}

function isEffectivelyVisible(element) {
    if (!element) return false;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if ((Number(style.opacity) || 0) <= 0) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function hasLayoutBox(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

/**
 * 原生尾部行的实际锚点。
 * 横向固定用分支计数：宿主淡出计数时仍保留它的布局盒，回退到箭头会让按钮
 * 压在 1/1 上（箭头与计数并不左右对齐）。纵向仍对齐箭头中线。
 */
function resolveNativeBottomAnchors(swipeBlock) {
    const arrow = swipeBlock?.querySelector('.swipe_right');
    const counter = swipeBlock?.querySelector('.swipes-counter');
    if (!isEffectivelyVisible(counter) && !isEffectivelyVisible(arrow)) return null;
    const horizontal = hasLayoutBox(counter) ? counter : (hasLayoutBox(arrow) ? arrow : null);
    const vertical = hasLayoutBox(arrow) ? arrow : horizontal;
    if (!horizontal || !vertical) return null;
    return { horizontal, vertical };
}

// 用绝对几何一次算准，不在旧 offset 上累加：撤销/重新净化/swipe 数量变化都会
// 反复触发重新注入，增量式会把上一次偏移再叠一遍，图标就会上移或与 1/1 重叠。
function syncBottomDiffButtonOffset(button, anchors) {
    const apply = () => {
        if (!button.isConnected || !anchors) return;
        const b = button.getBoundingClientRect();
        const h = anchors.horizontal.getBoundingClientRect();
        const v = anchors.vertical.getBoundingClientRect();
        const hostRect = button.offsetParent?.getBoundingClientRect();
        if (!b.width || !h.width || !v.height || !hostRect) return;

        // right/bottom 相对 offsetParent（.mes）：按钮右边缘停在锚点左缘前 8px，
        // 按钮中心对齐锚点中心。
        const right = Math.max(0, hostRect.right - (h.left - 8));
        const bottom = Math.max(0, hostRect.bottom - (v.top + v.height / 2 + b.height / 2));
        button.style.setProperty('--blai-diff-swipe-offset', `${right.toFixed(1)}px`);
        button.style.setProperty('--blai-diff-bottom-offset', `${bottom.toFixed(1)}px`);
    };
    apply();
    requestAnimationFrame(apply);
}

function createBottomDiffButton(index) {
    const button = document.createElement('div');
    button.className = 'blai-diff-btn blai-diff-btn-bottom interactable';
    ensureDiffIcon(button);
    button.title = '查看净化对比（尾部触发）';
    button.setAttribute('data-index', String(index));
    button.setAttribute('tabindex', '0');
    button.setAttribute('role', 'button');
    return button;
}

/**
 * 把尾部入口放到正确形态。调用方负责前置条件（消息可追踪、开关、索引合法），
 * 这里只处理「同排 / 独立行 / 移除」三态以及绝对偏移。
 *
 * @param {object}   ctx
 * @param {Element}  ctx.messageNode   .mes 根节点（同排按钮挂这里，避开 overflow 裁剪）
 * @param {Element}  ctx.contentBlock  .mes_block 或消息根节点（独立行挂这里）
 * @param {Element}  ctx.swipeBlock    .swipeRightBlock，可能为 null
 * @param {number}   ctx.index         消息索引
 * @param {boolean}  ctx.shouldShow    跟踪与设置是否允许显示
 * @param {boolean}  ctx.showBottomButton 尾部入口开关
 * @param {Element|null} ctx.existingBottom 已有尾部按钮
 * @param {Element|null} ctx.row        已有独立行
 */
export function placeBottomDiffButton({
    messageNode,
    contentBlock,
    swipeBlock,
    index,
    shouldShow,
    showBottomButton,
    existingBottom,
    row,
}) {
    if (!shouldShow || !showBottomButton) {
        if (existingBottom) existingBottom.remove();
        if (row && !row.querySelector('.blai-diff-btn-bottom')) row.remove();
        return;
    }

    const anchors = resolveNativeBottomAnchors(swipeBlock);
    if (anchors) {
        // 原生行可见：按钮回到消息根节点，保持原有的绝对定位锚点，
        // 这样不会被 .mes_block 的 overflow 裁掉，也能和原生箭头同一行。
        if (existingBottom && existingBottom.parentElement !== messageNode) messageNode.appendChild(existingBottom);
        if (!existingBottom) {
            existingBottom = createBottomDiffButton(index);
            messageNode.appendChild(existingBottom);
        }
        if (row) row.remove();
        existingBottom.setAttribute('data-index', String(index));
        syncBottomDiffButtonOffset(existingBottom, anchors);
        return;
    }

    // 原生行隐藏：在正文末尾生成插件专属行，图标静态右对齐，不再浮在 HTML 上。
    let standaloneRow = row;
    if (!standaloneRow) {
        standaloneRow = document.createElement('div');
        standaloneRow.className = 'blai-diff-bottom-row blai-diff-bottom-row--standalone';
        contentBlock.appendChild(standaloneRow);
    }
    const button = existingBottom || createBottomDiffButton(index);
    if (button.parentElement !== standaloneRow) standaloneRow.appendChild(button);
    button.setAttribute('data-index', String(index));
    button.style.removeProperty('--blai-diff-swipe-offset');
    button.style.removeProperty('--blai-diff-bottom-offset');
}

/**
 * 观察器要不要放行这批字段变化。流式生成期间只重定入口位置，新增节点的
 * 常规投影仍等生成结束，避免和流式正文抢 DOM。
 */
export function shouldDeferNodeProjection() {
    return streamingRuntimeState.isStreamingGeneration === true;
}

/** 这个 class 变化是否会影响尾部入口的同排 / 独立行判定。 */
export function isPlacementClassMutation(mutation) {
    return mutation?.type === 'attributes'
        && mutation.target?.nodeType === 1
        && mutation.target.matches?.(PLACEMENT_CLASS_SELECTORS) === true;
}

/** 取该变化对应的消息节点：目标自身是 .mes 用自身，否则向上找最近的 .mes。 */
export function placementMessageNode(mutation) {
    const target = mutation?.target;
    if (!target || target.nodeType !== 1) return null;
    return target.matches?.('.mes') ? target : target.closest?.('.mes');
}

/** 生成结束/停止后下一帧统一重投，兜底失败/停止态残留的旧绝对坐标。 */
export function scheduleReinjectAfterGeneration(injectDiffButtons) {
    const reinject = () => injectDiffButtons();
    if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(reinject);
    else globalThis.setTimeout?.(reinject, 0);
}
