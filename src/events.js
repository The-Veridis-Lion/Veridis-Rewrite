// Owns top-level Veridis shell/general UI event binding, directly composes feature binders, and retains cross-feature shell toggles/actions; Rules, Scope, Presets, Deep Clean, Diagnostics, Diff, AI Settings, Theme, and host lifecycle own their feature business implementations.
import { extensionName } from './settings/defaults.js';
import { getAppContext } from './host/appContext.js';
import { clearPendingShujukuRewrite } from './shujuku/realtime.js';
import { openPurifierWindow, showResponsivePage, updateLegacyPurifierWarning } from './ui/shell.js';
import { closeAllModals, closeModal } from './ui/modal.js';
import { applyPresetByName, hasActivePresetUnsavedChanges, refreshPresetUI } from './presets/application.js';
import { bindPresetEvents, saveCurrentPreset } from './presets/events.js';
import { bindRuleEvents } from './rules/events.js';
import { closeRuleSearchModal } from './rules/search.js';
import { syncPersonaDescriptionProtectionControl } from './ui/personaProtection.js';
import { bindHostLifecycleEvents } from './host/lifecycleEvents.js';
import { bindAiSettingsEvents } from './aiRewrite/settingsEvents.js';
import { bindThemeEvents } from './ui/theme.js';
import { bindScopeEvents } from './scope/events.js';
import { closeScopeTagsModal, renderScopeTagsModal } from './scope/view.js';
import { bindDiffEvents } from './diff/events.js';
import { bindDeepCleanEvents } from './deepClean/events.js';
import { updateComposerButtonSetting } from './aiRewrite/composerButton.js';
import { requestLegacyComposerButtonCleanup } from './integrations/legacyMaintenance.js';
import { bindDiagnosticsEvents } from './diagnostics/events.js';
import { bindToolsHelp, refreshToolsAvailability } from './ui/tools.js';
import { bindTourEvents, offerMainTourFirstUse } from './ui/tour.js';

// Top-level bindings are Veridis-owned selectors and are off(selector)-ed before each
// on(selector), so bindEvents stays idempotent. A wholesale namespace rewrite is deferred:
// it would touch 170+ bindings without a confirmed collision with another extension.
export function bindEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const openPurifier = () => {
        refreshPresetUI();
        updateLegacyPurifierWarning();
        showResponsivePage('overview');
        renderScopeTagsModal();
        openPurifierWindow(closePurifier);
        offerMainTourFirstUse();
    };
    bindDiagnosticsEvents();
    bindTourEvents();
    bindToolsHelp();

    $(document).off('click', '#blai-wand-btn, #blai-wand-btn-panel').on('click', '#blai-wand-btn, #blai-wand-btn-panel', openPurifier);

    $(document).off('click', '#blai-purifier-popup [data-page-target]').on('click', '#blai-purifier-popup [data-page-target]', function(e) {
        e.preventDefault();
        const pageId = String($(this).attr('data-page-target') || 'overview');
        showResponsivePage(pageId);
        if (pageId === 'clean') renderScopeTagsModal();
        if (pageId === 'tools') refreshToolsAvailability();
    });

    $(document).off('click', '#blai-tools-shujuku-refresh').on('click', '#blai-tools-shujuku-refresh', refreshToolsAvailability);

    $(document).off('click', '#blai-close-legacy-plugin').on('click', '#blai-close-legacy-plugin', function(e) {
        e.preventDefault();
        updateLegacyPurifierWarning();
        const legacyEntry = document.getElementById('bl-extension-settings-entry') || document.getElementById('bl-wand-btn');
        if (legacyEntry) {
            closeModal('#blai-purifier-popup');
            legacyEntry.scrollIntoView({ behavior: 'smooth', block: 'center' });
            legacyEntry.classList.remove('blai-legacy-target-flash');
            void legacyEntry.offsetWidth;
            legacyEntry.classList.add('blai-legacy-target-flash');
            window.setTimeout(() => legacyEntry.classList.remove('blai-legacy-target-flash'), 1800);
        }
    });

    function closePurifier() {
        if (hasActivePresetUnsavedChanges()) {
            if (confirm(`规则集 "${extension_settings[extensionName].activePreset}" 有未保存的规则或提示词改动，是否保存？\n点击【确定】保存，点击【取消】直接关闭放弃改动。`)) {
                saveCurrentPreset();
            } else {
                // 放弃保存时回滚到已保存状态，避免脏数据残留。
                applyPresetByName(extension_settings[extensionName].activePreset, { skipRender: true });
            }
        }
        closeAllModals();
        closeRuleSearchModal({ reset: true });
        closeScopeTagsModal({ reset: true });
    }
    $(document).off('click', '#blai-close-btn').on('click', '#blai-close-btn', closePurifier);
    const settings = extension_settings[extensionName];
    const syncSkipUserToggle = () => {
        const enabled = settings.skipUserMessages === true;
        $('#blai-clean-user-hint').text(enabled ? '保留输入框草稿，深度清理跳过用户消息'
            : '输入框可应用程序替换，深度清理可处理用户消息');
        $('#blai-skip-user-toggle')
            .attr('aria-pressed', String(enabled))
            .attr('title', enabled ? '取消保护用户输入与发言' : '保护用户输入与发言')
            .find('.blai-switch-state')
            .text(enabled ? '开启' : '关闭');
    };
    syncSkipUserToggle();

    const syncComposerButtonToggle = () => {
        const enabled = settings.showComposerAiRewriteButton === true;
        $('#blai-composer-button-toggle')
            .attr('aria-pressed', String(enabled))
            .attr('title', enabled ? '隐藏 AI 改写按钮' : '显示 AI 改写按钮')
            .find('.blai-tools-switch-state')
            .text(enabled ? '开启' : '关闭');
    };
    syncComposerButtonToggle();

    const syncShujukuAutoRewriteToggle = () => {
        const enabled = settings.shujukuAutoProgramRewriteEnabled === true;
        $('#blai-shujuku-auto-rewrite-toggle')
            .attr('aria-pressed', String(enabled))
            .attr('title', enabled ? '关闭 Shujuku 自动净化' : '开启 Shujuku 自动净化')
            .attr('aria-label', enabled ? '关闭 Shujuku 自动净化' : '开启 Shujuku 自动净化')
            .find('.blai-tools-switch-state')
            .text(enabled ? '开启' : '关闭');
    };
    syncShujukuAutoRewriteToggle();
    refreshToolsAvailability();

    $(document).off('click', '#blai-shujuku-auto-rewrite-toggle').on('click', '#blai-shujuku-auto-rewrite-toggle', function(e) {
        e.preventDefault();
        settings.shujukuAutoProgramRewriteEnabled = settings.shujukuAutoProgramRewriteEnabled !== true;
        if (!settings.shujukuAutoProgramRewriteEnabled) clearPendingShujukuRewrite();
        saveSettingsDebounced();
        syncShujukuAutoRewriteToggle();
        refreshToolsAvailability();
    });

    $(document).off('click', '#blai-composer-button-toggle').on('click', '#blai-composer-button-toggle', function(e) {
        e.preventDefault();
        updateComposerButtonSetting(settings.showComposerAiRewriteButton !== true);
        syncComposerButtonToggle();
        refreshToolsAvailability();
    });

    $(document).off('click', '#blai-legacy-composer-cleanup').on('click', '#blai-legacy-composer-cleanup', async function(e) {
        e.preventDefault();
        const $button = $(this).prop('disabled', true);
        try { await requestLegacyComposerButtonCleanup(); }
        finally { $button.prop('disabled', false); }
    });

    $(document).off('click', '#blai-skip-user-toggle').on('click', '#blai-skip-user-toggle', function(e) {
        e.preventDefault();
        settings.skipUserMessages = settings.skipUserMessages !== true;
        saveSettingsDebounced();
        syncSkipUserToggle();
    });

    $(document).off('click', '.blai-persona-description-protect-toggle').on('click', '.blai-persona-description-protect-toggle', function(e) {
        e.preventDefault();
        settings.protectPersonaDescription = settings.protectPersonaDescription !== true;
        saveSettingsDebounced();
        syncPersonaDescriptionProtectionControl();
    });

    bindRuleEvents();
    bindScopeEvents();
    bindDeepCleanEvents();
    bindDiffEvents();
    bindThemeEvents();
    bindAiSettingsEvents();
    bindPresetEvents();
    bindHostLifecycleEvents();
}
