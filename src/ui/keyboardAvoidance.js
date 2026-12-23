/**
 * 手机软键盘避让：只让规则编辑弹窗的正文区重新可滚动，并把聚焦的输入框
 * 滚到可视视口内；弹窗总高与贴底操作栏保持原样，绝不抬到键盘上方。
 *
 * 背景：宿主 viewport 用 interactive-widget=resizes-content，键盘弹出会压缩
 * 布局视口；viewportLock.js 把 --blai-viewport-h 锁成键盘弹出前测得的固定值，
 * 弹窗高度因此不变。副作用是正文滚动容器 clientHeight 不变、内容又没超出，
 * scrollHeight===clientHeight，于是键盘弹窗后整个弹窗滑不动，下方输入框被盖住。
 *
 * 这里不碰弹窗高度/底栏，只在正文滚动容器底部补出一段空白，让 scrollTop
 * 有足够行程把任意输入框（哪怕原本贴着正文底）滚到键盘上沿以上。
 * 判定同时看 visualViewport 的高度差与 navigator.virtualKeyboard 的高度：
 * 前者覆盖 Android resizes-content 与 iOS，后者覆盖只缩 visual viewport 的
 * 浏览器与 CDP 的虚拟键盘几何模拟；小于 120px 的变化按地址栏收起忽略。
 */
const BODY_SELECTOR = '.blai-subrule-modal-body, .blai-edit-modal-body';
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]';
const MIN_KEYBOARD_INSET = 120;
const GAP_PX = 12;

const padState = new WeakMap();
let baselineVisualHeight = 0;
let currentInset = 0;
let seenVirtualKeyboardHeight = false;
let activeBody = null;
let activeEditable = null;
let frame = 0;
let initialized = false;

function visualHeight() {
    return Math.round(window.visualViewport?.height || window.innerHeight || 0);
}

function visualTop() {
    return Math.round(window.visualViewport?.offsetTop || 0);
}

function readInset() {
    const visual = visualHeight();
    const fromVisual = baselineVisualHeight > 0 ? Math.max(0, baselineVisualHeight - visual) : 0;
    const fromApi = Math.round(navigator.virtualKeyboard?.boundingRect?.height || 0);
    if (fromApi > 0) seenVirtualKeyboardHeight = true;
    // 暴露过键盘几何的浏览器，以 API 归零为准：真实收起键盘时视口会回到基线；
    // CDP 模拟结束、视口高度与基线不同时，也不能把「视口变小」继续当成键盘。
    if (seenVirtualKeyboardHeight && fromApi === 0) {
        baselineVisualHeight = visual;
        return 0;
    }
    const inset = Math.max(fromVisual, fromApi);
    if (inset < MIN_KEYBOARD_INSET) {
        // 键盘已收起：把当前可视高度作为下一次判定的基线，避免地址栏收起误判。
        baselineVisualHeight = visual;
        return 0;
    }
    return inset;
}

function ensurePad(body, minimum = 0) {
    const state = padState.get(body) || { pad: 0 };
    const baseScrollHeight = Math.max(0, body.scrollHeight - state.pad);
    // 内容原本比容器矮多少，补的 padding 就要额外加多少，否则 flex 容器会把
    // padding 从内容区里吃掉，scrollHeight 涨不上去、界面依旧滑不动。
    const slack = Math.max(0, body.clientHeight - baseScrollHeight);
    const pad = Math.max(minimum, currentInset + slack, state.pad);
    setPad(body, pad);
    return pad;
}

function setPad(body, pad) {
    const state = padState.get(body) || { pad: 0 };
    if (state.pad === pad) return;
    body.style.setProperty('--blai-keyboard-scroll-pad', `${pad}px`);
    state.pad = pad;
    padState.set(body, state);
}

function clearPad(body) {
    body.style.removeProperty('--blai-keyboard-scroll-pad');
    padState.delete(body);
}

function revealActive() {
    frame = 0;
    if (!currentInset || !activeBody || !activeEditable || !activeEditable.isConnected) return;
    if (!activeBody.contains(activeEditable)) return;

    const body = activeBody;
    const top = visualTop();
    const bottom = top + visualHeight();
    const rect = activeEditable.getBoundingClientRect();
    const below = rect.bottom - (bottom - GAP_PX);
    const above = (top + GAP_PX) - rect.top;

    if (below > 0) {
        // ensurePad 已把内容原本比容器矮的高度算进行程，这里只按本次遮挡量兜底。
        ensurePad(body, Math.ceil(below + GAP_PX));
        body.scrollTop += below;
    } else if (above > 0) {
        body.scrollTop = Math.max(0, body.scrollTop - above);
    }
}

function scheduleReveal() {
    if (frame) return;
    frame = window.requestAnimationFrame(revealActive);
}

function syncKeyboard() {
    const inset = readInset();
    if (inset === currentInset) {
        if (inset) scheduleReveal();
        return;
    }
    currentInset = inset;

    if (!inset) {
        document.documentElement.style.removeProperty('--blai-keyboard-inset');
        document.querySelectorAll(BODY_SELECTOR).forEach((body) => {
            body.classList.remove('blai-keyboard-open');
            clearPad(body);
        });
        return;
    }

    document.documentElement.style.setProperty('--blai-keyboard-inset', `${inset}px`);
    if (activeBody) {
        activeBody.classList.add('blai-keyboard-open');
        // 不看焦点落在哪：键盘一弹出就让正文整体具备滚动行程，用户滑得动再谈避让。
        ensurePad(activeBody);
    }
    scheduleReveal();
}

function onFocusIn(event) {
    const editable = event.target.closest?.(EDITABLE_SELECTOR);
    if (!editable) return;
    const body = editable.closest(BODY_SELECTOR);
    if (!body) {
        activeBody = null;
        activeEditable = null;
        return;
    }
    activeBody = body;
    activeEditable = editable;
    if (currentInset) {
        body.classList.add('blai-keyboard-open');
        ensurePad(body);
    }
    // 键盘往往在 focusin 之后才弹起：先算一次，后续 visualViewport 事件再校正。
    syncKeyboard();
    scheduleReveal();
}

function onFocusOut(event) {
    if (activeEditable && event.target === activeEditable) {
        activeEditable = null;
    }
}

export function initKeyboardAvoidance() {
    if (initialized || typeof window.visualViewport === 'undefined' && typeof navigator.virtualKeyboard === 'undefined') return;
    initialized = true;
    baselineVisualHeight = visualHeight();
    currentInset = readInset();

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    window.visualViewport?.addEventListener('resize', syncKeyboard);
    window.visualViewport?.addEventListener('scroll', syncKeyboard);
    navigator.virtualKeyboard?.addEventListener?.('geometrychange', syncKeyboard);
}
