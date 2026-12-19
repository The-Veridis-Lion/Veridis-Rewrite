/**
 * 净化对比的来源筛选：只描述「本轮允许渲染哪些来源」，不碰 DOM。
 *
 * 筛选的作用点在比较结果的生成阶段，而不是给已有 DOM 加隐藏类：
 * 片段/全文两种模式都从同一份可见来源集合渲染，计数、逐条定位与撤回勾选
 * 自然只会看到筛选后的内容，不会出现「筛选了但正文还在」的错位。
 */
import { diffRuntimeState } from './state.js';

/** 三段改写按时间顺序排列，筛选集合始终按此顺序归一化。 */
export const DIFF_SOURCE_SECTIONS = ['program', 'ai', 'manual'];

/**
 * 本轮渲染的可见来源。
 * @returns {string[]|null} null 表示未筛选（全部来源）；数组表示只渲染这些来源。
 */
export function getVisibleDiffSections() {
    const { diffFilterEnabled, diffSelectedSources } = diffRuntimeState;
    if (diffFilterEnabled !== true || diffSelectedSources.length === 0) return null;
    return DIFF_SOURCE_SECTIONS.filter(section => diffSelectedSources.includes(section));
}

/** 可见来源是否相同；只在真实变化时重跑比较，展开面板本身不改正文。 */
export function sameVisibleSections(a, b) {
    if (a === null || b === null) return a === b;
    return a.length === b.length && a.every((section, index) => section === b[index]);
}
