/**
 * 手机端视口高度锁定。
 *
 * 宿主 viewport meta 用了 interactive-widget=resizes-content：软键盘弹出会压缩
 * layout viewport，CSS 的 vh/svh/lvh/dvh 全部跟随变小（实测 615px→500px）。
 * 全屏弹窗用 --blai-viewport-h 定高，一缩就把 flex 贴底的底栏顶到键盘上沿。
 *
 * 这里在手机断点下把该变量锁成「宽度变化时测得」的固定像素高度：
 * 只有宽度变化（旋转屏幕 / 桌面拖拽窗口）才重测；纯高度变化（软键盘）一律忽略。
 * 于是键盘弹出时弹窗高度不变、底栏留在原视口底部被键盘自然遮住，
 * 输入框由浏览器原生避让保持可见——不再有「底栏浮到键盘上方」的怪异观感。
 * 桌面端不介入，保持 CSS 的 100svh 响应式。
 */
const MOBILE_QUERY = '(max-width: 600px)';
const HEIGHT_VAR = '--blai-viewport-h';

let locked = false;
let lastWidth = 0;

function measureAndLock() {
    const height = Math.round(window.visualViewport?.height || window.innerHeight || 0);
    if (height > 0) document.documentElement.style.setProperty(HEIGHT_VAR, `${height}px`);
}

function unlock() {
    if (!locked) return;
    document.documentElement.style.removeProperty(HEIGHT_VAR);
    locked = false;
}

function sync() {
    const width = window.innerWidth;
    if (!window.matchMedia(MOBILE_QUERY).matches) {
        unlock();
        lastWidth = width;
        return;
    }
    // 宽度变化才重测；高度单独变化视为软键盘，保持锁定值不动。
    if (!locked || width !== lastWidth) {
        locked = true;
        lastWidth = width;
        measureAndLock();
    }
}

export function initViewportHeightLock() {
    if (typeof window.matchMedia !== 'function') return;
    sync();
    window.addEventListener('resize', sync);
}
