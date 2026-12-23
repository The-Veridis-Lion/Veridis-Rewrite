/**
 * 负责规则的用户操作、规则设置变更，以及它们的设置保存边界。
 * 规则解析/正则语义仍留在 model.js / regex.js。
 */

import { bindRuleSortEvents } from './events/sort.js';
import { bindRuleSearchEvents } from './events/search.js';
import { bindRuleBatchEvents } from './events/batch.js';
import { bindRuleCardEvents } from './events/card.js';
import { bindRuleListEvents } from './events/list.js';
import { bindRuleSubruleEditorEvents } from './events/subrule.js';
import { bindRuleModalActionEvents } from './events/modal.js';

// 聚合入口：实现已按 handler 分组拆分到 ./events/ 下的分块文件，注册顺序与拆分前逐条一致。

export function bindRuleEvents() {
    bindRuleSortEvents();
    bindRuleSearchEvents();
    bindRuleBatchEvents();
    bindRuleCardEvents();
    bindRuleListEvents();
    bindRuleSubruleEditorEvents();
    bindRuleModalActionEvents();
}
