import { collectAiMatches, compileAiMatchers } from '../aiRewrite/matching.js';
import { compileProcessors, countScopedProcessorMatches } from '../rules/engine.js';
import { getPresetRules } from '../presets/model.js';

const affectedTypeKeys = ['Character', 'Message', 'Persona', 'World Book', 'Shujuku'];
const scanChunkSize = 32;

function categoryForItem(item) {
    if (item?.kind === 'persona-description') return 'Persona';
    if (item?.kind === 'external-world-book-entry') return 'World Book';
    if (item?.kind === 'shujuku-cell') return 'Shujuku';
    if (isMessage(item)) return 'Message';
    return 'Character';
}

export function createDeepCleanMatcherSettings(input) {
    const semantics = input.processingSemantics || {};
    return {
        rules: getPresetRules(input.preset),
        scopeTags: semantics.scopeTags || [],
        scopeTagBuiltinDismissed: semantics.scopeTagBuiltinDismissed || [],
        scopeTagMode: semantics.scopeTagMode || 'protect',
    };
}

// Local fallback for AI rules in program-only runs always uses the default body scope.
export function resolveDeepCleanMessageScope(input) {
    return input.processingMode === 'program-ai' && input.messageAiScope === 'whole-message' ? 'whole-message' : 'body';
}

export function deepCleanBodyTag(configuredTag) {
    return String(configuredTag || '').trim() || 'content';
}

function isMessage(item) {
    return item?.kind === 'user-message' || item?.kind === 'assistant-swipe';
}

export function getDeepCleanItemAiScopeSettings(input, item) {
    const semantics = input.processingSemantics || {};
    return {
        protectXmlComments: semantics.aiProtectXmlComments === true,
        xmlScopeTag: isMessage(item) && resolveDeepCleanMessageScope(input) === 'body'
            ? deepCleanBodyTag(semantics.aiXmlScopeTag) : '',
    };
}

export function collectDeepCleanAiMatches(input, item, compiledSemantics, settings = createDeepCleanMatcherSettings(input), onScopeSegments) {
    return collectAiMatches(
        String(item?.originalText || ''),
        settings,
        getDeepCleanItemAiScopeSettings(input, item),
        {
            compiledMatchers: compiledSemantics.aiMatchers,
            messageScoped: isMessage(item),
            onScopeSegments,
        },
    );
}

export async function scanDeepCleanContentItems(input, contentItems, options = {}) {
    const items = Array.isArray(contentItems) ? contentItems : [];
    const settings = createDeepCleanMatcherSettings(input);
    const compiledSemantics = options.compiledSemantics || {
        programProcessors: compileProcessors(settings.rules).dataProcessors,
        aiMatchers: compileAiMatchers(settings),
    };
    const processors = compiledSemantics.programProcessors;
    const affectedByType = Object.fromEntries(affectedTypeKeys.map((key) => [key, 0]));
    const affectedItemIndexes = [];
    let programHitCount = 0;
    let aiHitCount = 0;
    let emptyFallbackHitCount = 0;
    let missingBodyCount = 0;
    const checkBodies = input.processingMode === 'program-ai' && resolveDeepCleanMessageScope(input) === 'body';
    const countMissingBody = (segments, source) => {
        if (!segments.some(({ start, end }) => /\S/u.test(source.slice(start, end))) && /\S/u.test(source)) {
            missingBodyCount++;
        }
    };
    let pendingCharacterCount = 0;

    for (let chunkStart = 0; chunkStart < items.length; chunkStart += scanChunkSize) {
        if (options.shouldStop?.()) return null;
        const chunkEnd = Math.min(chunkStart + scanChunkSize, items.length);
        for (let itemIndex = chunkStart; itemIndex < chunkEnd; itemIndex++) {
            const item = items[itemIndex];
            const source = String(item?.originalText || '');
            const programHits = item?.programEligible === true
                ? countScopedProcessorMatches(source, processors, settings)
                : 0;
            const scanAiRules = (input.processingMode === 'program' && item?.programEligible === true)
                || (input.processingMode === 'program-ai' && item?.aiEligible === true);
            // Reuse the matcher's parsed scope. Zero rule hits alone do not imply a missing tag.
            const checkBody = checkBodies && isMessage(item) && !item.protectionReason;
            const aiMatches = scanAiRules
                ? collectDeepCleanAiMatches(input, item, compiledSemantics, settings, checkBody ? countMissingBody : undefined)
                : [];
            // Count raw hits at risk, not predicted deletions. Never draw a random candidate during scan.
            if (!item?.protectionReason) {
                for (const { replacements } of aiMatches) {
                    if (!replacements?.length || replacements.some(value => value == null || value === '')) {
                        emptyFallbackHitCount++;
                    }
                }
            }
            const affected = programHits > 0 || aiMatches.length > 0;

            programHitCount += programHits;
            aiHitCount += aiMatches.length;
            if (affected) {
                affectedItemIndexes.push(itemIndex);
                affectedByType[categoryForItem(item)]++;
                pendingCharacterCount += source.length;
            }
        }
        options.onProgress?.({ current: chunkEnd, total: items.length });
        if (options.shouldStop?.()) return null;
        if (chunkEnd < items.length) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            if (options.shouldStop?.()) return null;
        }
    }

    return {
        scannedItemCount: items.length,
        affectedItemCount: affectedItemIndexes.length,
        programHitCount,
        aiHitCount,
        emptyFallbackHitCount,
        missingBodyCount,
        pendingCharacterCount,
        affectedByType,
        affectedItemIndexes,
        compiledSemantics,
    };
}
