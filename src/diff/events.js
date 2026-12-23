/**
 * 负责按需的差异弹窗渲染、操作，以及现有 DOM 绑定。
 */
import { createDiffEventsCore } from './events/core.js';
import { bindDiffEventHandlers } from './events/bindings.js';

export { recleanseDiffMessageAtIndex } from './events/core.js';

export function bindDiffEvents() {
    bindDiffEventHandlers(createDiffEventsCore());
}
