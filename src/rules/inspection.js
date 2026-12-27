/** Owns read-only rule inspection. Never execute a saved action or consume a random candidate. */
import { resolveScopeRanges, collectMvuStatusPlaceholderRanges } from '../scope/model.js';
import { compileProcessors, countProcessorMatches, resolveProcessorReplacement } from './engine.js';
import { iterateRuleMatches } from './regex.js';

export function inspectProgramRules(source, settings) {
    const segments = resolveScopeRanges(source, settings).editable.map(({ start, end }) => source.slice(start, end));
    const hits = [];
    let active = 0;
    for (const [group, row] of (settings.rules || []).entries()) {
        if (row.enabled === false) continue;
        for (const [index, sub] of (row.subRules || []).entries()) {
            if (sub.enabled === false || sub.rewriteMode === 'ai') continue;
            active++;
            const processors = compileProcessors([{ subRules: [sub] }]).dataProcessors;
            if (segments.some(segment => countProcessorMatches(segment, processors))) hits.push({ group, index });
        }
    }
    const reason = !active ? '未开启程序规则' : !segments.some(segment => segment.trim())
        ? '当前净化范围没有可处理的文字' : '范围内未命中程序规则';
    return { hits, reason: hits.length ? '' : reason };
}

// Test expressions against the sample itself, independently of conversation scope.
// Resolve each hit against the original sample so overlapping patterns cannot amplify the output.
export function testRuleSample(source, rule) {
    const sample = { ...rule, rewriteMode: 'program', replacements: rule.replacements.slice(0, 1) };
    const processors = compileProcessors([{ subRules: [sample] }]).dataProcessors;
    const locked = collectMvuStatusPlaceholderRanges(source);
    const matches = [];
    for (const proc of processors) {
        for (const match of iterateRuleMatches(source, proc.regex)) {
            const start = match.index;
            const end = start + match[0].length;
            if (locked.some(span => span.start < end && start < span.end)) continue;
            const replacement = resolveProcessorReplacement(proc, match[0], [...match.slice(1), start, source]);
            matches.push({ start, end, replacement });
            if (matches.length > 1000) throw new Error('命中过多，请缩短测试文本');
        }
    }
    matches.sort((a, b) => a.start - b.start);
    const ranges = [];
    let cursor = 0;
    let preview = '';
    for (const match of matches) {
        if (match.start < cursor) continue;
        ranges.push(match);
        preview += source.slice(cursor, match.start) + match.replacement;
        if (preview.length > 50000) throw new Error('测试结果过长，请缩短示例或替换候选');
        cursor = match.end;
    }
    return { ranges, preview: preview + source.slice(cursor) };
}
