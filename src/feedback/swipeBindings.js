// 手机端日志页左右滑动的 DOM 绑定：passive 监听不改变原生滚动，touchmove 只写合成层
// transform（不读布局、不触发重排），方向锁与松手判定在 swipeGesture.js 中纯函数实现。
// 日志正文 <pre> 允许横滑切页；仅当触摸起点落在仍可原生横向滚动的容器时才让位。
import {
    FEEDBACK_SWIPE_EXCLUDE,
    FEEDBACK_SWIPE_VIEWS,
    computeSwipeOffset,
    resolveSwipeAxis,
    shouldCommitSwipe,
} from './swipeGesture.js';

const PASSIVE_TOUCH = { passive: true };
let feedbackSwipe = null;

/** 找起点所在的可横向滚动祖先：诊断表格 / JSON 仍有原生横滚余量时优先原生滚动。 */
function findHorizontalScrollAnchor(target, workspace) {
    let node = target instanceof Element ? target.parentElement : null;
    while (node && node !== workspace) {
        const style = window.getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 2) {
            return {
                canLeft: node.scrollLeft > 1,
                canRight: node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
            };
        }
        node = node.parentElement;
    }
    return null;
}

/** 一次性过渡：只动 transform / opacity，合成层完成即释放，不常驻样式。 */
function animateFeedbackBody(body, from, fade = false) {
    if (!body || typeof body.animate !== 'function' || !from) return;
    body.animate(
        [
            { opacity: fade ? 0.55 : 1, transform: `translateX(${from}px)` },
            { opacity: 1, transform: 'translateX(0)' },
        ],
        { duration: 170, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
}

function resetFeedbackSwipeBody(state) {
    if (!state?.body) return;
    state.body.style.transform = '';
    state.body.style.willChange = '';
}

function onFeedbackSwipeStart(event) {
    if (!window.matchMedia('(max-width: 600px)').matches) { feedbackSwipe = null; return; }
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('#blai-feedback-workspace')) {
        feedbackSwipe = null;
        return;
    }
    if (event.touches.length !== 1 || target.closest(FEEDBACK_SWIPE_EXCLUDE)) {
        feedbackSwipe = null;
        return;
    }
    const workspace = document.getElementById('blai-feedback-workspace');
    const index = FEEDBACK_SWIPE_VIEWS.indexOf(workspace?.dataset.feedbackView || 'runtime-log');
    if (index < 0) { feedbackSwipe = null; return; }
    const touch = event.touches[0];
    feedbackSwipe = {
        x: touch.clientX,
        y: touch.clientY,
        startTime: performance.now(),
        index,
        axis: null,
        body: workspace.querySelector('.blai-feedback-workspace-body'),
        scrollX: findHorizontalScrollAnchor(target, workspace),
        lastOffset: 0,
        shifted: false,
    };
}

function onFeedbackSwipeMove(event) {
    const state = feedbackSwipe;
    if (!state || state.axis === 'vertical' || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;
    const yieldToScrollX = state.scrollX
        && ((dx < 0 && state.scrollX.canRight) || (dx > 0 && state.scrollX.canLeft));
    const axis = resolveSwipeAxis(dx, dy, state.axis, yieldToScrollX);
    if (axis === 'vertical') { feedbackSwipe = null; return; }
    state.axis = axis;
    if (!state.body) return;
    if (!state.shifted) {
        state.shifted = true;
        window.getSelection?.()?.removeAllRanges();
        state.body.style.willChange = 'transform';
    }
    state.lastOffset = computeSwipeOffset(dx, state.index);
    state.body.style.transform = `translateX(${state.lastOffset}px)`;
}

function onFeedbackSwipeEnd(event, onSelectView) {
    const state = feedbackSwipe;
    feedbackSwipe = null;
    if (!state || state.axis !== 'horizontal' || !window.matchMedia('(max-width: 600px)').matches) {
        resetFeedbackSwipeBody(state);
        return;
    }
    if (event.changedTouches.length !== 1) { resetFeedbackSwipeBody(state); return; }
    const touch = event.changedTouches[0];
    const dx = touch.clientX - state.x;
    resetFeedbackSwipeBody(state);
    const commit = shouldCommitSwipe(dx, performance.now() - state.startTime, state.index);
    if (commit) {
        onSelectView(FEEDBACK_SWIPE_VIEWS[state.index + commit]);
        animateFeedbackBody(state.body, dx < 0 ? 14 : -14, true);
    } else {
        animateFeedbackBody(state.body, state.lastOffset, false);
    }
}

function onFeedbackSwipeCancel() {
    resetFeedbackSwipeBody(feedbackSwipe);
    feedbackSwipe = null;
}

/** 先解绑再绑定，避免重复绑定；onSelectView 由 events.js 传入 showWorkspaceView。 */
let boundHandleEnd = null;
export function bindFeedbackSwipe(onSelectView) {
    if (boundHandleEnd) document.removeEventListener('touchend', boundHandleEnd);
    boundHandleEnd = (event) => onFeedbackSwipeEnd(event, onSelectView);
    document.removeEventListener('touchstart', onFeedbackSwipeStart, PASSIVE_TOUCH);
    document.removeEventListener('touchmove', onFeedbackSwipeMove, PASSIVE_TOUCH);
    document.removeEventListener('touchcancel', onFeedbackSwipeCancel);
    document.addEventListener('touchstart', onFeedbackSwipeStart, PASSIVE_TOUCH);
    document.addEventListener('touchmove', onFeedbackSwipeMove, PASSIVE_TOUCH);
    document.addEventListener('touchend', boundHandleEnd);
    document.addEventListener('touchcancel', onFeedbackSwipeCancel);
}
