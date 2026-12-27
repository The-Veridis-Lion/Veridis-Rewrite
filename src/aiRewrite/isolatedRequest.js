import { getSillyTavernContextSnapshot } from '../host/context.js';
import { getAppContext } from '../host/appContext.js';
import { collectAiResponseDiagnostics } from './responseDiagnostics.js';
import { readClaudeResponsePart, readGeminiResponsePart } from './nativeResponse.js';
import { getAiEndpointIssue, getAiProvider, resolveAiEndpoint } from './providers.js';
import { vertexBaseUrl, vertexOrigin } from './vertex.js';

export const aiRewriteProxyEndpoint = '/api/backends/chat-completions/generate';
export const aiModelListProxyEndpoint = '/api/backends/chat-completions/status';

export class AiProxyResponseError extends Error {
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}

function getHostRequestHeaders(context) {
    if (typeof context?.getRequestHeaders !== 'function') {
        throw new Error('当前宿主未提供 getRequestHeaders；已停止请求，避免触发正文生成');
    }
    return context.getRequestHeaders();
}

function normalizeBaseUrl(value) {
    return String(value || '').trim().replace(/\/+$/, '');
}

function buildCustomAuthorizationHeaders(key) {
    return JSON.stringify({ Authorization: `Bearer ${key || ''}` });
}

export function hasRuleRouter() {
    if (globalThis.CultivationRuleRouter) return true;
    try { return Boolean(globalThis.parent?.CultivationRuleRouter); }
    catch { return false; }
}

const isGeminiSource = source => source === 'makersuite' || source === 'vertexai';

export function buildAiRewriteProxyBody(requestConfig) {
    const api = requestConfig.custom_api;
    const native = ['deepseek', 'openai', 'makersuite', 'claude', 'vertexai', 'moonshot', 'zai', 'xai'].includes(api.source);
    const body = {
        type: 'quiet',
        chat_completion_source: native ? api.source : 'custom',
        ...(native ? {
            base_url: api.apiurl,
            proxy_password: api.key,
            ...(api.reasoning_effort && { reasoning_effort: api.reasoning_effort }),
            ...(api.max_completion_tokens && { max_completion_tokens: api.max_completion_tokens }),
            ...(api.responseMimeType && { responseMimeType: api.responseMimeType }),
            ...(api.seed !== undefined && { seed: api.seed }),
            ...(api.stop && { stop: api.stop }),
        } : {
            custom_url: normalizeBaseUrl(api.apiurl),
            custom_include_headers: buildCustomAuthorizationHeaders(api.key),
        }),
        custom_include_body: JSON.stringify(api.custom_include_body || {}),
        stream: requestConfig.should_stream === true,
        n: 1,
        model: api.model,
        messages: requestConfig.ordered_prompts.map(({ role, content }) => ({ role, content })),
    };
    if (api.source === 'vertexai') {
        // Luker reads host secrets in Express mode unless reverse_proxy is set.
        // The official projectless endpoint accepts x-goog-api-key, not a bearer token.
        body.reverse_proxy = vertexBaseUrl;
        delete body.proxy_password;
        body.custom_include_headers = JSON.stringify({ Authorization: '', 'x-goog-api-key': api.key });
    }
    for (const [field, neutral] of Object.entries({
        temperature: 1, top_p: 1, top_k: 0, frequency_penalty: 0, presence_penalty: 0, max_tokens: null,
    })) {
        if (typeof api[field] === 'number' && api[field] !== neutral) body[field] = api[field];
    }
    if (api.custom_exclude_body?.length) {
        body.custom_exclude_body = JSON.stringify(api.custom_exclude_body);
        for (const field of ['temperature', 'top_p', 'top_k', 'frequency_penalty', 'presence_penalty', 'max_tokens']) {
            if (api.custom_exclude_body.includes(field)) delete body[field];
        }
    }
    return body;
}

function readResponsePart(data, diagnostics, source) {
    const choices = Array.isArray(data?.choices) ? data.choices : null;
    const start = source === 'claude' && data?.type === 'message_start';
    if (data?.error || data?.type === 'error' || data?.quota_error || (!choices && (data?.detail || data?.moderation || (data?.message && !start)))) {
        throw new AiProxyResponseError('provider_error', 'AI 改写接口返回错误，请检查改写接口配置');
    }
    if (isGeminiSource(source)) return readGeminiResponsePart(data, diagnostics);
    if (source === 'claude') return readClaudeResponsePart(data, diagnostics);
    const choice = choices?.find(item => item && (item.index ?? 0) === 0);
    const message = diagnostics.streaming ? choice?.delta : choice?.message;
    collectAiResponseDiagnostics(diagnostics, choice, message, data?.usage);
    return typeof message?.content === 'string' ? message.content : '';
}

function validateProxyContent(content, { streaming, finishReason, contentType }) {
    if (contentType === 'refusal') throw new AiProxyResponseError('refusal', 'AI 改写接口拒绝回答');
    if (finishReason === 'length') throw new AiProxyResponseError('output_truncated', 'AI 改写结果被截断');
    if (finishReason === 'content_filter') throw new AiProxyResponseError('content_filtered', 'AI 改写结果被接口过滤');
    if (finishReason === 'aborted' || finishReason === 'insufficient_system_resource') {
        throw new AiProxyResponseError('provider_error', 'AI 改写接口提前终止生成');
    }
    if (contentType === 'non_string' || (!streaming && contentType === 'missing')
        || finishReason === 'tool_calls' || finishReason === 'function_call') {
        throw new AiProxyResponseError('unsupported_response', 'AI 改写接口返回不支持的响应格式');
    }
    if (contentType === 'reasoning_only') throw new AiProxyResponseError('reasoning_only', 'AI 改写接口仅返回推理内容');
    if (contentType === 'whitespace') throw new AiProxyResponseError('whitespace_response', 'AI 改写接口仅返回空白字符');
    if (!content) throw new AiProxyResponseError('empty_response', 'AI 改写代理返回空响应');
    return content;
}

async function readStreamedRewrite(response, signal, diagnostics, source) {
    let reader;
    const cancel = () => { reader?.cancel().catch(() => {}); };
    try {
        const createStream = getAppContext().createEventSourceStream;
        if (typeof createStream !== 'function' || !response.body) throw new Error('当前宿主未提供流式解析器，请关闭“流式接收改写结果”后重试');
        const stream = await createStream();
        signal?.throwIfAborted();
        reader = response.body.pipeThrough(stream).getReader();
        signal?.addEventListener('abort', cancel, { once: true });
        let content = '', completed = false;
        while (true) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            if (done) break;
            const text = String(value?.data ?? '').trim();
            if (value?.type === 'error') throw new AiProxyResponseError('provider_error', 'AI 改写流式接口返回错误，请检查改写接口配置');
            if (text === '[DONE]') { completed = source !== 'claude' && !isGeminiSource(source); break; }
            if (!text) continue;
            let data;
            try { data = JSON.parse(text); }
            catch { throw new AiProxyResponseError('invalid_stream_json', 'AI 改写流式返回格式错误，未应用改写'); }
            content += readResponsePart(data, diagnostics, source);
            if (source === 'claude' && data?.type === 'message_stop') {
                completed = true;
                break;
            }
        }
        signal?.throwIfAborted();
        const finished = source === 'claude' ? completed && diagnostics.finishReason : completed || diagnostics.finishReason;
        if (!finished) throw new AiProxyResponseError('stream_interrupted', 'AI 改写流式响应中断，未应用改写');
        return validateProxyContent(content, diagnostics);
    } finally {
        signal?.removeEventListener('abort', cancel);
        if (reader) {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
        } else if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
}

export async function requestAiModelListViaProxy(connection, context = getSillyTavernContextSnapshot()) {
    const { providerId, baseUrl, apiKey } = resolveAiEndpoint({
        providerId: connection?.providerId, baseUrl: connection?.apiurl, apiKey: connection?.key,
    });
    // Luker falls back to host credentials when proxy_password is empty.
    if (!baseUrl || !apiKey.trim()) throw new Error('需要先填写 API 地址和 API Key。');
    const issue = getAiEndpointIssue(providerId, baseUrl);
    if (issue) throw new Error(issue);
    const { lukerSource } = getAiProvider(providerId);
    // Luker dispatches Z.AI generation natively but has no Z.AI status handler.
    const body = lukerSource && providerId !== 'zai'
        ? { chat_completion_source: lukerSource, base_url: baseUrl, proxy_password: apiKey }
        : {
            chat_completion_source: 'custom',
            custom_url: normalizeBaseUrl(baseUrl),
            custom_include_headers: buildCustomAuthorizationHeaders(apiKey),
        };
    if (providerId === 'vertexai') {
        if (connection.vertexAuth === 'express') throw new Error('Vertex AI Express 请手填模型 ID。');
        body.reverse_proxy = vertexOrigin({ ...connection, apiKey });
        body.base_url = body.reverse_proxy;
    }
    let response;
    try {
        response = await fetch(aiModelListProxyEndpoint, {
            method: 'POST',
            headers: getHostRequestHeaders(context),
            body: JSON.stringify(body),
            cache: 'no-cache',
        });
    } catch {
        throw new Error('模型列表拉取失败，请检查连接和宿主配置');
    }
    if (!response.ok) {
        const error = new Error(`模型列表拉取失败：HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('模型列表返回格式错误'); }
    if (data?.error || data?.bypass) throw new Error('模型列表接口返回错误，请检查改写接口配置');
    if (!Array.isArray(data?.data)) throw new Error('模型列表格式错误');
    return [...new Set(data.data
        .map(model => model?.id ?? model?.name)
        .map(id => typeof id === 'string' ? id.trim() : '')
        .filter(Boolean))]
        .sort();
}

export async function requestAiRewriteViaProxy(requestConfig, signal, diagnostics = {}) {
    const context = getSillyTavernContextSnapshot();
    const headers = getHostRequestHeaders(context);
    signal?.throwIfAborted();
    const response = await fetch(aiRewriteProxyEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildAiRewriteProxyBody(requestConfig)),
        signal,
    });
    if (!response.ok) {
        const error = new Error(`AI 改写代理请求失败：HTTP ${response.status}`);
        error.status = response.status;
        if (response.status === 429) {
            const after = response.headers?.get?.('Retry-After');
            const seconds = Number(after);
            const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(after) - Date.now();
            if (Number.isFinite(ms) && ms > 0) error.retryAfterMs = ms;
        }
        throw error;
    }
    const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
    diagnostics.streaming = contentType.includes('text/event-stream')
        || (requestConfig.should_stream === true && !contentType.includes('application/json'));
    const source = requestConfig.custom_api.source;
    if (diagnostics.streaming) return readStreamedRewrite(response, signal, diagnostics, source);
    let data;
    try { data = await response.json(); }
    catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new AiProxyResponseError('invalid_envelope', 'AI 改写代理返回格式错误');
    }
    const content = readResponsePart(data, diagnostics, source);
    return validateProxyContent(content, diagnostics);
}
