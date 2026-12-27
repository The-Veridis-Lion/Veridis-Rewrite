/** Owns model discovery, connection status and model selection for the AI settings form. */
import { getAppContext } from '../host/appContext.js';
import { logger } from '../log.js';
import { safeAiRequestError } from './debug.js';
import { requestAiModelListViaProxy } from './isolatedRequest.js';
import { isLukerHost } from '../integrations/luker.js';
import { waitForTavernHelperModelApi } from '../integrations/tavernHelper.js';
import { normalizeAiModelOptions, syncAiApiPresetLabel } from './apiPresets.js';
import { getAiEndpointIssue, getAiProvider, resolveAiEndpoint } from './providers.js';
import { getVertexIssue, vertexSettings } from './vertex.js';

let aiApiCheckSequence = 0;

function setAiApiCheckState(state, title = '') {
    const connectionLabels = {
        idle: '模型列表尚未刷新',
        checking: '正在获取模型列表',
        ok: title,
        failed: title,
        missing: title,
        manual: '请手动填写模型 ID',
    };
    $('#blai-ai-connection-status')
        .attr('data-state', state)
        .text(connectionLabels[state]);
    $('#blai-ai-model-fetch')
        .toggleClass('accent', state === 'ok')
        .prop('disabled', state === 'checking' || state === 'manual')
        .attr('title', title || (isLukerHost() ? '通过宿主拉取模型列表，不发送聊天消息' : '通过酒馆助手拉取模型列表，不发送聊天消息'))
        .attr('aria-label', state === 'checking' ? '正在刷新模型列表' : '刷新模型列表');
    $('#blai-ai-model-fetch i').toggleClass('fa-spin', state === 'checking');
}

function checkConnection(aiSettings) {
    const { providerId, baseUrl: apiurl, apiKey: key } = resolveAiEndpoint(aiSettings);
    const endpointIssue = getAiEndpointIssue(providerId, apiurl);
    if (endpointIssue) {
        setAiApiCheckState('missing', endpointIssue);
        return null;
    }
    if (providerId === 'vertexai') {
        if (!isLukerHost() || aiSettings.vertexAuth === 'express') {
            setAiApiCheckState('manual', '当前 Vertex AI 连接请手动填写 Gemini 模型 ID。');
            return null;
        }
        const issue = getVertexIssue(aiSettings);
        if (issue) {
            setAiApiCheckState('missing', issue);
            return null;
        }
    }
    if (!apiurl || !key.trim()) {
        setAiApiCheckState('missing', !apiurl ? '请填写接口地址' : '请填写当前站点的 API Key');
        return null;
    }
    return { providerId, apiurl, key, ...vertexSettings(aiSettings) };
}

export function resetAiApiCheckState(aiSettings) {
    aiApiCheckSequence += 1;
    if (checkConnection(aiSettings)) setAiApiCheckState('idle');
}

function showFetchedModels({ model, modelOptions }) {
    const selected = String(model || '').trim();
    const hint = selected && !modelOptions.includes(selected) ? ` · 当前模型不在列表中（${selected}）` : '';
    setAiApiCheckState('ok', `已获取 ${modelOptions.length} 个模型${hint}`);
}

export function syncAiModelControl(aiSettings, { rebuild = false } = {}) {
    const $select = $('#blai-ai-model');
    const $manual = $('#blai-ai-model-manual');
    const { modelOptions } = aiSettings;
    const editing = $manual.is(':focus');
    if (rebuild) {
        const custom = getAiProvider(aiSettings.providerId).id === 'custom';
        if (custom && modelOptions.length && !aiSettings.model && !editing) {
            aiSettings.model = modelOptions[0];
            getAppContext().saveSettingsDebounced();
        }
        const fragment = document.createDocumentFragment();
        const recommended = aiSettings.providerId === 'deepseek' ? 'deepseek-flash' : '';
        if (modelOptions.includes(recommended)) fragment.appendChild(new Option(recommended + '（推荐）', recommended));
        for (const model of modelOptions) {
            if (model !== recommended) fragment.appendChild(new Option(model, model));
        }
        if (modelOptions.length) fragment.appendChild(new Option(aiSettings.model ? '手动填写其他模型…' : '请选择模型或手动填写…', ''));
        $select.empty().append(fragment).prop('hidden', !modelOptions.length);
    }
    const selected = !editing && modelOptions.includes(aiSettings.model);
    $select.val(selected ? aiSettings.model : '');
    $manual.prop('hidden', selected);
    if (!editing) $manual.val(aiSettings.model);
    if (!rebuild && $('#blai-ai-connection-status').attr('data-state') === 'ok') showFetchedModels(aiSettings);
}

export async function runAiModelsHealthCheck(settings) {
    const connection = checkConnection(settings.aiRewrite);
    if (!connection) return false;
    const { providerId, apiurl, key } = connection;
    const usesNativeModelList = isLukerHost();
    const requestId = ++aiApiCheckSequence;
    // Ruleset switches can replace aiRewrite without changing the connection.
    const isCurrentCheck = () => {
        if (requestId !== aiApiCheckSequence) return false;
        const current = settings.aiRewrite;
        const endpoint = resolveAiEndpoint(current);
        const vertex = vertexSettings(current);
        if (endpoint.providerId === providerId
            && endpoint.baseUrl === apiurl && endpoint.apiKey === key
            && vertex.vertexAuth === connection.vertexAuth && vertex.vertexProject === connection.vertexProject
            && vertex.vertexRegion === connection.vertexRegion) return true;
        resetAiApiCheckState(current);
        return false;
    };
    setAiApiCheckState('checking', `正在${usesNativeModelList ? '通过宿主' : '通过酒馆助手'}从 ${apiurl} 拉取模型列表；不会发送聊天消息。`);
    const tavernHelper = usesNativeModelList ? null : await waitForTavernHelperModelApi();
    if (!isCurrentCheck()) return false;
    if (!usesNativeModelList && !tavernHelper) {
        setAiApiCheckState('failed', 'TavernHelper.getModelList 不可用，请更新或启用酒馆助手。');
        return false;
    }
    try {
        const options = usesNativeModelList
            ? await requestAiModelListViaProxy(connection)
            : await tavernHelper.getModelList({ apiurl: getAiProvider(providerId).compatibleUrl || apiurl, key });
        if (!isCurrentCheck()) return false;
        const modelIds = normalizeAiModelOptions(options, providerId);
        if (!modelIds.length) {
            setAiApiCheckState('failed', '未拉取到可用模型，请检查配置或手动填写模型。');
            return false;
        }
        settings.aiRewrite.modelOptions = modelIds;
        getAppContext().saveSettingsDebounced();
        syncAiModelControl(settings.aiRewrite, { rebuild: true });
        syncAiApiPresetLabel(settings.aiRewrite);
        showFetchedModels(settings.aiRewrite);
        return true;
    } catch (error) {
        if (!isCurrentCheck()) return false;
        const reason = safeAiRequestError(error).message;
        setAiApiCheckState('failed', `模型列表获取失败 · ${reason}，也可手填模型 ID`);
        logger.warn(`${usesNativeModelList ? '宿主' : '酒馆助手'}模型列表拉取失败`, reason);
        return false;
    }
}
