
// 最终 Program 与临时流式替换的负责人；调用方负责改写与持久化。

// 聚合出口：实现见同目录分块，接口不变。
export { buildTargetLiteralPattern, buildSimpleTargetPattern, compileProcessors, buildProcessors, pickReplacement, resolveProcessorReplacement, getProcessorHitSources } from './engine/patterns.js';
export { applyCompiledReplacementsWithTrackedRanges, applyScopedCompiledReplacementsWithTrackedRanges, applyScopedCompiledReplacements, applyStreamingProgram, countProcessorMatches, countScopedProcessorMatches, applyScopedReplacementsWithTrackedRanges, applyScopedReplacements, collectRuleHits } from './engine/replace.js';
