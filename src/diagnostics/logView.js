// Owns runtime task and step presentation. Only explicit lifecycle results determine the task outcome.
import { appendDiagnosticNote, appendDiagnosticText, renderDiagnosticList } from './records.js';
import { formatAiFailureReason } from './fields.js';
import { requestAdvice } from './advice.js';

const stageLabels = {
    'generation-created': '生成任务已创建', 'generation-start-observed': '检测到生成开始',
    'generation-ended-observed': '检测到生成结束', 'generation-stopped-observed': '生成已停止',
    'generation-start-ignored': '忽略后台生成或试运行', 'generation-started-cancelled-active': '新生成中止了上次任务',
    'plugin-background-generation-stopped': '后台生成已停止', 'streaming-xml-end-detected': '检测到正文结束标签',
    'content-snapshot-frozen': '已记录待处理内容', 'task-built': '生成改写任务', 'task-ready': '改写准备就绪',
    'task-source-empty': '没有可改写的内容', 'task-deduped': '跳过重复任务', 'task-scheduled': '任务已排队',
    'task-ended': '任务已结束', 'task-cancelled': '任务已取消', 'manual-request': '手动发起改写',
    'popup-preparing': '准备显示进度', 'popup-cleared': '进度提示已清除', 'popup-dismissed': '进度提示已关闭',
    'request-claimed': '已接收改写任务', 'pre-run-validation': '检查改写条件', 'prompt-built': '已生成提示词',
    'fetch-success': '收到回复', 'fetch-failure': '获取回复失败', 'fetch-failure-ignored': '忽略过期请求的错误',
    'parse-result': '回复校验通过', 'response-content': '读取回复内容', 'response-deferred': '等待终稿后处理回复',
    'request-aborted': '请求已取消', 'request-group-skip': '跳过请求组', 'not-sent': '未发送请求',
    'request-stale-before-fetch': '发送前目标已变化', 'request-stale-after-fetch': '收到回复时目标已变化',
    'run-skip': '跳过改写', 'run-success': '改写已应用', 'run-cancelled': '改写已取消',
    'run-apply-failed': '改写未能应用', 'run-no-change': '内容没有变化', 'run-stale': '改写目标已变化',
    'run-stale-before-apply': '应用前目标已变化', 'run-unchanged-targets': '部分目标保持原文',
    'apply-start': '开始应用修改', 'apply-skip': '跳过写入', 'apply-deferred': '等待终稿后应用',
    'apply-flush': '应用待处理修改', 'apply-flush-skip': '跳过待处理修改', 'atomic-commit': '更新消息内容',
    'fallback-skip': '跳过程序回退', 'final-cleanse-ready': '终稿已就绪', 'final-cleanse-deferred-to-ai': '等待 AI 改写',
    'final-cleanse-no-ai-task': '终稿无需 AI 改写', 'final-cleanse-skip-request': '终稿跳过请求',
    'finalization-deduped': '跳过重复终稿', 'manual-run-failed': '手动改写失败', 'terminate-requested': '请求停止改写',
    'added-narration-copy-trimmed': '已移除重复旁白', 'boundary-dialogue-rejected': '保留可能被重复改写的对话',
    'boundary-dialogue-trimmed': '已移除重复对话', 'boundary-repair-start': '尝试修复重复内容',
    'boundary-repair-result': '重复内容修复结果', 'boundary-repair-failed': '重复内容修复失败',
    'message-bound': '已关联消息', 'message-deleted-observed': '检测到消息删除', 'message-deletion-ignored': '跳过无关删除',
    'message-deletion-target-invalidated': '改写目标已删除', 'message-id-rejected': '消息编号无效',
    'message-received-observed': '检测到新消息', 'message-swipe-ignored': '跳过无关分支切换',
    'message-target-confirmed': '确认目标消息', 'message-target-rejected': '未找到有效目标消息',
    'payload-rejected': '未接受本次任务', 'internal-message-mutation-acknowledged': '确认插件内部更新',
    'internal-message-mutation-rejected': '忽略过期的内部更新', 'event-received': '收到宿主事件',
    'schedule-callback-failed': '启动改写任务失败', 'streaming-processor-install-failed': '启用流式处理失败',
    'stale-streaming-ui-end-skipped': '跳过旧的流式任务', 'xml-ready-request': '正文已就绪',
};

const saveStates = {
    success: ['已完成', '保存已确认', 'success'],
    failed: ['失败', '聊天保存失败', 'error', '请保留当前编辑，检查聊天文件权限和宿主保存功能'],
    unavailable: ['需检查', '保存功能不可用', 'warn', '请检查宿主是否支持聊天保存，先核对实际内容'],
    unconfirmed: ['需检查', '保存未确认', 'warn', '未能确认聊天版本已更新，请先核对内容，避免重复操作'],
    'discarded-chat-switch': ['已跳过', '聊天已切换', 'warn', '为避免写入其他聊天，已跳过待保存操作。请核对原聊天'],
    'swipe-target-changed': ['已跳过', '消息分支已变化', 'warn', '请核对原分支的内容'],
    'swipe-slot-timeout': ['需检查', '等待消息分支超时', 'warn', '请核对当前分支的内容和保存状态'],
};
const reasonLabels = {
    'message-edited': '消息已被编辑', 'message-text-changed': '消息内容已变化', 'chat-changed': '聊天已切换',
    'branch-changed': '分支已切换', 'no-text-change': '内容没有变化', 'already-pending': '任务已在等待',
    'user-terminated': '用户已停止', 'user-dismissed': '用户已关闭提示', 'dry-run': '试运行',
    'already-completed': '任务已完成', 'background-generation': '后台生成', 'request-cancelled': '已取消请求',
    'invalid-message-id': '消息编号无效', 'message-not-bound': '尚未关联消息', 'incomplete-config': 'AI 配置不完整',
    'ai-failed': 'AI 改写异常', 'invalid-request-options': '请求参数无效', 'tavern-helper-unavailable': '酒馆助手不可用',
    'generation-message-mismatch': '目标消息不匹配', 'generation-inactive': '生成任务已结束',
    'item-locate-failed': '未找到原改写片段', 'message-text-missing': '缺少消息正文',
    'message-reverted': '消息已还原', 'message-reference-changed': '目标消息已变化',
    'generation-message-changed': '目标消息已变化', 'message-ref-changed': '目标消息已变化',
    'message-stage-changed': '消息状态已变化', 'stale': '目标已变化', 'apply-failed': '改写未能应用',
    'superseded-by-new-generation': '新生成任务已开始', 'host-api-error': '宿主接口返回错误',
    'no-targets': '没有可修改的单元格', 'no-changes': '内容没有变化', 'partial': '部分完成',
};
const reasonCodes = {
    '请求超时': 'timeout', 'not-json-object': 'invalid_json', 'json-parse-error': 'invalid_json',
    'invalid-rewrite-map': 'invalid_json', 'rewrite-count-mismatch': 'id_mismatch',
    'invalid-rewrite-value': 'invalid_value', 'API 返回未知改写 id': 'id_mismatch',
};
const cancelled = new Set(['task-cancelled', 'run-cancelled', 'request-aborted', 'generation-started-cancelled-active']);
const skipped = new Set(['run-skip', 'apply-skip', 'task-deduped', 'request-group-skip', 'generation-start-ignored',
    'finalization-deduped', 'fallback-skip', 'final-cleanse-skip-request', 'task-source-empty', 'not-sent']);
const progress = new Set(['run-start', 'request-group', 'fetch-start', 'apply-start', 'retry', 'boundary-repair-start']);
const outcomes = new Set(['run-success', 'run-no-change', 'run-unchanged-targets', 'apply-success', 'fallback-applied',
    'run-error', 'run-apply-failed', 'run-cancelled', 'task-cancelled', 'run-stale', 'run-stale-before-apply', 'manual-run-failed']);

function stepState({ stage, level, details }) {
    const d = details || {};
    if (stage === 'incremental-save') return Object.hasOwn(saveStates, d.outcome)
        ? saveStates[d.outcome] : ['需检查', '保存结果未记录', 'warn', '请核对实际内容'];
    if (stage === 'v1-migration-applied-mutation-failed') return ['需检查', '迁移后修改未确认', 'warn', '部分内容可能已写入，请先核对聊天'];
    if (stage === 'fallback-applied' || stage === 'apply-success' && d.mode === 'program') {
        return ['已回退', '', 'warn', '已使用程序处理结果，请在改动明细中核对'];
    }
    if (stage === 'run-no-change' || d.reason === 'no-text-change' || d.result === 'no-changes') return ['无需修改', '', 'info'];
    if (cancelled.has(stage)) return ['已取消', '', 'info'];
    if (/^run-stale|^request-stale|^target-edited/u.test(stage) || ['message-edited', 'message-text-changed', 'branch-changed', 'chat-changed'].includes(d.reason)) {
        return ['已跳过', '', 'info', '目标已变化，为保护当前内容，未使用旧的改写结果'];
    }
    if (skipped.has(stage)) return ['已跳过', '', level === 'warn' ? 'warn' : 'info'];
    if (progress.has(stage)) return ['处理中', '', 'info'];
    if (stage === 'run-unchanged-targets' || stage === 'apply-success' && (d.rejectedCount || d.unchangedCount)) return ['需检查', '', 'warn', '部分目标保留原文，请核对改动明细'];
    if (stage === 'run-success' || stage === 'apply-success') return ['已应用', '', 'success', '保存结果请查看「保存相关」'];
    if (stage === 'program-commit' || stage === 'shujuku-program-commit' || stage === 'parse-result') return ['已完成', '', 'success'];
    if (stage === 'run-apply-failed') return ['失败', '', 'error', '请核对当前消息和分支，确认是否已回退到程序处理后再重试'];
    if (level === 'error' || ['request-error', 'run-error', 'manual-run-failed', 'fetch-failure'].includes(stage)) {
        return ['失败', '', 'error'];
    }
    if (level === 'warn' || stage === 'parse-failed') return ['需检查', '', 'warn'];
    return ['信息', '', 'info'];
}

function describeStep(event, labelFor, formatTechnical) {
    const { stage } = event;
    const d = event.details || {};
    const [status, saveLabel, tone, guidance] = stepState(event);
    const title = saveLabel || labelFor(stage, d) || (Object.hasOwn(stageLabels, stage) ? stageLabels[stage] : '其他运行事件');
    const reason = [d.reason, d.trigger, d.result].find(value => typeof value === 'string');
    const http = Number.isInteger(d.status) ? d.status : (typeof reason === 'string' && reason.match(/^请求失败 \(HTTP (\d{3})\)$/u)?.[1]);
    const code = http ? 'http_' + http : Object.hasOwn(reasonCodes, reason) ? reasonCodes[reason] : reason;
    const cause = formatAiFailureReason(code) || (Object.hasOwn(reasonLabels, reason) ? reasonLabels[reason] : '');
    const issue = tone === 'error' || tone === 'warn';
    const requestIssue = ['request-error', 'fetch-failure', 'parse-failed', 'run-error'].includes(stage);
    const advice = guidance || (issue && requestIssue ? requestAdvice(code, null, false) : '');
    const targets = d.appliedCount ?? d.groupItemCount ?? d.sentenceTargetCount ?? d.acceptedCount;
    const brief = [
        cause, Number.isSafeInteger(targets) && `${targets} 个目标`,
        d.unchangedCount > 0 && `保持原文 ${d.unchangedCount} 个`,
        Number.isInteger(d.attempt) && `第 ${d.attempt} 次尝试`,
        Number.isInteger(d.elapsedMs) && `耗时 ${d.elapsedMs} 毫秒`,
        d.hasPending === true && '仍有内容待保存',
    ].filter(Boolean).join(' · ');
    return {
        status, title, tone, time: event.time, brief,
        detail(body) {
            appendDiagnosticNote(body, advice && '处理建议 · ' + advice);
            appendDiagnosticText(body, '技术详情', () => formatTechnical(event));
        },
    };
}

function needsAttention(event) {
    const [, , tone] = stepState(event);
    return tone === 'warn' || tone === 'error';
}

function groupHeading(group, steps, describe, filter) {
    const newest = steps[0];
    if (group.save) return describe(newest);
    const last = group.events.at(-1);
    const result = group.events.findLast(event => outcomes.has(event.stage))
        || group.events.findLast(event => event.stage === 'run-skip' || event.stage === 'schedule-callback-failed') || last;
    const state = describe(result);
    const manual = group.id === '手动改写';
    const floors = new Set(group.events.map(({ details }) => details?.messageId ?? details?.index)
        .filter(n => Number.isSafeInteger(n) && n >= 0));
    const floor = floors.size === 1 ? [...floors][0] : null;
    let title = group.label || '其他运行记录';
    if (group.id) title = (manual ? '手动改写' : '自动改写') + (floor != null ? ` · 第 ${floor} 层` : '');
    const issueCount = filter === 'attention' ? steps.length : steps.filter(needsAttention).length;
    const summary = group.id ? [state.title, state.brief].filter(Boolean).join(' · ') : '';
    return {
        time: newest.time, title,
        status: group.id ? state.status : issueCount ? '需检查' : group.label ? '已跳过' : '信息',
        tone: group.id ? state.tone : issueCount ? 'warn' : 'info',
        brief: [summary, issueCount && `${issueCount} 条需关注`, filter !== 'attention' && `${steps.length} 条日志`].filter(Boolean).join(' · '),
        detail(body) {
            renderDiagnosticList(body, steps, describe, '');
        },
    };
}

export function renderLogGroups(output, groups, events, labelFor, formatTechnical) {
    const filter = output.dataset?.filter;
    const describe = event => describeStep(event, labelFor, formatTechnical);
    const visible = [];
    for (const group of groups) {
        if (filter === 'save' && !group.save) continue;
        const steps = group.events.filter(event => filter !== 'attention' || needsAttention(event)).reverse();
        if (steps.length) visible.push({ group, steps });
    }
    // Filtering a group may move its latest visible step back in time.
    if (filter === 'attention') {
        const positions = new Map(events.map((event, index) => [event, index]));
        visible.sort((a, b) => positions.get(b.steps[0]) - positions.get(a.steps[0]));
    }
    const empty = !groups.length ? '暂无运行日志' : filter === 'save' ? '暂无保存相关日志' : '暂无需关注的日志';
    renderDiagnosticList(output, visible, ({ group, steps }) => groupHeading(group, steps, describe, filter), empty,
        ({ group }) => group.events[0]);
    return visible.reduce((count, { steps }) => count + steps.length, 0);
}
