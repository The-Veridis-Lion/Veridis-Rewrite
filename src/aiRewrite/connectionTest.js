// A user-initiated probe uses the normal transport, without chat, task ownership or diagnostic bodies.
import { showRiskConfirmModal } from '../ui/notifications.js';
import { buildAiRewriteGenerateRawConfig, callAiRewriteGenerateRaw, getAiRewriteTransport } from './generation.js';
import { validateAiRewriteResponse, isAiRewriteResponseFormatError } from './response.js';
import { getAiSettingsIssue } from './task.js';
import { safeAiRequestError } from './debug.js';
import { getTavernHelperGenerationApi } from '../integrations/tavernHelper.js';

const sample = '将“天空放晴了。”改写为一句简短中文。只返回一个 JSON 对象，键为 probe，值为改写后的非空字符串。';
let sequence = 0;

function failureHint(error) {
    const { status } = safeAiRequestError(error);
    const hints = {
        400: '请检查模型、返回格式和高级参数',
        401: '请核对当前站点的密钥或令牌',
        403: '请检查模型权限和服务站点',
        404: '请核对接口地址和模型 ID',
        429: '请检查请求频率和账户额度',
    };
    if (status) return 'HTTP ' + status + ' · ' + (hints[status] || '请检查服务状态，稍后重试');
    if (error?.diagnostic?.reason === 'host-api-error') return '接口返回错误，请检查连接配置';
    if (isAiRewriteResponseFormatError(error) || error?.reason === 'invalid_envelope') {
        return '返回格式不符合要求，请检查模型和 JSON 返回方式';
    }
    return '请求失败，请检查网络、接口和模型配置';
}

export function bindConnectionTest(settings) {
    let active;
    const show = (state, text) => $('#blai-ai-test-status').attr('data-state', state).text(text);
    const button = busy => $('#blai-ai-test').prop('disabled', busy).attr('aria-busy', String(busy));
    // The daily switch does not gate an explicit connection test.
    const issue = () => getAiSettingsIssue({ ...settings.aiRewrite, enabled: true });
    function reset() {
        const previous = active;
        active = null;
        previous?.abort();
        button(false);
        const problem = issue();
        show(problem ? 'missing' : 'idle', problem?.reason || '配置已填写 · 尚未测试');
    }

    $(document).off('click', '#blai-ai-test').on('click', '#blai-ai-test', async () => {
        if (active) return;
        const problem = issue();
        if (problem) return show('missing', problem.reason);
        const transport = getAiRewriteTransport();
        if (transport === 'tavern-helper-custom-api' && !getTavernHelperGenerationApi()) {
            return show('failed', '请启用或更新酒馆助手后重试');
        }
        const controller = new AbortController();
        const { signal } = controller;
        const ai = settings.aiRewrite;
        active = controller;
        button(true);
        let timer;
        try {
            const confirmed = await showRiskConfirmModal(
                '使用当前接口和请求参数发送一条内置示例，检查模型响应和返回格式。不读取聊天记录或规则集提示词，不修改消息。可能产生少量 API 费用',
                { confirmLabel: '发送测试' });
            if (!confirmed || signal.aborted || ai !== settings.aiRewrite) return;
            const config = buildAiRewriteGenerateRawConfig(sample, ai, 'veridis-ai-rewrite-probe-' + Date.now() + '-' + (++sequence));
            const started = Date.now();
            show('checking', '正在测试连接…');
            const cancelled = new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
            timer = setTimeout(() => controller.abort('timeout'), ai.timeoutMs);
            const result = await Promise.race([callAiRewriteGenerateRaw(config, signal, transport), cancelled]);
            if (active !== controller || signal.aborted) return;
            const text = validateAiRewriteResponse(result, new Map([['probe', null]])).get('probe');
            if (!text.trim()) return show('failed', '返回内容为空，请检查模型和输出长度');
            const seconds = ((Date.now() - started) / 1000).toFixed(1);
            show('ok', '测试通过 · 返回格式有效 · ' + seconds + ' 秒');
        } catch (error) {
            if (active !== controller) return;
            const reason = signal.reason === 'timeout' ? '请求超时，请检查网络或调整单次请求超时' : failureHint(error);
            show('failed', '测试失败 · ' + reason);
        } finally {
            clearTimeout(timer);
            if (active === controller) {
                active = null;
                button(false);
            }
        }
    });
    return reset;
}
