/**
 * 负责 AI 提供方/设置以及 AI 通信监控的 UI 绑定。
 */
import { AI_SAMPLING_KEYS, defaultAiRewriteSettings, normalizeAiNumericSetting, normalizeAiSamplingSettings } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { showConfirmModal, showPromptModal, showToast } from '../../ui/notifications.js';
import { openMenuPopover, closeMenuPopover } from '../../ui/popover.js';
import { injectDiffButtons } from '../../diff/view.js';

function bindAiApiPresetActionsMenu() {
    const toggle = document.getElementById('blai-ai-preset-actions-toggle');
    const menu = document.getElementById('blai-ai-preset-actions-menu');
    if (!toggle || !menu) return;

    const syncDisabledItems = () => {
        menu.querySelectorAll('.blai-preset-menu-item[data-blai-ai-preset-action]').forEach((item) => {
            const target = document.querySelector(String(item.getAttribute('data-blai-ai-preset-action') || ''));
            const disabled = !target || target.disabled === true;
            item.classList.toggle('is-disabled', disabled);
            if (disabled) item.setAttribute('aria-disabled', 'true');
            else item.removeAttribute('aria-disabled');
        });
    };

    $(document).off('click', '#blai-ai-preset-actions-toggle').on('click', '#blai-ai-preset-actions-toggle', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!menu.hasAttribute('hidden')) {
            closeMenuPopover(menu);
            menu.setAttribute('hidden', '');
            toggle.setAttribute('aria-expanded', 'false');
            return;
        }
        syncDisabledItems();
        // hidden 交由 openMenuPopover 在 portal 之后解除，防止菜单在顶栏网格里占位。
        toggle.setAttribute('aria-expanded', 'true');
        openMenuPopover(toggle, menu);
    });

    $(document).off('click', '.blai-ai-preset-actions-menu .blai-preset-menu-item').on('click', '.blai-ai-preset-actions-menu .blai-preset-menu-item', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const item = event.currentTarget;
        if (item.getAttribute('aria-disabled') === 'true') return;
        const target = document.querySelector(String(item.getAttribute('data-blai-ai-preset-action') || ''));
        closeMenuPopover(menu);
        menu.setAttribute('hidden', '');
        toggle.setAttribute('aria-expanded', 'false');
        if (target && !target.disabled) target.click();
    });
}

function bindAiModelActionsMenu() {
    const toggle = document.getElementById('blai-ai-model-actions-toggle');
    const menu = document.getElementById('blai-ai-model-actions-menu');
    if (!toggle || !menu) return;

    const close = () => {
        closeMenuPopover(menu);
        menu.setAttribute('hidden', '');
        toggle.setAttribute('aria-expanded', 'false');
    };

    $(document).off('click', '#blai-ai-model-actions-toggle').on('click', '#blai-ai-model-actions-toggle', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!menu.hasAttribute('hidden')) {
            close();
            return;
        }
        // 刷新动作可能在拉取中被禁用，菜单里同步成不可点，避免点了没反应。
        menu.querySelectorAll('.blai-preset-menu-item').forEach((item) => {
            if (item.disabled) item.setAttribute('aria-disabled', 'true');
            else item.removeAttribute('aria-disabled');
        });
        menu.removeAttribute('hidden');
        toggle.setAttribute('aria-expanded', 'true');
        openMenuPopover(toggle, menu);
    });

    // 三个菜单项仍是原来的按钮 id，已有业务绑定不用改；这里只负责收起菜单。
    menu.addEventListener('click', (event) => {
        if (event.target.closest('.blai-preset-menu-item')) close();
    });
}

export function bindAiSettingHandlers(core) {
    const { saveSettingsDebounced } = getAppContext();
    const {
        settings,
        ensureAiRewriteSettings,
        normalizeAiModelOptions,
        isActiveAiApiPresetDirty,
        syncAiApiPresetSelect,
        saveCurrentAiApiPreset,
        renameActiveAiApiPreset,
        applyAiApiPreset,
        runAiModelsHealthCheck,
        syncAiRewriteSettingsUI,
        updateAiRewriteSetting,
        removeManualAiModel,
        openAiPromptEditor,
        closeAiPromptEditor,
        closeAiGenerationEditor,
        openAiGenerationEditor,
        openAiAdditionalEditor,
        closeAiAdditionalEditor,
        applyAiPromptEditor,
    } = core;


    $(document).off('change', '#blai-ai-enabled').on('change', '#blai-ai-enabled', function() {
        const enabled = $(this).prop('checked') === true;
        const aiSettings = ensureAiRewriteSettings();
        aiSettings.enabledDefaultApplied = true;
        updateAiRewriteSetting('enabled', enabled);
    });


    $(document).off('change', '#blai-ai-auto-trigger-enabled').on('change', '#blai-ai-auto-trigger-enabled', function() {
        updateAiRewriteSetting('autoTriggerEnabled', $(this).prop('checked') === true, { markRulesDirty: false });
    });


    $(document).off('change', '#blai-ai-api-preset').on('change', '#blai-ai-api-preset', async function() {
        const aiSettings = ensureAiRewriteSettings();
        const nextName = String($(this).val() || '');
        if (!nextName || nextName === aiSettings.activeApiPreset) {
            syncAiApiPresetSelect(aiSettings);
            return;
        }
        if (isActiveAiApiPresetDirty(aiSettings)
            && !await showConfirmModal('当前表单有修改，切换预设将丢弃这些修改。是否继续？', { okText: '放弃并切换' })) {
            syncAiApiPresetSelect(aiSettings);
            return;
        }
        applyAiApiPreset(nextName);
    });


    $(document).off('click', '#blai-ai-api-preset-edit').on('click', '#blai-ai-api-preset-edit', function(e) {
        e.preventDefault();
        void renameActiveAiApiPreset();
    });


    $(document).off('click', '#blai-ai-api-preset-new').on('click', '#blai-ai-api-preset-new', function(e) {
        e.preventDefault();
        void saveCurrentAiApiPreset({ forceNew: true });
    });


    $(document).off('click', '#blai-ai-api-preset-save').on('click', '#blai-ai-api-preset-save', function(e) {
        e.preventDefault();
        void saveCurrentAiApiPreset();
    });


    $(document).off('click', '#blai-ai-api-preset-delete').on('click', '#blai-ai-api-preset-delete', async function(e) {
        e.preventDefault();
        const aiSettings = ensureAiRewriteSettings();
        const name = String(aiSettings.activeApiPreset || '');
        if (!name || !aiSettings.apiPresets?.[name]) return;
        if (!await showConfirmModal(`确定删除 API 预设“${name}”吗？当前输入的连接配置会保留。`, { danger: true, okText: '删除' })) return;
        delete aiSettings.apiPresets[name];
        aiSettings.activeApiPreset = '';
        saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        showToast(`已删除 API 预设：${name}`, undefined, 'success');
    });

    bindAiApiPresetActionsMenu();
    bindAiModelActionsMenu();


    $(document).off('input change', '#blai-ai-base-url').on('input change', '#blai-ai-base-url', function() {
        updateAiRewriteSetting('baseUrl', String($(this).val() || '').trim());
    });


    $(document).off('change', '#blai-ai-protect-comments').on('change', '#blai-ai-protect-comments', function() {
        updateAiRewriteSetting('protectXmlComments', $(this).prop('checked') === true);
    });


    $(document).off('input change', '#blai-ai-api-key').on('input change', '#blai-ai-api-key', function() {
        updateAiRewriteSetting('apiKey', String($(this).val() || ''), { markRulesDirty: false });
    });


    $(document).off('change', '#blai-ai-model').on('change', '#blai-ai-model', function() {
        const value = String($(this).val() || '').trim();
        if (!value) return;
        updateAiRewriteSetting('model', value, { markRulesDirty: false });
    });


    // 手动填写：点铅笔按钮弹窗输入模型 ID，确认后加入「手动填写」分组并直接选中。
    $(document).off('click', '#blai-ai-model-manual-add').on('click', '#blai-ai-model-manual-add', async function(event) {
        event.preventDefault();
        const aiSettings = ensureAiRewriteSettings();
        const current = String(aiSettings.model || '').trim();
        const input = await showPromptModal('手动填写模型 ID', current, {
            placeholder: '例如 gpt-4o-mini',
            okText: '使用',
        });
        if (input === null || input === undefined) return;
        const value = String(input).trim();
        if (!value) return;
        const manualModels = normalizeAiModelOptions(aiSettings.manualModels);
        if (!manualModels.includes(value)) manualModels.push(value);
        aiSettings.manualModels = manualModels;
        aiSettings.model = value;
        if (!String(aiSettings.activeApiPreset || '')) saveSettingsDebounced();
        syncAiRewriteSettingsUI();
    });


    // 手动模型管理弹窗：逐个列出手动填写的模型，每个单独清除。
    const renderManualModelManageList = () => {
        const list = document.getElementById('blai-ai-model-manage-list');
        if (!list) return;
        const aiSettings = ensureAiRewriteSettings();
        const manualModels = normalizeAiModelOptions(aiSettings.manualModels);
        list.replaceChildren();
        if (manualModels.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'blai-ai-model-manage-empty';
            empty.textContent = '还没有手动填写的模型。';
            list.appendChild(empty);
            return;
        }
        manualModels.forEach((modelId) => {
            const row = document.createElement('div');
            row.className = 'blai-ai-model-manage-row';
            const name = document.createElement('span');
            name.className = 'blai-ai-model-manage-name';
            name.textContent = modelId;
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'blai-icon-btn blai-ai-model-manage-delete';
            del.title = `清除 ${modelId}`;
            del.setAttribute('aria-label', `清除手动模型 ${modelId}`);
            del.innerHTML = '<i class="blai-ico blai-ico-x" aria-hidden="true"></i>';
            del.addEventListener('click', async () => {
                if (!await showConfirmModal(`清除手动模型“${modelId}”吗？`, { danger: true, okText: '清除' })) return;
                const result = removeManualAiModel(modelId);
                if (!result.removed) return;
                renderManualModelManageList();
            });
            row.append(name, del);
            list.appendChild(row);
        });
    };
    const closeManualModelManage = () => {
        $('#blai-ai-model-manage-modal')
            .removeClass('blai-is-open')
            .attr('aria-hidden', 'true');
    };

    $(document).off('click', '#blai-ai-model-manage').on('click', '#blai-ai-model-manage', (e) => {
        e.preventDefault();
        renderManualModelManageList();
        $('#blai-ai-model-manage-modal')
            .addClass('blai-is-open')
            .attr('aria-hidden', 'false');
    });
    $(document).off('click', '#blai-ai-model-manage-close, #blai-ai-model-manage-done').on('click', '#blai-ai-model-manage-close, #blai-ai-model-manage-done', (e) => {
        e.preventDefault();
        closeManualModelManage();
    });
    $(document).off('click', '#blai-ai-model-manage-modal').on('click', '#blai-ai-model-manage-modal', function(e) {
        if (e.target === this) closeManualModelManage();
    });

    $(document).off('input change', '#blai-ai-temperature, #blai-ai-top-p, #blai-ai-top-k, #blai-ai-frequency-penalty, #blai-ai-presence-penalty, #blai-ai-repetition-penalty, #blai-ai-max-tokens, #blai-ai-timeout, #blai-ai-max-retries, #blai-ai-max-items, #blai-ai-max-context').on('input change', '#blai-ai-temperature, #blai-ai-top-p, #blai-ai-top-k, #blai-ai-frequency-penalty, #blai-ai-presence-penalty, #blai-ai-repetition-penalty, #blai-ai-max-tokens, #blai-ai-timeout, #blai-ai-max-retries, #blai-ai-max-items, #blai-ai-max-context', function() {
        const id = String(this.id || '');
        const value = Number($(this).val());
        const keyMap = {
            'blai-ai-temperature': 'temperature',
            'blai-ai-top-p': 'topP',
            'blai-ai-top-k': 'topK',
            'blai-ai-frequency-penalty': 'frequencyPenalty',
            'blai-ai-presence-penalty': 'presencePenalty',
            'blai-ai-repetition-penalty': 'repetitionPenalty',
            'blai-ai-max-tokens': 'maxTokens',
            'blai-ai-timeout': 'timeoutMs',
            'blai-ai-max-retries': 'maxRetries',
            'blai-ai-max-items': 'maxItemsPerRequest',
            'blai-ai-max-context': 'maxContextChars',
        };
        const key = keyMap[id];
        const normalizedValue = AI_SAMPLING_KEYS.includes(key)
            ? normalizeAiSamplingSettings({ [key]: value })[key]
            : id === 'blai-ai-timeout'
            ? normalizeAiNumericSetting('timeoutMs', Number(value) * 1000)
            : value;
        updateAiRewriteSetting(key, normalizedValue, { markRulesDirty: false });
    });


    $(document).off('input change', '#blai-ai-prompt').on('input change', '#blai-ai-prompt', function() {
        updateAiRewriteSetting('promptTemplate', String($(this).val() || defaultAiRewriteSettings.promptTemplate), { markRulesDirty: false });
    });


    $(document).off('click', '#blai-ai-prompt-expand').on('click', '#blai-ai-prompt-expand', function(e) {
        e.preventDefault();
        openAiPromptEditor();
    });


    $(document).off('click', '#blai-ai-generation-open').on('click', '#blai-ai-generation-open', function(e) {
        e.preventDefault();
        openAiGenerationEditor();
    });


    $(document).off('click', '#blai-ai-generation-modal-close, #blai-ai-generation-modal-done').on('click', '#blai-ai-generation-modal-close, #blai-ai-generation-modal-done', function(e) {
        e.preventDefault();
        closeAiGenerationEditor();
        $('#blai-ai-generation-open').trigger('focus');
    });


    $(document).off('click', '#blai-ai-generation-modal').on('click', '#blai-ai-generation-modal', function(e) {
        if (e.target === this) closeAiGenerationEditor();
    });


    $(document).off('keydown.blaiAiGenerationModal').on('keydown.blaiAiGenerationModal', function(e) {
        if (e.key === 'Escape' && $('#blai-ai-generation-modal').hasClass('blai-is-open')) {
            e.preventDefault();
            closeAiGenerationEditor();
            $('#blai-ai-generation-open').trigger('focus');
        }
    });

    $(document).off('change', '#blai-ai-xml-scope-tag').on('change', '#blai-ai-xml-scope-tag', function() {
        updateAiRewriteSetting('xmlScopeTag', this.value.trim(), { markRulesDirty: false });
    });

    $(document).off('change', '#blai-ai-streaming-enabled').on('change', '#blai-ai-streaming-enabled', function() {
        updateAiRewriteSetting('streamingEnabled', this.checked, { markRulesDirty: false });
    });

    // ---- 附加参数：三个 YAML 文本框随输入保存，按钮状态即时反映是否填写 ----
    $(document).off('input', '#blai-ai-custom-include-body, #blai-ai-custom-exclude-body, #blai-ai-custom-include-headers').on('input', '#blai-ai-custom-include-body, #blai-ai-custom-exclude-body, #blai-ai-custom-include-headers', function() {
        const keyMap = {
            'blai-ai-custom-include-body': 'additionalParameters',
            'blai-ai-custom-exclude-body': 'excludedParameters',
            'blai-ai-custom-include-headers': 'customIncludeHeaders',
        };
        const key = keyMap[this.id];
        if (key) updateAiRewriteSetting(key, String($(this).val() || ''), { markRulesDirty: false });
    });

    $(document).off('click', '#blai-ai-additional-open').on('click', '#blai-ai-additional-open', function(e) {
        e.preventDefault();
        openAiAdditionalEditor();
    });

    $(document).off('click', '#blai-ai-additional-modal-close, #blai-ai-additional-modal-done').on('click', '#blai-ai-additional-modal-close, #blai-ai-additional-modal-done', function(e) {
        e.preventDefault();
        closeAiAdditionalEditor();
        $('#blai-ai-additional-open').trigger('focus');
    });

    $(document).off('click', '#blai-ai-additional-modal').on('click', '#blai-ai-additional-modal', function(e) {
        if (e.target === this) closeAiAdditionalEditor();
    });

    $(document).off('keydown.blaiAiAdditionalModal').on('keydown.blaiAiAdditionalModal', function(e) {
        if (e.key === 'Escape' && $('#blai-ai-additional-modal').hasClass('blai-is-open')) {
            e.preventDefault();
            closeAiAdditionalEditor();
            $('#blai-ai-additional-open').trigger('focus');
        }
    });


    $(document).off('click', '#blai-ai-prompt-modal-close, #blai-ai-prompt-modal-cancel').on('click', '#blai-ai-prompt-modal-close, #blai-ai-prompt-modal-cancel', function(e) {
        e.preventDefault();
        closeAiPromptEditor();
    });


    $(document).off('click', '#blai-ai-prompt-modal').on('click', '#blai-ai-prompt-modal', function(e) {
        if (e.target === this) closeAiPromptEditor();
    });


    $(document).off('click', '#blai-ai-prompt-modal-apply').on('click', '#blai-ai-prompt-modal-apply', function(e) {
        e.preventDefault();
        applyAiPromptEditor();
    });


    $(document).off('keydown', '#blai-ai-prompt-expanded').on('keydown', '#blai-ai-prompt-expanded', function(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeAiPromptEditor();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 's') {
            e.preventDefault();
            applyAiPromptEditor();
        }
    });


    $(document).off('click', '#blai-ai-api-key-reveal').on('click', '#blai-ai-api-key-reveal', function(e) {
        e.preventDefault();
        const $input = $('#blai-ai-api-key');
        const nextType = $input.attr('type') === 'password' ? 'text' : 'password';
        $input.attr('type', nextType);
        $(this).find('i').attr('class', nextType === 'password' ? 'blai-ico blai-ico-eye' : 'blai-ico blai-ico-eye-off');
    });


    $(document).off('click', '#blai-ai-api-key-clear').on('click', '#blai-ai-api-key-clear', function(e) {
        e.preventDefault();
        updateAiRewriteSetting('apiKey', '', { markRulesDirty: false });
    });


    $(document).off('click', '#blai-ai-model-fetch').on('click', '#blai-ai-model-fetch', function(e) {
        e.preventDefault();
        void runAiModelsHealthCheck();
    });


    if (settings.enableVisualDiff === false) {
        settings.enableVisualDiff = true;
        saveSettingsDebounced();
        injectDiffButtons();
    }
}
