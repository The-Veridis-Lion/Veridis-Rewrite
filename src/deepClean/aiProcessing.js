import { getAiRewriteTransport, buildAiRewriteGenerateRawConfig, callTavernHelperGenerateRaw, stopTavernHelperGeneration } from '../aiRewrite/generation.js';
import { parseAiRewriteResponseObject, validateAiRewriteEntries } from '../aiRewrite/response.js';
import { getPresetAiRewriteSettings } from '../presets/model.js';
import { normalizeAiNumericSetting } from '../settings/defaults.js';
import { renderDeepCleanAiRequest } from './aiPlanning.js';
import { buildDeepCleanProgramText } from './programProcessing.js';
import { providerFields } from '../aiRewrite/providers.js';

async function callDeepCleanGenerateRaw(requestConfig, timeoutMs, generationId) {
    const controller = new AbortController();
    const transport = getAiRewriteTransport(requestConfig);
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
            if (transport === 'tavern-helper-custom-api') stopTavernHelperGeneration(generationId);
            reject(new Error(`深度清理 AI 请求超时（${Number((timeoutMs / 1000).toFixed(1))} 秒）`));
        }, timeoutMs);
    });
    try {
        return await Promise.race([
            callTavernHelperGenerateRaw(requestConfig, controller.signal, transport),
            timeoutPromise,
        ]);
    } finally {
        clearTimeout(timeoutId);
        controller.abort();
    }
}

function getFrozenAiSettings(run) {
    const presetSettings = getPresetAiRewriteSettings(run.input?.preset);
    if (!presetSettings) throw new Error('冻结的预设中没有 AI 提示词设置');
    return {
        ...presetSettings,
        provider: 'custom',
        ...providerFields(run.input?.aiConnection),
        baseUrl: String(run.input?.aiConnection?.baseUrl || '').trim(),
        apiKey: String(run.input?.aiConnection?.apiKey || ''),
        additionalParameters: String(run.input?.aiConnection?.additionalParameters ?? run.input?.aiConnection?.customIncludeBody ?? ''),
        excludedParameters: String(run.input?.aiConnection?.excludedParameters ?? run.input?.aiConnection?.customExcludeBody ?? ''),
        customIncludeHeaders: String(run.input?.aiConnection?.customIncludeHeaders || ''),
        streamingEnabled: run.input?.aiConnection?.streamingEnabled === true,
        model: String(run.input?.aiConnection?.model || '').trim(),
    };
}

function hasCompleteConnection(aiSettings) {
    return Boolean(aiSettings.baseUrl && aiSettings.apiKey && aiSettings.model);
}

function partitionResponseEntries(parsed, requestItems) {
    const entriesByItemIndex = new Map(requestItems.map((item) => [item.itemIndex, []]));
    for (const entry of Object.entries(parsed)) {
        const id = String(entry[0] || '');
        const ownerMatch = id.match(/^item-(\d+)(?:-|$)/);
        const itemIndex = ownerMatch ? Number(ownerMatch[1]) : -1;
        const ownedEntries = entriesByItemIndex.get(itemIndex);
        if (!ownedEntries) throw new Error(`AI 返回了不属于本次任务的标识：${id || '(empty)'}`);
        ownedEntries.push(entry);
    }
    return entriesByItemIndex;
}

function getRewriteRange(requestItem, rewriteItem) {
    const sourceSegment = requestItem.sourceSegments?.[rewriteItem.segmentIndex];
    if (!sourceSegment) throw new Error(`AI 改写目标缺少对应的原始片段：${rewriteItem.id}`);
    const start = sourceSegment.start + rewriteItem.relativeStart;
    return { start, end: start + String(rewriteItem.text || '').length };
}

function applyAcceptedItemRewrites(effectiveSource, requestItem, accepted) {
    const replacements = requestItem.rewriteItems.map((rewriteItem) => {
        const range = getRewriteRange(requestItem, rewriteItem);
        if (effectiveSource.slice(range.start, range.end) !== String(rewriteItem.text || '')) {
            throw new Error(`AI 改写目标与原始内容已不匹配：${rewriteItem.id}`);
        }
        return { ...range, rewritten: accepted.get(rewriteItem.id) };
    }).sort((left, right) => right.start - left.start);

    let candidate = effectiveSource;
    for (const replacement of replacements) {
        candidate = candidate.slice(0, replacement.start)
            + replacement.rewritten
            + candidate.slice(replacement.end);
    }
    return candidate;
}

export function resolveFinalProposedText(run, itemIndex) {
    const item = run.contentItems?.[itemIndex];
    const originalText = String(item?.originalText || '');
    // AI 改写开启时，AI 发起 / 响应失败的内容一律不进程序改写，保持原文并计入失败项。
    if (run.input?.processingMode === 'program-ai'
        && Array.isArray(run.aiFailedItemIndexes)
        && run.aiFailedItemIndexes.includes(itemIndex)) {
        return originalText;
    }
    const aiResult = run.aiProposedResults?.find((entry) => entry?.itemIndex === itemIndex);
    const aiSource = aiResult ? String(aiResult.aiCandidate || '') : originalText;
    if (run.input?.processingMode === 'program-ai') {
        const compiledSemantics = run.scanResult?.compiledSemantics;
        if (!item || !compiledSemantics) return aiSource;
        try {
            // AI 全部完成后才按序执行程序改写：程序规则作用于 AI 写回的文本。
            return buildDeepCleanProgramText(run.input, item, compiledSemantics, aiSource);
        } catch {
            return aiSource;
        }
    }
    const programResult = run.programProposedResults?.find((entry) => entry?.itemIndex === itemIndex);
    if (programResult) return String(programResult.programCandidate || '');
    return originalText;
}

function getCachedAiCandidate(cache, requestItem) {
    if (!(cache instanceof Map)) return null;
    const cached = cache.get(requestItem.itemIndex);
    if (!cached || typeof cached.aiCandidate !== 'string') return null;
    const sourceText = String(requestItem.requestSource ?? '');
    if (cached.sourceText !== sourceText) return null;
    return cached.aiCandidate;
}

export async function executeDeepCleanAiRequests(run, { onProgress, shouldStop, previewCache } = {}) {
    const requests = Array.isArray(run.aiRequestPlan?.requests) ? run.aiRequestPlan.requests : [];
    const aiSettings = getFrozenAiSettings(run);
    const timeoutMs = normalizeAiNumericSetting('timeoutMs', aiSettings.timeoutMs);
    let activeGenerationId = '';
    const checkStop = () => {
        const stopped = shouldStop?.() === true;
        if (stopped && activeGenerationId) stopTavernHelperGeneration(activeGenerationId);
        return stopped;
    };
    const aiProposedResults = [];
    const programProposedResults = Array.isArray(run.programProposedResults) ? [...run.programProposedResults] : [];
    const failedItemIndexes = new Set();
    const failedRequestIndexes = [];
    const failureReasons = [];
    const stoppedResult = () => ({
        aiProposedResults,
        programProposedResults,
        aiFailedItemIndexes: [...failedItemIndexes].sort((left, right) => left - right),
        aiFailedRequestIndexes: [...failedRequestIndexes],
        aiFailureReasons: failureReasons,
        stopped: true,
    });
    // 超限导致 AI 根本无法发起的条目也计入失败，不准改跑程序改写。
    // 预览阶段已经成功生成过结果的条目即使超限也直接复用，不再重复请求。
    for (const requestItem of run.aiRequestPlan?.oversizedRequestItems || []) {
        const cached = getCachedAiCandidate(previewCache, requestItem);
        if (cached !== null) {
            aiProposedResults.push({ itemIndex: requestItem.itemIndex, aiCandidate: cached });
            continue;
        }
        failedItemIndexes.add(requestItem.itemIndex);
        failureReasons.push(`第 ${requestItem.itemIndex + 1} 项内容过长，未发起 AI`);
    }
    onProgress?.({ completed: 0, planned: requests.length });

    let completed = 0;
    for (let requestIndex = 0; requestIndex < requests.length; requestIndex++) {
        const request = requests[requestIndex];
        if (checkStop()) return stoppedResult();
        const fullRequest = renderDeepCleanAiRequest(run, request);
        const pendingItems = [];
        for (const requestItem of fullRequest.requestItems) {
            const cached = getCachedAiCandidate(previewCache, requestItem);
            if (cached !== null) aiProposedResults.push({ itemIndex: requestItem.itemIndex, aiCandidate: cached });
            else pendingItems.push(requestItem);
        }
        if (pendingItems.length === 0) {
            completed += 1;
            onProgress?.({ completed, planned: requests.length });
            continue;
        }
        const pendingRequest = {
            ...request,
            itemIndexes: pendingItems.map((requestItem) => requestItem.itemIndex),
            requestItems: pendingItems,
        };
        const reconstructed = renderDeepCleanAiRequest(run, pendingRequest);
        if (!hasCompleteConnection(aiSettings)) {
            failedRequestIndexes.push(requestIndex);
            failureReasons.push('AI 连接配置不完整，已跳过程序改写');
            reconstructed.requestItems.forEach((requestItem) => {
                failedItemIndexes.add(requestItem.itemIndex);
            });
            completed += 1;
            onProgress?.({ completed, planned: requests.length });
            continue;
        }

        try {
            const generationId = `veridis-deep-clean-${Date.now()}`;
            activeGenerationId = generationId;
            const requestConfig = buildAiRewriteGenerateRawConfig(reconstructed.prompt, aiSettings, generationId);
            const response = await callDeepCleanGenerateRaw(requestConfig, timeoutMs, generationId);
            activeGenerationId = '';
            if (checkStop()) return stoppedResult();
            const responseText = typeof response === 'string' ? response : String(response ?? '');
            if (!responseText) throw new Error('AI 返回了空响应');
            const parsed = parseAiRewriteResponseObject(responseText);
            const entriesByItemIndex = partitionResponseEntries(parsed, reconstructed.requestItems);

            for (const requestItem of reconstructed.requestItems) {
                try {
                    const itemById = new Map(requestItem.rewriteItems.map((item) => [item.id, item]));
                    const accepted = validateAiRewriteEntries(
                        entriesByItemIndex.get(requestItem.itemIndex) || [],
                        itemById,
                    );
                    const originalSource = String(requestItem.requestSource
                        ?? run.contentItems?.[requestItem.itemIndex]?.originalText ?? '');
                    const aiCandidate = applyAcceptedItemRewrites(originalSource, requestItem, accepted);
                    // 成功回包即使没有改动也要记录，预览缓存才能命中并避免正式执行时重复请求。
                    aiProposedResults.push({ itemIndex: requestItem.itemIndex, aiCandidate });
                } catch (error) {
                    failedItemIndexes.add(requestItem.itemIndex);
                    failureReasons.push(`第 ${requestItem.itemIndex + 1} 项 AI 结果校验失败：${error?.message || '无效回包'}`);
                }
            }
        } catch (error) {
            if (checkStop()) return stoppedResult();
            activeGenerationId = '';
            failedRequestIndexes.push(requestIndex);
            failureReasons.push(`AI 请求失败：${error?.message || '请求未完成'}`);
            reconstructed.requestItems.forEach((requestItem) => {
                failedItemIndexes.add(requestItem.itemIndex);
            });
        }
        if (checkStop()) return stoppedResult();
        completed += 1;
        onProgress?.({ completed, planned: requests.length });
    }

    return {
        aiProposedResults,
        programProposedResults,
        aiFailedItemIndexes: [...failedItemIndexes].sort((left, right) => left - right),
        aiFailedRequestIndexes: failedRequestIndexes,
        aiFailureReasons: failureReasons.slice(0, 5),
    };
}
