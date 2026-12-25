/** engine 的分块：replace。实现按依赖拓扑拆分，对外接口从同名 barrel 导出。 */
import { SCOPE_TAG_MODES, getEffectiveEnabledScopeTags, collectMvuStatusPlaceholderRanges, normalizeScopeTagMode } from '../../scope/model.js';
import { extensionName } from '../../settings/defaults.js';
import { getAppContext } from '../../host/appContext.js';
import { programRuntimeState } from '../state.js';
import { collectScopeRanges } from '../../aiRewrite/planning.js';
import { getXmlCommentProtectRanges, shouldProtectXmlComments } from '../../aiRewrite/commentProtection.js';
import { resolveProcessorReplacement, projectTrackedRangesThroughReplacement, getReplaceCallbackOffset, getProcessorHitSources, buildProcessors } from './patterns.js';

export function applyCompiledReplacementsWithTrackedRanges(originalText, processors = [], ranges = [], options = {}) {
    const source = String(originalText ?? '');
    if (!source) return { text: source, ranges: [...ranges], valid: true };

    let text = source;
    let trackedRanges = (Array.isArray(ranges) ? ranges : []).map((range) => ({ ...range }));
    // 注释与 html 代码块保护对所有改写链路统一生效：程序改写、流式、深度清理与 AI 回退都汇入这里。
    // 局部作用域段传来的 source 已是段内文本，注释范围天然落在段内坐标，无需额外换算。
    const { extension_settings } = getAppContext();
    const protectXmlComments = typeof options.protectXmlComments === 'boolean'
        ? options.protectXmlComments
        : shouldProtectXmlComments(extension_settings?.[extensionName]);
    let protectedRanges = [
        ...collectMvuStatusPlaceholderRanges(source),
        ...(options.protectedRanges || []).map((range) => ({ ...range })),
        ...getXmlCommentProtectRanges(source, protectXmlComments),
    ];
    let valid = trackedRanges.every((range) => Number.isInteger(range.start)
        && Number.isInteger(range.end)
        && range.start >= 0
        && range.end >= range.start
        && range.end <= source.length);
    if (!valid) return { text: source, ranges: trackedRanges, valid: false };

    const onHit = typeof options.onRuleHit === 'function' ? options.onRuleHit : null;
    // 命中回查要按原文坐标定位。逐字符维护「当前 text 下标 → source 原文下标」，
    // 每次替换同步更新，避免多处理器链式替换把不同坐标系的位移混算（会让后续命中
    // 整体偏移，净化对比把「一下」这类相邻正文误算进查找词）。
    let originMap = Array.from({ length: source.length }, (_, index) => index);
    (Array.isArray(processors) ? processors : []).forEach((proc) => {
        if (!proc?.regex) return;
        let nextOriginMap = originMap;
        let priorReplacementDelta = 0;
        text = text.replace(proc.regex, (match, ...args) => {
            const sourceStart = getReplaceCallbackOffset(args);
            if (sourceStart < 0) {
                valid = false;
                return String(resolveProcessorReplacement(proc, match, args) ?? '');
            }
            const start = sourceStart + priorReplacementDelta;
            const matchLength = String(match).length;
            const end = start + matchLength;
            if (protectedRanges.some((range) => start < range.end && range.start < end)) return match;
            const replacement = String(resolveProcessorReplacement(proc, match, args, {
                ...options,
                occurrenceStart: sourceStart,
            }) ?? '');
            if (onHit) {
                const originalStart = originMap[sourceStart] ?? sourceStart;
                const originalEnd = matchLength > 0 && sourceStart + matchLength <= originMap.length
                    ? originMap[sourceStart + matchLength - 1] + 1
                    : originalStart + matchLength;
                for (const source of getProcessorHitSources(proc, match)) {
                    onHit({
                        fingerprint: source.fingerprint,
                        ruleName: source.ruleName,
                        remark: source.remark,
                        mode: source.mode,
                        matchedText: String(match),
                        replacement,
                        scopeStart: Number(options.scopeStart) || 0,
                        start,
                        end,
                        originalStart,
                        originalEnd,
                    });
                }
            }
            protectedRanges = projectTrackedRangesThroughReplacement(protectedRanges, start, end, replacement.length);
            trackedRanges = projectTrackedRangesThroughReplacement(trackedRanges, start, end, replacement.length);
            const originAtStart = originMap[start] ?? source.length;
            const insertedOrigins = new Array(replacement.length).fill(originAtStart);
            nextOriginMap = nextOriginMap.slice(0, start).concat(insertedOrigins, nextOriginMap.slice(end));
            priorReplacementDelta += replacement.length - matchLength;
            return replacement;
        });
        originMap = nextOriginMap;
    });
    return { text, ranges: trackedRanges, valid };
}

function getEnabledScopeTagsForSettings(settings = {}) {
    return getEffectiveEnabledScopeTags(settings);
}

function getScopeTagModeForSettings(settings = {}) {
    return normalizeScopeTagMode(settings?.scopeTagMode);
}

export function applyScopedCompiledReplacementsWithTrackedRanges(originalText, processors = [], scopeSettings = {}, ranges = [], options = {}) {
    const source = String(originalText ?? '');
    let valid = Array.isArray(ranges) && ranges.every((range) => Number.isInteger(range?.start)
        && Number.isInteger(range?.end)
        && range.start >= 0
        && range.end >= range.start
        && range.end <= source.length);
    if (!source || !valid) return { text: source, ranges: [...ranges], valid };

    const scopeTags = getEnabledScopeTagsForSettings(scopeSettings);
    const shouldCleanseInside = getScopeTagModeForSettings(scopeSettings) === SCOPE_TAG_MODES.CLEANSE_INSIDE;
    const transformRange = (start, end, shouldTransform) => {
        const localRanges = [];
        for (const range of ranges) {
            if (range.end <= start || range.start >= end) continue;
            if (range.start < start || range.end > end) {
                valid = false;
                continue;
            }
            localRanges.push({ ...range, start: range.start - start, end: range.end - start });
        }
        const segment = source.slice(start, end);
        // 保持普通整条消息的作用域解析；只有替换匹配被保护。
        const localOptions = options.protectedRanges ? {
            ...options,
            scopeStart: start,
            protectedRanges: options.protectedRanges
                .filter((range) => range.start < end && start < range.end)
                .map((range) => ({
                    start: Math.max(range.start, start) - start,
                    end: Math.min(range.end, end) - start,
                })),
        } : {
            ...options,
            scopeStart: start,
        };
        const result = shouldTransform
            ? applyCompiledReplacementsWithTrackedRanges(segment, processors, localRanges, localOptions)
            : { text: segment, ranges: localRanges, valid: true };
        valid = valid && result.valid;
        return result;
    };

    let output = '';
    let cursor = 0;
    let trackedRanges = [];
    const appendRange = (start, end, shouldTransform) => {
        const result = transformRange(start, end, shouldTransform);
        const outputStart = output.length;
        output += result.text;
        trackedRanges.push(...result.ranges.map((range) => ({
            ...range,
            start: range.start + outputStart,
            end: range.end + outputStart,
        })));
    };

    if (scopeTags.length === 0) {
        appendRange(0, source.length, !shouldCleanseInside);
        return { text: output, ranges: trackedRanges, valid };
    }

    for (const scopeRange of collectScopeRanges(source, scopeSettings)) {
        if (scopeRange.start > cursor) appendRange(cursor, scopeRange.start, !shouldCleanseInside);
        appendRange(scopeRange.start, scopeRange.bodyStart, false);
        if (scopeRange.unclosed) {
            appendRange(scopeRange.bodyStart, scopeRange.end, false);
        } else {
            appendRange(scopeRange.bodyStart, scopeRange.bodyEnd, shouldCleanseInside);
            appendRange(scopeRange.bodyEnd, scopeRange.end, false);
        }
        cursor = scopeRange.end;
    }
    if (cursor < source.length) appendRange(cursor, source.length, !shouldCleanseInside);

    if (trackedRanges.length !== ranges.length) valid = false;
    return { text: output, ranges: trackedRanges, valid };
}

export function applyScopedCompiledReplacements(originalText, processors = [], scopeSettings = {}, options = {}) {
    return applyScopedCompiledReplacementsWithTrackedRanges(
        originalText,
        processors,
        scopeSettings,
        [],
        options,
    ).text;
}

export function applyStreamingProgram(originalText, choices) {
    buildProcessors();
    const { extension_settings } = getAppContext();
    const settings = extension_settings[extensionName] || {};
    const frameChoices = { previous: choices, next: [] };
    const programText = applyScopedCompiledReplacements(
        originalText,
        programRuntimeState.streamingProcessors,
        settings,
        { streamingChoices: frameChoices },
    );
    // 只保留最新帧中的实际出现位置，不保留历史选择。
    choices.splice(0, choices.length, ...frameChoices.next);
    return programText;
}

export function countProcessorMatches(originalText, processors = []) {
    if (typeof originalText !== 'string' || !originalText) return 0;
    let hitCount = 0;
    const protectedRanges = collectMvuStatusPlaceholderRanges(originalText);

    (Array.isArray(processors) ? processors : []).forEach((processor) => {
        if (!processor?.regex) return;
        const regex = new RegExp(processor.regex.source, processor.regex.flags);
        let match;
        while ((match = regex.exec(originalText)) !== null) {
            const matchedText = String(match[0] || '');
            if (matchedText) {
                if (!protectedRanges.some((range) => match.index < range.end && range.start < match.index + matchedText.length)) hitCount++;
            }
            else regex.lastIndex++;
        }
    });

    return hitCount;
}

export function countScopedProcessorMatches(originalText, processors = [], settings = {}) {
    if (typeof originalText !== 'string' || !originalText) return 0;

    const scopeTags = getEnabledScopeTagsForSettings(settings);
    const shouldCleanseInside = getScopeTagModeForSettings(settings) === SCOPE_TAG_MODES.CLEANSE_INSIDE;
    if (scopeTags.length === 0) {
        return shouldCleanseInside ? 0 : countProcessorMatches(originalText, processors);
    }

    let hitCount = 0;
    let cursor = 0;
    const countRange = (start, end) => {
        if (end > start) hitCount += countProcessorMatches(originalText.slice(start, end), processors);
    };

    for (const scopeRange of collectScopeRanges(originalText, settings)) {
        if (!shouldCleanseInside && scopeRange.start > cursor) countRange(cursor, scopeRange.start);
        if (!scopeRange.unclosed && shouldCleanseInside) countRange(scopeRange.bodyStart, scopeRange.bodyEnd);
        cursor = scopeRange.end;
    }
    if (!shouldCleanseInside && cursor < originalText.length) countRange(cursor, originalText.length);

    return hitCount;
}

export function applyScopedReplacementsWithTrackedRanges(originalText, ranges = [], options = {}) {
    if (typeof originalText !== 'string' || !originalText) {
        return { text: String(originalText ?? ''), ranges: [...ranges], valid: true };
    }

    const { extension_settings } = getAppContext();
    const scopeSettings = options.scopeSettings ?? (extension_settings?.[extensionName] || {});
    const scopeTags = getEnabledScopeTagsForSettings(scopeSettings);
    if (getScopeTagModeForSettings(scopeSettings) === SCOPE_TAG_MODES.CLEANSE_INSIDE && scopeTags.length === 0) {
        return { text: originalText, ranges: [...ranges], valid: true };
    }
    const processors = buildProcessors();
    return applyScopedCompiledReplacementsWithTrackedRanges(
        originalText,
        processors,
        scopeSettings,
        ranges,
        options,
    );
}

export function applyScopedReplacements(originalText, options = {}) {
    return applyScopedReplacementsWithTrackedRanges(originalText, [], options).text;
}

/**
 * 对原文跑一次替换，仅采集实际命中的规则来源，供差异片段精确回查。
 * 不消费流式随机选择，所以具体替换文本可能与渲染结果不同，但命中规则一致。
 */
export function collectRuleHits(originalText) {
    const hits = [];
    const source = String(originalText ?? '');
    if (!source) return hits;
    applyScopedReplacements(source, { onRuleHit: (hit) => hits.push(hit) });
    const seen = new Set();
    return hits.filter((hit) => {
        // 痕迹按原文位置去重：start 是当前处理链坐标，同一处命中会被后续替换反复挪动。
        const key = `${hit.fingerprint}|${hit.scopeStart}|${hit.originalStart ?? hit.start}|${hit.matchedText}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

