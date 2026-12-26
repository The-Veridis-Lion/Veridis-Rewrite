/**
 * 附加参数弹窗三个多行框的自绘 resize 手柄。
 *
 * 为什么不用原生 resize：空框的多行 placeholder 会撑高 scrollHeight，
 * 拖到最小高度后内容放不下就出垂直滚动条，滚动条抢占右下角，
 * 原生手柄被挤掉且不可再拖。自绘手柄独立定位在框外，盖在滚动条之上，
 * 只改 textarea 高度，不受滚动条影响。交互与匹配测试框手柄保持一致。
 */

const MIN_HEIGHT = 88;
const STEP = 16;
const STEP_LARGE = 40;

let bound = false;

/** 把一个手柄绑定到它 wrap 内的 textarea：pointer 拖拽 + 上下键，按 MIN_HEIGHT 保底。 */
function bindHandle(handle) {
    const wrap = handle.closest('.blai-ai-additional-field-wrap');
    const input = wrap?.querySelector('.blai-ai-additional-textarea');
    if (!input) return;

    let resizing = false;
    let startY = 0;
    let startHeight = 0;

    const setHeight = (height) => {
        input.style.height = `${Math.round(Math.max(MIN_HEIGHT, height))}px`;
    };

    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        resizing = true;
        startY = event.clientY;
        startHeight = input.offsetHeight;
        handle.classList.add('is-resizing');
    });

    // 监听 document：手柄随高度增长会往下移，靠标志位保证整段拖动都收得到。
    document.addEventListener('pointermove', (event) => {
        if (!resizing) return;
        setHeight(startHeight + event.clientY - startY);
    });

    const finishResize = () => {
        if (!resizing) return;
        resizing = false;
        handle.classList.remove('is-resizing');
    };
    document.addEventListener('pointerup', finishResize);
    document.addEventListener('pointercancel', finishResize);

    handle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const step = event.shiftKey ? STEP_LARGE : STEP;
        setHeight(input.offsetHeight + (event.key === 'ArrowDown' ? step : -step));
    });
}

export function bindAdditionalFieldsResize() {
    if (bound) return;
    const handles = document.querySelectorAll('#blai-ai-additional-modal .blai-ai-additional-resize-handle');
    if (!handles.length) return;
    bound = true;
    handles.forEach(bindHandle);
}
