// 站点与请求格式参考 Yaoyao 的 PR #19，保留本项目的宿主代理和旧自定义连接。
// 仅显式新建的预设有站点标记。地址和模型名称都不能把旧连接升级成新协议。
export const aiProviders = [
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', thinking: 'object' },
    { id: 'gemini', label: 'Google AI Studio · Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
    { id: 'anthropic', label: 'Anthropic · Claude', baseUrl: 'https://api.anthropic.com/v1' },
    { id: 'xai', label: 'xAI · Grok', baseUrl: 'https://api.x.ai/v1' },
    { id: 'bailian', label: '百炼 · 千问（北京）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', thinking: 'boolean' },
    { id: 'bailian-intl', label: '百炼 · 千问（新加坡）', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', thinking: 'boolean' },
    { id: 'moonshot', label: 'Kimi（中国）', baseUrl: 'https://api.moonshot.cn/v1', thinking: 'object' },
    { id: 'moonshot-intl', label: 'Kimi（国际）', baseUrl: 'https://api.moonshot.ai/v1', thinking: 'object' },
    { id: 'minimax', label: 'MiniMax（中国）', baseUrl: 'https://api.minimax.cn/v1' },
    { id: 'minimax-intl', label: 'MiniMax（国际）', baseUrl: 'https://api.minimax.io/v1' },
    { id: 'volcengine', label: '火山方舟 · 豆包', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', thinking: 'object' },
    { id: 'zai', label: '智谱 · GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', thinking: 'object' },
    { id: 'zai-intl', label: 'Z.AI · GLM', baseUrl: 'https://api.z.ai/api/paas/v4', thinking: 'object' },
    { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
    { id: 'siliconflow', label: '硅基流动（中国）', baseUrl: 'https://api.siliconflow.cn/v1', thinking: 'boolean' },
    { id: 'siliconflow-intl', label: 'SiliconFlow（国际）', baseUrl: 'https://api.siliconflow.com/v1', thinking: 'boolean' },
];

export function findProvider(id) {
    return id && id !== 'custom' ? aiProviders.find(item => item.id === id) : null;
}

export function providerFields(value) {
    if (!value?.provider || value.provider === 'custom') return {};
    return {
        provider: String(value.provider),
        providerThinking: ['enabled', 'disabled'].includes(value.providerThinking) ? value.providerThinking : 'default',
    };
}

export function requireProvider(settings) {
    const site = findProvider(settings.provider);
    if (!site || site.baseUrl !== String(settings.baseUrl || '').trim().replace(/\/+$/, '')) {
        throw new Error('供应商与站点地址不一致，已停止请求。请重新选择 API 预设。');
    }
    return site;
}

export function providerIssue(settings) {
    if (!settings.provider || settings.provider === 'custom') return '';
    let site;
    try { site = requireProvider(settings); } catch (error) { return error.message; }
    if (!String(settings.apiKey || '').trim()) return '请填写当前站点的 API Key。';
    if (site.id === 'anthropic' && [settings.additionalParameters, settings.excludedParameters, settings.customIncludeHeaders].some(v => String(v || '').trim())) {
        return 'Claude 原生请求不支持自定义附加参数。请先清空附加参数。';
    }
    return '';
}

// 只改本次请求的副本。参数优先级为用户排除 > 附加参数 > 预设采样。
export function adaptProviderRequest(api, settings) {
    const issue = providerIssue(settings);
    if (issue) throw new Error(issue);
    const site = findProvider(settings.provider);
    const family = site.id.split('-')[0];
    const extra = api.custom_include_body;
    const excluded = new Set(api.custom_exclude_body);
    function omit(...names) {
        for (const key of names) {
            delete api[key];
            delete extra[key];
        }
    }
    function useCompletionLimit() {
        const limit = extra.max_completion_tokens ?? extra.max_tokens ?? api.max_tokens;
        omit('max_tokens');
        if (Number.isInteger(limit) && !excluded.has('max_completion_tokens')) extra.max_completion_tokens = limit;
    }
    for (const field of ['max_tokens','temperature','top_p','top_k','frequency_penalty','presence_penalty']) {
        if (excluded.has(field)) delete api[field];
    }
    if (site.thinking && ['enabled', 'disabled'].includes(settings.providerThinking)) {
        const field = site.thinking === 'boolean' ? 'enable_thinking' : 'thinking';
        if (!excluded.has(field) && !Object.hasOwn(extra, field)) {
            extra[field] = field === 'thinking' ? { type: settings.providerThinking } : settings.providerThinking === 'enabled';
        }
    }
    if (family === 'gemini') api.model = api.model.replace(/^models\//, '');
    if (family === 'anthropic') {
        omit('response_format', 'temperature', 'top_p', 'top_k');
        if (!Number.isInteger(api.max_tokens)) api.max_tokens = 4096;
        return;
    }
    if (family === 'openai') {
        useCompletionLimit();
        if (/^(?:o[134]|gpt-5)(?:[-.]|$)/i.test(api.model)) omit('temperature', 'top_p', 'frequency_penalty', 'presence_penalty');
    }
    if (family === 'minimax') {
        useCompletionLimit();
        omit('response_format');
    }
    if (family === 'moonshot' && /^kimi-k2(?:[.-]|$)/i.test(api.model)) omit('temperature', 'top_p');
    if (family === 'gemini' && /^gemini-3/i.test(api.model)) omit('temperature', 'top_p');
    if (!['openrouter', 'siliconflow'].includes(family)) omit('top_k', 'repetition_penalty');
    if (['gemini', 'xai', 'minimax', 'moonshot', 'zai'].includes(family)) omit('frequency_penalty', 'presence_penalty');
    // 只让当前站点的密钥负责认证。大小写不同的 Authorization 不能形成第二个头。
    for (const key of Object.keys(api.custom_include_headers || {})) {
        if (key.toLowerCase() === 'authorization') delete api.custom_include_headers[key];
    }
}
