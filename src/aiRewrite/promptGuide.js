/**
 * 全局提示词的只读格式说明弹窗。
 * 「宏」快速填入入口已移除：宏名只在说明弹窗里展示，避免与问号说明入口重复。
 */
import { focusOnFinePointer } from '../ui/popover.js';

const RECOMMENDED_TEMPLATE = `只改写 <rewrite_target> 内的文本。按 rules 引用执行对应规则；保持原意、人物关系、人设、叙事视角、文风与已有标点，不改写标签外文本。

{{rewriteRulesJson}}

{{annotatedSource}}

输出一个 JSON 对象：键为全部 rewrite_target 的 id，值为直接替换对应目标的完整结果；删除目标时返回空字符串。不要输出解释、分析、代码块或 Markdown。`;

export function bindAiPromptGuide() {
    const $guide = $('#blai-ai-prompt-guide-modal');
    let guideOpener = null;

    const openGuide = (opener) => {
        if (!$guide.length) return;
        guideOpener = opener || null;
        $guide.addClass('blai-is-open').attr('aria-hidden', 'false');
        window.setTimeout(() => focusOnFinePointer($('#blai-ai-prompt-guide-close')), 0);
    };

    const closeGuide = () => {
        if (!$guide.hasClass('blai-is-open')) return;
        $guide.removeClass('blai-is-open').attr('aria-hidden', 'true');
        if (guideOpener && document.contains(guideOpener)) guideOpener.focus({ preventScroll: true });
        guideOpener = null;
    };

    const codePreview = document.getElementById('blai-ai-guide-template-code');
    if (codePreview) codePreview.textContent = RECOMMENDED_TEMPLATE;

    $(document)
        .off('click.blaiAiPromptGuide', '#blai-ai-prompt-guide, #blai-ai-prompt-modal-guide')
        .on('click.blaiAiPromptGuide', '#blai-ai-prompt-guide, #blai-ai-prompt-modal-guide', function (event) {
            event.preventDefault();
            event.stopPropagation();
            openGuide(this);
        });

    $(document)
        .off('click.blaiAiGuideClose', '#blai-ai-prompt-guide-close, #blai-ai-prompt-guide-done')
        .on('click.blaiAiGuideClose', '#blai-ai-prompt-guide-close, #blai-ai-prompt-guide-done', function (event) {
            event.preventDefault();
            closeGuide();
        });

    $(document)
        .off('click.blaiAiGuideBackdrop', '#blai-ai-prompt-guide-modal')
        .on('click.blaiAiGuideBackdrop', '#blai-ai-prompt-guide-modal', function (event) {
            if (event.target === this) closeGuide();
        });

    $(document)
        .off('keydown.blaiAiPromptGuide')
        .on('keydown.blaiAiPromptGuide', function (event) {
            if (event.key !== 'Escape' || !$guide.hasClass('blai-is-open')) return;
            event.preventDefault();
            event.stopPropagation();
            closeGuide();
        });
}
