// Inspect the current branch in memory. Do not run replacements or retain the source.
import { getAppContext } from '../host/appContext.js';
import { extensionName } from '../settings/defaults.js';
import { compileProcessors, countScopedProcessorMatches } from '../rules/engine.js';
import { collectAiMatches, collectEditableRanges, getAiXmlScopeTag } from '../aiRewrite/matching.js';
import { getEnabledScopeTags, getScopeTagRows, resolveScopeRanges } from './model.js';

export function getScopeConflict(settings) {
    const { startTag } = getAiXmlScopeTag(settings.aiRewrite);
    if (!startTag || settings.scopeTagMode === 'cleanse-inside') return '';
    return getEnabledScopeTags(settings).some(tag => tag.startTag === startTag) ? startTag : '';
}

export function inspectLatestScope() {
    const { chat, extension_settings } = getAppContext();
    const settings = extension_settings[extensionName];
    const ai = settings.aiRewrite || {};
    const message = chat?.findLast(msg => msg && !msg.is_user && !msg.is_system);
    if (!message) return { reason: '当前聊天暂无助手回复' };
    const source = typeof message.mes === 'string' ? message.mes : '';
    if (!source.trim() || source.trim() === '...') return { reason: '最近回复为空或仍在生成，请稍后再试' };

    const mode = settings.scopeTagMode;
    const paired = new Set();
    const { editable } = resolveScopeRanges(source, settings, paired);
    const tags = getScopeTagRows(getEnabledScopeTags(settings)).map(row => ({
        label: row.label,
        names: row.members.map(tag => tag.startTag),
        matched: row.members.some(tag => paired.has(tag.startTag.slice(1, -1))),
    }));
    const hasText = ranges => ranges.some(({ start, end }) => /\S/u.test(source.slice(start, end)));
    const programHits = countScopedProcessorMatches(source, compileProcessors(settings.rules).dataProcessors, settings);
    let programReason = '';
    if (!programHits) {
        if (mode === 'cleanse-inside' && !tags.length) programReason = '未启用标签，请先选择要处理的标签';
        else if (mode === 'cleanse-inside' && !paired.size) programReason = '未找到已启用的完整标签对';
        else programReason = hasText(editable) ? '范围内未命中程序规则' : '当前范围没有可处理的文字';
    }

    const { startTag } = getAiXmlScopeTag(ai);
    let foundBody = false;
    const aiHits = collectAiMatches(source, settings, ai, {
        onScopeSegments(segments) { foundBody = hasText(segments); },
    }).length;
    let aiReason = '';
    if (!aiHits) {
        if (!foundBody && startTag) aiReason = `未找到完整且非空的 ${startTag} 正文，请核对 AI 设置`;
        else if (hasText(collectEditableRanges(source, settings, ai))) aiReason = '范围内未命中 AI 规则';
        else if (getScopeConflict(settings)) aiReason = '正文标签已受保护，没有可改写的文字';
        else aiReason = '没有可改写的文字，请检查标签范围、注释、代码和变量保护';
    }
    return { mode, tags, programHits, programReason, body: startTag || '整条消息', aiHits, aiReason, aiEnabled: ai.enabled === true };
}
