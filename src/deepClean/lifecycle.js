// 负责深度净化生命周期：初始选择 → 冻结/资源读取 → 扫描 → 处理 → 复核或 Program 直接应用 → 应用 → 完成/停止/出错；它协调现有各阶段负责人，不实现具体资源的持久化。

// 聚合出口：实现见同目录分块，接口不变。
export { startDeepCleanRun, getDeepCleanInitialSelection, returnToDeepCleanSelection, setDeepCleanFinalSelection, setDeepCleanLocalOption, applyDeepCleanPreviewSelection } from './lifecycle/selection.js';
export { runDeepCleanScan, runDeepCleanProgramProcessing, getDeepCleanReviewSession, getDeepCleanLookaheadProgress, requestDeepCleanStop } from './lifecycle/scan.js';
export { runDeepCleanApply } from './lifecycle/apply.js';
