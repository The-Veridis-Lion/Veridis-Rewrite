/** 净化对比的运行时渲染缓存：只存 worker 产出的 HTML 片段，不写消息数据。 */
const MAX_ENTRIES_PER_MESSAGE = 24;
const cacheByMessage = new WeakMap();

function variantKey(branchKey, mode, visibleSections) {
    const sources = Array.isArray(visibleSections) ? visibleSections.join(',') : '*';
    return `${branchKey || 'message'}|${mode}|${sources}`;
}

function inputSignature(pairs) {
    return JSON.stringify(pairs);
}

export function getCachedDiffRender(msg, { branchKey, mode, visibleSections, pairs }) {
    if (!msg || !Array.isArray(pairs)) return null;
    const variants = cacheByMessage.get(msg);
    if (!variants) return null;
    const entry = variants.get(variantKey(branchKey, mode, visibleSections));
    if (!entry || entry.signature !== inputSignature(pairs)) return null;
    return entry.rendered;
}

export function setCachedDiffRender(msg, { branchKey, mode, visibleSections, pairs }, rendered) {
    if (!msg || !Array.isArray(pairs) || !Array.isArray(rendered)) return;
    let variants = cacheByMessage.get(msg);
    if (!variants) {
        variants = new Map();
        cacheByMessage.set(msg, variants);
    }
    const key = variantKey(branchKey, mode, visibleSections);
    // 同一变体只保留最新一次；输入变化不堆叠旧版本。
    variants.delete(key);
    variants.set(key, { signature: inputSignature(pairs), rendered });
    while (variants.size > MAX_ENTRIES_PER_MESSAGE) {
        const oldest = variants.keys().next().value;
        if (oldest === undefined) break;
        variants.delete(oldest);
    }
}

/** 删除阶段记录或 swipe 时同步释放派生的渲染缓存。 */
export function clearDiffRenderCache(msg) {
    if (!msg) return;
    cacheByMessage.delete(msg);
}
