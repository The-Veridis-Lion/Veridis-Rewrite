/**
 * 深度清理预览的排版偏好回显：四项与净化对比同款档位、同款文案，
 * 但读写独立的 deepCleanPreview* 键，互不影响。
 * CSS 变量只挂在 workspace 容器上：排版切换只重排正文，不重建 DOM。
 */
import { defaultSettings, extensionName, diffFontSizeLabels, diffParagraphGapOptions, normalizeDiffFontSize, normalizeDiffLineHeight, normalizeDiffParagraphGap } from '../settings/defaults.js';
import { DIFF_GAP_LABELS, DIFF_VIEW_ICONS, DIFF_VIEW_LABELS, nextDiffViewLabel, normalizeDiffViewMode } from '../diff/typography.js';
import { getAppContext } from '../host/appContext.js';

/** 从设置读回四项归一化值；缺键时按深度清理自己的默认值补齐并写回内存。 */
export function readDeepCleanPreviewPreferences() {
    const settings = getAppContext().extension_settings?.[extensionName];
    if (!settings) return { ...defaultSettings };
    const viewMode = normalizeDiffViewMode(settings.deepCleanPreviewViewMode);
    const fontSize = normalizeDiffFontSize(settings.deepCleanPreviewFontSize);
    const lineHeight = settings.deepCleanPreviewLineHeight === undefined
        ? defaultSettings.deepCleanPreviewLineHeight
        : normalizeDiffLineHeight(settings.deepCleanPreviewLineHeight);
    const paragraphGap = normalizeDiffParagraphGap(settings.deepCleanPreviewParagraphGap);
    settings.deepCleanPreviewViewMode = viewMode;
    settings.deepCleanPreviewFontSize = fontSize;
    settings.deepCleanPreviewLineHeight = lineHeight;
    settings.deepCleanPreviewParagraphGap = paragraphGap;
    return { viewMode, fontSize, lineHeight, paragraphGap };
}

/** 把偏好写到 workspace 的 CSS 变量与菜单文案；菜单 portal 到 body 后用全局 data 属性定位。 */
export function syncDeepCleanPreviewTypography() {
    const prefs = readDeepCleanPreviewPreferences();
    const workspace = document.getElementById('blai-deep-clean-workspace');
    if (workspace) {
        workspace.dataset.deepCleanPreviewFontSize = prefs.fontSize;
        workspace.style.setProperty('--blai-deep-clean-preview-line-height', String(prefs.lineHeight));
        workspace.style.setProperty('--blai-deep-clean-preview-paragraph-gap', `${prefs.paragraphGap}px`);
    }
    // 重渲染预览会换掉顶栏里的 ⋮，旧菜单已 portal 到 body 并隐藏。
    // 全部回显，避免新菜单还停在默认文案。
    const setText = (key, text) => {
        document.querySelectorAll(`[data-deep-clean-preview-pref-text="${key}"]`).forEach((node) => {
            node.textContent = text;
        });
    };
    setText('viewMode', DIFF_VIEW_LABELS[prefs.viewMode]);
    // 与净化对比同款三档循环：title 写点击后的目标，图标跟随当前档位，文案与图标都取自真源。
    const nextViewTitle = nextDiffViewLabel(prefs.viewMode);
    document.querySelectorAll('[data-deep-clean-preview-pref="deepCleanPreviewViewMode"]').forEach((node) => {
        node.setAttribute('title', nextViewTitle);
    });
    document.querySelectorAll('[data-deep-clean-preview-pref-icon="viewMode"]').forEach((node) => {
        node.setAttribute('class', `blai-ico ${DIFF_VIEW_ICONS[prefs.viewMode]}`);
    });
    setText('fontSize', `字号大小: ${diffFontSizeLabels[prefs.fontSize]}`);
    setText('lineHeight', `行高距离: ${prefs.lineHeight}`);
    setText('paragraphGap', `段落间距: ${DIFF_GAP_LABELS[Math.max(0, diffParagraphGapOptions.indexOf(prefs.paragraphGap))]}`);
    return prefs;
}
