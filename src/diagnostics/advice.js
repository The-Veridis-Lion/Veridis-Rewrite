// Owns Chinese advice for known AI failure categories, without copying provider errors.
import { getReasoningLimitHint } from './fields.js';

export function aiAdvice(s, deepClean = true) {
    const reasons = s.aiFailureCounts || {};
    const tips = [];
    if (reasons.http_401 || reasons.http_403 || reasons.auth_blocked) tips.push('请检查 API Key 和模型访问权限' + (deepClean ? '，鉴权失败后会跳过后续请求' : ''));
    if (reasons.http_429) tips.push('接口可能限流，请降低请求频率，稍后再试');
    if (reasons.timeout) tips.push(deepClean ? '请减小单次 AI 请求规模或延长超时时间' : '请检查连接或延长超时时间');
    const hint = getReasoningLimitHint(s.recentAiFailures);
    if (hint) tips.push(hint.replace(/。$/u, ''));
    else if (reasons.output_truncated) tips.push(deepClean ? '请减小单次 AI 请求规模，或在模型允许时提高输出上限' : '请调低单次改写目标上限或检查输出上限');
    if (reasons.missing_connection || reasons.configuration) tips.push('请检查 AI 连接和请求参数');
    if (Object.keys(reasons).some(key => /^(invalid_|id_mismatch|target_mismatch|unsupported_response)/u.test(key))) {
        tips.push('请检查接口和返回格式' + (deepClean ? '，尝试用「保守」档减少每次请求的目标数' : '，确认模型能按要求返回 JSON'));
    }
    return tips.join('。') || '请检查 AI 配置和服务状态';
}

export function requestAdvice(reason, diagnostics, deepClean) {
    return aiAdvice({ aiFailureCounts: { [reason]: 1 }, recentAiFailures: [diagnostics] }, deepClean);
}
