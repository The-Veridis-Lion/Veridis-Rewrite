// 同一时刻只允许一层压暗/模糊：最先打开的弹窗保留遮罩，后续弹窗只抬层级、不再叠第二层。
// 用观察器统一收口，避免在每个打开/关闭入口重复打补丁（有的弹窗走 class，有的走 display）。

const OVERLAY_SELECTOR = [
    '.blai-modal-shell',
    '#blai-rule-transfer-modal',
    '#blai-diff-modal',
].join(',');

// 这些层永远不自己铺遮罩：次级弹窗、统一对话框、导览、深度清理工作区卡片（它有独立 backdrop）。
const ALWAYS_TRANSPARENT_SELECTOR = [
    '#blai-tour-layer',
    '.blai-modal-shell-raised',
    '.blai-no-scrim',
    '.blai-plugin-dialog',
    '#blai-risk-confirm-modal',
    '#blai-risk-info-modal',
    '#blai-deep-clean-workspace',
    '#blai-deep-clean-reverted-modal',
].join(',');

const SUPPRESSED_CLASS = 'blai-scrim-suppressed';
const overlayState = new WeakMap();
let openSequence = 0;
let scheduled = false;

function isShown(element) {
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
}

export function syncModalScrims() {
    const overlays = [...document.querySelectorAll(OVERLAY_SELECTOR)];
    const shown = [];
    overlays.forEach((element) => {
        let state = overlayState.get(element);
        if (!state) {
            state = { shown: false, order: 0 };
            overlayState.set(element, state);
        }
        const visible = isShown(element);
        if (visible && !state.shown) state.order = ++openSequence;
        state.shown = visible;
        if (visible) shown.push(element);
    });

    const candidates = shown.filter((element) => !element.matches(ALWAYS_TRANSPARENT_SELECTOR));
    const primary = candidates.reduce((earliest, element) => (
        !earliest || overlayState.get(element).order < overlayState.get(earliest).order ? element : earliest
    ), null);

    shown.forEach((element) => {
        const suppress = !!primary && element !== primary && !element.matches(ALWAYS_TRANSPARENT_SELECTOR);
        if (element.classList.contains(SUPPRESSED_CLASS) !== suppress) {
            element.classList.toggle(SUPPRESSED_CLASS, suppress);
        }
    });
}

function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    // 微任务在浏览器绘制前执行：用户看不到「先叠两层再撤掉」的闪烁。
    queueMicrotask(() => {
        scheduled = false;
        syncModalScrims();
    });
}

export function initModalScrimSync() {
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === 'attributes') {
                if (record.target.matches?.(OVERLAY_SELECTOR)) {
                    scheduleSync();
                    break;
                }
                continue;
            }
            const nodes = [...(record.addedNodes || []), ...(record.removedNodes || [])];
            const touched = nodes.some((node) => node.nodeType === Node.ELEMENT_NODE
                && (node.matches?.(OVERLAY_SELECTOR) || node.querySelector?.(OVERLAY_SELECTOR)));
            if (touched) {
                scheduleSync();
                break;
            }
        }
    });
    observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
    });
    syncModalScrims();
}
