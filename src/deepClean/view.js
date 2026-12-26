// 只负责深度净化的 DOM 投影；它读取会话与复核状态，但不负责生命周期流转或资源持久化。

// 聚合出口：实现见同目录分块，接口不变。
export { openDeepCleanInitialSelection, closeDeepCleanInitialSelection, showInitialSelectionError, renderDeepCleanScanProgress, renderDeepCleanScanResult, refreshDeepCleanResourceLists } from './view/selection.js';
export { renderDeepCleanBatchProgress, renderDeepCleanLookaheadProgress, renderDeepCleanComplete } from './view/progress.js';
export { renderDeepCleanReview, renderDeepCleanApplyProgress, renderDeepCleanInitialSelection } from './view/apply.js';
export { renderDeepCleanPreview, refreshDeepCleanPreviewDocument } from './view/preview.js';
