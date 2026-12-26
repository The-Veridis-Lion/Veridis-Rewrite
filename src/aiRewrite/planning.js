import { normalizeAiNumericSetting } from '../settings/defaults.js';
import { getEffectiveEnabledScopeTags, findNextScopeTagMatch, normalizeScopeTagMode, SCOPE_TAG_MODES } from '../scope/model.js';
import { collectXmlCommentRanges, maskXmlCommentRanges } from './commentProtection.js';
import { recordAiRewriteDebug } from './debug.js';
import { collectVariableUpdateRanges } from '../text/variableUpdates.js';

const responseGuard = `【最终输出格式】严格输出一个 JSON 对象，每个 rewrite_target 的 id 对应一个完整替换字符串，键不增不减。删除本目标时返回空字符串；无需修改时返回本目标原文。按各目标绑定的启用规则完成本轮清理，保留必要事实、数量、否定和动作。完整替换只指标签内已有范围；目标可能是半句，在原位置与保留的前后文拼接通顺即可。locked_context 仅供理解，禁止复制或近义复述进结果，不补入标签外对白、主语或相邻动作。不得输出修改数组、代码块或解释。示例：{"hit-1":"改写结果"}。`;

export function normalizeLimit(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(Math.max(Math.round(parsed), min), max);
}

function getEnabledScopeTags(settings) {
    return getEffectiveEnabledScopeTags(settings);
}

/** 作用域扫描前的统一预处理：排除变量块与（可选）注释、html 代码块，保持坐标不变。 */
export function buildScopeScanText(source, aiSettings) {
    const variableRanges = collectVariableUpdateRanges(source);
    const commentRanges = aiSettings?.protectXmlComments === true ? collectXmlCommentRanges(source) : [];
    const excludedRanges = [...variableRanges, ...commentRanges].sort((a, b) => a.start - b.start);
    return {
        scanText: maskXmlCommentRanges(source, excludedRanges),
        excludedRanges,
        variableRanges,
        commentRanges,
    };
}

export function collectScopeRanges(text, settings) {
    const scopeTags = getEnabledScopeTags(settings);
    const ranges = [];
    if (!text || scopeTags.length === 0) return ranges;

    let cursor = 0;
    while (cursor < text.length) {
        const nextMatch = findNextScopeTagMatch(text, cursor, scopeTags);
        if (!nextMatch) break;
        const { index, scopeTag } = nextMatch;
        const bodyStart = index + scopeTag.startTag.length;
        const endIndex = text.indexOf(scopeTag.endTag, bodyStart);
        if (endIndex < 0) {
            // 未闭合标签统一按「从起始标签起到文末都受保护」处理：正文不再当成可改写区间，
            // 避免规则引擎与 AI 匹配器各自猜一套策略。
            ranges.push({
                start: index,
                bodyStart,
                bodyEnd: bodyStart,
                end: text.length,
                startTag: scopeTag.startTag,
                unclosed: true,
            });
            break;
        }
        ranges.push({
            start: index,
            bodyStart,
            bodyEnd: endIndex,
            end: endIndex + scopeTag.endTag.length,
            startTag: scopeTag.startTag,
        });
        cursor = endIndex + scopeTag.endTag.length;
    }
    return ranges;
}

function getContextWindow(text, items, maxContextChars) {
    const limit = normalizeAiNumericSetting('maxContextChars', maxContextChars);
    if (text.length <= limit) return { start: 0, end: text.length };
    if (!items.length) return { start: 0, end: limit };

    const minStart = Math.min(...items.map((item) => item.start));
    const maxEnd = Math.max(...items.map((item) => item.end));
    const spanLength = maxEnd - minStart;
    if (spanLength >= limit) return { start: minStart, end: maxEnd };
    const padding = Math.max(0, Math.floor((limit - spanLength) / 2));
    let start = Math.max(0, minStart - padding);
    let end = Math.min(text.length, maxEnd + padding);
    if (end - start < limit) {
        start = Math.max(0, end - limit);
        end = Math.min(text.length, start + limit);
    }
    return { start, end };
}

function redactSourceRange(text, start, end, protectedRanges) {
    let output = '';
    let cursor = start;
    protectedRanges.forEach((range) => {
        const bodyStart = Math.max(start, range.bodyStart);
        const bodyEnd = Math.min(end, range.bodyEnd);
        if (bodyEnd <= bodyStart || bodyEnd <= cursor) return;
        output += text.slice(cursor, Math.max(cursor, bodyStart));
        if (!range.omit) output += '[已保护内容]';
        cursor = bodyEnd;
    });
    output += text.slice(cursor, end);
    return output;
}

function getGlobalPromptTemplate(aiSettings) {
    return String(aiSettings.promptTemplate || '');
}

function getItemRewriteInstructions(item) {
    return [...new Set((item.matches || [])
        .map((match) => String(match.aiPromptTemplate || '').trim())
        .filter(Boolean))];
}

export function normalizeStringList(values) {
    return [...new Set((Array.isArray(values) ? values : [])
        .map((value) => String(value || '').trim())
        .filter(Boolean))];
}

function buildCompactPromptPayload(items) {
    const rewriteRules = {};
    const ruleIdByInstruction = new Map();
    const ruleIdsByItem = new Map();
    const localFallbackCandidates = {};
    const candidateIdByValues = new Map();
    const candidateIdByItem = new Map();

    items.forEach((item) => {
        const ruleIds = getItemRewriteInstructions(item).map((instruction) => {
            let ruleId = ruleIdByInstruction.get(instruction);
            if (!ruleId) {
                ruleId = `r${ruleIdByInstruction.size + 1}`;
                ruleIdByInstruction.set(instruction, ruleId);
                rewriteRules[ruleId] = instruction;
            }
            return ruleId;
        });
        ruleIdsByItem.set(item.id, ruleIds);

        // 查找替换「替换」输入框的候选值，去重写成 c1/c2… 组，供模型按 candidates 引用参考。
        const candidates = normalizeStringList(item.localFallbackCandidates);
        if (candidates.length > 0) {
            const candidateKey = JSON.stringify(candidates);
            let candidateId = candidateIdByValues.get(candidateKey);
            if (!candidateId) {
                candidateId = `c${candidateIdByValues.size + 1}`;
                candidateIdByValues.set(candidateKey, candidateId);
                localFallbackCandidates[candidateId] = candidates;
            }
            candidateIdByItem.set(item.id, candidateId);
        }
    });

    return {
        rewriteRulesJson: JSON.stringify(rewriteRules),
        localFallbackCandidatesJson: JSON.stringify(localFallbackCandidates),
        ruleIdsByItem,
        candidateIdByItem,
        ruleCount: ruleIdByInstruction.size,
        candidateSetCount: candidateIdByValues.size,
    };
}

function buildAnnotatedSource(originalText, items, settings, maxContextChars, ruleIdsByItem, candidateIdByItem, aiSettings, completeSource = false) {
    const source = String(originalText || '');
    const sortedItems = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
    const window = completeSource
        ? { start: 0, end: source.length }
        : getContextWindow(source, sortedItems, maxContextChars);
    const { scanText: scopeScanText, excludedRanges, variableRanges, commentRanges } = buildScopeScanText(source, aiSettings);
    const scopeRanges = normalizeScopeTagMode(settings.scopeTagMode) === SCOPE_TAG_MODES.CLEANSE_INSIDE ? [] : collectScopeRanges(scopeScanText, settings);
    const protectedRanges = [
        ...variableRanges.map(range => ({ bodyStart: range.start, bodyEnd: range.end, omit: true })),
        ...scopeRanges,
        ...commentRanges.map((range) => ({
            bodyStart: range.start + 4,
            bodyEnd: Math.max(range.start + 4, range.end - 3),
        })),
    ].sort((a, b) => (a.bodyStart || 0) - (b.bodyStart || 0));
    let rendered = window.start > 0 ? '[前文已省略]\n' : '';
    let cursor = window.start;

    sortedItems.forEach((item) => {
        if (item.start < window.start || item.end > window.end) {
            throw new Error(`改写目标 ${item.id} 超出发送上下文范围`);
        }
        rendered += `<locked_context>${redactSourceRange(source, cursor, item.start, protectedRanges)}</locked_context>`;
        const ruleIds = ruleIdsByItem.get(item.id) || [];
        const rulesAttribute = ruleIds.length > 0 ? ` rules="${ruleIds.join(',')}"` : '';
        const candidateId = candidateIdByItem.get(item.id) || '';
        const candidatesAttribute = candidateId ? ` candidates="${candidateId}"` : '';
        rendered += `<rewrite_target id="${item.id}"${rulesAttribute}${candidatesAttribute}>${source.slice(item.start, item.end)}</rewrite_target>`;
        cursor = item.end;
    });

    rendered += `<locked_context>${redactSourceRange(source, cursor, window.end, protectedRanges)}</locked_context>`;
    if (window.end < source.length) rendered += '\n[后文已省略]';
    return rendered;
}

export function groupRewriteItemsByPrompt(items, aiSettings) {
    const batchSize = normalizeAiNumericSetting('maxItemsPerRequest', aiSettings.maxItemsPerRequest);
    const groups = [];
    for (let start = 0; start < items.length; start += batchSize) {
        groups.push({
            key: `batch-${Math.floor(start / batchSize) + 1}`,
            promptTemplate: getGlobalPromptTemplate(aiSettings),
            items: items.slice(start, start + batchSize),
        });
    }
    return groups;
}

function finishPromptRender(items, annotatedSource, promptTemplate, payload) {
    const template = String(promptTemplate || '');
    const hasRulesPlaceholder = template.includes('{{rewriteRulesJson}}');
    const hasCandidatesPlaceholder = template.includes('{{localFallbackCandidatesJson}}');
    const hasSourcePlaceholder = template.includes('{{annotatedSource}}');
    let rendered = template
        .replaceAll('{{rewriteRulesJson}}', payload.rewriteRulesJson)
        .replaceAll('{{localFallbackCandidatesJson}}', payload.localFallbackCandidatesJson)
        .replaceAll('{{annotatedSource}}', annotatedSource);
    if (!hasRulesPlaceholder) rendered += `\n\n<rewrite_rules>${payload.rewriteRulesJson}</rewrite_rules>`;
    if (!hasCandidatesPlaceholder) rendered += `\n\n<local_fallback_candidates>${payload.localFallbackCandidatesJson}</local_fallback_candidates>`;
    if (!hasSourcePlaceholder) rendered += `\n\n<source>${annotatedSource}</source>`;
    const expectedIds = items.map(item => item.id);
    return {
        prompt: `${rendered}\n\n${responseGuard}\n本次 id：${JSON.stringify(expectedIds)}。`,
        metrics: {
            templateLength: template.length,
            annotatedSourceLength: annotatedSource.length,
            rewriteRulesLength: payload.rewriteRulesJson.length,
            localFallbackCandidatesLength: payload.localFallbackCandidatesJson.length,
            itemCount: items.length,
            ruleCount: payload.ruleCount,
            candidateSetCount: payload.candidateSetCount,
        },
    };
}

function buildSingleSourcePromptRender(originalText, items, settings, aiSettings, promptTemplate) {
    const payload = buildCompactPromptPayload(items);
    const annotatedSource = buildAnnotatedSource(
        originalText,
        items,
        settings,
        aiSettings.maxContextChars,
        payload.ruleIdsByItem,
        payload.candidateIdByItem,
        aiSettings
    );
    return finishPromptRender(items, annotatedSource, promptTemplate, payload);
}

export function renderPromptPure(originalText, items, settings, aiSettings, promptTemplate = getGlobalPromptTemplate(aiSettings)) {
    return buildSingleSourcePromptRender(originalText, items, settings, aiSettings, promptTemplate).prompt;
}

export function renderMultiItemPromptPure(requestItems, settings, aiSettings, promptTemplate = getGlobalPromptTemplate(aiSettings)) {
    const orderedItems = Array.isArray(requestItems) ? requestItems : [];
    const rewriteItems = orderedItems.flatMap((item) => item.rewriteItems || []);
    const payload = buildCompactPromptPayload(rewriteItems);
    const annotatedSource = orderedItems.map((item) => {
        const itemIndex = Number(item.itemIndex);
        const itemIdentity = `item-${itemIndex}`;
        const annotatedItemSource = buildAnnotatedSource(
            item.requestSource,
            item.rewriteItems,
            settings,
            0,
            payload.ruleIdsByItem,
            payload.candidateIdByItem,
            aiSettings,
            true,
        );
        return `<content_item id="${itemIdentity}">\n${annotatedItemSource}\n</content_item>`;
    }).join('\n');
    return finishPromptRender(rewriteItems, annotatedSource, promptTemplate, payload).prompt;
}

export function renderPrompt(originalText, items, settings, aiSettings, promptTemplate = getGlobalPromptTemplate(aiSettings)) {
    const result = buildSingleSourcePromptRender(originalText, items, settings, aiSettings, promptTemplate);
    recordAiRewriteDebug('prompt-built', {
        promptLength: result.prompt.length,
        ...result.metrics,
    });
    return result.prompt;
}
