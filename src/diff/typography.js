/**
 * 净化透视弹窗正文排版：正文字号 / 行距 / 段距的统一回显。
 * 三项设置都走 defaults.js 的规范化器，CSS 变量只在这里落地，
 * 事件层只调用 syncDiffTypographyState()，不再各自读写 DOM。
 */
import {
    extensionName,
    diffParagraphGapOptions,
    diffFontSizeLabels,
    normalizeDiffLineHeight,
    normalizeDiffParagraphGap,
    normalizeDiffFontSize,
} from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';

/* 与 diffParagraphGapOptions 逐项对应；紧凑档已删除。 */
export const DIFF_GAP_LABELS = ['标准', '宽松'];

/** 显示范围档位：净化对比与深度清理预览共用同一套文案，顺序即循环顺序。 */
export const DIFF_VIEW_MODES = ['sentence', 'snippet', 'full'];
export const DIFF_VIEW_LABELS = {
    sentence: '显示范围: 逐句',
    snippet: '显示范围: 片段',
    full: '显示范围: 全文',
};

/** 三档图标：净化对比与深度清理预览共用，避免同一档位在两处显示不同图标。 */
export const DIFF_VIEW_ICONS = {
    sentence: 'blai-ico-list-check',
    snippet: 'blai-ico-list',
    full: 'blai-ico-file-text',
};

/** 归一化到合法档位；非法值回落到片段（默认）。 */
export function normalizeDiffViewMode(value) {
    return DIFF_VIEW_MODES.includes(value) ? value : 'snippet';
}

/** title / aria 写点击后的目标档位，不写当前状态。 */
export function nextDiffViewLabel(current) {
    const mode = normalizeDiffViewMode(current);
    const next = DIFF_VIEW_MODES[(DIFF_VIEW_MODES.indexOf(mode) + 1) % DIFF_VIEW_MODES.length];
    return `切换为${DIFF_VIEW_LABELS[next].split(': ')[1]}`;
}

export function syncDiffTypographyState() {
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const lineHeight = normalizeDiffLineHeight(settings.diffLineHeight);
    const gap = normalizeDiffParagraphGap(settings.diffParagraphGap);
    const fontSize = normalizeDiffFontSize(settings.diffFontSize);
    settings.diffLineHeight = lineHeight;
    settings.diffParagraphGap = gap;
    settings.diffFontSize = fontSize;

    const modal = document.getElementById('blai-diff-modal');
    modal?.style.setProperty('--blai-diff-body-line-height', String(lineHeight));
    modal?.style.setProperty('--blai-diff-body-paragraph-gap', `${gap}px`);
    // 字号按档位交给 CSS 映射到语义刻度，手机端整档 +1px 自动生效。
    if (modal) modal.dataset.diffFontSize = fontSize;

    $('#blai-diff-font-size-text').text(`字号大小: ${diffFontSizeLabels[fontSize]}`);
    $('#blai-diff-line-height-text').text(`行高距离: ${lineHeight}`);
    const gapIndex = Math.max(0, diffParagraphGapOptions.indexOf(gap));
    $('#blai-diff-paragraph-gap-text').text(`段落间距: ${DIFF_GAP_LABELS[gapIndex]}`);
}
