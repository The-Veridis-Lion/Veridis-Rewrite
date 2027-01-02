/** Owns rewrite request config, transport selection, cancellation, and request errors; runtime owns orchestration and retries. */
import { normalizeAiSamplingSettings } from '../settings/defaults.js';
import { logger } from '../log.js';
import { recordAiRewriteDebug } from './debug.js';
import { recordAiCommunicationFailure, recordAiCommunicationSuccess, snapshotAiCommunicationRequest } from './communicationMonitor.js';
import { aiRewriteProxyEndpoint, buildAiRewriteProxyBody, hasRuleRouter, requestAiRewriteViaProxy } from './isolatedRequest.js';
import { buildAdditionalApiParams } from './additionalParameters.js';
import { isTauriTavernHost } from '../integrations/tauriTavern.js';
import { adaptProviderRequest } from './providers.js';
import { AiRewriteResponseFormatError } from './response.js';
import { getAppContext } from '../host/appContext.js';

export function getAiRewriteTransport({ provider } = {}) {
    const named = provider && provider !== 'custom';
    return named || isTauriTavernHost() || hasRuleRouter() ? 'sillytavern-chat-completions-proxy' : 'tavern-helper-custom-api';
}

export function buildAiRewriteGenerateRawConfig(prompt, aiSettings = {}, generationId = '') {
    const sampling = normalizeAiSamplingSettings(aiSettings);
    const customIncludeBody = {
        response_format: { type: 'json_object' },
    };
    const customApi = {
        apiurl: String(aiSettings.baseUrl || '').trim(),
        key: String(aiSettings.apiKey || ''),
        model: String(aiSettings.model || '').trim(),
        source: 'custom',
        temperature: sampling.temperature,
        top_p: sampling.topP,
        top_k: sampling.topK,
        frequency_penalty: sampling.frequencyPenalty,
        presence_penalty: sampling.presencePenalty,
        max_tokens: sampling.maxTokens > 0 ? sampling.maxTokens : 'unset',
        custom_include_body: customIncludeBody,
    };

    if (sampling.repetitionPenalty !== 1) customIncludeBody.repetition_penalty = sampling.repetitionPenalty;
    const {
        custom_include_body: additional = {},
        custom_exclude_body: excluded = [],
        custom_include_headers: headers,
    } = buildAdditionalApiParams(aiSettings);
    if (headers) customApi.custom_include_headers = headers;
    Object.assign(customIncludeBody, additional);
    for (const field of excluded) delete customIncludeBody[field];
    if (excluded.length) customApi.custom_exclude_body = excluded;
    const named = aiSettings.provider && aiSettings.provider !== 'custom';
    if (named) adaptProviderRequest(customApi, aiSettings);

    return {
        ...(named ? { provider: aiSettings.provider } : {}),
        ...(getAiRewriteTransport(aiSettings) === 'tavern-helper-custom-api' ? { should_return_reasoning: true } : {}),
        generation_id: String(generationId || ''),
        ordered_prompts: [{ role: 'user', content: String(prompt ?? '') }],
        should_stream: aiSettings.streamingEnabled === true,
        custom_api: customApi,
    };
}

export function getTavernHelperGenerationApi() {
    const direct = globalThis?.TavernHelper;
    if (direct && typeof direct.generateRaw === 'function') return direct;
    try {
        const parentApi = globalThis?.parent?.TavernHelper;
        if (parentApi && typeof parentApi.generateRaw === 'function') return parentApi;
    } catch {
        // Cross-window access can fail outside the SillyTavern host.
    }
    return null;
}

export async function callTavernHelperGenerateRaw(requestConfig, signal, transport = getAiRewriteTransport(requestConfig)) {
    signal?.throwIfAborted();
    if (transport === 'sillytavern-chat-completions-proxy') {
        return requestAiRewriteViaProxy(requestConfig, signal);
    }
    const tavernHelper = getTavernHelperGenerationApi();
    if (!tavernHelper) throw new Error('TavernHelper.generateRaw 不可用');
    const detach = exposeHelperJsonMode(requestConfig, signal);
    try {
        return readHelperText(await tavernHelper.generateRaw(requestConfig));
    } finally {
        detach?.();
    }
}

// The helper puts response_format inside YAML. Mirror JSON mode for request
// observers before fetch, without imposing json_schema on the provider.
function exposeHelperJsonMode(config, signal) {
    const { eventSource, event_types } = getAppContext();
    const event = event_types?.CHAT_COMPLETION_SETTINGS_READY;
    const prompt = config.ordered_prompts?.[0]?.content;
    if (!event || !eventSource?.on || !eventSource?.removeListener || !prompt
        || config.custom_api?.custom_include_body?.response_format?.type !== 'json_object') return;
    const mark = body => {
        if (body?.chat_completion_source !== 'custom' || body.model !== config.custom_api.model
            || body.response_format || body.json_schema || body.messages?.length !== 1
            || typeof body.custom_include_body !== 'string' || !body.custom_include_body.includes('json_object')) return;
        const message = body.messages[0];
        if (message?.role === 'user' && message.content === prompt) {
            body.response_format = { type: 'json_object' };
        }
    };
    const detach = () => {
        eventSource.removeListener(event, mark);
        signal?.removeEventListener('abort', detach);
    };
    eventSource.on(event, mark);
    signal?.addEventListener('abort', detach, { once: true });
    return detach;
}

// Only the final assistant text belongs in the parser and communication log.
// Older helpers return a string. Newer helpers can return GenerateDetailedResult.
function readHelperText(reply) {
    if (reply?.error || reply?.refusal) {
        throw new AiRewriteResponseFormatError('酒馆助手返回错误或拒绝了请求，未应用改写。');
    }
    if (reply?.tool_calls?.length) {
        throw new AiRewriteResponseFormatError('酒馆助手返回了未完成的工具调用，未取得最终改写。');
    }
    let content = typeof reply === 'string' || Array.isArray(reply) ? reply : reply?.content ?? reply?.output_text;
    if (Array.isArray(content)) {
        content = content.map(block => {
            if (block?.type === 'reasoning' || block?.type === 'thinking') return '';
            if ((block?.type === 'text' || block?.type === 'output_text') && typeof block.text === 'string') return block.text;
            throw new AiRewriteResponseFormatError('酒馆助手返回了不支持的正文片段，未应用改写。');
        }).join('');
    }
    if (typeof content !== 'string' || !content.trim()) {
        throw new AiRewriteResponseFormatError(reply?.reasoning
            ? '酒馆助手仅返回了思考内容，缺少改写正文。请检查模型输出和令牌上限。'
            : '酒馆助手未返回改写正文。请检查接口是否返回了包含改写结果的 JSON 正文。');
    }
    return content;
}

export function stopTavernHelperGeneration(generationId) {
    const tavernHelper = getTavernHelperGenerationApi();
    if (!tavernHelper || typeof tavernHelper.stopGenerationById !== 'function' || !generationId) return;
    try {
        tavernHelper.stopGenerationById(generationId);
    } catch (error) {
        logger.warn(`停止酒馆助手自定义 API 改写请求失败：${generationId}`, error);
    }
}

// Some host adapters merely request cancellation and never settle their
// generation promise. Give abort a short bounded opportunity to settle,
// then stop waiting without silently dispatching a second billable request.
export class AiRewriteRequestUnsettledError extends Error {
    constructor(reason) {
        super(reason === 'timeout'
            ? '请求超时，尚无法确认上一笔请求已结束；已停止自动重试，请核对通信记录后再手动重试。'
            : '请求已取消，尚无法确认上一笔请求已结束；已停止等待。');
        this.name = 'AiRewriteRequestUnsettledError';
    }
}
export function isAiRewriteRequestUnsettledError(error) {
    return error instanceof AiRewriteRequestUnsettledError || error?.name === 'AiRewriteRequestUnsettledError';
}
export function waitForAiRewriteSettlement(operation, signal) {
    if (!signal) return Promise.resolve(operation);
    return new Promise((resolve, reject) => {
        let settled = false, grace;
        const finish = (callback, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(grace);
            signal.removeEventListener('abort', onAbort);
            callback(value);
        };
        function onAbort() {
            grace = setTimeout(() => finish(reject, new AiRewriteRequestUnsettledError(signal.reason)), 250);
        }
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
        // Always attach both handlers: an eventual abandoned response/rejection
        // is consumed and cannot be applied or create an unhandled rejection.
        Promise.resolve(operation).then(value => {
            if (signal.aborted) {
                const error = new Error('请求已取消');
                error.name = 'AbortError';
                finish(reject, error);
            } else finish(resolve, value);
        }, error => finish(reject, error));
    });
}

export class AiRewriteRequestFormatError extends Error {
    constructor(message, cause = null) {
        super(message);
        this.name = 'AiRewriteRequestFormatError';
        if (cause) this.cause = cause;
    }
}

export function isAiRewriteRequestFormatError(error) {
    return error instanceof AiRewriteRequestFormatError
        || error?.name === 'AiRewriteRequestFormatError';
}

export function isBadRequestError(error) {
    const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
    if (status === 400) return true;
    return /(?:bad request|http\s*400)/i.test(String(error?.message || ''));
}

export async function requestAiRewrite(prompt, aiSettings, signal, task = null) {
    const transport = getAiRewriteTransport(aiSettings);
    const isolated = transport === 'sillytavern-chat-completions-proxy';
    const endpoint = isolated ? aiRewriteProxyEndpoint : 'TavernHelper.generateRaw';
    const tavernHelper = getTavernHelperGenerationApi();
    if (!isolated && !tavernHelper) throw new Error('TavernHelper.generateRaw 不可用');
    const requestStartedAt = Date.now();
    const helperGenerationId = task?.automatic === true
        ? `veridis-ai-rewrite-${task.generationId}-${requestStartedAt}`
        : `veridis-ai-rewrite-manual-${Number.isInteger(task?.index) ? task.index : 'message'}-${requestStartedAt}`;
    const requestConfig = buildAiRewriteGenerateRawConfig(prompt, aiSettings, helperGenerationId);
    const sampling = normalizeAiSamplingSettings(aiSettings);
    const startedAt = requestStartedAt;
    const communicationContext = task ? {
        generationId: task.generationId || '',
        chatId: task.chatId || '',
        startedAtMs: task.startedAtMs,
    } : undefined;
    recordAiRewriteDebug('fetch-start', {
        endpoint,
        transport,
        helperGenerationId,
        model: aiSettings.model,
        apiSource: requestConfig.provider || 'custom',
        responseFormat: requestConfig.custom_api.custom_include_body.response_format?.type || 'text',
        sampling: {
            temperature: sampling.temperature,
            topP: sampling.topP,
            topK: sampling.topK,
            frequencyPenalty: sampling.frequencyPenalty,
            presencePenalty: sampling.presencePenalty,
            repetitionPenalty: sampling.repetitionPenalty,
            maxTokens: sampling.maxTokens,
        },
        promptLength: String(prompt || '').length,
        timeoutMs: aiSettings.timeoutMs,
        generationId: task?.generationId || '',
        chatId: task?.chatId || '',
        index: Number.isInteger(task?.index) ? task.index : null,
        source: task?.scheduleSource || '',
    });
    const stopGeneration = () => {
        if (isolated) return; // The proxy request uses this request's AbortSignal directly.
        try {
            Promise.resolve(tavernHelper.stopGenerationById?.(helperGenerationId)).catch(error => {
                logger.warn('停止酒馆助手自定义 API 改写请求失败', error);
            });
        } catch (error) {
            logger.warn('停止酒馆助手自定义 API 改写请求失败', error);
        }
    };
    signal?.addEventListener?.('abort', stopGeneration, { once: true });
    try {
        const requestJson = snapshotAiCommunicationRequest(isolated ? buildAiRewriteProxyBody(requestConfig) : requestConfig);
        const communicationStartedAt = Date.now();
        let content;
        try {
            content = await waitForAiRewriteSettlement(
                callTavernHelperGenerateRaw(requestConfig, signal, transport), signal);
            if (signal?.aborted) {
                const abortError = new Error('请求已取消');
                abortError.name = 'AbortError';
                throw abortError;
            }
        } catch (error) {
            recordAiCommunicationFailure({
                context: communicationContext,
                startedAt: communicationStartedAt,
                endedAt: Date.now(),
                requestJson,
                endpoint,
                error,
            });
            throw error;
        }
        recordAiCommunicationSuccess({
            context: communicationContext,
            startedAt: communicationStartedAt,
            endedAt: Date.now(),
            requestJson,
            endpoint,
            response: content,
        });
        if (signal?.aborted) {
            const abortError = new Error('请求已取消');
            abortError.name = 'AbortError';
            throw abortError;
        }
        recordAiRewriteDebug('fetch-response', {
            endpoint,
            transport,
            ok: true,
            elapsedMs: Date.now() - startedAt,
            responseLength: content.length,
            generationId: task?.generationId || '',
            chatId: task?.chatId || '',
            index: Number.isInteger(task?.index) ? task.index : null,
        });
        recordAiRewriteDebug('response-content', {
            contentLength: content.length,
            transport,
        });
        return content;
    } finally {
        signal?.removeEventListener?.('abort', stopGeneration);
    }
}
