import { getSillyTavernContextSnapshot } from '../host/context.js';
import { getAppContext } from '../host/appContext.js';
import { requireProvider } from './providers.js';
import { AiRewriteResponseFormatError } from './response.js';

export const aiRewriteProxyEndpoint = '/api/backends/chat-completions/generate';

export function hasRuleRouter() {
    if (globalThis.CultivationRuleRouter) return true;
    try {
        return Boolean(globalThis.parent?.CultivationRuleRouter);
    } catch {
        return false;
    }
}

export function buildAiRewriteProxyBody(requestConfig) {
    const api = requestConfig.custom_api;
    if (requestConfig.provider === 'anthropic') {
        return {
            type: 'quiet', chat_completion_source: 'claude',
            reverse_proxy: api.apiurl, proxy_password: api.key,
            stream: requestConfig.should_stream === true, model: api.model,
            max_tokens: api.max_tokens, messages: requestConfig.ordered_prompts,
        };
    }
    const body = {
        type: 'quiet',
        chat_completion_source: 'custom',
        // Fetch observers see the host envelope before custom_include_body is merged.
        ...(api.custom_include_body?.response_format?.type === 'json_object'
            ? { response_format: { type: 'json_object' } } : {}),
        custom_url: String(api.apiurl || '').trim().replace(/\/+$/, ''),
        custom_include_headers: JSON.stringify({ ...api.custom_include_headers, Authorization: `Bearer ${api.key || ''}` }),
        custom_include_body: JSON.stringify(api.custom_include_body || {}),
        stream: requestConfig.should_stream === true,
        n: 1,
        model: api.model,
        messages: requestConfig.ordered_prompts.map(({ role, content }) => ({ role, content })),
    };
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

// 只使用本次指定的站点和密钥。模型列表不触发生成，也不改宿主的连接。
export async function fetchProviderModels(settings) {
    const site = requireProvider(settings);
    if (site.id === 'anthropic') throw new Error('Claude 请手动添加模型 ID。');
    if (!String(settings.apiKey || '').trim()) throw new Error('请填写 API Key。');
    const context = getSillyTavernContextSnapshot();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch('/api/backends/chat-completions/status', {
            method: 'POST', signal: controller.signal, headers: context.getRequestHeaders(),
            body: JSON.stringify({ chat_completion_source: 'openai', reverse_proxy: site.baseUrl, proxy_password: settings.apiKey }),
        });
        if (!response.ok) throw Object.assign(new Error(), { status: response.status });
        const result = await response.json();
        if (!Array.isArray(result?.data) || result.error) throw new Error();
        return result.data.map(item => item?.id).filter(id => typeof id === 'string' && id.trim());
    } catch (error) {
        throw Object.assign(new Error('模型列表拉取失败，请检查站点及访问权限。'), { status: Number(error?.status) || undefined });
    } finally {
        clearTimeout(timeout);
    }
}

function checkFinishReason(reason) {
    if (['length', 'max_tokens', 'refusal', 'content_filter', 'tool_calls', 'tool_use'].includes(reason)) {
        throw new Error('模型没有返回完整改写。');
    }
}

// Stock SillyTavern can forward a streamed response without its upstream Content-Type.
async function probeUntypedStream(response, signal) {
    const [probe, body] = response.body.tee();
    const reader = probe.getReader();
    const cancelProbe = () => { void reader.cancel().catch(() => {}); };
    signal?.addEventListener('abort', cancelProbe, { once: true });
    try {
        const decoder = new TextDecoder();
        let bytesLeft = 1024;
        while (bytesLeft > 0) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            if (done) break;
            const prefix = value.subarray(0, bytesLeft);
            bytesLeft -= prefix.length;
            const first = decoder.decode(prefix, { stream: true }).trimStart()[0];
            if (first) return new Response(body, first === '{' ? { headers: { 'Content-Type': 'application/json' } } : undefined);
        }
        return new Response(body);
    } catch (error) {
        void body.cancel().catch(() => {});
        throw error;
    } finally {
        // Cancelling just the probe must not await the branch the parser still needs to read.
        signal?.removeEventListener('abort', cancelProbe);
        cancelProbe();
        reader.releaseLock();
    }
}

async function readStreamedRewrite(response, signal, provider) {
    let reader;
    const cancel = () => { reader?.cancel().catch(() => {}); };
    try {
        const createStream = getAppContext().createEventSourceStream;
        if (typeof createStream !== 'function' || !response.body) throw new Error('当前宿主未提供流式解析器，请关闭“流式返回”后重试');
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
            const text = value.data.trim();
            if (text === '[DONE]') { completed = true; break; }
            if (!text) continue;
            if (value.type === 'error') throw new Error('AI 改写流式接口返回错误，请检查改写接口配置');
            let data;
            try { data = JSON.parse(text); }
            catch { throw new Error('AI 改写流式返回格式错误，未应用改写'); }
            if (data?.error) throw new Error('AI 改写流式接口返回错误，请检查改写接口配置');
            if (provider === 'anthropic') {
                checkFinishReason(data.delta?.stop_reason);
                if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') content += data.delta.text || '';
                if (data.type === 'message_stop') completed = true;
            }
            const choice = data?.choices?.find(item => (item.index ?? 0) === 0);
            if (provider) checkFinishReason(choice?.finish_reason);
            if (typeof choice?.delta?.content === 'string') content += choice.delta.content;
            if (choice?.finish_reason != null) completed = true;
        }
        if (!completed) throw new Error('AI 改写流式响应中断，未应用改写');
        if (!content.trim()) throw new AiRewriteResponseFormatError('AI 改写代理返回空响应或不支持的响应格式');
        return content;
    } finally {
        signal?.removeEventListener('abort', cancel);
        if (reader) {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
        } else if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
}

export async function requestAiRewriteViaProxy(requestConfig, signal) {
    // 原生桥的网络或流异常可能带请求内容，只保留 HTTP 状态或取消信号。
    if (!requestConfig.provider) return sendProxyRequest(requestConfig, signal);
    try {
        return await sendProxyRequest(requestConfig, signal);
    } catch (error) {
        signal?.throwIfAborted();
        if (error?.name === 'AbortError') throw new DOMException('请求已取消', 'AbortError');
        if (error instanceof AiRewriteResponseFormatError) throw error;
        const status = Number(error?.status);
        const message = Number.isInteger(status) ? `请求失败（HTTP ${status}）` : '供应商请求失败或返回不完整，请检查连接和模型。';
        throw Object.assign(new Error(message), { status: status || undefined });
    }
}

async function sendProxyRequest(requestConfig, signal) {
    const context = getSillyTavernContextSnapshot();
    if (typeof context.getRequestHeaders !== 'function') {
        throw new Error('规则路由兼容改写需要酒馆 getRequestHeaders；已停止请求，避免触发正文生成');
    }
    // generateRaw emits a normal-generation event even when should_silence is true.
    let response = await fetch(aiRewriteProxyEndpoint, {
        method: 'POST',
        headers: context.getRequestHeaders(),
        body: JSON.stringify(buildAiRewriteProxyBody(requestConfig)),
        signal,
    });
    if (!response.ok) {
        // Do not expose the response body: some proxies echo request credentials.
        const error = new Error(`AI 改写代理请求失败：HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    let contentType = response.headers?.get?.('content-type') || '';
    if (!contentType && requestConfig.provider && requestConfig.provider !== 'custom' && requestConfig.should_stream === true && response.body) {
        response = await probeUntypedStream(response, signal);
        contentType = response.headers.get('content-type') || '';
    }
    if (contentType.includes('text/event-stream') || (requestConfig.should_stream === true && !contentType.includes('application/json'))) {
        return readStreamedRewrite(response, signal, requestConfig.provider);
    }
    const data = await response.json();
    if (data?.error) throw new Error('AI 改写代理返回错误，请检查改写接口配置');
    if (requestConfig.provider) {
        checkFinishReason(data?.stop_reason);
        checkFinishReason(data?.choices?.[0]?.finish_reason);
    }
    const claudeText = requestConfig.provider === 'anthropic' && Array.isArray(data?.content)
        ? data.content.filter(block => block?.type === 'text').map(block => block.text).join('') : '';
    const content = claudeText || data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
        throw new AiRewriteResponseFormatError('AI 改写代理返回空响应或不支持的响应格式');
    }
    return content;
}
