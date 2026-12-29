/**
 * 负责 AI 提供方/设置以及 AI 通信监控的 UI 绑定。
 */
import { defaultAiRewriteSettings, extensionName } from '../../settings/defaults.js';
import { applyApiProfile, currentApiProfile, hasPendingProfileChanges as isActiveAiApiPresetDirty, isProfileField, normalizeAiModelOptions, normalizeApiProfile, saveIndependentPrompt } from '../apiProfiles.js';
import { fetchProviderModels } from '../isolatedRequest.js';
import { initProviderControls, syncProviderControls } from './providers.js';
import { getAppContext } from '../../host/appContext.js';
import { markRulesDataDirty } from '../../rules/state.js';
import { hasAdditionalParameters } from '../additionalParameters.js';
import { logger } from '../../log.js';
import { showConfirmModal, showPromptModal, showToast, showUnsavedChangesModal } from '../../ui/notifications.js';
import { focusOnFinePointer } from '../../ui/popover.js';
import { syncAiGenerationFieldsUI, setValueIfNotFocused } from '../generationFields.js';

// AI 设置的核心闭包：状态与工具函数集中在此，绑定层通过返回对象读取。
const AI_API_CHECK_MESSAGES = {
    disabled: 'AI 改写未启用，开启后再拉取模型列表。',
    missing: '需要先填写 API 地址和 API Key。',
};
const API_PRESET_NAME_REQUIRED = 'API 预设名称不能为空';
let aiApiCheckSequence = 0;

export function createAiSettingsCore() {

    const { extension_settings, saveSettingsDebounced } = getAppContext();

    const settings = extension_settings[extensionName];

    const ensureAiRewriteSettings = () => {
        const currentAiSettings = settings.aiRewrite && typeof settings.aiRewrite === 'object'
            ? settings.aiRewrite
            : {};
        settings.aiRewrite = {
            ...defaultAiRewriteSettings,
            ...currentAiSettings,
            apiPresets: currentAiSettings.apiPresets && typeof currentAiSettings.apiPresets === 'object' && !Array.isArray(currentAiSettings.apiPresets)
                ? { ...currentAiSettings.apiPresets }
                : {},
        };
        settings.aiRewrite.activeApiPreset = String(settings.aiRewrite.activeApiPreset || '').trim();
        if (!Object.prototype.hasOwnProperty.call(settings.aiRewrite.apiPresets, settings.aiRewrite.activeApiPreset)) {
            settings.aiRewrite.activeApiPreset = '';
        }
        return settings.aiRewrite;
    };

    const getTavernHelperApi = () => {
        const direct = globalThis?.TavernHelper;
        if (direct) return direct;
        try {
            return globalThis?.parent?.TavernHelper || null;
        } catch {
            return null;
        }
    };

    const isLocalHttpUrl = (value) => {
        try {
            const parsed = new URL(String(value || '').trim());
            if (parsed.protocol !== 'http:') return true;
            return ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'].includes(parsed.hostname);
        } catch {
            return true;
        }
    };

    const setAiApiCheckState = (state, title = '') => {
        const normalizedState = state || 'idle';
        const connectionLabels = {
            idle: '未拉取',
            checking: '拉取中',
            ok: '已拉取',
            failed: '拉取失败',
            missing: '配置不完整',
            disabled: '未启用',
        };
        $('#blai-ai-connection-status')
            .attr('data-state', normalizedState)
            .text(connectionLabels[normalizedState]);
        $('#blai-ai-model-fetch')
            .toggleClass('accent', normalizedState === 'ok')
            .prop('disabled', normalizedState === 'checking')
            .attr('title', title || '通过酒馆助手拉取模型列表，不发送聊天消息')
            .attr('aria-label', normalizedState === 'checking' ? '正在刷新模型列表' : '刷新模型列表');
        $('#blai-ai-model-fetch i').toggleClass('blai-ico-spin', normalizedState === 'checking');
    };

    const resetAiApiCheckState = () => {
        aiApiCheckSequence += 1;
        if (ensureAiRewriteSettings().enabled !== true) {
            setAiApiCheckState('disabled', AI_API_CHECK_MESSAGES.disabled);
            return;
        }
        const aiSettings = ensureAiRewriteSettings();
        if (!String(aiSettings.baseUrl || '').trim() || !String(aiSettings.apiKey || '')) {
            setAiApiCheckState('missing', AI_API_CHECK_MESSAGES.missing);
            return;
        }
        setAiApiCheckState('idle');
    };

    // 模型下拉框：自动拉取的模型与手动添加的模型分成两个 optgroup，便于分辨来源。
    const syncAiModelControl = (aiSettings) => {
        const $select = $('#blai-ai-model');
        if (!$select.length) return;
        const fetchedModels = normalizeAiModelOptions(aiSettings.modelOptions);
        const manualModels = normalizeAiModelOptions(aiSettings.manualModels);
        let selectedModel = String(aiSettings.model || '').trim();
        const allModels = [...new Set([...fetchedModels, ...manualModels])];
        if (!selectedModel && allModels.length > 0) {
            selectedModel = allModels[0];
            aiSettings.model = selectedModel;
            if (!String(aiSettings.activeApiPreset || '')) saveSettingsDebounced();
        }
        const fragment = document.createDocumentFragment();
        if (allModels.length === 0) {
            fragment.appendChild(new Option('尚未拉取模型，可手动填写', ''));
        } else {
            if (!allModels.includes(selectedModel)) {
                const custom = new Option(selectedModel ? `自定义：${selectedModel}` : '选择模型', selectedModel || '');
                custom.disabled = !selectedModel;
                fragment.appendChild(custom);
            }
            // 手动填写在前、自动拉取在后：用户主动加的模型优先可见。
            if (manualModels.length > 0) {
                const manualGroup = document.createElement('optgroup');
                manualGroup.label = '手动填写';
                manualModels.forEach((modelId) => manualGroup.appendChild(new Option(modelId, modelId)));
                fragment.appendChild(manualGroup);
            }
            if (fetchedModels.length > 0) {
                const autoGroup = document.createElement('optgroup');
                autoGroup.label = '自动拉取';
                fetchedModels.forEach((modelId) => autoGroup.appendChild(new Option(modelId, modelId)));
                fragment.appendChild(autoGroup);
            }
        }
        $select.empty().append(fragment).val(selectedModel);
    };

    const syncAiApiPresetSelect = (aiSettings) => {
        const $select = $('#blai-ai-api-preset');
        if (!$select.length) return;
        const activeName = String(aiSettings.activeApiPreset || '');
        const presetNames = Object.keys(aiSettings.apiPresets || {});
        const fragment = document.createDocumentFragment();
        const placeholder = new Option(presetNames.length > 0 ? '请选择 API 预设' : '暂无 API 预设', '');
        placeholder.disabled = true;
        fragment.appendChild(placeholder);
        presetNames.forEach((name) => {
            // 预设是显式保存的快照：表单编辑不再把它标成「未保存」，切换时才确认是否丢弃表单修改。
            fragment.appendChild(new Option(name, name));
        });
        $select.empty().append(fragment).val(activeName || '');
        $('#blai-ai-api-preset-edit, #blai-ai-api-preset-delete').prop('disabled', !activeName);
    };

    const saveCurrentAiApiPreset = async ({ forceNew = false } = {}) => {
        const aiSettings = ensureAiRewriteSettings();
        let name = forceNew ? '' : String(aiSettings.activeApiPreset || '');
        if (!name) {
            const enteredName = await showPromptModal('输入 API 预设名称：', '', { okText: '保存' });
            if (enteredName === null) return false;
            name = String(enteredName || '').trim();
            if (!name) {
                showToast(API_PRESET_NAME_REQUIRED, undefined, 'error');
                return false;
            }
            if (Object.prototype.hasOwnProperty.call(aiSettings.apiPresets, name)
                && !await showConfirmModal(`API 预设“${name}”已存在，是否覆盖？`, { okText: '覆盖' })) return false;
        }
        // 新建 = 空白预设，不是「把当前配置另存一份」。快照和工作区同时置空，
        // 否则新预设只是换名的副本，且脏判断会把旧表单当成它的改动。
        const snapshot = forceNew
            ? normalizeApiProfile({})
            : currentApiProfile(aiSettings);
        aiSettings.apiPresets[name] = snapshot;
        aiSettings.activeApiPreset = name;
        if (forceNew) applyApiProfile(aiSettings, snapshot);
        saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        if (forceNew) resetAiApiCheckState();
        showToast(forceNew ? `已新建空白 API 预设：${name}` : `API 预设已保存：${name}`, undefined, 'success');
        return true;
    };

    const renameActiveAiApiPreset = async () => {
        const aiSettings = ensureAiRewriteSettings();
        const activeName = String(aiSettings.activeApiPreset || '');
        if (!activeName) return false;
        const enteredName = await showPromptModal('输入新的 API 预设名称：', activeName, { okText: '重命名' });
        if (enteredName === null) return false;
        const nextName = String(enteredName || '').trim();
        if (!nextName) {
            showToast(API_PRESET_NAME_REQUIRED, undefined, 'error');
            return false;
        }
        if (nextName === activeName) return false;
        if (Object.prototype.hasOwnProperty.call(aiSettings.apiPresets, nextName)) {
            showToast(`API 预设「${nextName}」已存在`, undefined, 'error');
            return false;
        }
        aiSettings.apiPresets[nextName] = aiSettings.apiPresets[activeName];
        delete aiSettings.apiPresets[activeName];
        aiSettings.activeApiPreset = nextName;
        saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        showToast(`API 预设已重命名：${nextName}`, undefined, 'success');
        return true;
    };

    const applyAiApiPreset = (name) => {
        const aiSettings = ensureAiRewriteSettings();
        const preset = aiSettings.apiPresets?.[name];
        if (!preset) return false;
        applyApiProfile(aiSettings, preset);
        aiSettings.activeApiPreset = name;
        saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        resetAiApiCheckState();
        return true;
    };

    const runAiModelsHealthCheck = async () => {
        const aiSettings = ensureAiRewriteSettings();
        if (aiSettings.enabled !== true) {
            setAiApiCheckState('disabled', AI_API_CHECK_MESSAGES.disabled);
            showToast(AI_API_CHECK_MESSAGES.disabled, undefined, 'error');
            return false;
        }
        const apiurl = String(aiSettings.baseUrl || '').trim();
        const key = String(aiSettings.apiKey || '');
        if (!apiurl || !key) {
            setAiApiCheckState('missing', AI_API_CHECK_MESSAGES.missing);
            showToast(AI_API_CHECK_MESSAGES.missing, undefined, 'error');
            return false;
        }
        const named = aiSettings.provider && aiSettings.provider !== 'custom';
        if (aiSettings.provider === 'anthropic') {
            showToast('请用“手动添加”填写 Claude 模型 ID。', undefined, 'info');
            return false;
        }
        const tavernHelper = getTavernHelperApi();
        if (!named && typeof tavernHelper?.getModelList !== 'function') {
            const reason = 'TavernHelper.getModelList 不可用，请更新或启用酒馆助手。';
            setAiApiCheckState('failed', reason);
            showToast(reason, undefined, 'error');
            return false;
        }
        const requestId = ++aiApiCheckSequence;
        const isCurrent = () => {
            if (requestId !== aiApiCheckSequence) return false;
            const current = settings.aiRewrite;
            if (current?.enabled && String(current.baseUrl || '').trim() === apiurl && current.apiKey === key
                && current.provider === aiSettings.provider && current.activeApiPreset === aiSettings.activeApiPreset) return true;
            resetAiApiCheckState();
            return false;
        };
        const fail = (message) => {
            setAiApiCheckState('failed', message);
            showToast(message, undefined, 'error');
            logger.warn(message);
            return false;
        };
        setAiApiCheckState('checking', '正在拉取模型列表，不会发送聊天消息。');
        try {
            const models = named ? await fetchProviderModels(aiSettings) : await tavernHelper.getModelList({ apiurl, key });
            if (!isCurrent()) return false;
            const modelIds = normalizeAiModelOptions(Array.isArray(models) ? models.filter(id => typeof id === 'string') : []);
            if (!modelIds.length) return fail('未获取到可用模型，已保留原列表。可手动添加模型。');
            // 同一连接的其他表单操作也会替换设置对象，只更新当前对象的列表。
            settings.aiRewrite.modelOptions = modelIds;
            if (!settings.aiRewrite.activeApiPreset) saveSettingsDebounced();
            syncAiRewriteSettingsUI();
            const selectedModel = String(settings.aiRewrite.model || '').trim();
            const hasSelectedModel = !selectedModel || modelIds.includes(selectedModel);
            const title = hasSelectedModel
                ? `已拉取 ${modelIds.length} 个模型。`
                : `模型列表已拉取，但其中没有当前模型 ${selectedModel}。`;
            setAiApiCheckState('ok', title);
            showToast(title, undefined, 'success');
            return true;
        } catch (error) {
            if (!isCurrent()) return false;
            // 助手异常可能包含带凭据的 URL 或服务商响应，只展示结构化状态码。
            const status = Number(error?.status ?? error?.response?.status);
            const hint = status === 401 || status === 403 ? '请检查密钥和访问权限。'
                : status === 429 ? '请求受限，请稍后再试。'
                    : '请检查接口地址和网络，或手动添加模型。';
            const code = Number.isInteger(status) && status >= 400 && status <= 599 ? `（HTTP ${status}）` : '';
            return fail(`模型列表拉取失败${code}。${hint}`);
        }
    };

    // 自动触发依赖「启用 AI 改写」；未启用时把开关置灰并禁用，避免用户开了一个不会生效的选项。
    const syncAiAutoTriggerAvailability = (aiSettings) => {
        const aiEnabled = aiSettings?.enabled === true;
        $('#blai-ai-auto-trigger-enabled')
            .prop('disabled', !aiEnabled)
            .attr('aria-disabled', aiEnabled ? 'false' : 'true')
            .closest('.blai-ai-switch')
            .toggleClass('is-disabled', !aiEnabled);
        $('#blai-ai-auto-trigger-enabled')
            .closest('.blai-ai-switch')
            .attr('title', aiEnabled ? '' : '先开启「启用 AI 改写」，自动触发才会生效');
    };

    const syncAiRewriteSettingsUI = () => {
        const aiSettings = ensureAiRewriteSettings();
        $('#blai-ai-enabled').prop('checked', aiSettings.enabled === true);
        $('#blai-ai-auto-trigger-enabled').prop('checked', aiSettings.autoTriggerEnabled === true);
        $('#blai-ai-protect-comments').prop('checked', aiSettings.protectXmlComments === true);
        syncProviderControls(aiSettings);
        setValueIfNotFocused('#blai-ai-base-url', aiSettings.baseUrl || '');
        setValueIfNotFocused('#blai-ai-api-key', aiSettings.apiKey || '');
        syncAiApiPresetSelect(aiSettings);
        syncAiModelControl(aiSettings);
        syncAiGenerationFieldsUI(aiSettings);
        setValueIfNotFocused('#blai-ai-xml-scope-tag', aiSettings.xmlScopeTag || '');
        $('#blai-ai-streaming-enabled').prop('checked', aiSettings.streamingEnabled === true);
        setValueIfNotFocused('#blai-ai-custom-include-body', aiSettings.additionalParameters || '');
        setValueIfNotFocused('#blai-ai-custom-exclude-body', aiSettings.excludedParameters || '');
        setValueIfNotFocused('#blai-ai-custom-include-headers', aiSettings.customIncludeHeaders || '');
        const additionalFilled = hasAdditionalParameters(aiSettings);
        $('#blai-ai-additional-state')
            .attr('data-filled', String(additionalFilled))
            .text(additionalFilled ? '已填写' : '未填写');
        syncAiAutoTriggerAvailability(aiSettings);
        if (aiSettings.enabled !== true) setAiApiCheckState('disabled', AI_API_CHECK_MESSAGES.disabled);
        $('#blai-ai-http-warning').prop('hidden', isLocalHttpUrl(aiSettings.baseUrl));
    };

    const updateAiRewriteSetting = (key, value, options = {}) => {
        // 编辑提示词不会改变连接。避免每次输入都重建 API 和模型下拉列表。
        if (key === 'promptTemplate') {
            const current = settings.aiRewrite;
            if (current.promptTemplate !== value) {
                current.promptTemplate = value;
                saveIndependentPrompt(settings);
                saveSettingsDebounced();
            }
            setValueIfNotFocused('#blai-ai-prompt', value);
            return;
        }
        const aiSettings = ensureAiRewriteSettings();
        // 选中 API 预设时，快照字段的改动只是草稿：写内存供回显，但不落盘，
        // 也不触发规则预设的「改动即存」。点保存按钮才写进预设快照。
        const isPresetDraft = isProfileField(aiSettings, key) && !!String(aiSettings.activeApiPreset || '');
        aiSettings[key] = value;
        if (['baseUrl', 'apiKey'].includes(key)) aiSettings.modelOptions = [];
        if (!isPresetDraft && aiSettings.independentApiPreset !== true && options.markRulesDirty !== false) markRulesDataDirty({ rulesUi: false });
        if (!isPresetDraft) saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        if (['enabled', 'baseUrl', 'apiKey'].includes(key)) resetAiApiCheckState();
    };

    // 重开插件面板时丢弃未保存的 API 预设草稿，回到上次保存的快照。
    const revertUnsavedAiApiPreset = () => {
        const aiSettings = ensureAiRewriteSettings();
        const activeName = String(aiSettings.activeApiPreset || '');
        const preset = activeName ? aiSettings.apiPresets?.[activeName] : null;
        if (!preset) return false;
        applyApiProfile(aiSettings, preset);
        syncAiRewriteSettingsUI();
        resetAiApiCheckState();
        return true;
    };

    const openAiPromptEditor = () => {
        const aiSettings = ensureAiRewriteSettings();
        $('#blai-ai-prompt-expanded').val(aiSettings.promptTemplate || defaultAiRewriteSettings.promptTemplate);
        $('#blai-ai-prompt-modal').addClass('blai-is-open');
        window.setTimeout(() => focusOnFinePointer($('#blai-ai-prompt-expanded')), 0);
    };

    const closeAiPromptEditor = async ({ force = false } = {}) => {
        const closeNow = () => $('#blai-ai-prompt-modal').removeClass('blai-is-open');
        if (force) {
            closeNow();
            return;
        }
        const current = String($('#blai-ai-prompt-expanded').val() || '');
        const saved = String(ensureAiRewriteSettings().promptTemplate || defaultAiRewriteSettings.promptTemplate);
        if (current === saved) {
            closeNow();
            return;
        }
        const choice = await showUnsavedChangesModal('全局提示词有未保存的改动。');
        if (choice === 'save') applyAiPromptEditor();
        else if (choice === 'discard') closeNow();
    };

    const aiMobileLayoutMedia = window.matchMedia('(max-width: 600px)');

    const closeAiGenerationEditor = () => {
        $('#blai-ai-generation-modal')
            .removeClass('blai-is-open')
            .attr('aria-hidden', 'true');
        $('#blai-ai-generation-open').attr('aria-expanded', 'false');
    };

    // 附加参数弹窗：桌面与移动端通用的独立弹窗，不参与生成参数的响应式搬运。
    const openAiAdditionalEditor = () => {
        syncAiRewriteSettingsUI();
        $('#blai-ai-additional-modal')
            .addClass('blai-is-open')
            .attr('aria-hidden', 'false');
        $('#blai-ai-additional-open').attr('aria-expanded', 'true');
        $('#blai-ai-additional-modal-close').trigger('focus');
    };

    const closeAiAdditionalEditor = () => {
        $('#blai-ai-additional-modal')
            .removeClass('blai-is-open')
            .attr('aria-hidden', 'true');
        $('#blai-ai-additional-open').attr('aria-expanded', 'false');
    };

    const syncAiResponsiveLayout = () => {
        const $generationSection = $('#blai-ai-generation-section');
        const $generationHost = $('#blai-ai-generation-host');
        if (aiMobileLayoutMedia.matches) {
            $generationSection.appendTo('#blai-ai-generation-modal-body');
            return;
        }
        closeAiGenerationEditor();
        $generationSection.appendTo($generationHost);
    };

    const openAiGenerationEditor = () => {
        if (!aiMobileLayoutMedia.matches) return;
        $('#blai-ai-generation-modal')
            .addClass('blai-is-open')
            .attr('aria-hidden', 'false');
        $('#blai-ai-generation-open').attr('aria-expanded', 'true');
        $('#blai-ai-generation-modal-close').trigger('focus');
    };

    // 从「手动填写」里移除单个模型；同时处理当前选中项与其它引用。
    const removeManualAiModel = (modelId) => {
        const aiSettings = ensureAiRewriteSettings();
        const target = String(modelId || '').trim();
        if (!target) return { removed: false, wasSelected: false };
        const manualModels = normalizeAiModelOptions(aiSettings.manualModels);
        if (!manualModels.includes(target)) return { removed: false, wasSelected: false };
        const wasSelected = String(aiSettings.model || '').trim() === target;
        aiSettings.manualModels = manualModels.filter((value) => value !== target);
        if (wasSelected) {
            // 删掉当前项后回退到剩余手动项、再回退到自动拉取项，都没有则留空。
            const remaining = [...normalizeAiModelOptions(aiSettings.manualModels), ...normalizeAiModelOptions(aiSettings.modelOptions)];
            aiSettings.model = remaining[0] || '';
        }
        if (!String(aiSettings.activeApiPreset || '')) saveSettingsDebounced();
        syncAiRewriteSettingsUI();
        return { removed: true, wasSelected };
    };

    const applyAiPromptEditor = () => {
        const value = String($('#blai-ai-prompt-expanded').val() || defaultAiRewriteSettings.promptTemplate);
        $('#blai-ai-prompt').val(value);
        updateAiRewriteSetting('promptTemplate', value, { markRulesDirty: false });
        closeAiPromptEditor({ force: true });
    };

    initProviderControls({ settings, ensureAiRewriteSettings, saveSettingsDebounced, syncAiRewriteSettingsUI, applyAiApiPreset, updateAiRewriteSetting });
    syncAiRewriteSettingsUI();

    resetAiApiCheckState();

    syncAiResponsiveLayout();

    aiMobileLayoutMedia.addEventListener('change', syncAiResponsiveLayout);


    return {
        settings,
        ensureAiRewriteSettings,
        normalizeAiModelOptions,
        removeManualAiModel,
        isActiveAiApiPresetDirty,
        syncAiApiPresetSelect,
        saveCurrentAiApiPreset,
        renameActiveAiApiPreset,
        applyAiApiPreset,
        revertUnsavedAiApiPreset,
        runAiModelsHealthCheck,
        syncAiRewriteSettingsUI,
        updateAiRewriteSetting,
        openAiPromptEditor,
        closeAiPromptEditor,
        closeAiGenerationEditor,
        openAiGenerationEditor,
        openAiAdditionalEditor,
        closeAiAdditionalEditor,
        applyAiPromptEditor,
    };
}
