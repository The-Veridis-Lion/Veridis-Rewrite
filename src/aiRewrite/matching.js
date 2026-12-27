/*
 * Owns AI Rule matcher compilation, source-scope matching, Program fallback
 * transformation for matched ranges, and rewrite-item construction. It does
 * not issue AI requests, own generation/task state, mutate messages, or
 * persist chat data.
 */

import { splitTextRangeIntoSentences as splitEditableRangeIntoSentences } from '../text/sentences.js';
import { logger } from '../log.js';
import { compileSimpleTargetPattern, buildTargetLiteralPattern, pickReplacement, resolveProcessorReplacement } from '../rules/engine.js';
import { compileRegexTarget, iterateRuleMatches } from '../rules/regex.js';
import { collectMvuStatusPlaceholderRanges, normalizeOptionalXmlTagNameInput, resolveScopeRanges } from '../scope/model.js';
import { collectXmlCommentRanges, maskXmlCommentRanges } from './commentProtection.js';
import { collectVariableUpdateRanges, omitVariableUpdates } from '../text/variableUpdates.js';
import { escapeRegExp } from '../util/regex.js';

export { escapeRegExp };

export function getAiXmlScopeTag(aiSettings) {
    const tagName = normalizeOptionalXmlTagNameInput(aiSettings?.xmlScopeTag, 'content');
    return {
        wholeMessage: tagName === '',
        tagName,
        startTag: tagName ? `<${tagName}>` : '',
        endTag: tagName ? `</${tagName}>` : '',
    };
}

export function collectAiXmlScopeSegments(text, aiSettings, { includeEmpty = false } = {}) {
    const source = String(text || '');
    const commentRanges = [
        ...collectVariableUpdateRanges(source),
        ...(aiSettings?.protectXmlComments === true ? collectXmlCommentRanges(source) : []),
    ].sort((a, b) => a.start - b.start);
    const searchSource = commentRanges.length > 0 ? maskXmlCommentRanges(source, commentRanges) : source;
    const { wholeMessage, tagName } = getAiXmlScopeTag(aiSettings);
    if (wholeMessage) {
        return source.length > 0 ? [{
            index: 0,
            start: 0,
            end: source.length,
            outerStart: 0,
            outerEnd: source.length,
        }] : [];
    }
    const escapedTagName = escapeRegExp(tagName);
    const startRegex = new RegExp(`<\\s*${escapedTagName}(?:\\s+[^<>]*)?\\s*>`, 'giu');
    const endRegex = new RegExp(`<\\s*/\\s*${escapedTagName}\\s*>`, 'giu');
    const segments = [];
    let startMatch;

    while ((startMatch = startRegex.exec(searchSource)) !== null) {
        const bodyStart = startRegex.lastIndex;
        endRegex.lastIndex = bodyStart;

        const endMatch = endRegex.exec(searchSource);
        const endIndex = endMatch?.index ?? -1;
        if (endIndex < 0) break;

        if (includeEmpty || endIndex > bodyStart) {
            segments.push({
                index: segments.length,
                start: bodyStart,
                end: endIndex,
                outerStart: startMatch.index,
                outerEnd: endRegex.lastIndex,
            });
        }
        startRegex.lastIndex = endRegex.lastIndex;
    }

    return segments;
}

export function getAiXmlScopedRequestText(text, aiSettings) {
    const source = String(text || '');
    const segments = collectAiXmlScopeSegments(source, aiSettings);
    if (segments.length === 0) return omitVariableUpdates(source);
    return segments
        .map((segment) => omitVariableUpdates(source.slice(segment.outerStart, segment.outerEnd)))
        .join('\n');
}

function rangeOverlaps(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
}

function rangeOverlapsAny(start, end, ranges) {
    return ranges.some((range) => rangeOverlaps(start, end, range.start, range.end));
}

function intersectRanges(leftRanges, rightRanges) {
    const intersections = [];
    for (const left of leftRanges) {
        for (const right of rightRanges) {
            const start = Math.max(left.start, right.start);
            const end = Math.min(left.end, right.end);
            if (start < end) intersections.push({ start, end });
        }
    }
    return intersections.sort((left, right) => left.start - right.start || left.end - right.end);
}

function subtractRanges(sourceRanges, excludedRanges) {
    const excluded = [...excludedRanges]
        .filter((range) => Number.isInteger(range?.start) && Number.isInteger(range?.end) && range.start < range.end)
        .sort((left, right) => left.start - right.start || left.end - right.end);
    const remaining = [];

    for (const sourceRange of sourceRanges) {
        let cursor = sourceRange.start;
        for (const excludedRange of excluded) {
            if (excludedRange.end <= cursor) continue;
            if (excludedRange.start >= sourceRange.end) break;
            if (excludedRange.start > cursor) {
                remaining.push({ start: cursor, end: Math.min(excludedRange.start, sourceRange.end) });
            }
            cursor = Math.max(cursor, excludedRange.end);
            if (cursor >= sourceRange.end) break;
        }
        if (cursor < sourceRange.end) remaining.push({ start: cursor, end: sourceRange.end });
    }

    return remaining;
}

function collectCodeRanges(text) {
    const ranges = [];
    const fenceRegex = /```[\s\S]*?```/g;
    for (const fenceMatch of text.matchAll(fenceRegex)) {
        ranges.push({ start: fenceMatch.index, end: fenceMatch.index + fenceMatch[0].length });
    }

    for (let index = 0; index < text.length; index++) {
        if (text[index] !== '`' || rangeOverlapsAny(index, index + 1, ranges)) continue;
        const endIndex = text.indexOf('`', index + 1);
        if (endIndex < 0) break;
        if (!text.slice(index + 1, endIndex).includes('\n')) {
            ranges.push({ start: index, end: endIndex + 1 });
        }
        index = endIndex;
    }

    return ranges.sort((a, b) => a.start - b.start);
}

export function compileAiMatchers(settings) {
    const matchers = [];

    (settings.rules || []).forEach((rule, ruleIndex) => {
        if (!rule || rule.enabled === false) return;
        (rule.subRules || []).forEach((subRule, subRuleIndex) => {
            if (!subRule || subRule.enabled === false || subRule.rewriteMode !== 'ai') return;
            const mode = subRule.mode || 'text';
            const targets = Array.isArray(subRule.targets) ? subRule.targets : [];
            const replacements = Array.isArray(subRule.replacements) ? subRule.replacements : [];
            const ruleLabel = subRule.remark || rule.name || `合集 ${ruleIndex + 1}`;
            const base = {
                ruleIndex,
                subRuleIndex,
                ruleName: rule.name || '',
                ruleLabel,
                mode,
                replacements,
                aiPromptTemplate: String(subRule.aiPromptTemplate || ''),
            };

            targets.forEach((target) => {
                const normalizedTarget = String(target || '');
                if (!normalizedTarget) return;
                try {
                    if (mode === 'regex' || mode === 'simple') {
                        const compile = mode === 'regex' ? compileRegexTarget : compileSimpleTargetPattern;
                        const compiled = compile(normalizedTarget);
                        if (!compiled.ok) {
                            logger.warn(`AI 改写忽略非法规则: ${normalizedTarget} (${compiled.error.message})`);
                            return;
                        }
                        matchers.push({ ...base, target: normalizedTarget, regex: compiled.value.regex });
                        return;
                    }
                    const regex = new RegExp(buildTargetLiteralPattern(normalizedTarget), 'gmu');
                    matchers.push({ ...base, target: normalizedTarget, regex });
                } catch (err) {
                    logger.warn(`AI 改写规则解析失败: ${normalizedTarget}`, err);
                }
            });
        });
    });

    return matchers;
}

export function collectAiMatches(text, settings, aiSettings, options = {}) {
    const source = String(text || '');
    const messageScoped = options.messageScoped !== false;
    const segments = messageScoped
        ? collectAiXmlScopeSegments(source, aiSettings)
        : (source.length > 0 ? [{ index: 0, start: 0, end: source.length, outerStart: 0, outerEnd: source.length }] : []);
    options.onScopeSegments?.(segments, source);
    if (segments.length === 0) return [];
    const codeRanges = collectCodeRanges(source);
    const placeholderRanges = collectMvuStatusPlaceholderRanges(source);
    const commentRanges = [
        ...collectVariableUpdateRanges(source),
        ...(aiSettings.protectXmlComments === true ? collectXmlCommentRanges(source) : []),
    ].sort((a, b) => a.start - b.start);
    const scopeScanText = commentRanges.length > 0 ? maskXmlCommentRanges(source, commentRanges) : source;
    const { editable } = resolveScopeRanges(scopeScanText, settings);
    const isAllowedByScope = (start, end) => editable.some(range => start >= range.start && end <= range.end);
    const matches = [];

    const matchers = Array.isArray(options.compiledMatchers)
        ? options.compiledMatchers
        : compileAiMatchers(settings);
    for (const matcher of matchers) {
        for (const segment of segments) {
            for (const match of iterateRuleMatches(source, matcher.regex, segment.start, segment.end)) {
                const matchedText = match[0];
                const start = match.index;
                const end = start + matchedText.length;
                if (isAllowedByScope(start, end)
                    && !rangeOverlapsAny(start, end, placeholderRanges)
                    && !rangeOverlapsAny(start, end, codeRanges)
                    && !rangeOverlapsAny(start, end, commentRanges)) {
                    matches.push({
                        ...matcher,
                        matchedText,
                        captures: match.slice(1),
                        groups: match.groups && typeof match.groups === 'object' ? { ...match.groups } : null,
                        start,
                        end,
                    });
                }
            }
        }
    }

    return matches.sort((a, b) => a.start - b.start || a.end - b.end);
}

function getAiProgramFallbackReplacement(match, sourceText = '') {
    const replacements = Array.isArray(match?.replacements) ? match.replacements : [];
    if (replacements.length === 0) return '';

    if (match.mode === 'regex') {
        const args = [
            ...(Array.isArray(match.captures) ? match.captures : []),
            Number(match.start) || 0,
            String(sourceText || ''),
        ];
        if (match.groups && typeof match.groups === 'object') args.push(match.groups);
        return resolveProcessorReplacement({ kind: 'regex', replacements }, String(match.matchedText || ''), args);
    }

    return String(pickReplacement(replacements) ?? '');
}

export function getOccurrenceProgramFallbackText(occurrence, sourceText) {
    // Automatic tasks select only on fallback; retain even deletion for later finalization.
    if (occurrence.programFallbackText === undefined) {
        occurrence.programFallbackText = getAiProgramFallbackReplacement(occurrence, sourceText);
    }
    return occurrence.programFallbackText;
}

export function applyAiProgramFallbackMatches(text, matches = []) {
    const source = String(text || '');
    if (!source || !Array.isArray(matches) || matches.length === 0) return source;

    const sorted = [...matches]
        .filter((match) => Number.isFinite(Number(match?.start)) && Number.isFinite(Number(match?.end)) && Number(match.end) > Number(match.start))
        .sort((a, b) => Number(b.start) - Number(a.start) || Number(b.end) - Number(a.end));
    const appliedRanges = [];
    let output = source;

    for (const match of sorted) {
        const start = Math.max(0, Math.min(output.length, Number(match.start)));
        const end = Math.max(start, Math.min(output.length, Number(match.end)));
        if (appliedRanges.some((range) => start < range.end && range.start < end)) continue;
        if (output.slice(start, end) !== String(match.matchedText || '')) continue;

        const replacement = getAiProgramFallbackReplacement(match, source);
        output = output.slice(0, start) + replacement + output.slice(end);
        appliedRanges.push({ start, end });
    }

    return output;
}

export function collectEditableRanges(text, settings, aiSettings) {
    const source = String(text || '');
    const xmlSegments = collectAiXmlScopeSegments(source, aiSettings);
    if (xmlSegments.length === 0) return [];

    const commentRanges = [
        ...collectVariableUpdateRanges(source),
        ...(aiSettings?.protectXmlComments === true ? collectXmlCommentRanges(source) : []),
    ].sort((a, b) => a.start - b.start);
    const scopeScanText = commentRanges.length > 0 ? maskXmlCommentRanges(source, commentRanges) : source;
    const { editable } = resolveScopeRanges(scopeScanText, settings);
    const xmlBodies = xmlSegments.map((segment) => ({ start: segment.start, end: segment.end }));
    return subtractRanges(intersectRanges(xmlBodies, editable), [
        ...collectMvuStatusPlaceholderRanges(source),
        ...collectCodeRanges(source),
        ...commentRanges,
    ]);
}

function addDelimitedSentenceWrappers(text, range, open, close, wrappers) {
    let cursor = range.start;
    while (cursor < range.end) {
        const openStart = text.indexOf(open, cursor);
        if (openStart < 0 || openStart >= range.end) break;
        const closeStart = text.indexOf(close, openStart + open.length);
        if (closeStart < 0 || closeStart >= range.end) break;
        wrappers.push({
            start: openStart,
            end: closeStart + close.length,
            interiorStart: openStart + open.length,
            interiorEnd: closeStart,
        });
        cursor = closeStart + close.length;
    }
}

function addAsteriskSentenceWrappers(text, range, marker, wrappers) {
    const markers = [];
    for (let cursor = range.start; cursor < range.end;) {
        const token = text.startsWith('**', cursor) ? '**' : text[cursor] === '*' ? '*' : '';
        if (!token) {
            cursor += 1;
            continue;
        }
        if (token === marker) markers.push(cursor);
        cursor += token.length;
    }
    for (let index = 0; index + 1 < markers.length; index += 2) {
        const openStart = markers[index];
        const closeStart = markers[index + 1];
        wrappers.push({
            start: openStart,
            end: closeStart + marker.length,
            interiorStart: openStart + marker.length,
            interiorEnd: closeStart,
        });
    }
}

function collectSentenceWrappers(text, range) {
    const wrappers = [];
    addDelimitedSentenceWrappers(text, range, '“', '”', wrappers);
    addDelimitedSentenceWrappers(text, range, '‘', '’', wrappers);
    addDelimitedSentenceWrappers(text, range, '「', '」', wrappers);
    addDelimitedSentenceWrappers(text, range, '『', '』', wrappers);
    addDelimitedSentenceWrappers(text, range, '（', '）', wrappers);
    addDelimitedSentenceWrappers(text, range, '(', ')', wrappers);
    addAsteriskSentenceWrappers(text, range, '*', wrappers);
    addAsteriskSentenceWrappers(text, range, '**', wrappers);
    return wrappers;
}

function getSentenceSpan(text, match, range, wrappers = [], sentenceList = null) {
    const sentences = sentenceList || splitEditableRangeIntoSentences(text, range);
    const first = sentences.find((sentence) => match.start >= sentence.start && match.start < sentence.end);
    let last = null;
    for (let index = sentences.length - 1; index >= 0; index -= 1) {
        const sentence = sentences[index];
        if (match.end > sentence.start && match.end <= sentence.end) {
            last = sentence;
            break;
        }
    }
    if (!first || !last) return { start: match.start, end: match.end };

    let start = first.start;
    let advanced = true;
    while (advanced) {
        const precedingClosers = wrappers.filter((wrapper) => wrapper.interiorEnd === start);
        const nextStart = precedingClosers.length > 0 ? Math.max(...precedingClosers.map((wrapper) => wrapper.end)) : start;
        advanced = nextStart > start && nextStart <= match.start;
        if (advanced) start = nextStart;
    }

    let end = last.end;
    let extended = true;
    while (extended) {
        const targetClosers = wrappers.filter((wrapper) => wrapper.start >= start
            && wrapper.start < end
            && wrapper.interiorEnd === end);
        const nextEnd = targetClosers.length > 0 ? Math.max(...targetClosers.map((wrapper) => wrapper.end)) : end;
        extended = nextEnd > end;
        if (extended) end = nextEnd;
    }
    while (start < match.start && /\s/u.test(text[start])) start += 1;
    while (end > match.end && /\s/u.test(text[end - 1])) end -= 1;
    return { start, end };
}

function getTextUnitSentences(text, range, sentenceList = null) {
    return (sentenceList || splitEditableRangeIntoSentences(text, range))
        .filter((sentence) => text.slice(sentence.start, sentence.end)
            .replace(/[“”‘’「」『』（）()*]/gu, '')
            .trim() !== '');
}

function getRewriteTargetRange(text, match, editableRange, cache = null) {
    const wrappers = cache?.getWrappers(editableRange) ?? collectSentenceWrappers(text, editableRange);
    const containing = wrappers
        .filter((wrapper) => match.start >= wrapper.interiorStart && match.end <= wrapper.interiorEnd)
        .map((wrapper) => ({
            wrapper,
            interiorRange: { start: wrapper.interiorStart, end: wrapper.interiorEnd },
        }));
    const multiSentenceWrapper = containing
        .map((entry) => ({
            ...entry,
            sentenceCount: getTextUnitSentences(
                text,
                entry.interiorRange,
                cache?.getSentences(entry.interiorRange),
            ).length,
        }))
        .filter((entry) => entry.sentenceCount > 1)
        .sort((left, right) => (left.wrapper.end - left.wrapper.start) - (right.wrapper.end - right.wrapper.start))[0];
    const targetRange = { ...(multiSentenceWrapper?.interiorRange || editableRange) };
    // Neighboring wrapped prose is a separate unit, even without a sentence terminator.
    for (const wrapper of wrappers) {
        if (wrapper.end <= match.start) targetRange.start = Math.max(targetRange.start, wrapper.end);
        if (wrapper.start >= match.end) targetRange.end = Math.min(targetRange.end, wrapper.start);
    }

    return getSentenceSpan(text, match, targetRange, wrappers, cache?.getSentences(targetRange));
}

function coalesceOverlappingRewriteTargets(targets) {
    const coalesced = [];
    for (const target of [...targets].sort((left, right) => left.start - right.start || left.end - right.end)) {
        const previous = coalesced.at(-1);
        if (previous && target.start < previous.end) {
            previous.end = Math.max(previous.end, target.end);
            previous.matches.push(target.match);
            continue;
        }
        coalesced.push({ start: target.start, end: target.end, matches: [target.match] });
    }
    return coalesced;
}

function copyRawOccurrence(match, sentenceStart, sourceText, options) {
    return {
        ruleIndex: Number(match.ruleIndex),
        subRuleIndex: Number(match.subRuleIndex),
        aiPromptTemplate: String(match.aiPromptTemplate || ''),
        matchedText: String(match.matchedText || ''),
        relativeStart: match.start - sentenceStart,
        // Keep automatic fallback inputs without selecting a candidate on the AI path.
        ...(options.includeProgramFallback !== false
            ? { programFallbackText: getAiProgramFallbackReplacement(match, sourceText) }
            : {
                mode: match.mode,
                replacements: [...match.replacements],
                captures: match.captures,
                groups: match.groups,
                start: match.start,
            }),
    };
}

export function buildRewriteItems(text, matches, settings, aiSettings, options = {}) {
    const source = String(text || '');
    if (!Array.isArray(matches) || matches.length === 0) return [];
    const segments = collectAiXmlScopeSegments(source, aiSettings);
    const editableRanges = collectEditableRanges(source, settings, aiSettings);
    const sentenceCache = new Map();
    const wrapperCache = new Map();
    const rangeKey = (range) => `${range.start}:${range.end}`;
    const rangeCache = {
        getWrappers(range) {
            const key = rangeKey(range);
            if (!wrapperCache.has(key)) wrapperCache.set(key, collectSentenceWrappers(source, range));
            return wrapperCache.get(key);
        },
        getSentences(range) {
            const key = rangeKey(range);
            if (!sentenceCache.has(key)) sentenceCache.set(key, splitEditableRangeIntoSentences(source, range));
            return sentenceCache.get(key);
        },
    };
    const targets = [];

    for (const match of matches) {
        const editableRange = editableRanges.find((range) => match.start >= range.start && match.end <= range.end);
        if (!editableRange) continue;
        const target = getRewriteTargetRange(source, match, editableRange, rangeCache);
        if (target.start > match.start || target.end < match.end || target.start >= target.end) continue;
        targets.push({ ...target, match });
    }

    return coalesceOverlappingRewriteTargets(targets)
        .map((target, index) => {
            const segment = segments.find((entry) => target.start >= entry.start && target.end <= entry.end);
            if (!segment) return null;
            return {
                id: typeof options.createId === 'function'
                    ? String(options.createId(index, target))
                    : `hit-${index + 1}`,
                segmentIndex: segment.index,
                start: target.start,
                end: target.end,
                relativeStart: target.start - segment.start,
                text: source.slice(target.start, target.end),
                matches: target.matches
                    .sort((left, right) => left.start - right.start || left.end - right.end)
                    .map((match) => copyRawOccurrence(match, target.start, source, options)),
            };
        })
        .filter(Boolean);
}

function isValidTrackedRange(range, sourceLength) {
    return Number.isInteger(range?.start)
        && Number.isInteger(range?.end)
        && range.start >= 0
        && range.end >= range.start
        && range.end <= sourceLength;
}

export function resolveRewriteTrackedRanges(sourceText, items, aiSettings) {
    const source = String(sourceText || '');
    const segments = collectAiXmlScopeSegments(source, aiSettings);
    const ranges = [];

    for (const item of Array.isArray(items) ? items : []) {
        const itemId = String(item?.id || '');
        const segment = Number.isInteger(item?.segmentIndex) ? segments[item.segmentIndex] : null;
        const relativeStart = Number(item?.relativeStart);
        const itemText = String(item?.text || '');
        const start = segment && Number.isInteger(relativeStart) ? segment.start + relativeStart : -1;
        const end = start + itemText.length;
        if (!segment
            || start < segment.start
            || end > segment.end
            || source.slice(start, end) !== itemText) {
            return { valid: false, ranges: [], failedItemId: itemId };
        }

        ranges.push({
            itemId,
            rangeType: 'sentence',
            start,
            end,
        });
        for (const [occurrenceIndex, occurrence] of (item.matches || []).entries()) {
            const occurrenceStart = start + Number(occurrence?.relativeStart);
            const matchedText = String(occurrence?.matchedText || '');
            const occurrenceEnd = occurrenceStart + matchedText.length;
            if (!Number.isInteger(occurrenceStart)
                || !Number.isInteger(occurrenceEnd)
                || occurrenceStart < start
                || occurrenceEnd > end
                || occurrenceEnd <= occurrenceStart
                || source.slice(occurrenceStart, occurrenceEnd) !== matchedText) {
                return { valid: false, ranges: [], failedItemId: itemId };
            }
            ranges.push({
                itemId,
                occurrenceIndex,
                rangeType: 'occurrence',
                start: occurrenceStart,
                end: occurrenceEnd,
            });
        }
    }

    return { valid: true, ranges, failedItemId: '' };
}

export function materializeProjectedRewriteItems(programText, items, projectedRanges) {
    const source = String(programText || '');
    const ranges = Array.isArray(projectedRanges) ? projectedRanges : [];
    const materialized = [];

    for (const item of Array.isArray(items) ? items : []) {
        const itemId = String(item?.id || '');
        const sentenceRange = ranges.find((range) => range?.rangeType === 'sentence' && range.itemId === itemId);
        if (!isValidTrackedRange(sentenceRange, source.length)) {
            return { valid: false, items: [], failedItemId: itemId };
        }
        const projectedMatches = [];
        for (const [occurrenceIndex, occurrence] of (item.matches || []).entries()) {
            const occurrenceRange = ranges.find((range) => range?.rangeType === 'occurrence'
                && range.itemId === itemId
                && range.occurrenceIndex === occurrenceIndex);
            if (!isValidTrackedRange(occurrenceRange, source.length)
                || occurrenceRange.start < sentenceRange.start
                || occurrenceRange.end > sentenceRange.end) {
                return { valid: false, items: [], failedItemId: itemId };
            }
            projectedMatches.push({
                ...occurrence,
                // Prompt coordinates follow the projected sentence even when XML bodies are later cropped.
                relativeStart: occurrenceRange.start - sentenceRange.start,
                matchedText: source.slice(occurrenceRange.start, occurrenceRange.end),
                projectedStart: occurrenceRange.start,
                projectedEnd: occurrenceRange.end,
            });
        }
        materialized.push({
            ...item,
            start: sentenceRange.start,
            end: sentenceRange.end,
            text: source.slice(sentenceRange.start, sentenceRange.end),
            matches: projectedMatches,
        });
    }

    return { valid: true, items: materialized, failedItemId: '' };
}

export function countMatchedAiRules(matches = []) {
    return new Set(matches.map(match => `${match.ruleIndex}:${match.subRuleIndex}`)).size;
}

// buildRewriteItems orders occurrences by position. Track the furthest end so
// nested and partially overlapping hits count, but adjacent hits stay distinct.
export function getMultiRuleTargets(items = []) {
    const multiple = [];
    items.forEach((item, index) => {
        if (!item?.matches || item.matches.length < 2) return;
        const groups = new Map();
        let furthest = -1, owner = '', overlap = false;
        for (const match of item.matches) {
            const { ruleIndex, subRuleIndex, relativeStart, matchedText } = match;
            const key = `${ruleIndex}:${subRuleIndex}`;
            if (!groups.has(ruleIndex)) groups.set(ruleIndex, new Set());
            groups.get(ruleIndex).add(subRuleIndex);
            if (relativeStart < furthest && key !== owner) overlap = true;
            const end = relativeStart + matchedText.length;
            if (end > furthest) {
                furthest = end;
                owner = key;
            }
        }
        if (groups.size > 1 || groups.get(item.matches[0].ruleIndex).size > 1) {
            multiple.push({ index, groups, overlap });
        }
    });
    return multiple;
}

export function extractCurrentAiRewriteScope(text, aiSettings) {
    const source = String(text || '');
    const segments = collectAiXmlScopeSegments(source, aiSettings);
    if (segments.length === 0) {
        return { ok: false, text: '', tailLength: source.length, reason: 'content-scope-missing' };
    }
    const scopedText = getAiXmlScopedRequestText(source, aiSettings);
    return {
        ok: true,
        text: scopedText,
        tailLength: Math.max(0, source.length - scopedText.length),
        reason: '',
    };
}
