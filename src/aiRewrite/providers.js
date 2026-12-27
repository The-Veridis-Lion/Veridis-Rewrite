// Provider templates own endpoints and protocol capabilities. User API presets own credentials.
import { isLukerHost } from '../integrations/luker.js';
import { getVertexIssue, invalidVertexCredential, vertexBaseUrl, vertexSettings } from './vertex.js';
import { getThinkingOptions, thinkingLabels } from './thinking.js';
import { customProfileId, customTokenField } from './customProfile.js';
import { bailianWorkspaceUrl, isQwenSite, qwenCloudSites } from './qwen.js';

const miniMaxUS = 'https://api-us.minimax.io/v1';
const miniMaxSubscription = /^sk-cp-/u;
const zaiCoding = 'https://api.z.ai/api/coding/paas/v4';

// Sites are explicit, saved choices. Never infer one from a key or model name.
function compatibleSites(endpoints) {
    return { endpoints, baseUrl: Object.keys(endpoints)[0], protocol: 'OpenAI 兼容对话补全', canGenerate: true };
}

// Picker order uses the provider name (pinyin for Chinese), independently of the selected API site.
const domesticProviders = {
    bailian: {
        id: 'bailian', label: '阿里云百炼（Qwen）', apiName: '百炼按量付费', jsonOutput: true,
        ...compatibleSites({
            'https://dashscope.aliyuncs.com/compatible-mode/v1': '北京 · DashScope',
            'https://dashscope-intl.aliyuncs.com/compatible-mode/v1': '新加坡 · DashScope',
            'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1': '中国香港 · DashScope',
            'https://dashscope-us.aliyuncs.com/compatible-mode/v1': '美国弗吉尼亚 · DashScope',
        }),
        endpointHelp: '推荐选择「填写业务空间域名」，粘贴百炼控制台的 API Host。请使用同地域的百炼 API Key，不支持 Coding Plan 或 Token Plan。',
    },
    deepseek: {
        id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', lukerSource: 'deepseek',
        apiName: 'DeepSeek API', protocol: 'OpenAI 兼容对话补全', jsonOutput: true, canGenerate: true,
        credentialHint: '使用 DeepSeek 开放平台 API Key',
    },
    volcengine: {
        id: 'volcengine', label: '火山方舟（豆包 Doubao）', apiName: '火山方舟 API',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', protocol: '对话补全', jsonOutput: true, canGenerate: true,
        credentialHint: '使用方舟标准 API Key，填写豆包模型或 ep- 接入点 ID。按量接口不使用 Coding Plan 额度。',
    },
    minimax: {
        id: 'minimax', label: 'MiniMax', apiName: 'MiniMax 开放平台',
        ...compatibleSites({
            'https://api.minimax.cn/v1': '中国站', 'https://api.minimax.io/v1': '国际站',
            [miniMaxUS]: '美国托管 · 仅按量付费 M4 系列',
        }),
        endpointHelp: '中国站和国际站各自的按量付费与 M Plan 共用地址，按密钥计费。订阅面向个人交互，自动改写和批量清理请使用按量密钥。美国托管仅按量付费。',
    },
    qwencloud: {
        id: 'qwencloud', label: 'QwenCloud', apiName: 'QwenCloud 按量付费', jsonOutput: true,
        ...compatibleSites(qwenCloudSites),
        endpointHelp: '请使用对应地域的 QwenCloud 按量付费密钥。Token Plan 仅供编程或智能体工具交互使用。',
    },
    moonshot: {
        id: 'moonshot', label: '月之暗面（Kimi）', apiName: 'Kimi 开放平台', lukerSource: 'moonshot', jsonOutput: true,
        ...compatibleSites({ 'https://api.moonshot.cn/v1': '中国站', 'https://api.moonshot.ai/v1': '国际站' }),
        endpointHelp: '请使用对应站点的开放平台 API Key。Kimi Code 会员密钥用于编程工具。',
    },
    zai: {
        id: 'zai', label: '智谱 / Z.AI（GLM）', apiName: 'GLM API', lukerSource: 'zai', jsonOutput: true,
        ...compatibleSites({
            'https://open.bigmodel.cn/api/paas/v4': '智谱中国站 · 标准 API',
            'https://api.z.ai/api/paas/v4': 'Z.AI 国际站 · 标准 API',
            [zaiCoding]: 'Z.AI 国际站 · Coding Plan（仅 SillyTavern）',
        }),
        endpointHelp: '按站点和计费方式填写对应密钥。标准 API 可能产生按量费用。国际站 Coding Plan 仅供 SillyTavern 使用，不自动切换计费地址。',
    },
};

const internationalProviders = {
    anthropic: {
        id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', lukerSource: 'claude',
        apiName: 'Claude API', protocol: 'Messages', nativeProtocol: 'messages', canGenerate: true,
        credentialHint: '使用 Claude Console API Key，请勿填写 Claude Code 登录令牌',
    },
    // Saved presets use "gemini" for Google AI Studio only. Vertex AI has a separate host route.
    gemini: {
        id: 'gemini', label: 'Google AI Studio', baseUrl: 'https://generativelanguage.googleapis.com', lukerSource: 'makersuite',
        compatibleUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiName: 'Gemini Developer API', protocol: 'generateContent', nativeProtocol: 'generateContent', jsonOutput: true, canGenerate: true,
        credentialHint: '使用 Google AI Studio 项目密钥',
    },
    vertexai: {
        id: 'vertexai', label: 'Google Vertex AI', baseUrl: vertexBaseUrl, lukerSource: 'vertexai',
        apiName: 'Vertex AI', protocol: 'generateContent', nativeProtocol: 'generateContent', jsonOutput: true, canGenerate: true,
    },
    openai: {
        id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', lukerSource: 'openai',
        apiName: 'OpenAI API', protocol: '对话补全', jsonOutput: true, canGenerate: true,
        credentialHint: 'API 与 ChatGPT 订阅分开计费',
    },
    xai: {
        id: 'xai', label: 'xAI（Grok）', apiName: 'Grok API', lukerSource: 'xai', jsonOutput: true,
        ...compatibleSites({ 'https://api.x.ai/v1': 'api.x.ai', 'https://api.grok.com/v1': 'api.grok.com' }),
        endpointHelp: '使用开发者 API Key。请选择支持对话补全的 Grok 文本模型，两个地址不会自动切换。',
    },
};

// Luker's built-in gateway routes can use host credentials. Keep both discovery and generation on custom.
const thirdPartyProviders = {
    openrouter: {
        id: 'openrouter', label: 'OpenRouter', apiName: 'OpenRouter API', baseUrl: 'https://openrouter.ai/api/v1',
        protocol: 'OpenAI 兼容对话补全', jsonOutput: true, canGenerate: true,
        credentialHint: '使用 OpenRouter API Key，保留完整模型 ID 和 :free 等后缀。',
    },
    siliconflow: {
        id: 'siliconflow', label: 'SiliconFlow（硅基流动）', apiName: 'SiliconFlow API', jsonOutput: true,
        ...compatibleSites({ 'https://api.siliconflow.cn/v1': '中国站', 'https://api.siliconflow.com/v1': '国际站' }),
        endpointHelp: '使用所选站点的 API Key 和完整模型 ID，保留 Pro/ 等前缀。',
    },
};

export const aiProviderGroups = { 国内: domesticProviders, 国外: internationalProviders, 第三方: thirdPartyProviders };

export const aiProviders = {
    custom: {
        id: 'custom', label: '自定义', baseUrl: '', protocol: 'OpenAI 兼容 · 对话补全', jsonOutput: true, canGenerate: true,
    },
    ...domesticProviders,
    ...internationalProviders,
    ...thirdPartyProviders,
};

export function getAiProvider(providerId) {
    return typeof providerId === 'string' && Object.hasOwn(aiProviders, providerId)
        ? aiProviders[providerId] : aiProviders.custom;
}

export function getAiProtocol(providerId, settings) {
    if (providerId === 'vertexai' && settings?.vertexAuth !== 'express') return 'chat-completions';
    return (isLukerHost() && getAiProvider(providerId).nativeProtocol) || 'chat-completions';
}

export function normalizeAiModelId(providerId, model) {
    const id = String(model || '').trim();
    if (providerId === 'vertexai') return id.replace(/^(?:publishers\/google\/models|google|models)\//u, '');
    return providerId === 'gemini' ? id.replace(/^models\//, '') : id;
}

export function getAiProviderIssue(providerId, model) {
    const provider = getAiProvider(providerId);
    const id = normalizeAiModelId(providerId, model);
    if (Object.hasOwn(thirdPartyProviders, provider.id) && id && (!/^[\w@~.-]+(?:\/[\w@~.-]+)+(?::[\w.-]+)*$/u.test(id)
        || /(?:^|[/-])(?:embeddings?|rerank(?:er)?|tts|asr|image|video|flux|whisper|speech|realtime|bge|ocr|kolors|stable-diffusion|t2v|i2v)(?:[.:-]|$)/iu.test(id)
        || /\/(?:SenseVoice|CosyVoice)/iu.test(id))) {
        return provider.label + ' 需要完整的文本对话模型 ID，请从该平台的模型列表选择。';
    }
    if (providerId === 'volcengine' && id && !/^ep-[\w-]+$/iu.test(id)
        && (!/^doubao-[\w.-]+$/iu.test(id)
            || /-(?:embedding|reranker|seedream|seedance|seededit|seed3d|image|video|asr|tts|realtime|audio|speech)(?:-|$)/iu.test(id))) {
        return '请填写豆包对话模型 ID 或方舟推理接入点 ID（ep- 开头）。';
    }
    if (providerId === 'xai' && id && (!/^grok-[\w.-]+$/iu.test(id)
        || /-(?:imagine|image|video|voice|audio|tts|realtime|embedding|multi-agent)(?:-|$)/iu.test(id))) {
        return '请填写支持对话补全的 Grok 文本模型 ID，例如 grok-4.6。';
    }
    if (providerId === 'zai' && id && (!/^glm-(?:[45]v?|z1)(?:[.-][\w.-]+)?$/iu.test(id)
        || /(?:^|-)(?:voice|asr|tts|image|audio|realtime|embedding|ocr|video)(?:-|$)/iu.test(id))) {
        return '请填写 GLM 文本对话模型 ID，例如 glm-4.7-flash 或 glm-5.2。';
    }
    if (isQwenSite(providerId) && id && (!/^qwen[\w.-]+$/iu.test(id)
        || /(?:^|-)(?:embedding|reranker|asr|tts|image|audio|realtime|omni|mt)(?:-|$)/iu.test(id))) {
        return '请填写千问文本对话模型 ID，例如 qwen-plus。';
    }
    if (providerId === 'minimax' && id && !/^minimax-m\d[\w.-]*$/iu.test(id)) {
        return '请填写 MiniMax M 系列对话模型 ID，例如 MiniMax-M4。';
    }
    if (providerId === 'moonshot' && id && !/^(?:kimi-(?:k\d|latest|thinking)|moonshot-v\d)/iu.test(id)) {
        return '请填写 Kimi 开放平台的文本模型 ID，例如 kimi-k2.6。';
    }
    // Luker interpolates the Gemini ID directly into the generateContent URL.
    if (providerId === 'gemini' && model && !/^[a-z0-9][a-z0-9._-]*$/i.test(id)) {
        return provider.label + ' 的模型 ID 无效，请重新选择模型。';
    }
    if (providerId === 'vertexai' && model && !/^gemini-[a-z0-9][a-z0-9._-]*$/iu.test(id)) {
        return 'Google Vertex AI 需要 Gemini 文本模型 ID，例如 gemini-2.5-flash。';
    }
    if ((providerId === 'openai' || providerId === 'gemini' || providerId === 'vertexai')
        && /(^|-)(embedding|whisper|tts|transcribe|image|imagen|dall-e|realtime|moderation|sora|veo|audio|live|lyria|instruct|codex|deep-research)(-|$)/i.test(id)) {
        return provider.label + ' 模板需要支持对话的文本模型。';
    }
    return '';
}

// Preserve an imported plan URL on unsupported hosts. Never silently switch billing sites.
export function getAiEndpointIssue(providerId, baseUrl) {
    if (providerId === 'zai' && baseUrl === zaiCoding && isLukerHost()) {
        return 'Z.AI 国际站 Coding Plan 仅支持 SillyTavern。已停止请求，请在 Luker 另选标准 API 并填写对应密钥。';
    }
    return '';
}

export function getAiConnectionIssue(settings) {
    if (settings.providerId === 'zai') {
        const issue = getAiEndpointIssue(settings.providerId, resolveAiEndpoint(settings).baseUrl);
        if (issue) return issue;
    }
    if (settings.providerId === 'minimax') {
        const model = normalizeAiModelId('minimax', settings.model);
        if (model && resolveAiEndpoint(settings).baseUrl === miniMaxUS && !/^minimax-m4(?:-highspeed)?$/iu.test(model)) {
            return '美国托管仅支持 MiniMax-M4 和 MiniMax-M4-Highspeed。';
        }
        if (/^minimax-m4-highspeed$/iu.test(model) && miniMaxSubscription.test(String(settings.apiKey || '').trim())) {
            return 'MiniMax-M4-Highspeed 仅支持按量付费。';
        }
    }
    return getAiProviderIssue(settings.providerId, settings.model)
        || (settings.providerId === 'vertexai' ? getVertexIssue(settings) : '');
}

// Only reject recognizable mismatches. A prefix never selects a destination or changes billing mode.
export function getAiCredentialIssue(providerId, baseUrl, apiKey) {
    if (getAiProvider(providerId).id === 'custom') return '';
    const key = String(apiKey || '').trim();
    if (/^sk-sp-/u.test(key)) return '请使用开放平台 API Key。Coding Plan 和 Token Plan 使用专用地址，仅供指定工具交互使用。';
    if (/^sk-kimi-/u.test(key)) return '这是 Kimi Code 会员密钥，请使用开放平台 API Key。';
    if (/^sk-ant-oat01-/u.test(key)) return '这是 Claude Code 登录令牌，请使用开放平台 API Key。';
    if (miniMaxSubscription.test(key) && (providerId !== 'minimax' || baseUrl === miniMaxUS)) {
        return 'MiniMax 订阅密钥请选 MiniMax 中国站或国际站。美国托管仅支持按量付费 API Key。';
    }
    if (providerId === 'vertexai' && invalidVertexCredential(key)) {
        return '请仅填写访问令牌或 Express API Key，不能使用服务账号 JSON。';
    }
    return '';
}

// Legacy URLs never imply a provider. Never redirect an existing key to a different endpoint.
export function resolveAiEndpoint({ providerId, baseUrl, apiKey } = {}) {
    const provider = getAiProvider(providerId);
    const url = String(baseUrl || '').trim();
    const key = String(apiKey || '');
    const normalized = url.replace(/\/+$/, '');
    const workspace = provider.id === 'bailian' && bailianWorkspaceUrl(normalized);
    const listed = provider.endpoints && Object.hasOwn(provider.endpoints, normalized);
    const official = workspace || (listed ? normalized : provider.baseUrl);
    const mismatch = official && url && normalized !== official;
    const invalid = getAiCredentialIssue(provider.id, official, key);
    return {
        providerId: provider.id,
        baseUrl: official || url,
        apiKey: mismatch || invalid ? '' : official ? key.trim() : key,
    };
}

export function getAiProviderModes(settings, { forStorage = false } = {}) {
    const provider = getAiProvider(settings.providerId);
    // Loading an API preset on another host must not erase its native-only effort.
    const modes = forStorage && provider.id === 'anthropic'
        ? Object.keys(thinkingLabels).filter(mode => !['off', 'minimal'].includes(mode))
        : getThinkingOptions({ ...settings, providerId: provider.id, model: normalizeAiModelId(provider.id, settings.model) }).modes;
    return {
        customTokenField: customTokenField(settings),
        thinkingMode: modes.includes(settings.thinkingMode) ? settings.thinkingMode : modes[0] || 'off',
        jsonMode: !provider.jsonOutput || settings.jsonMode === 'prompt' ? 'prompt' : 'json_object',
    };
}

export function snapshotAiConnection(settings = {}) {
    return {
        ...resolveAiEndpoint(settings),
        ...vertexSettings(settings),
        customProfile: customProfileId(settings),
        ...getAiProviderModes(settings, { forStorage: true }),
        model: normalizeAiModelId(settings.providerId, settings.model),
        excludedParameters: String(settings.excludedParameters || ''),
        additionalParameters: String(settings.additionalParameters || ''),
        streamingEnabled: settings.streamingEnabled === true,
    };
}
