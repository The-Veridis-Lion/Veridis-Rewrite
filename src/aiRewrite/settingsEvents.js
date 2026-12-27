/**
 * Owns AI provider and generation settings interactions.
 */
import { defaultAiRewriteSettings, extensionName, normalizeAiGenerationSettings, normalizeAiSamplingSettings } from '../settings/defaults.js';
import { getAppContext } from '../host/appContext.js';
import { renderDailySettings, hideScopeInspection } from '../scope/view.js';
import { bindInlineHelpSlots } from '../ui/inlineHelp.js';
import { parseScopeTagInput } from '../scope/model.js';
import { buildBuiltinPresetPrompt, isBuiltinPreset } from '../presets/builtin.js';
import { confirmAction, showRiskConfirmModal, showRiskInfoModal, showToast } from '../ui/notifications.js';
import { closeModal, openModal } from '../ui/modal.js';
import { injectDiffButtons } from '../diff/view.js';
import { syncPresetPromptUI, syncPresetSaveStateUI } from '../presets/view.js';
import { formatAiSamplingPreview } from './samplingPreview.js';
import { normalizeAiApiPresetEntry, syncAiApiPresetLabel } from './apiPresets.js';
import { bindAiApiPresetEvents, syncAiApiPresetSelect } from './apiPresetEvents.js';
import { bindConnectionTest } from './connectionTest.js';
import { resetAiApiCheckState, runAiModelsHealthCheck, syncAiModelControl } from './modelList.js';
import { aiProviderGroups, aiProviders, getAiCredentialIssue, getAiEndpointIssue, getAiProtocol, getAiProvider, getAiProviderModes, normalizeAiModelId, resolveAiEndpoint, snapshotAiConnection } from './providers.js';
import { parseAiRequestOptions } from './requestOptions.js';
import { getAiSettingsIssue } from './task.js';
import { getAiXmlScopeTag } from './matching.js';
import { formatAiRuleStatus } from '../rules/view.js';
import { getThinkingOptions, thinkingLabels } from './thinking.js';
import { customProfiles, customProfileId, customTokenField, promptOnly, resolveCustomProfile } from './customProfile.js';
import { bailianWorkspaceUrl } from './qwen.js';

const apiPresetKeys = new Set(Object.keys(normalizeAiApiPresetEntry(defaultAiRewriteSettings)));
const numericFields = {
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

function syncSamplingPreview(aiSettings) {
    $('#blai-ai-sampling-preview').text(formatAiSamplingPreview(aiSettings, { keepValuesTogether: true }));
}

function setHelpText(selector, text) {
    $(selector).text((text || '').replace(/。$/u, ''));
}

export function bindAiSettingsEvents() {
    const { extension_settings, saveSettingsDebounced } = getAppContext();
    const settings = extension_settings[extensionName];
    const resetTest = bindConnectionTest(settings);
    bindInlineHelpSlots('blai-ai-', [
        ['preset', 'API 预设'], ['thinking', '思考模式'], ['json-mode', '模型返回格式'],
    ]);
    const syncCommentProtection = () => {
        const enabled = settings.aiRewrite.protectXmlComments === true;
        $('#blai-ai-protect-comments').prop('checked', enabled);
        $('#blai-clean-comments-hint').text(enabled ? 'AI 跳过注释内容，普通程序替换仍可能修改注释' : 'AI 和程序规则都可能处理注释');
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
    const syncRequestOptionsValidation = (aiSettings) => {
        let requestOptionsError = '';
        let invalid;
        try { parseAiRequestOptions(aiSettings); }
        catch (error) {
            invalid = error.optionField || 'additional';
            requestOptionsError = error.message;
        }
        const configured = aiSettings.additionalParameters.trim() || aiSettings.excludedParameters.trim();
        $('#blai-ai-request-options-state').text(requestOptionsError ? '参数格式有误' : configured ? '已自定义' : '使用默认请求参数');
        if (requestOptionsError) $('#blai-ai-request-options').prop('open', true);
        for (const field of ['additional', 'excluded']) {
            $('#blai-ai-' + field + '-parameters').attr('aria-invalid', String(invalid === field));
        }
        $('#blai-ai-request-options-error').text(requestOptionsError).prop('hidden', !requestOptionsError);
    };
    let lastTag = defaultAiRewriteSettings.xmlScopeTag;
    const syncXmlScope = () => {
        const tag = settings.aiRewrite.xmlScopeTag;
        if (tag) lastTag = tag;
        $('#blai-ai-xml-scope').val(tag ? '<' + tag + '>' : '');
        renderDailySettings(settings);
    };
    const syncEnabledState = () => {
        const ai = settings.aiRewrite;
        const issue = getAiSettingsIssue(ai)?.code;
        const status = formatAiRuleStatus(ai, issue);
        const { startTag } = getAiXmlScopeTag(ai);
        const scope = startTag ? '仅改写 ' + startTag + ' 内的正文' : '整条消息';
        const fallback = issue && ai.autoTriggerEnabled ? ' · 可能执行程序回退' : '';
        $('#blai-ai-enabled-status').text(`${status} · ${scope}${fallback}`);
        const configure = issue && issue !== 'disabled';
        $('#blai-rule-settings-link').text(configure ? '去 AI 配置' : '净化设置')
            .attr('data-page-target', configure ? 'ai' : 'clean');
    };
    const setApiKeyVisible = (visible) => {
        $('#blai-ai-api-key').attr('type', visible ? 'text' : 'password');
        $('#blai-ai-api-key-reveal').find('i').attr('class', visible ? 'fas fa-eye-slash' : 'fas fa-eye');
    };
    const syncProviderOptions = (aiSettings) => {
        const provider = getAiProvider(aiSettings.providerId);
        const custom = provider.id === 'custom';
        const profile = custom ? resolveCustomProfile(aiSettings) : provider;
        const usePrompt = promptOnly(profile.id, custom ? profile.model : aiSettings.model);
        $('.blai-ai-custom-option').prop('hidden', !custom);
        $('#blai-ai-custom-profile').val(customProfileId(aiSettings));
        $('#blai-ai-custom-token-field').val(customTokenField(aiSettings));
        if (custom) setHelpText('#blai-ai-custom-help', '当前匹配「' + customProfiles[profile.id] + '」。只调整请求参数，保留地址、密钥和模型 ID。'
            + (usePrompt ? '使用提示词约束 JSON。' : ''));
        $('.blai-ai-json-option').prop('hidden', !provider.jsonOutput || usePrompt);
        const { modes, help } = getThinkingOptions(aiSettings);
        $('.blai-ai-thinking-option').prop('hidden', !modes.length);
        const options = document.createDocumentFragment();
        for (const value of modes) options.appendChild(new Option(thinkingLabels[value], value));
        const mode = getAiProviderModes(aiSettings).thinkingMode;
        $('#blai-ai-thinking-mode').empty().append(options).val(mode).prop('disabled', modes.length < 2);
        const fallback = modes.length && aiSettings.thinkingMode && mode !== aiSettings.thinkingMode;
        $('#blai-ai-thinking-warning').prop('hidden', !fallback)
            .text(fallback ? '当前接口不支持已保存的思考强度，实际使用「' + thinkingLabels[mode] + '」' : '');
        setHelpText('#blai-ai-thinking-help', help);
    };
    const syncConnectionUI = (aiSettings) => {
        const provider = getAiProvider(aiSettings.providerId);
        $('#blai-ai-provider').val(provider.id);
        $('.blai-ai-endpoint-option').prop('hidden', !provider.endpoints);
        const sites = document.createDocumentFragment();
        if (provider.id === 'bailian') {
            const workspace = bailianWorkspaceUrl(aiSettings.baseUrl);
            if (workspace) sites.appendChild(new Option('业务空间 · ' + new URL(workspace).hostname, workspace));
            sites.appendChild(new Option('填写业务空间域名…', 'workspace'));
        }
        for (const [url, label] of Object.entries(provider.endpoints || {})) {
            const option = new Option(label, url);
            option.disabled = Boolean(getAiEndpointIssue(provider.id, url));
            sites.appendChild(option);
        }
        $('#blai-ai-endpoint').empty().append(sites).val(aiSettings.baseUrl);
        setHelpText('#blai-ai-endpoint-help', provider.endpointHelp);
        const vertex = provider.id === 'vertexai';
        const project = vertex && aiSettings.vertexAuth !== 'express';
        $('.blai-ai-vertex-option').prop('hidden', !vertex);
        $('.blai-ai-vertex-project').prop('hidden', !project);
        $('#blai-ai-vertex-auth').val(aiSettings.vertexAuth);
        $('#blai-ai-vertex-project').val(aiSettings.vertexProject);
        $('#blai-ai-vertex-region').val(aiSettings.vertexRegion);
        $('#blai-ai-key-label').text(project ? 'OAuth 访问令牌' : 'API Key');
        $('#blai-ai-json-mode').val(aiSettings.jsonMode);
        $('#blai-ai-streaming-enabled').prop('checked', aiSettings.streamingEnabled);
        const protocol = provider.nativeProtocol && getAiProtocol(provider.id, aiSettings) === 'chat-completions'
            ? 'OpenAI 兼容对话补全' : provider.protocol;
        const details = [provider.apiName, protocol];
        if (!provider.jsonOutput) details.push('提示词约束 JSON');
        if (provider.credentialHint) details.push(provider.credentialHint);
        setHelpText('#blai-ai-provider-protocol', details.filter(Boolean).join(' · '));
        $('#blai-ai-url-auto').prop('hidden', provider.id === 'custom');
        $('#blai-ai-base-url').prop('readOnly', provider.id !== 'custom').val(aiSettings.baseUrl);
        setApiKeyVisible(false);
        $('#blai-ai-api-key').val(aiSettings.apiKey);
        $('#blai-ai-excluded-parameters').val(aiSettings.excludedParameters);
        $('#blai-ai-additional-parameters').val(aiSettings.additionalParameters);
        $('#blai-ai-http-warning').prop('hidden', isLocalHttpUrl(aiSettings.baseUrl));
        syncRequestOptionsValidation(aiSettings);
        syncAiModelControl(aiSettings, { rebuild: true });
        syncProviderOptions(aiSettings);
        resetAiApiCheckState(aiSettings);
        resetTest();
        syncEnabledState();
    };
    const syncAiRewriteSettingsUI = ({ aiOnly = false } = {}) => {
        const aiSettings = settings.aiRewrite;
        $('#blai-ai-enabled').prop('checked', aiSettings.enabled);
        $('#blai-ai-auto-trigger-enabled').prop('checked', aiSettings.autoTriggerEnabled);
        syncConnectionUI(aiSettings);
        syncXmlScope();
        syncAiApiPresetSelect(aiSettings);
        syncCommentProtection();
        for (const [id, key] of Object.entries(numericFields)) {
            const field = $(`#${id}`);
            if (!field.is(':focus')) field.val(key === 'timeoutMs' ? Math.round(aiSettings[key] / 1000) : aiSettings[key]);
        }
        syncSamplingPreview(aiSettings);
        syncPresetPromptUI(settings);
        syncPresetSaveStateUI({ aiOnly });
    };
    const updateAiRewriteSetting = (key, value) => {
        const aiSettings = settings.aiRewrite;
        if (aiSettings[key] === value) return;
        aiSettings[key] = value;
        if (key === 'model' || key === 'customProfile') {
            aiSettings.thinkingMode = getAiProviderModes(aiSettings).thinkingMode;
            syncProviderOptions(aiSettings);
        }
        const connectionChanged = ['baseUrl', 'apiKey', 'vertexProject', 'vertexRegion'].includes(key);
        if (connectionChanged && aiSettings.modelOptions.length) {
            aiSettings.modelOptions = [];
            syncAiModelControl(aiSettings, { rebuild: true });
        }
        if (key === 'baseUrl') $('#blai-ai-http-warning').prop('hidden', isLocalHttpUrl(value));
        if (key !== 'promptTemplate') syncEnabledState();
        if (key === 'enabled' || key === 'autoTriggerEnabled' || key === 'xmlScopeTag') {
            hideScopeInspection();
            if (key !== 'xmlScopeTag') renderDailySettings(settings);
        }
        if (connectionChanged) resetAiApiCheckState(aiSettings);
        if (apiPresetKeys.has(key)) resetTest();
        if (['excludedParameters', 'additionalParameters', 'streamingEnabled'].includes(key)) {
            syncRequestOptionsValidation(aiSettings);
        }
        if (apiPresetKeys.has(key)) syncAiApiPresetLabel(aiSettings);
        if (key === 'promptTemplate') syncPresetSaveStateUI({ aiOnly: true });
        const affectsPreview = key === 'apiKey' ? aiSettings.providerId === 'minimax' : !['baseUrl', 'xmlScopeTag'].includes(key);
        if (apiPresetKeys.has(key) && affectsPreview) syncSamplingPreview(aiSettings);
        saveSettingsDebounced();
    };
    const setPromptExpanded = (expanded) => {
        const label = expanded ? '收起提示词' : '展开提示词';
        $('#blai-ai-prompt').prop('hidden', !expanded);
        $('#blai-ai-prompt-toggle').attr('aria-expanded', String(expanded)).attr('aria-label', label).attr('title', label);
    };
    const defaultPrompt = () => isBuiltinPreset(settings.activePreset) ? buildBuiltinPresetPrompt() : defaultAiRewriteSettings.promptTemplate;
    $(document).off('click', '#blai-prompt-default-view').on('click', '#blai-prompt-default-view', () => showRiskInfoModal(defaultPrompt()));
    $(document).off('click', '#blai-prompt-default-reset').on('click', '#blai-prompt-default-reset', async () => {
        const { activePreset, aiRewrite } = settings;
        const before = aiRewrite.promptTemplate;
        if (!await confirmAction('恢复当前规则集的默认改写提示词？现有提示词将被替换')) return;
        if (settings.activePreset !== activePreset || aiRewrite !== settings.aiRewrite || before !== aiRewrite.promptTemplate) return;
        $('#blai-ai-prompt').val(defaultPrompt());
        updateAiRewriteSetting('promptTemplate', defaultPrompt());
    });
    let promptDraft;
    const openAiPromptEditor = () => {
        const { activePreset, aiRewrite } = settings;
        const initial = aiRewrite.promptTemplate || defaultAiRewriteSettings.promptTemplate;
        promptDraft = { activePreset, initial, before: aiRewrite.promptTemplate };
        $('#blai-ai-prompt-expanded').val(initial);
        openModal('#blai-ai-prompt-modal', {
            focusSelector: '#blai-ai-prompt-expanded',
            guardClose: true,
            onRequestClose: () => closeAiPromptEditor(),
            onDispose: () => { promptDraft = null; },
        });
    };
    const closeAiPromptEditor = async (applied = false) => {
        const draft = promptDraft;
        const value = $('#blai-ai-prompt-expanded').val();
        if (!applied && draft && value !== draft.initial) {
            const discard = await showRiskConfirmModal('放弃未应用的规则集提示词修改？',
                { cancelLabel: '继续编辑', confirmLabel: '放弃修改' });
            if (!discard || draft !== promptDraft || value !== $('#blai-ai-prompt-expanded').val()) return;
        }
        closeModal('#blai-ai-prompt-modal');
    };
    const openParameterHelp = (button) => {
        openModal('#blai-ai-generation-modal', {
            focusSelector: '#blai-ai-generation-modal-close',
            onDispose: () => $(button).attr('aria-expanded', 'false'),
        });
        $(button).attr('aria-expanded', 'true');
        const pane = document.getElementById('blai-ai-generation-modal-body');
        if (pane) {
            const hint = document.getElementById('blai-ai-max-retries-help');
            pane.scrollTop = button.id === 'blai-ai-generation-open' && hint ? hint.previousElementSibling.offsetTop - pane.firstElementChild.offsetTop : 0;
        }
    };
    const applyAiPromptEditor = () => {
        if (promptDraft && (settings.activePreset !== promptDraft.activePreset
            || settings.aiRewrite.promptTemplate !== promptDraft.before)) {
            showToast('规则集或提示词已变化，请复制需要保留的内容后重新打开编辑');
            return;
        }
        const value = String($('#blai-ai-prompt-expanded').val() || defaultAiRewriteSettings.promptTemplate);
        setPromptExpanded(true);
        $('#blai-ai-prompt').val(value);
        updateAiRewriteSetting('promptTemplate', value);
        closeAiPromptEditor(true);
    };
    const providers = document.createDocumentFragment();
    providers.appendChild(new Option(aiProviders.custom.label, aiProviders.custom.id));
    for (const [region, templates] of Object.entries(aiProviderGroups)) {
        const group = document.createElement('optgroup');
        group.label = region;
        for (const { id, label } of Object.values(templates)) group.appendChild(new Option(label, id));
        providers.appendChild(group);
    }
    $('#blai-ai-provider').empty().append(providers);
    const profiles = document.createDocumentFragment();
    for (const [id, label] of Object.entries(customProfiles)) profiles.appendChild(new Option(label, id));
    $('#blai-ai-custom-profile').empty().append(profiles);
    syncAiRewriteSettingsUI();
    bindAiApiPresetEvents(() => syncAiRewriteSettingsUI({ aiOnly: true }));

    $(document).off('change', '#blai-ai-enabled').on('change', '#blai-ai-enabled', function() {
        const enabled = $(this).prop('checked') === true;
        const aiSettings = settings.aiRewrite;
        aiSettings.enabledDefaultApplied = true;
        updateAiRewriteSetting('enabled', enabled);
    });

    $(document).off('change', '#blai-ai-auto-trigger-enabled').on('change', '#blai-ai-auto-trigger-enabled', function() {
        updateAiRewriteSetting('autoTriggerEnabled', $(this).prop('checked') === true);
    });

    $(document).off('change', '#blai-ai-streaming-enabled').on('change', '#blai-ai-streaming-enabled', function() {
        updateAiRewriteSetting('streamingEnabled', $(this).prop('checked') === true);
    });

    $(document).off('change', '#blai-ai-custom-token-field').on('change', '#blai-ai-custom-token-field', function() {
        if (settings.aiRewrite.providerId !== 'custom') return;
        updateAiRewriteSetting('customTokenField', customTokenField({ providerId: 'custom', customTokenField: $(this).val() }));
    });

    $(document).off('change', '#blai-ai-custom-profile').on('change', '#blai-ai-custom-profile', function() {
        if (settings.aiRewrite.providerId !== 'custom') return;
        updateAiRewriteSetting('customProfile', customProfileId({ providerId: 'custom', customProfile: $(this).val() }));
    });

    $(document).off('change', '#blai-ai-thinking-mode, #blai-ai-json-mode').on('change', '#blai-ai-thinking-mode, #blai-ai-json-mode', function() {
        const ai = settings.aiRewrite;
        const key = this.id === 'blai-ai-thinking-mode' ? 'thinkingMode' : 'jsonMode';
        if (key === 'thinkingMode' ? !getThinkingOptions(ai).modes.includes($(this).val()) : !getAiProvider(ai.providerId).jsonOutput) return;
        updateAiRewriteSetting(key, getAiProviderModes({ ...ai, [key]: $(this).val() })[key]);
        if (key === 'thinkingMode') $('#blai-ai-thinking-warning').prop('hidden', true).text('');
    });

    $(document).off('input change', '#blai-ai-excluded-parameters, #blai-ai-additional-parameters').on('input change', '#blai-ai-excluded-parameters, #blai-ai-additional-parameters', function() {
        const key = this.id === 'blai-ai-excluded-parameters' ? 'excludedParameters' : 'additionalParameters';
        updateAiRewriteSetting(key, String($(this).val() || ''));
    });

    $(document).off('input change', '#blai-ai-vertex-project, #blai-ai-vertex-region').on('input change', '#blai-ai-vertex-project, #blai-ai-vertex-region', function(event) {
        if (settings.aiRewrite.providerId !== 'vertexai') return;
        const key = this.id === 'blai-ai-vertex-project' ? 'vertexProject' : 'vertexRegion';
        const value = String($(this).val() || '').trim() || (key === 'vertexRegion' ? 'global' : '');
        updateAiRewriteSetting(key, value);
        if (event.type === 'change') $(this).val(value);
    });

    const connectionSelectors = '#blai-ai-provider, #blai-ai-vertex-auth, #blai-ai-endpoint';
    $(document).off('change', connectionSelectors).on('change', connectionSelectors, async function() {
        const aiSettings = settings.aiRewrite;
        const { providerId, activeApiPreset, baseUrl, vertexAuth } = aiSettings;
        const current = getAiProvider(providerId);
        const selected = $(this).val();
        const next = this.id === 'blai-ai-provider' ? getAiProvider(selected) : current;
        const connection = { providerId: next.id };
        let previous = current.id, label = next.label;
        if (this.id === 'blai-ai-endpoint') {
            if (!current.endpoints || baseUrl === selected) return;
            previous = baseUrl;
            $(this).val(previous);
            if (current.id === 'bailian' && selected === 'workspace') {
                const host = prompt('请粘贴百炼业务空间的 API Host，例如 llm-xxx.cn-beijing.maas.aliyuncs.com');
                if (!host) return;
                connection.baseUrl = bailianWorkspaceUrl(host);
                if (!connection.baseUrl) {
                    showToast('无法识别百炼业务空间域名，已保留原连接。请从控制台复制 API Host。');
                    return;
                }
                if (connection.baseUrl === baseUrl) return;
                label += ' · ' + new URL(connection.baseUrl).hostname;
            } else {
                if (!Object.hasOwn(current.endpoints, selected) || getAiEndpointIssue(current.id, selected)) return;
                label += ' · ' + current.endpoints[selected];
                connection.baseUrl = selected;
            }
        } else if (this.id === 'blai-ai-vertex-auth') {
            if (current.id !== 'vertexai' || vertexAuth === selected) return;
            previous = vertexAuth;
            label += ' · ' + selected;
            connection.vertexAuth = selected;
        } else if (next.id === current.id) return;
        if (aiSettings.apiKey || aiSettings.model || aiSettings.modelOptions.length
            || aiSettings.additionalParameters || aiSettings.excludedParameters
            || aiSettings.vertexProject || (current.id === 'custom' && aiSettings.baseUrl)) {
            $(this).val(previous);
            if (!await confirmAction(`切换到「${label}」将替换当前地址并清空 API Key 或令牌、项目设置、模型列表、所选模型和高级请求参数。已保存的 API 预设不受影响，是否继续？`)) return;
            if (settings.aiRewrite !== aiSettings || aiSettings.providerId !== providerId || aiSettings.activeApiPreset !== activeApiPreset
                || aiSettings.baseUrl !== baseUrl || aiSettings.vertexAuth !== vertexAuth) return;
        }
        // A new connection must not overwrite the last preset on save. Allow reselecting it directly.
        Object.assign(aiSettings, snapshotAiConnection({
            ...connection,
            streamingEnabled: next.id !== 'deepseek' && aiSettings.streamingEnabled,
        }), { activeApiPreset: '', modelOptions: [] });
        syncConnectionUI(aiSettings);
        syncAiApiPresetSelect(aiSettings);
        syncSamplingPreview(aiSettings);
        saveSettingsDebounced();
    });

    $(document).off('input change', '#blai-ai-base-url').on('input change', '#blai-ai-base-url', function(event) {
        const provider = getAiProvider(settings.aiRewrite.providerId);
        if (provider.id !== 'custom') {
            $(this).val(settings.aiRewrite.baseUrl);
            return;
        }
        const value = String($(this).val() || '').trim();
        updateAiRewriteSetting('baseUrl', value);
        if (event.type === 'change') $(this).val(value);
    });

    $(document).off('change', '#blai-ai-protect-comments').on('change', '#blai-ai-protect-comments', function() {
        updateAiRewriteSetting('protectXmlComments', $(this).prop('checked') === true);
        syncCommentProtection();
    });

    const scopeModes = '#blai-clean-body-only, #blai-clean-body-whole';
    $(document).off('click', scopeModes).on('click', scopeModes, function() {
        updateAiRewriteSetting('xmlScopeTag', this.id === 'blai-clean-body-only' ? lastTag : '');
        syncXmlScope();
    });

    $(document).off('click', '#blai-clean-migration-ok').on('click', '#blai-clean-migration-ok', () => {
        settings.aiRewrite.scopeMigrationSeen = true;
        $('#blai-clean-migration').prop('hidden', true);
        saveSettingsDebounced();
    });

    $(document).off('change blur', '#blai-ai-xml-scope').on('change blur', '#blai-ai-xml-scope', function() {
        const rawValue = String($(this).val() || '').trim();
        if (rawValue) {
            const parsed = parseScopeTagInput(rawValue);
            if (parsed.ok) updateAiRewriteSetting('xmlScopeTag', parsed.value.tagName);
            else showToast(`正文标签无效：${parsed.error?.message || '请填写标签名'}`);
        } else {
            updateAiRewriteSetting('xmlScopeTag', '');
        }
        syncXmlScope();
    });

    $(document).off('input change', '#blai-ai-api-key').on('input change', '#blai-ai-api-key', function(event) {
        const input = $(this).val();
        const { providerId, baseUrl, apiKey } = resolveAiEndpoint({ ...settings.aiRewrite, apiKey: input });
        if (!apiKey && String(input).trim() && event.type === 'change') {
            showToast(getAiCredentialIssue(providerId, baseUrl, input) || '当前地址与供应商不符，请重新选择连接。');
        }
        updateAiRewriteSetting('apiKey', apiKey);
        if (event.type === 'change') $(this).val(apiKey);
    });

    $(document).off('change', '#blai-ai-model').on('change', '#blai-ai-model', function() {
        const value = String($(this).val() || '').trim();
        if (!value) {
            const $manual = $('#blai-ai-model-manual');
            $manual.prop('hidden', false).val(String(settings.aiRewrite.model || '').trim()).trigger('focus');
            return;
        }
        updateAiRewriteSetting('model', value);
        syncAiModelControl(settings.aiRewrite);
    });

    $(document).off('input change', '#blai-ai-model-manual').on('input change', '#blai-ai-model-manual', function(event) {
        updateAiRewriteSetting('model', normalizeAiModelId(settings.aiRewrite.providerId, $(this).val()));
        if (event.type === 'change') syncAiModelControl(settings.aiRewrite);
    });

    for (const field of ['additional', 'excluded']) {
        const clear = '#blai-ai-clear-' + field;
        $(document).off('click', clear).on('click', clear, () => {
            $('#blai-ai-' + field + '-parameters').val('');
            updateAiRewriteSetting(field + 'Parameters', '');
        });
    }

    const resetButtons = '#blai-ai-reset-generation, #blai-ai-reset-request';
    $(document).off('click', resetButtons).on('click', resetButtons, async function() {
        const sampling = this.id === 'blai-ai-reset-generation';
        const label = sampling ? '生成参数' : '请求设置中的四个数值';
        const before = settings.aiRewrite;
        const profile = before.activeApiPreset;
        if (!await confirmAction('恢复' + label + '的默认值？不会改动连接、高级请求参数或已保存的预设。')) return;
        if (before !== settings.aiRewrite || before.activeApiPreset !== profile) return;
        const generation = new Set(Object.keys(normalizeAiSamplingSettings()));
        for (const [id, key] of Object.entries(numericFields)) {
            if (generation.has(key) !== sampling) continue;
            const value = defaultAiRewriteSettings[key];
            before[key] = value;
            $('#' + id).val(key === 'timeoutMs' ? value / 1000 : value);
        }
        resetTest();
        syncSamplingPreview(before);
        syncAiApiPresetLabel(before);
        syncEnabledState();
        saveSettingsDebounced();
    });

    const numericSelector = Object.keys(numericFields).map(id => `#${id}`).join(', ');
    $(document).off('input change', numericSelector).on('input change', numericSelector, function(event) {
        const key = numericFields[this.id];
        const value = Number($(this).val());
        const raw = key === 'timeoutMs' ? Math.round(value) * 1000 : value;
        const normalizedValue = normalizeAiGenerationSettings({ [key]: raw })[key];
        updateAiRewriteSetting(key, normalizedValue);
        if (event.type === 'change') $(this).val(key === 'timeoutMs' ? normalizedValue / 1000 : normalizedValue);
    });

    $(document).off('input change', '#blai-ai-prompt').on('input change', '#blai-ai-prompt', function(event) {
        const value = String($(this).val() || defaultAiRewriteSettings.promptTemplate);
        updateAiRewriteSetting('promptTemplate', value);
        if (event.type === 'change') $(this).val(value);
    });

    $(document).off('click', '#blai-ai-prompt-toggle').on('click', '#blai-ai-prompt-toggle', function() {
        setPromptExpanded($('#blai-ai-prompt').prop('hidden') === true);
    });

    $(document).off('click', '#blai-ai-prompt-expand').on('click', '#blai-ai-prompt-expand', function(e) {
        e.preventDefault();
        openAiPromptEditor();
    });

    const helpButtons = '#blai-ai-generation-open, #blai-ai-sampling-open';
    $(document).off('click', helpButtons).on('click', helpButtons, function(e) {
        e.preventDefault();
        openParameterHelp(this);
    });

    $(document).off('click', '#blai-ai-generation-modal-close, #blai-ai-generation-modal-done').on('click', '#blai-ai-generation-modal-close, #blai-ai-generation-modal-done', function(e) {
        e.preventDefault();
        closeModal('#blai-ai-generation-modal');
    });

    $(document).off('click', '#blai-ai-prompt-modal-close, #blai-ai-prompt-modal-cancel').on('click', '#blai-ai-prompt-modal-close, #blai-ai-prompt-modal-cancel', function(e) {
        e.preventDefault();
        closeAiPromptEditor();
    });

    $(document).off('click', '#blai-ai-prompt-modal-apply').on('click', '#blai-ai-prompt-modal-apply', function(e) {
        e.preventDefault();
        applyAiPromptEditor();
    });

    $(document).off('keydown', '#blai-ai-prompt-expanded').on('keydown', '#blai-ai-prompt-expanded', function(e) {
        if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 's') {
            e.preventDefault();
            applyAiPromptEditor();
        }
    });

    $(document).off('click', '#blai-ai-api-key-reveal').on('click', '#blai-ai-api-key-reveal', function(e) {
        e.preventDefault();
        setApiKeyVisible($('#blai-ai-api-key').attr('type') === 'password');
    });

    $(document).off('click', '#blai-ai-api-key-clear').on('click', '#blai-ai-api-key-clear', function(e) {
        e.preventDefault();
        $('#blai-ai-api-key').val('');
        setApiKeyVisible(false);
        updateAiRewriteSetting('apiKey', '');
        showToast('已清空当前凭据，已保存的预设未修改');
    });

    $(document).off('click', '#blai-ai-model-fetch').on('click', '#blai-ai-model-fetch', async function(e) {
        e.preventDefault();
        const before = settings.aiRewrite.model;
        const ok = await runAiModelsHealthCheck(settings);
        if (ok && before !== settings.aiRewrite.model) resetTest();
        if (ok) {
            syncEnabledState();
            syncProviderOptions(settings.aiRewrite);
            syncSamplingPreview(settings.aiRewrite);
        }
        return ok;
    });

    if (settings.enableVisualDiff === false) {
        settings.enableVisualDiff = true;
        saveSettingsDebounced();
        injectDiffButtons();
    }
}
