// Owns the read-only presentation of projected v1 records. Slots determine retention only.
import { formatDeepCleanFailures } from '../deepClean/diagnostics.js';
import { preWriteRejectionAdvice } from '../deepClean/writeErrors.js';
import { getReasoningLimitHint } from './fields.js';
import { formatLocalLogTime } from '../aiRewrite/logTime.js';
import { thinkingLabels } from '../aiRewrite/thinking.js';
import { safeHtml } from '../ui/html.js';
import { renderInlineHelpButton } from '../ui/inlineHelp.js';

const stages = {
    read: '读取资源', scan: '扫描内容', processing: '处理内容', 'lookahead-processing': '预处理下一批',
    'direct-apply': '直接保存', 'review-apply': '审核后保存', complete: '处理完成', stopped: '已停止',
};
const batchModes = { conservative: '保守', stable: '稳定（推荐）', balanced: '均衡', preset: '跟随 AI 配置' };
const scopes = { body: '仅正文标签内', 'whole-message': '整条消息' };
const chevron = '<i class="fas fa-chevron-down" aria-hidden="true"></i>';

function rows(entries) {
    const content = entries.filter(([, value]) => value != null && value !== '')
        .map(([label, value]) => `<div><dt>${safeHtml(label)}</dt><dd>${safeHtml(String(value))}</dd></div>`).join('');
    return content ? `<dl>${content}</dl>` : '';
}

function count(value, unit = '项') {
    return Number.isSafeInteger(value) && value >= 0 ? `${value.toLocaleString('zh-CN')} ${unit}` : '';
}

function section(title, content) {
    return content ? `<details><summary><span>${title}</span>${chevron}</summary>${content}</details>` : '';
}

function describeRecord(record) {
    const { mode = {}, summary: s = {}, terminalStage: stage, failureCode } = record;
    const program = mode.processingMode === 'program';
    const stopped = stage === 'stopped' || failureCode === 'stopped_with_failures';
    const interrupted = !stopped && (stage ? stage !== 'complete' : s.unconfirmedItemCount != null);
    const aiProblem = !program && (s.aiFailedItemCount > 0 || s.failedAiRequestCount > 0 || s.partialAiRequestCount > 0);
    // Before separate AI counters, failedItemCount could also include AI-only failures.
    const legacy = !program && s.failedItemCount != null && s.aiFailedItemCount == null;
    const writeReasons = formatDeepCleanFailures(s.writeFailureCounts, 'write');
    const review = (!legacy && s.failedItemCount > 0) || s.partialWriteUnitCount > 0 || s.unconfirmedItemCount > 0
        || (s.failedItemCount !== 0 && (s.failedUnitCount > 0 || !!writeReasons));
    const rejections = Object.entries(s.writeFailureCounts || {});
    const rejected = !legacy && s.failedItemCount > 0 && s.appliedItemCount === 0 && !s.unconfirmedItemCount
        && s.partialWriteUnitCount === 0 && s.failedUnitCount > 0
        && rejections.every(([reason]) => preWriteRejectionAdvice(reason))
        && rejections.reduce((total, [, n]) => total + n, 0) === s.failedUnitCount;
    let title;
    if (stopped) title = '已停止';
    else if (interrupted) title = '执行中断';
    else if (rejected) title = '保存失败';
    else if (review) title = '已完成，需复核';
    else if (aiProblem) title = '已完成，AI 改写异常';
    else if (record.outcome === 'failure') title = stage === 'complete' ? '已完成，有异常' : '异常记录';
    else if (s.appliedItemCount === 0 && s.failedItemCount === 0 && (s.retainedOriginalItemCount > 0 || s.affectedItemCount === 0)) title = '无需修改';
    else title = record.outcome === 'success' && s.appliedItemCount > 0 ? '正常完成' : '已完成';

    const saveRows = [
        ['已保存', count(s.appliedItemCount)],
        [stopped || interrupted ? '未确认' : '保持原文', count(stopped || interrupted ? s.unconfirmedItemCount : s.retainedOriginalItemCount)],
        ['需复核', legacy ? '' : count(s.failedItemCount)],
    ].filter(([, value]) => value);
    const warning = stopped || interrupted || review || aiProblem || record.outcome === 'failure';
    return { title, warning, rejected, interrupted, stopped, aiProblem, program, legacy, review, saveRows, writeReasons };
}

function aiAdvice(s) {
    const reasons = s.aiFailureCounts || {};
    const tips = [];
    if (reasons.http_401 || reasons.http_403 || reasons.auth_blocked) tips.push('请检查 API Key 和模型访问权限，鉴权失败后会跳过后续请求');
    if (reasons.http_429) tips.push('接口可能限流，请降低请求频率，稍后再试');
    if (reasons.timeout) tips.push('请减小单次 AI 请求规模或延长超时时间');
    const hint = getReasoningLimitHint(s.recentAiFailures);
    if (hint) tips.push(hint.replace(/。$/u, ''));
    else if (reasons.output_truncated) tips.push('请减小单次 AI 请求规模，或在模型允许时提高输出上限');
    if (reasons.missing_connection || reasons.configuration) tips.push('请检查 AI 连接和请求参数');
    if (Object.keys(reasons).some(key => /^(invalid_|id_mismatch|target_mismatch|unsupported_response)/u.test(key))) {
        tips.push('请检查接口和返回格式，尝试用「保守」档减少每次请求的目标数');
    }
    return tips.join('。') || '请在「AI 处理明细」中核对请求结果，再检查 AI 配置和服务状态';
}

function renderNotes(record, state) {
    const { summary: s = {}, terminalStage: stage } = record;
    const notes = [];
    if (state.legacy) notes.push('旧版记录未区分 AI 改写失败和保存异常，不能据此判断未保存的项数');
    if (state.interrupted && ['read', 'scan'].includes(stage)) notes.push('请检查所选资源能否正常打开，再重新扫描');
    if (state.review || state.stopped || (state.interrupted && !['read', 'scan'].includes(stage))) {
        if (s.partialWriteUnitCount > 0) notes.push('部分修改可能已写入。请保留当前编辑，重新加载并核对，不要重复应用');
        else {
            const advice = s.partialWriteUnitCount === 0 ? Object.keys(s.writeFailureCounts || {}).map(preWriteRejectionAdvice).filter(Boolean) : [];
            if (!state.rejected) notes.push('请先核对实际内容，已保存的修改不会回滚，避免重复应用');
            notes.push(...advice);
        }
        if (s.unconfirmedItemCount) notes.push('未确认项没有保存回执，可能尚未处理或提交');
    }
    if (state.aiProblem) {
        if (s.aiFailedItemCount && s.aiFailedAppliedItemCount) {
            notes.push(`${count(s.aiFailedItemCount)} AI 改写失败，其中 ${count(s.aiFailedAppliedItemCount)}已保存其他修改，可能来自程序回退或手动编辑`);
        } else {
            notes.push('AI 未能完成全部改写，程序回退结果或手动修改仍可保存。请以保存统计为准');
        }
        notes.push('处理建议 · ' + aiAdvice(s));
    } else if (!state.program && s.aiRecoveredRequestCount > 0) notes.push('AI 请求重试后已恢复');
    if (!state.program && s.oversizedAiItemCount > 0) notes.push(`${count(s.oversizedAiItemCount)}内容过长，已跳过 AI 并使用程序回退`);
    return notes.map(text => `<p>${safeHtml(text)}</p>`).join('');
}

function overview(record, state, time) {
    const { mode = {}, summary: s = {}, durationMs } = record;
    const ai = mode.processingMode === 'program-ai';
    const policy = { direct: ' · 直接应用', review: ' · 批改后应用' }[mode.programApplyPolicy] || '';
    const seconds = durationMs > 0 ? (durationMs < 100 ? '不到 0.1 秒' : `${Number((durationMs / 1000).toFixed(1))} 秒`) : '';
    const issues = rows([
        ['中断阶段', state.interrupted ? stages[record.terminalStage] : ''],
        ['失败项', state.legacy ? count(s.failedItemCount) : ''],
        ['保存异常原因（按写入单元）', state.writeReasons],
        ['部分写入需复核', s.partialWriteUnitCount ? count(s.partialWriteUnitCount, '个单元') : ''],
        ['AI 异常原因（含重试）', state.aiProblem ? formatDeepCleanFailures(s.aiFailureCounts, 'ai') : ''],
    ]);
    return issues + renderNotes(record, state) + rows([
        ['结束时间', time.slice(0, 19)], ['用时', seconds],
        ['处理模式', ai ? '程序 + AI · 逐批审核' : state.program ? '仅程序' + policy : ''],
        ['聊天消息改写范围', ai && record.resources?.chatBranches !== 0 ? scopes[mode.messageAiScope] : ''],
        ['单次 AI 请求规模', ai ? batchModes[mode.aiBatchMode] : ''],
    ]);
}

function scopeDetails({ resources: r = {}, summary: s = {} }, program) {
    return section('扫描与处理范围', rows([
        ['已扫描内容', count(s.scannedItemCount)], ['命中规则的内容', count(s.affectedItemCount)],
        ['程序替换规则', count(s.programHitCount, '次')],
        [program ? 'AI 改写规则（本地替换）' : 'AI 改写规则', count(s.aiHitCount, '次')],
        ['已选角色卡', count(r.characters, '张')], ['已选聊天分支', count(r.chatBranches, '个')],
        ['已选用户人设', count(r.personas, '个')], ['已选世界书', count(r.worldBooks, '本')],
    ]));
}

function aiDetails(s, state) {
    if (state.program) return '';
    const items = rows([
        ['AI 已改写', count(s.aiChangedItemCount)], ['AI 未改动', count(s.aiUnchangedItemCount)],
        ['改写失败', count(s.aiFailedItemCount)], ['超长跳过', count(s.oversizedAiItemCount)],
    ]);
    const afterFailure = rows([
        ['已保存其他修改', count(s.aiFailedAppliedItemCount)], ['保持原文', count(s.aiFailedOriginalItemCount)],
        ['需复核', count(s.aiFailedReviewItemCount)],
    ]);
    const fallback = s.aiFailedItemCount && afterFailure ? '<h3>AI 改写失败后的保存结果</h3>' + afterFailure : '';
    const requests = rows([
        ['计划请求组数', count(s.totalAiRequestCount, '组')], ['成功组数', count(s.successfulAiRequestCount, '组')],
        ['部分成功组数', count(s.partialAiRequestCount, '组')], ['失败组数', count(s.failedAiRequestCount, '组')],
        ['尝试调用次数', count(s.aiAttemptCount, '次')], ['额外重试次数', count(s.aiRecoveryCount, '次')],
        ['重试成功组数', count(s.aiRecoveredRequestCount, '组')],
        ['AI 异常原因（含重试）', state.aiProblem ? '' : formatDeepCleanFailures(s.aiFailureCounts, 'ai')],
        ['部分请求的处理建议', state.aiProblem ? '' : getReasoningLimitHint(s.recentAiFailures)],
    ]);
    const help = '<p>组结果以重试后为准。每组可包含多项内容，异常原因也会计入后来恢复的请求</p>';
    return section('AI 处理明细', items + fallback + section('请求与重试详情', requests ? requests + help : ''));
}

function technicalDetails(slot, record, program) {
    const { aiRequestSettings: settings = {}, aiRequestMax: peak = {} } = record.summary || {};
    const config = program ? '' : rows([
        ['设置的 Max Tokens', settings.configuredMaxTokens],
        ['请求 max_tokens', settings.requestMaxTokens === 'unset' ? '未指定' : settings.requestMaxTokens],
        ['请求 max_completion_tokens', settings.requestMaxCompletionTokens],
        ['请求思考模式', settings.thinkingMode === 'default' ? '未指定' : thinkingLabels[settings.thinkingMode]],
        ['单次最多内容', count(peak.itemCount, '条')], ['单次最多目标', count(peak.targetCount, '个')],
        ['最长提示词', count(peak.promptLength, '字符')], ['最长响应', count(peak.responseLength, '字符')],
    ]);
    return section('技术详情', rows([['诊断代码', record.failureCode]]) + config + `
        <button type="button" data-diagnostics-expand="${slot}" aria-expanded="false">查看安全 JSON</button>
        <pre data-diagnostics-json="${slot}" tabindex="0" hidden></pre>`);
}

function diagnosticSlot({ slot, record, timestamp }) {
    const state = describeRecord(record);
    const icon = state.rejected && !state.interrupted && !state.stopped ? 'fa-circle-xmark blai-diagnostics-error'
        : state.warning ? 'fa-circle-exclamation blai-diagnostics-warning' : 'fa-circle-check blai-diagnostics-success';
    const time = Number.isFinite(timestamp) ? formatLocalLogTime(timestamp) : '';
    const brief = state.saveRows.map(([label, value]) => `<span>${label} ${value}</span>`).join('');
    return `
        <details class="blai-diagnostics-record" data-diagnostics-slot="${slot}">
            <summary>
                <strong><i class="fas ${icon}" aria-hidden="true"></i>${state.title}</strong>
                <time title="${time}">${time.slice(5, 16) || '时间未记录'}</time>
                <span class="blai-diagnostics-counts">${brief || '保存结果未记录'}</span>
                ${chevron}
            </summary>
            ${overview(record, state, time)}
            ${scopeDetails(record, state.program)}
            ${aiDetails(record.summary || {}, state)}
            ${technicalDetails(slot, record, state.program)}
        </details>`;
}

export function deepCleanPanel(slots = {}) {
    // Never reorder persisted failures or use a display index as a JSON lookup key.
    const records = ['latestFailure', 'previousFailure', 'lastSuccess'].filter(slot => slots[slot])
        .map(slot => {
            const timestamp = Date.parse(slots[slot].endedAt);
            return { slot, record: slots[slot], timestamp: Number.isFinite(timestamp) ? timestamp : -Infinity };
        })
        .sort((a, b) => a.timestamp === b.timestamp ? 0 : b.timestamp - a.timestamp)
        .map(diagnosticSlot).join('');
    return `
        <section class="blai-diagnostics-panel blai-diagnostics-clean" aria-labelledby="blai-diagnostics-deep-clean-title">
            <header class="blai-diagnostics-heading">
                <div class="blai-diagnostics-label">
                    <h2 id="blai-diagnostics-deep-clean-title"><i class="fas fa-wave-square" aria-hidden="true"></i>深度清理记录</h2>
                    ${renderInlineHelpButton('blai-diagnostics-deep-clean-help', '深度清理记录')}
                </div>
                <span><i class="fas fa-hard-drive" aria-hidden="true"></i> 仅保存在本机</span>
            </header>
            <small id="blai-diagnostics-deep-clean-help" hidden>
                <span>本机保留最近 1 次正常记录和 2 次异常记录，按结束时间从新到旧显示</span>
                <span>AI 改写异常也会留下记录，程序处理或手动修改仍可保存。点开记录查看原因和建议</span>
                <span>已保存表示写入已确认，保持原文表示无需保存。需复核表示保存遇到问题，未确认表示停止或中断时没有回执</span>
                <span>安全 JSON 仅供本机排查，可能包含模型名称。分享时请用「导出异常记录」</span>
            </small>
            <div class="blai-diagnostics-list">${records || '暂无深度清理记录'}</div>
            <footer>
                <p><i class="fas fa-shield-halved" aria-hidden="true"></i>仅导出最近两次异常记录，不含聊天正文、资源名称和模型名称</p>
                <div class="blai-diagnostics-actions">
                    <button id="blai-diagnostics-export-failures" type="button"${slots.latestFailure || slots.previousFailure ? '' : ' disabled'}><i class="fas fa-download" aria-hidden="true"></i>导出异常记录</button>
                    <button id="blai-diagnostics-clear-deep-clean" type="button" class="blai-diagnostics-clear"${records ? '' : ' disabled'}><i class="fas fa-trash-can" aria-hidden="true"></i>清除本地记录</button>
                </div>
            </footer>
        </section>`;
}
