/**
 * Owns Veridis shell creation, shell-level responsive page projection, and legacy-plugin
 * shell warning state; feature-specific business state belongs to feature modules.
 */
import { markPresetsUiDirty } from '../presets/state.js';
import { markRulesUiDirty } from '../rules/state.js';
import { logger } from '../log.js';
import { openModal, resetModalState } from './modal.js';
import { dismissInlineHelp } from './inlineHelp.js';
import { motionMs } from './motion.js';

export function openPurifierWindow(onRequestClose) {
    const $popup = $('#blai-purifier-popup').stop(true, true);
    openModal('#blai-purifier-popup', {
        display: 'grid',
        closeOnBackdrop: false,
        focusSelector: '#blai-close-btn',
        onRequestClose,
        hide: () => $popup.stop(true, true).fadeOut(motionMs(200)),
    });
    $popup.hide().fadeIn(motionMs(200));
}

export function isLegacyPurifierDetected() {
    const hasLegacyDom = Boolean(
        document.getElementById('bl-purifier-popup')
        || document.getElementById('bl-wand-btn')
        || document.getElementById('bl-extension-settings-entry')
        || document.getElementById('bl-wand-btn-panel')
    );
    const hasLegacyScript = Array.from(document.scripts || [])
        .some((script) => /\/Veridis-Keyword-filtering-main\//i.test(String(script.src || '')));
    return hasLegacyDom || hasLegacyScript;
}

export function updateLegacyPurifierWarning() {
    const $warning = $('#blai-legacy-purifier-warning');
    if (!$warning.length) return false;
    const detected = isLegacyPurifierDetected();
    $warning.prop('hidden', !detected);
    return detected;
}

export const pageTitles = { overview: '规则配置', ai: 'AI 配置', clean: '改写配置', bind: '绑定', tools: '设置' };

export function showResponsivePage(pageId = 'overview') {
    const normalizedPage = Object.hasOwn(pageTitles, pageId) ? pageId : 'overview';
    const $popup = $('#blai-purifier-popup');
    if (!$popup.length) return;

    dismissInlineHelp($popup[0]);
    $popup.find('.page-panel').each(function() {
        $(this).toggleClass('active', String($(this).attr('data-page') || '') === normalizedPage);
    });
    $popup.find('.rail-btn, .nav-item').each(function() {
        $(this).toggleClass('active', String($(this).attr('data-page-target') || '') === normalizedPage);
    });
    $popup.find('[data-title], #blai-responsive-title').text(pageTitles[normalizedPage]);
}

export async function setupUI(renderTemplate, templateDirectory) {
    if (typeof renderTemplate !== 'function') {
        throw new TypeError('setupUI requires a SillyTavern template renderer');
    }
    if (typeof templateDirectory !== 'string' || !templateDirectory) {
        throw new TypeError('setupUI requires the current extension template directory');
    }
    logger.debug('[setupUI] 开始初始化 UI');
    resetModalState();
    $('#blai-purifier-popup, #blai-rule-edit-modal, #blai-risk-confirm-modal, #blai-risk-info-modal, #blai-deep-clean-workspace, #blai-diagnostics-workspace, #blai-diff-related-modal, #blai-rule-transfer-modal, #blai-preset-import-choice-modal, #blai-rule-search-modal, #blai-scope-tag-editor-modal, #blai-diff-modal, #blai-subrule-edit-modal, #blai-ai-prompt-modal, .blai-toast').remove();

    const ensureExtensionPanelEntry = () => {
        if ($('#blai-extension-settings-entry').length || !$('#extensions_settings').length) return;
        $('#extensions_settings').append(`
            <div id="blai-extension-settings-entry" class="inline-drawer blai-extension-settings-entry">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>AI八股智能替换</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down interactable"></div>
                </div>
                <div class="inline-drawer-content">
                    <button id="blai-wand-btn-panel" type="button" class="menu_button blai-extension-open-btn">
                        <i class="fa-solid fa-language fa-fw"></i>
                        <span>打开 AI 八股替换</span>
                    </button>
                </div>
            </div>
        `);
    };

    if (!$('#blai-wand-btn').length) {
        $('#data_bank_wand_container').append(`
            <div id="blai-wand-btn" title="词汇映射管理">
                <i class="fa-solid fa-language fa-fw"></i><span>词汇映射</span>
            </div>`);
    }
    ensureExtensionPanelEntry();
    window.setTimeout(ensureExtensionPanelEntry, 500);

    const templateHtml = await renderTemplate(
        templateDirectory,
        'purifier',
        { logoUrl: new URL('../../images/veridis-logo-128.png', import.meta.url).href },
        false,
        false,
    );
    $('body').append(templateHtml);
    updateLegacyPurifierWarning();
    window.setTimeout(updateLegacyPurifierWarning, 800);
    markRulesUiDirty(true);
    markPresetsUiDirty(true);
}
