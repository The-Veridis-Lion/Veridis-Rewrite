/** 获取当前窗口或宿主窗口的 TavernHelper。 */
import { getGlobalObject } from '../host/context.js';

export function getTavernHelperGlobalApi() {
    const root = getGlobalObject();
    if (root?.TavernHelper && typeof root.TavernHelper === 'object') return root.TavernHelper;
    try {
        const parentApi = root?.parent?.TavernHelper;
        if (parentApi && typeof parentApi === 'object') return parentApi;
    } catch {
        // 在 SillyTavern 宿主之外，跨窗口访问可能失败。
    }
    return null;
}
