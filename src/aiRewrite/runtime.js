// 负责普通消息的就绪/调度、请求编排、待定/最终净化、
// 重试/取消、状态 UI，以及接受/回退的路由；任务检查、匹配、
// 单次请求传输、响应解析与最终组合/提交均委托出去。

// 聚合出口：实现已按依赖拓扑拆分到同目录的 runtime-*.js，对外接口保持不变。
export { cancelAiRewriteTask, getActiveBranchKey, isLiveAiRewriteTargetMessage, hasInvalidAiRewriteTarget } from './runtime/ui.js';
export { buildAiRewriteTaskCheck } from './runtime/apply.js';
export { scheduleAiRewriteForMessage } from './runtime/task.js';
export { markAiRewriteFinalCleanseReady, validateAiRewriteMessageTarget, handleAiRewriteGenerationStarted, resetAiRewriteRuntimeState, requestManualAiRewriteForMessage } from './runtime/lifecycle.js';

import { runAiRewriteForMessage } from './runtime/task.js';
export function runAiRewriteForMessageNow(payload, options = {}) {
    return runAiRewriteForMessage(payload, {
        ...options,
        waitForFinalCleanse: false,
        claimRequest: payload?.automatic === true,
    });
}
