# 测试与验收手册

> 类型：手册 | 状态：current | 最后核对：2026-12-27 | 适用：本文所在分支

按[修改导航](architecture.md#修改导航)选回归，按[测试分类](#测试分类)查覆盖。用例写法与共享工具见[新增测试规范](#新增测试规范)，真实宿主另按[手工验收矩阵](#手工验收矩阵)验证。

## 运行方式

```sh
npm test
# 等价于
node --test tests/*.mjs

# 单个文件
node --test tests/persistence.mjs

# 单独运行一个用例，检查是否依赖前序用例
node --test --test-name-pattern="Difference display mode" tests/diff-modal-cache-integration.mjs

# 本地 Node 支持随机排序时，可用固定种子复现顺序问题
node --test --test-randomize --test-random-seed=913 tests/streaming-final-text.mjs
```

默认用 Node 内置 `node:test` 和 `node:assert/strict`，无需安装依赖、联网、调用模型或读取宿主源码。[CI](../.github/workflows/test.yml) 在 Ubuntu 的 Node 20、22 上运行 `npm test`。单例和随机排序用于定位顺序依赖，确认目标用例确实执行。

## 测试分类

### 规则、文本与 Diff 基础

| 文件 | 覆盖重点 |
|---|---|
| [rules-input.mjs](../tests/rules-input.mjs) | 替换列表与空候选、简易规则 `\|`、`?`、`{}`、正则校验、跨段捕获、sticky 与 Unicode 零宽保护 |
| [scope-tags.mjs](../tests/scope-tags.mjs) | 标签双名编辑、部分启用、恢复与组操作。切换模式确认、过期拒绝、冲突提醒和检查结果转义。嵌套、未闭合、深度清理扫描、变长投影、XML 提示词遮蔽及注释、变量、代码和 MVU 保护 |
| [scope-inspection.mjs](../tests/scope-inspection.mjs) | 最近助手回复的本地范围检查，区分缺正文、保护、空选择和未命中。合并计数、不返回正文、不抽候选、不保存或请求模型 |
| [text-sentences.mjs](../tests/text-sentences.mjs) | 句末标点、闭合引号/括号、换行和省略号 |
| [diff-compare.mjs](../tests/diff-compare.mjs) | Myers 操作、随机文本重建、片段投影、无共同字符快速路径 |
| [diff-document.mjs](../tests/diff-document.mjs) | 全文阶段展示、未变化阶段省略 |
| [diff-display-blocks.mjs](../tests/diff-display-blocks.mjs) | 逐句/段落显示切块、引号、首尾及纯换行增删的原始坐标、三档渲染与输入不变性 |
| [diff-search-viewer.mjs](../tests/diff-search-viewer.mjs) | 跨节点和条目定位、大小写转换扩长后的 UTF-16 偏移、仅匹配与空查询、排除提示。切换时清理搜索，正文、元数据和保存次数不变 |
| [diff-source-filter.mjs](../tests/diff-source-filter.mjs) | 手改阶段派生、来源集合归一、空筛选、不可变输入和手改来源标注 |
| [diff-render-cache.mjs](../tests/diff-render-cache.mjs) | 按消息、分支、模式和输入签名隔离缓存。容量、阶段失效、旧记录按需迁移与重复迁移 |
| [diff-modal-cache-integration.mjs](../tests/diff-modal-cache-integration.mjs) | 按 Swipe 撤回和手改保护，模式切换、来源计数及空筛选。区分命中缓存、中断重算和过期 Worker，手改不查规则，程序改动仍可查 |
| [diff-related-rules.mjs](../tests/diff-related-rules.mjs) | 相关规则评分、简易规则管道字面量 |
| [unchanged-targets.mjs](../tests/unchanged-targets.mjs) | `aiUnchanged` 区间、琥珀标记、重载/撤回/裁剪 |
| [util-primitives.mjs](../tests/util-primitives.mjs) | 共享 record/JSON/ID/正则/HTML 工具 |

### AI 边界、回抄与终稿

| 文件 | 覆盖重点 |
|---|---|
| [boundary-dialogue.mjs](../tests/boundary-dialogue.mjs) | 对白复制裁剪、事实/否定/邻居保护、保守拒绝、幂等 |
| [adjacent-continuation.mjs](../tests/adjacent-continuation.mjs) | 相邻句/逗号连接补充的复制裁剪 |
| [narration-copies.mjs](../tests/narration-copies.mjs) | 叙述复制、引语后缀、源范围不变 |
| [boundary-writeback.mjs](../tests/boundary-writeback.mjs) | 回抄边界纠正请求仅含越界目标，失败后只写回安全部分并更新 Diff |
| [rewrite-targets.mjs](../tests/rewrite-targets.mjs) | 多 XML 内容段的改写目标不跨段、目标缓存结果与原文范围一致 |
| [finalization.mjs](../tests/finalization.mjs) | 终稿归属与延迟回退、编辑和过期保护、调度后切换 Swipe、已发出的手动任务隔离、目标消失时单次提交、删除 Swipe 后的取消与 Diff 重排、裁剪后的分支保护与旧版整条消息保护、主动重新净化使用当前正文 |
| [finalization-requests.mjs](../tests/finalization-requests.mjs) | 调度前与在途取消、编辑后禁止回退、分组重试、格式错误回退及原样响应日志 |
| [finalization-progress.mjs](../tests/finalization-progress.mjs) | 多规则及重叠目标计数、关闭与终止分离、旧通知失效、Luker 最小化与重试、传统 toastr 布局 |
| [streaming-final-text.mjs](../tests/streaming-final-text.mjs) | 同帧合并与过期帧、延迟刷新 Diff 按钮时合并重复请求、分段标签与正则锚点、捕获组和跨保护区匹配、XML 提前调度、AI 预览不落终稿、关闭自动改写、Luker 续写仅保存一次 |
| [manual-rebase.mjs](../tests/manual-rebase.mjs) | 手动改写、编辑后 rebase、取消/过期、空正文、三种 Swipe 形态 |

### 传输、参数、隐私与日志

| 文件 | 覆盖重点 |
|---|---|
| [request-options.mjs](../tests/request-options.mjs) | 采样预览、零值、附加与排除、流式开关、注入的 YAML 解析器、连接快照和套餐凭据隔离 |
| [request-native.mjs](../tests/request-native.mjs) | OpenAI、DeepSeek、Gemini、Vertex 与 Claude 的模型和凭据绑定、采样限制、输出上限、思考强度、预算互斥及预览 |
| [request-custom.mjs](../tests/request-custom.mjs) | 自定义接口的输出字段、模型匹配、第三方参数映射、GLM 与千问覆盖、JSON 回退及排除字段 |
| [request-compatible.mjs](../tests/request-compatible.mjs) | GLM、Grok、豆包、OpenRouter、SiliconFlow、百炼、MiniMax 与 Kimi 的站点、模型、密钥隔离和请求参数 |
| [host-fixtures.mjs](../tests/host-fixtures.mjs) | 宿主与事件源逆序恢复、清理临时字段、失败后还原 getter、取消原因 |
| [streaming.mjs](../tests/streaming.mjs) | SSE 分片与编码、JSON 回退、中止与结束信号、推理隔离、用量和安全错误、CSRF、超时与 429 跨批等待 |
| [ai-transport.mjs](../tests/ai-transport.mjs) | 四种环境的单次路由与助手读取、模型发现及多站点鉴权、Vertex 分流、助手预检、按 ID 取消与主聊天隔离 |
| [sillytavern-lifecycle.mjs](../tests/sillytavern-lifecycle.mjs) | 后台停止事件保留主流式状态，其他或无 ID 的停止事件沿用原行为 |
| [privacy.mjs](../tests/privacy.mjs) | 异常、日志、DOM 与通信快照中的正文和凭据脱敏，全局日志清空及 HTTP 状态保留 |
| [luker-host.mjs](../tests/luker-host.mjs) | Luker 识别、静默传输分流、通信快照脱敏、当前聊天 integrity 更新和已移除适配检查 |
| [ai-settings.mjs](../tests/ai-settings.mjs) | 规则工具栏、提示词草稿、API 预设独立保存与切换、确认失效、请求参数校验和错误展开 |
| [ai-provider-controls.mjs](../tests/ai-provider-controls.mjs) | 供应商分组与切换、模型对应的思考控件、站点凭据隔离、DeepSeek 输出方式、GLM 与自定义配置恢复 |
| [ai-model-list.mjs](../tests/ai-model-list.mjs) | 四种宿主环境的模型列表路由、手填焦点和空列表、Vertex 认证、跨预设和连接的迟到响应、鉴权和错误处理 |
| [tavern-helper-boundary.mjs](../tests/tavern-helper-boundary.mjs) | Luker 不读取助手，普通宿主在本窗口或父窗口发现助手，等待就绪、超时与取消，原生按钮与脚本接口隔离 |
| [diagnostics-clipboard.mjs](../tests/diagnostics-clipboard.mjs) | 核对复制、下载与本地版本查询的宿主来源，模拟原生复制、旧宿主回退与不可用错误 |
| [diagnostics-export.mjs](../tests/diagnostics-export.mjs) | 分区清除、在途响应隔离、来源与计数、请求状态和正文按需显示。核对筛选与完整脱敏导出、隐私确认和记录轮换、最近两次异常、可选计数及下载失败 |
| [log-time.mjs](../tests/log-time.mjs) | 跨时区本地时间显示、UTC 保留、连续手动改写日志分组 |
| [diagnostics-throttle.mjs](../tests/diagnostics-throttle.mjs) | 日志合并写入、数量上限、重载顺序、同毫秒事件、中文状态、任务分组、独立保存记录、筛选、实时更新保留展开行与文本转义、清空与删除失败时防止旧记录回流 |

### 聊天保存与分支

| 文件 | 覆盖重点 |
|---|---|
| [persistence.mjs](../tests/persistence.mjs) | 保存入口与备用路径、队列合并与 flush、同名聊天与重开隔离、失败重试、延迟 Swipe 和 integrity |
| [incremental-save-count.mjs](../tests/incremental-save-count.mjs) | 普通净化或 AI 回退与裁剪合并后，核对宿主保存一次及快照内容，未统计入队次数 |
| [host-order.mjs](../tests/host-order.mjs) | 流式与非流式 Swipe 填槽顺序、自动保存与合并、切换、`pagehide` 和 `beforeunload`、超时与重试 |
| [message-branch.mjs](../tests/message-branch.mjs) | 无效消息拒写、字符串与对象 Swipe、仅镜像 `display_text` 并保留其他字段 |

### 深度清理

| 文件 | 覆盖重点 |
|---|---|
| [deep-clean-inventory.mjs](../tests/deep-clean-inventory.mjs) | 角色与聊天去重、实时补录、人设读取、缺键拒绝冻结、目录并发和乱序、失败或取消时中止同批请求 |
| [deep-clean-selection.mjs](../tests/deep-clean-selection.mjs) | 选择与保护、冻结前预检、过期任务隔离、仅程序范围、命中项去重与完整原文长度、空回退计数且不抽取随机候选、缺标签计数与返回后重读。模拟 Luker 世界书从扫描、审核编辑和保留原文到条件写入、重读与汇总 |
| [deep-clean-planning.mjs](../tests/deep-clean-planning.mjs) | 审核与直接应用分批、V1 同归属不跨批、四档请求规模、跨供应商默认稳定、旧连接兼容、示例 ID、提示词与输出预算、自定义上限字段切换与省略、超长回退 |
| [deep-clean-execution.mjs](../tests/deep-clean-execution.mjs) | 空候选命中后同批成功、失败和超限的实际结果。冻结参数、响应分类与通信记录、部分恢复与跨批预算、截断二分、拒答和仅推理不重试、401/403 拦截、429 退避、超时、停止立即释放等待和校验前取消、稀疏审核 |
| [deep-clean-summary.mjs](../tests/deep-clean-summary.mjs) | 空目录与取消、审核替换、EJS、跨批去重、资源位置与首批保存前停止、AI 改动与写入分计、恢复次数、旧诊断兼容及隐私 |
| [deep-clean-view.mjs](../tests/deep-clean-view.mjs) | 运行设置始终展开、批次摘要随布局折叠、资源选择与搜索、人设保护、请求规模与消息范围提示、六处问号交互、扫描取消与阶段隔离、缺标签提醒与返回焦点、切换规则集与冻结 |
| [deep-clean-review-view.mjs](../tests/deep-clean-review-view.mjs) | 四个视图、差异图例、整项重选和手改保护、按批查看计数、未查看确认与过期操作、比较任务取消、切换与应用前刷新、锁定、停止时的待写入状态和已有回执 |
| [deep-clean-progress-view.mjs](../tests/deep-clean-progress-view.mjs) | 扫描检查点、分组和长标题转义、直接应用的成功与失败播报、进度节点复用、预取和跨批次隔离 |
| [deep-clean-result-view.mjs](../tests/deep-clean-result-view.mjs) | 扫描三项统计、折叠明细、模式与空回退删除提醒。完成与中断回执、按资源分页与收起、明确拒写和待确认、AI 回退与重试、思考耗尽提示。诊断跨位置排序、旧记录、异常建议、问号和安全 JSON |
| [deep-clean-write-safety.mjs](../tests/deep-clean-write-safety.mjs) | 世界书、人设和角色卡的重读、指纹与条件写入，四类资源写前停止。世界书缓存、等待编辑器同步与部分写入 |
| [world-info-editor.mjs](../tests/world-info-editor.mjs) | 世界书写后同步、同 uid 切书、渲染身份、已选与未选草稿、重绘替换控件后再次编辑、重绘后旧值及重绘失败 |
| [deep-clean-write-chat.mjs](../tests/deep-clean-write-chat.mjs) | 聊天整档重读与写回，跨角色同名聊天隔离、并发编辑与切换、Swipe 形态与无效槽、Luker integrity 和回执 |
| [deep-clean-write-lifecycle.mjs](../tests/deep-clean-write-lifecycle.mjs) | 审核和直接应用的停止、运行隔离、部分写入与跨批回执、预处理异常、存储受限 |
| [deep-clean-v1-retry.mjs](../tests/deep-clean-v1-retry.mjs) | V1 迁移整档复核、混合版本与 V2 约束、拒写不重试、同版本临时失败仅重试一次、停止与部分写入、本地 WASM |
| [shujuku-replay.mjs](../tests/shujuku-replay.mjs) | Late-V1 种子行、V2 分区回放、SQL、Schema 迁移与列映射、批量定位、唯一和 CHECK 约束、追加 revision 后重读 |
| [shujuku-replay-timeline.mjs](../tests/shujuku-replay-timeline.mjs) | 表身份与别名、时间线结构事件、损坏检查点与私有切换拒写、revision 继承 |
| [shujuku-realtime.mjs](../tests/shujuku-realtime.mjs) | 新增日志与回调排队、跨聊天隔离、首行失败重试、后续行拒写或抛错报告 `partial` 并复核原值、外部修改中止 |

### UI、启动与产品边界

| 文件 | 覆盖重点 |
|---|---|
| [font-scale.mjs](../tests/font-scale.mjs) | UI 与 Diff 独立缩放、片段字号基准、固定像素和过小字号检查 |
| [ui-contrast.mjs](../tests/ui-contrast.mjs) | 明暗主题及模拟宿主下的强调色、辅助文字、状态色和危险按钮对比度 |
| [theme-surfaces.mjs](../tests/theme-surfaces.mjs) | 自动主题背景与弹窗不透明、`[hidden]` 优先级、人设按钮配色回退 |
| [theme.mjs](../tests/theme.mjs) | 主题非法值归一、现有 surface 投影、切换循环与保存次数、迁移确认前的启动主题应用 |
| [rules-focus.mjs](../tests/rules-focus.mjs) | 新增规则的滚动与高亮、复选框定位与键盘焦点、批量选择框显隐 |
| [ui-markup.mjs](../tests/ui-markup.mjs) | 导航与设置页阅读顺序、自动保存范围、保留数量和隐私文案、替换提示、诊断中心和净化页、ARIA 和键盘焦点、弹窗滚动锁、风险提示、Difference 控件、移动布局和旧控件移除 |
| [ai-markup.mjs](../tests/ai-markup.mjs) | API 预设栏、规则集提示词、供应商与输出说明、参数控件唯一性、默认收放、移动布局及键盘提示 |
| [ui-layers.mjs](../tests/ui-layers.mjs) | 弹窗、风险确认、导览与 toast 层级，功能和响应式样式不得覆盖根层级 |
| [rules-editor.mjs](../tests/rules-editor.mjs) | 规则卡片按需展开与转义、子规则草稿、随机替换和程序回退、风险提示、取消与 Escape 的返回位置 |
| [rules-batch.mjs](../tests/rules-batch.mjs) | 批选映射、反选与反转、计数、转移、删除及风险确认 |
| [rules-search.mjs](../tests/rules-search.mjs) | 最近回复的 Swipe 与 XML 范围检查、跨组命中与只读约束、查询和编辑保存后返回搜索 |
| [ui-flows.mjs](../tests/ui-flows.mjs) | 弹窗确认队列、单次按钮文案与关闭清理、焦点恢复、折叠标题的 Tab 顺序、快捷键隔离、工作区 Escape 和 Luker 返回 |
| [guided-tour.mjs](../tests/guided-tour.mjs) | 主界面与深度清理导览文案、手机端资源页签和运行设置定位、Esc 与 Luker 返回协调、首次已读状态和焦点恢复 |
| [event-bindings.mjs](../tests/event-bindings.mjs) | 重复绑定后单次点击和 Swipe 重排，提示词保存、导入与保留数量快捷键、调小预览与取消、聊天或分支变化、设置问号和双宿主就绪提示，范围切换和关闭清理，旧入口移除 |
| [ui-motion.mjs](../tests/ui-motion.mjs) | `prefers-reduced-motion` |
| [boot-guard.mjs](../tests/boot-guard.mjs) | 启动失败重试、并发与重复启动拦截、迁移独立导入、启动时不清理旧脚本 |
| [ai-prompt.mjs](../tests/ai-prompt.mjs) | 内置协议 11、事实保护、命中位置与重叠、长片段和转义、普通与多条目绑定、候选隔离、旧版 8–10 迁移及自定义保留 |
| [removed-features.mjs](../tests/removed-features.mjs) | 单一诊断入口、无版本检查/反馈、已删除模块保持不存在 |
| [display-notification-identity.mjs](../tests/display-notification-identity.mjs) | 延迟显示通知复核聊天、消息、Swipe、正文及生成身份，分两次回调验证通知和快照释放，释放后再挂载 Diff 按钮，异步失败后只释放一次 |
| [composer-button.mjs](../tests/composer-button.mjs) | 双宿主原生按钮、表单延迟挂载与外层容器重建、重复节点与卸载、最近助手消息选择、助手延迟就绪后的手动改写与单次保存、挂载失败保护、旧脚本清理后刷新与切换开关 |
| [legacy-maintenance.mjs](../tests/legacy-maintenance.mjs) | 确认与取消、历史模板与停用副本、嵌套文件夹、同 ID 修改保护、并发编辑、写后重读、部分失败与无法核实、设置页绑定 |
| [diff-button-live.mjs](../tests/diff-button-live.mjs) | 输入法、光标与 DOM 重建，空占位和多 Swipe 入口、布局后定位、多层独立行归属与清理、手机时钟避让、生成收尾、键盘访问、只读渲染与编辑失效 |
| [presets.mjs](../tests/presets.mjs) | 规则集与 API 参数隔离、旧参数移除与提示词继承、Gemini 温度迁移、自动绑定时具名保存与临时草稿保护、确认失效 |
| [preset-save-state.mjs](../tests/preset-save-state.mjs) | 导出保留规则与提示词，排除嵌套 API 字段且不改原设置。保存提示、计数与草稿、匹配来源与跳过切换、改绑和更换默认时复核目标、独立解绑和回退、恢复推荐时分开备份 |
| [builtin-preset.mjs](../tests/builtin-preset.mjs) | 内置数据与摘要、随包导入、原厂升级和自定义保护、新装补建与禁删改名。例句匹配、语境与 XML 保护、可选规则幂等。匹配不代表模型改写准确率 |
| [settings-cleanup.mjs](../tests/settings-cleanup.mjs) | 已移除的中文变体设置字段和 OpenCC 词典本地缓存的清理 |
| [docs-integrity.mjs](../tests/docs-integrity.mjs) | 文档结构、导航和测试清单，检查范围见[文档校验](README.md#校验) |

## 已知缺测区

以下区分缺少的自动回归和需在宿主核验的场景。改动前先补可模拟的回归，已有覆盖见[测试分类](#测试分类)。

1. **Shujuku**　真实存档中模板切换、多代别名与复杂 SQL 的组合。
2. **预设**　导入后的完整 UI 编辑器流程、真实宿主中角色和补全预设切换事件的先后顺序。
3. **范围与保护**　带保护标签的正则已覆盖分段预览与终稿。真实宿主分段回调和第三方标签解析的先后顺序仍需实测。
4. **DOM 保护**　真实输入事件顺序、第三方控件挂载位置与 Theater 重建。
5. **深度清理编排**　模拟流程已覆盖程序处理世界书。多资源与 AI 审核联动、真实宿主网络中断或长时间无回执仍需验收。
6. **角色卡写入**　真实宿主代理对象与服务端写入竞态。
7. **后台比较**　模拟 Worker 已覆盖审核编辑、查看器缓存与迟到结果。浏览器加载、消息传递和取消仍需实测。
8. **终稿与保存**　自动测试只统计插件发起的保存。宿主存盘、第三方监听器、切换分支与关闭页面的相对时序需实测。
9. **Diff 元数据**　旧 AI 阶段的完整迁移矩阵，以及真实宿主在快速切换或删除 Swipe 时的刷新和存盘时序。
10. **事件绑定**　其他扩展使用相同选择器时的冲突和真实传播顺序。
11. **宿主集成**　输入表单重建后的真实布局、快捷回复共存、事件顺序和旧脚本清理全流程。
12. **诊断隐私**　真实浏览器升级、清空后的存储、控制台、复制和移动端下载。

## 新增测试规范

测试名写可观察行为，同时断言结果与副作用。优先触发真实监听器。边界裁剪覆盖证据不足、幂等和原文偏移，保存与分支覆盖流式、非流式、字符串和对象 Swipe、待创建的槽位。仅用合成数据，默认套件不引入浏览器自动化、YAML 依赖或真实凭据。

**隔离与等待**

- 通过 [host.mjs](../tests/helpers/host.mjs) 的 `installFakeHost({ t, chat, settings })` 注入宿主。角色绑定放在 `context`，保存优先用 `context.saveChat`，再取顶层 `saveChat`。仅覆盖部分字段用 `installAppContext(t, overrides)`，多次初始化可先注册 `beforeEach(installAppContext)`。
- 同一 `t` 登记的宿主与事件源按逆序恢复。临时宿主未传 `t` 时在 `finally` 调用 `restore()`。恢复只覆盖顶层，嵌套对象自行清理。临时全局用 [globals.mjs](../tests/helpers/globals.mjs) 的 `withGlobals` 或 `t.after(installGlobals(values))`，`undefined` 表示删除，按原描述符恢复。
- 用 [async.mjs](../tests/helpers/async.mjs) 的 `deferred()` 控制响应，`t.after` 兜底释放。`waitForAbort(signal)` 保留取消原因。定时操作用 `t.mock.timers` 分步推进，读取当前时间时同时模拟 `Date`。等待具体任务或保存队列，避免轮询。仅等本轮微任务可用 `setImmediate`，恢复 DOM 前先完成显示回调。

| 场景 | 复用入口 |
|---|---|
| 宿主事件与改写 | `t.after(installDocumentStub())` 安装最小 DOM。`installHostEvents` 配合 `bindHostLifecycleEvents`，切聊用 `installChatChangeEvents`。`makeRewriteSettings` 默认不重试 |
| 传输 | `rewriteHosts` 与 `installRewriteHost` 模拟四种环境，列表另按[硬边界](architecture.md#硬边界)第 6 条选路。`trackTavernHelperReads` 统计读取，`installTavernHelper` 的停止方法为空，验证取消须单独计数 |
| 终稿 | [finalization.mjs](../tests/helpers/finalization.mjs) 的 `setupFinalization` 建会话并登记清理，`startScheduledRewrite` 触发零延迟任务 |
| AI 设置 | [ai-settings.mjs](../tests/helpers/ai-settings.mjs) 绑定模型、Luker 表单或已存预设。[request-options.mjs](../tests/helpers/request-options.mjs) 构造连接与请求 |
| Difference | [diff-viewer.mjs](../tests/helpers/diff-viewer.mjs) 的 `deferFirst` 延迟首次比较。`waitForComparison(n)` 核对总数，等最后一个 Worker 完成并确认释放。搜索另模拟文本树和 Range |
| 深度清理 | [deep-clean.mjs](../tests/helpers/deep-clean.mjs) 提供聊天、世界书和候选。`installLiveChat` 默认 Luker，`fakeFetch` 按角色、聊天和目录标记区分请求 |
| 规划与页面 | [deep-clean-planning.mjs](../tests/helpers/deep-clean-planning.mjs) 按原文或内置规则目标数构造批次。[deep-clean-view.mjs](../tests/helpers/deep-clean-view.mjs) 复用节点与清理 |
| Shujuku | [shujuku.mjs](../tests/helpers/shujuku.mjs) 构造合成存档，用例指定日志与版本变化 |
| 规则与弹窗 | [ui-flows.mjs](../tests/helpers/ui-flows.mjs) 按需创建并复用节点，查询未注册且未创建的节点返回 `null`，传 `t` 自动清理。[markup.mjs](../tests/helpers/markup.mjs) 核对唯一 ID、标签和属性，仅在顺序有要求时比较位置 |
| 脚本与诊断 | [legacy-composer.mjs](../tests/helpers/legacy-composer.mjs) 模拟旧脚本库与提示。[diagnostics.mjs](../tests/helpers/diagnostics.mjs) 模拟记录增删与详情收放 |

## 手工验收矩阵

按改动选场景，涉及两种宿主时分别验收。未在目标宿主执行的项目写“未实测”。实测日志、导出和截图放在根目录 `debug/`，禁止强制提交。分享前遮蔽私人内容和凭据。

[聊天与改动明细](#聊天与改动明细) · [深度清理与 Shujuku](#深度清理与-shujuku) · [界面与规则集](#界面与规则集) · [供应商与模型](#供应商与模型) · [宿主与诊断](#宿主与诊断)

### 聊天与改动明细

| 场景 | 要点 |
|---|---|
| 启动 | 首次加载确认规则集迁移完成后才创建界面。重复触发不重复启动，守卫内失败后可重试，按钮同步失败时仍继续 |
| 范围标签 | 全停用时检查两种模式和不同添加示例。启用后核对切换确认、取消与等待期间更改标签。部分启用组可全开或全关。非法、重名保留草稿。嵌套与未闭合后接完整标签覆盖流式、终稿、扫描和审核。XML 请求仍遮蔽外层保护内容 |
| 内置标签 | 修改思考内容的两个真实名称、备注和分组，核对一行计数、两种名称和批量开关。删除时核对提示，刷新后不补回。手动恢复只补缺、默认关闭，已改名和自定义项不变。检查旧配置只有一种名称或部分启用 |
| 本地范围检查 | 改变 AI 页正文标签，保护同名标签应提示冲突并可前往 AI 设置。检查当前助手回复，区分空回复、无正文、被保护、无命中与可命中。展开标签明细，检查后无消息修改、无模型请求、无候选抽取 |
| 内置全局提示词 | 同句混合待改与保留用法，检查只改目标并返回完整文本。区分否定铺垫与独立事实。核对真实下陷、动物称呼与数量满足的例外，另测同句台词与标点各自改写。边界纠正不强求改动，深度清理多条目不串用规则和上下文 |
| 流式 AI | 高频预览、跨段正则、提前请求、取消、空响应和异常 JSON。停止或切换后无旧帧，关闭自动改写时临时替换不进终稿及存档。Luker 续写中间轮不保存，合并终稿只处理一次，SillyTavern 后台请求不干扰主聊天收发和停止 |
| 非流式 AI | 终稿事件上调度符合条件的 AI 任务，核对成功写回、失败回退 Program 和用户编辑后放弃旧结果。新 Swipe 槽未物化时延迟保存 |
| 聊天输入框 | 中文组词、选字与取消期间不替换，变长或缩短后核对光标、选区和发送正文。跳过用户时保留输入。手动改写跳过末尾系统提示，无助手消息不发请求 |
| 用户编辑 | 自动任务 stale；手动改写保留编辑尾部 |
| Swipe | 切换并删除中间分支，确认后续记录和撤回标记只前移一次。新建非流式分支，延长渲染监听时间，分别核对普通净化、AI 成功与回退的保存快照和重载后的分支正文 |
| 聊天保存 | 保存或延迟 Swipe 期间切换到同名聊天、重开原聊天、关闭页面、失败重试、integrity 未变化或缺失 |
| Difference | 直选逐句、片段、全文。重复打开同一分支或选择当前模式不重算，快速切换不显示旧结果。编辑、AI 写回、换分支或删除 Swipe 后不复用错误结果。核对相关规则与 `aiUnchanged`，手改不查规则。撤回后缩小窗口仍受保护，重新净化使用当前正文 |
| 改动明细入口与布局 | 重建工具栏、聊天区、人设抽屉和 Theater 后控件不重不漏。最新空回复或占位不挤掉前轮入口，Swipe 显隐不遮挡计数，生成结束或停止后重投。桌面和手机切换自动、明、暗主题，160% 字号下检查操作区、来源区和正文 |
| 改动明细保留数量（P-25） | 在测试聊天中准备三条完整助手回复，仅最新层显示 Swipe。打开尾部按钮，把保留数量从 1 调到 3，确认前两层工具栏、卡片和正文保持原宽，三个入口各自打开对应楼层。切换 Swipe 显隐，检查按钮不重复、不遮挡。调回 1 后前两层无残留按钮或空行 |
| 调小保留数量 | 在测试聊天准备多分支明细、用户消息和最新占位。拖动仅预览，调小时核对清理份数。取消后数量和明细不变，确认期间切聊或替换待清理分支也应取消。重新确认后只清理窗口外的明细，正文与撤回保护保留。调大不恢复已清理的明细，切换聊天后应用新数量 |
| 手机端改动明细（P-26） | 在 Luker 和 SillyTavern 中分别从最新层和旧层打开长明细，检查遮罩覆盖全屏，标题、关闭按钮和工具栏可见。滚动正文、旋转屏幕、展开搜索再收起键盘，检查弹窗仍在安全区内，能正常关闭并返回原楼层 |
| 手机端明细排版 | 在 320、390、440 px 宽度下检查默认字号和 160% 字号。标题右侧保留更多和关闭，撤回与 AI 改写等宽。“全部来源”与“按来源查看”同排，三种来源等宽，计数增至三位数时不截断。多选后清空，核对标记颜色与正文来源一致。图例按可用宽度换行，定位与搜索保持成组。打开键盘后仍可滚动到正文及关闭按钮 |
| 手机端尾部时钟（P-27） | 保留三层，在末两行接近满宽的回复上检查时钟不遮字，Swipe 箭头和计数可点击。切换全部楼层的 Swipe、关闭尾部按钮再恢复，确认独立行下不重复留白，正文宽度不变 |
| 来源与搜索 | 程序、AI、手改按替换计数，核对空筛选、恢复全部和新消息重置。用 `İx` 搜 `x` 只高亮末字。标题不匹配，定位跳过隐藏块。检查逐条定位、仅匹配、空查询和关闭清理。切来源或模式清空搜索，切模式保留来源。正文与 `del/ins` 坐标不变，不保存聊天 |

### 深度清理与 Shujuku

| 场景 | 要点 |
|---|---|
| 深度清理 | 初始零选中不能扫描。四类独立勾选，切换分类、过滤和批选后核对计数。窄屏核对导览能定位资源列表和运行设置，退出后可继续操作。核对部分失败与 V1 迁移提示。首批成功后让下批直接写入全失败，核对跨批回执与错误页关闭 |
| 深度清理进度与审核布局 | 320、370 和 860px 下分别用 100% 和 160% 字号。批次摘要双栏展开、单栏收起。检查长名称、按钮、限流时间与组数、分支顺序和 Swipe。窄屏四个视图排为两列，「更多操作」可展开、收起，图例、导航及保存按钮不遮挡内容 |
| 深度清理审核与整项重选 | 「对照编辑」中改选划线文字、编辑未变化段、删空并切换候选。核对图例和新增、删除提示。切到「原始内容」「净化结果」「保存预览」分别核对原文、初始结果和待存文本。两个整项操作取消后保留手改，确认只重置当前项，不重新调用 AI |
| 深度清理查看与保存 | 隐藏工作区时不计查看，打开首项、反复翻页和切换视图不重复计数，新批重新计数。有未查看项时点「继续审核」或 Esc 保留当前编辑，确认保存应含未查看项。全部查看后直接保存。连点或切换批次不能重复保存或误改新项 |
| 深度清理审查与聊天 | 连续编辑立即切换或应用，保留末次输入，应用中禁止编辑。对象 Swipe 和 `swipes: null` 保留格式与扩展字段。保存中编辑或切分支，核对正文、显示缓存与复核提示 |
| 深度清理内容保护 | 分别启用人设保护、跳过用户消息，选择角色和聊天分支。核对排除项和写回位置，冻结后沿用扫描设置 |
| 深度清理 AI 请求规模 | 用新旧 DeepSeek 和自定义连接打开「程序 + AI」，每次新建运行默认「稳定（推荐）」。按[四档上限](../README.md#单次-ai-请求规模)核对内容条数与目标数。改「单次条目」仅影响「跟随 AI 配置」，核对提示路径和实际数值。切换档位时保留搜索与勾选，切换规则集保留档位与生成参数。核对诊断记录的实际档位 |
| 运行设置与问号 | 双栏、单栏和大字号下运行设置均无折叠入口。先显示本次运行说明，切换模式或返回调整范围后仍可修改。分别悬浮查看请求规模、聊天范围、扫描结果、内容审核、保存结果和 AI 处理明细帮助，移出收起。点击、触屏轻点或键盘激活后保持展开，再次激活、移焦或 Esc 收起。确认首次 Esc 不关闭工作区，选项和明细展开状态不变 |
| 深度清理扫描结果 | 一项多次命中两类规则，核对三项统计、完整原文长度和五类分布。明细默认折叠，展开后按次数计。切换直接应用、批改后应用和程序 + AI，核对按钮及保存时机。窄屏和大字号核对长数字及单位。零命中不显示处理按钮，关闭后可新建运行 |
| 空回退候选 | 仅程序和程序 + AI 分别命中有候选、空候选和含空项的规则。确认删除提醒在明细外，区分本地替换和失败或超限回退。仅受保护项或范围外命中时不提醒。取消后无写入、无模型请求 |
| 聊天消息改写范围（P-28） | 检查自定义标签、留空回退到 `content`、整条消息及折叠摘要。选整条消息再切回仅程序，核对标签外的 AI 规则本地替换没有扩大。重新开启深度清理恢复默认值 |
| 缺标签提醒 | 混合完整、缺失、空、未闭合和未命中规则的消息。排除未选 Swipe、跳过的用户消息、受保护模板和非聊天资源。零命中时也能返回调整范围，保留勾选和档位，展开设置并聚焦原选项。改动原文后重新扫描，核对新内容和计数，确认处理前无写入 |
| 深度清理 AI 请求限制 | 分别调低两个输出上限，检查分组、单条独占与失败范围。模拟 429 等待和停止，失败组不重发 |
| 深度清理预检 | 普通 SillyTavern 无规则路由时，模拟助手缺少生成或取消能力。“程序 + AI”保留已加载的目录与选择，不读所选正文，可改用“仅程序”。Luker 和规则路由走代理，不依赖助手 |
| 深度清理条件写入 | 在 Luker 最后一次重读后并发修改目标条目、重排角色开场白和内嵌条目或切换人设，确认冲突后无整份保存。核对世界书缓存保留其他条目的新编辑，回执异常时提示复核。普通 SillyTavern 仍使用原接口 |
| 世界书写后编辑器同步 | 分别在两宿主打开另一同 uid 世界书、重绘中切书、修改已选和未选条目，检查不会串书或覆盖草稿。正常写入核对缓存、旧对象和 textarea，有缓存草稿时不得整本替换。延迟或拒绝重绘，确认不提前成功，失败提示部分写入且不重复应用 |
| 深度清理停止 | 直接和审核应用分别在重读、保存、V1 迁移后停止。检查没有后续保存或重试，已发请求返回后只显示一次结果，旧运行不覆盖新页面。横屏大字号检查长列表能滚动到关闭按钮 |
| 深度清理结束页 | 对照无命中、保持原文、正常保存、冲突拒写和已接受但同步失败。核对三项之和、资源位置和建议。首批保存前停止及中途出错时，无回执项应为未确认。仅程序隐藏 AI 明细。AI 失败但回退保存成功时核对标题、三类去向及请求重试统计 |
| 保存明细与处理范围 | 320px 大字号及桌面端核对长名称、同名聊天、消息版本、角色字段、内嵌及外部世界书、用户人设和 Shujuku 单元格。超过 50 项翻页后从新页首项开始，收起后重开回第一页。核对四类所选资源与五类命中内容、两种关闭入口，确认诊断导出不含定位信息 |
| Shujuku V1 迁移 | 迁移后重读前、后续保存时分别并发追加。冲突提示部分写入，不采用对方版本或重试。保留本地编辑，重载后新增消息仍在，临时故障重试不重复迁移 |
| Shujuku | V1 样本、V2 同楼隐藏再恢复、跨键隐藏后检查旧表不可见、列重排后的隐藏状态、唯一值冲突拒写与同批交换、追加后用宿主重读、行/列/原值变化、arm 后新增日志，首行写入后模拟次行失败，核对部分写入和后续回调的重试范围 |

### 界面与规则集

| 场景 | 要点 |
|---|---|
| UI | 桌面/移动、auto/明/暗主题与不透明弹层、并发确认逐项操作和关闭清理、嵌套风险确认/toast 遮挡、双字号、Esc/焦点恢复/滚动锁、减少动效 |
| 插件快捷键 | 两宿主聊天框保留草稿，在插件内按 Ctrl/Alt+Enter 和方向键，核对无发送、续写、重生成或 Swipe。验证组合输入、普通 Enter、提示词 Ctrl/Cmd+S、楼层数滑块 Esc、导览及嵌套弹窗逐层关闭、未保存提示和关闭后的聊天快捷键 |
| Luker 移动端返回 | 在安卓和鸿蒙客户端排除全屏和网页后退的优先处理后，依次退出导览、确认框、工作区和主窗口。核对聊天未关闭、深度清理任务未被终止、未保存提示有效，随后返回由宿主处理 |
| 推荐配置 | 用 v3.11.0 原厂、改过开关或提示词、有草稿、缺提示词的默认规则集分别启动。仅原厂旧版通过核验后自动替换。无 Web Crypto 时保留旧版，新版内容可补版本号。核对手动恢复、取消、备份及确认期间改动失效，重启后核对绑定与 API 参数 |
| 规则集自动切换 | 规则页与导览导入、新建、重命名、导出、禁删内置。检查提示词编辑、全屏还原、未保存提示及 AI 计数。按角色、酒馆对话补全预设、全局默认依次核对当前使用和回退。测试更换绑定、跨类解绑和更换默认的确认与取消，检查受影响数量与实际对象。展开列表不改绑定，无角色仍可查看已有绑定，长名换行。临时预览可取消或放弃，换同目标角色应使旧确认失效 |
| 规则命中 | 切换自动、手动、关闭、空密钥及不同 XML 范围，核对规则页配置提示和「检查最近回复」。分别构造同一子规则重复命中、同目标不同位置和跨组重叠，检查 Swipe 切换与编辑后的取文，比较手动检查与实际进度。确认本地检查不发请求、不写入 |
| 规则页布局 | 对照 AI 页的预设栏和强调色。宽屏双列，窄屏单列，在 320–600px 和 160% 字号下检查长组名、随机回退提示、风险提示、条数和批选操作。点条数只展开或收起本组，点映射编辑后取消合集应保留原值。批选时点映射只勾选分组，反序后选中对象和计数不变 |
| 规则开关与键盘操作 | 长列表滚动后点击组名、开关、批选及子规则，顶栏和列表不跳动。Tab 可达开关与子规则，仅批量模式可达选择框。空格切换后焦点留在原处，取消编辑不改原规则 |
| 条件显示和主题 | 窄屏无模型列表时仅显示手填框，切换子规则模式时隐藏无关字段。三种匹配语法下切换程序和 AI，检查替换项标签、随机与留空说明、正则空列表和草稿保留。分别在两宿主的明暗主题下检查人设保护按钮启停时的文字和边框 |
| 主窗口导航 | 两宿主分别以 100% 和 160% 字号检查。窄屏底栏避开系统手势区，软键盘开合后主窗口跟随宿主高度。横屏 844×390 和更矮的窗口可滚动侧栏进入设置页，内容避开屏幕缺口 |
| AI 页布局 | 宽屏检查页顶预设及保存状态，左列连接与改写，右列生成与请求，强调色与设置、净化页一致。320–600px 和 160% 字号下检查单列、长名与编辑。「参数说明」覆盖 11 个数字项，逐项核对标签与读屏说明，Esc 返回原按钮。Tab 进入高级参数，错误时展开并提示 |
| 净化页布局 | 双宿主明暗主题，宽屏左侧范围和标签，右侧保护和深度清理。320–600px 和 160% 字号下依次显示范围、保护、列表和深度清理。检查帮助悬浮、点按、局部 Esc、长标签、分组和备份提示。切换三项保护检查说明、人设页联动。点「进入深度清理」只进入选择流程 |
| 设置页布局 | 宽屏双列，窄屏单列。320–600px 下分别用 100% 和 160% 字号检查长名称、状态、字号选项、滑块、触控按钮和隐私提示。问号支持悬浮、点击和局部 Esc，自动保存提示不覆盖规则集和 API 预设 |
| 设置页联动 | 两个宿主核对 AI 未启用、接口缺失及可用状态，检查「去 AI 设置」。SillyTavern 另测酒馆助手缺失及旧版维护折叠，Luker 隐藏旧版维护。Shujuku 缺失或延迟加载时重新检测，检查开启等待与就绪提示。打开页面和检测均不得发起改写、查询脚本或读写数据库。诊断入口提示 AI 请求记录可能包含私人内容 |
| AI 进度通知 | Luker 拖动卡片并最小化，核对胶囊旁无独立按钮，跨批次或重试时不自动展开，恢复后可终止当前请求。两宿主分别验证关闭只隐藏、终止只触发一次 |

### 供应商与模型

| 场景 | 要点 |
|---|---|
| 供应商通用验收 | 按[供应商与请求参数](architecture.md#供应商与请求参数)核对普通改写和小批深度清理。检查切换取消与确认、密钥清空、预设恢复、流式与非流式、取消、截断及拒答。Google AI Studio 试两种 JSON 方式，Anthropic 模板填 0 应补 4096 |
| Gemini 思考 | 在 AI Studio、Vertex 项目和 Express 间切换。2.5 Flash 关闭后核对零预算或 `none`，2.5 Pro 不提供关闭。3 Flash 选极低，3 Pro 验证只提供低和高两种强度。检查预设恢复、排除字段和请求诊断 |
| Vertex AI | 换项目、区域或鉴权后丢弃旧列表。401/403 时阻断后续请求，回退并报告失败。项目模式在 SillyTavern 手填模型。Luker 验证项目和 Express 的 JSON、SSE，Express 手填。通信无项目和凭据 |
| 自定义与 Claude | 通用、自动和手选格式均保留原地址、密钥和模型全名。检查 Grok 与豆包自动匹配、第三方手选、单上限与省略、排除项及合批。Claude 验证自适应强度、预算过小提示与兼容限制 |
| 智谱 / Z.AI | 切换中外标准站，核对凭据清空与手填。GLM-4.7 关闭、5.2 选高、5.3 Flash 选低，检查思考与 JSON。SillyTavern 保存国际站 Coding Plan 后，Luker 应拦截刷新、改写和深度清理，不能转标准站 |
| 千问 | 百炼切到业务空间再取消，原站点不变。QwenCloud 分地域重填，套餐凭据不外发。核对 Qwen4-Max 强度与总上限、Qwen3.5-Plus 思考时的提示词约束、两宿主列表失败后手填 |
| MiniMax | 核对 M2 分离推理、M3 开关和 M4 强度、上限转换、固定采样过滤和提示词 JSON。美国托管拒绝订阅密钥和 M3 |
| 接入站点 | Kimi 中外站分别刷新。先取消再确认切站，核对地址、凭据清空、迟到列表与 API 预设恢复。K2.6 关闭、K3.2 Flash 极高，两宿主只接收可见正文 |
| OpenRouter | 列表、预设和请求保留 `厂商/模型:free`。显式强度只发 `reasoning.effort`，默认保留手填预算。覆盖总上限时不再发送回答上限 |
| SiliconFlow | 切站清空凭据，保留 `Pro/`。核对 Qwen3 预算、DeepSeek V4 Flash 强度、R1 提示词 JSON，普通和流式只取正文 |
| 火山方舟 | Seed 2.0 Pro 关闭、2.2 Turbo 最高，检查采样过滤。`ep-` 保留手填强度。总上限与回答上限互斥，标准站与套餐站不转移密钥 |
| xAI（Grok） | 切站重填。4.3 可关、4.5 可选高、4.6 可选极高，固定推理型号用默认。两宿主验证列表和请求，排除惩罚与停止字段 |
| 供应商模板 | 自定义置顶，三组按首字母排序。恢复 GLM 国际站和旧自定义预设，核对站点、模型与档位。旧 `gemini` 显示 Google AI Studio，Anthropic 显示 Claude API。地址只读、空凭据不请求、拉取后手选。核对两宿主协议与凭据隔离 |
| AI 设置交互 | OpenAI GPT-5、5.4、o3-mini 核对上限和强度，旧连接保持默认。DeepSeek 检查关闭、三档思考、两种 JSON、流式和预设恢复。悬停、点击或 Tab 聚焦数字项时不弹提示、行高不变。思考模式和输出方式仍能单独查看说明。窄屏大字号下检查各页短说明的末行和遮挡 |
| 模型列表 | 拉取中编辑提示词和手填模型，检查焦点、选择提示与过期响应。保存零与非零上限的 API 预设，核对普通和深度清理预览及规则集隔离。Esc 或移动端返回可取消覆盖或放弃 |

### 宿主与诊断

| 场景 | 要点 |
|---|---|
| Luker | 有无酒馆助手都不读取助手全局。检查原生按钮、输入区局部和整体重建、快捷回复共存、模型列表与复制。设置页确认旧脚本维护后应提示不可用，不改脚本库 |
| SillyTavern | 新装时在有无助手、助手延迟就绪及同 ID 用户脚本存在时切换按钮并刷新，脚本库应保持原样。检查输入框重建后仅一个内置按钮，与快捷回复共存，单击只发起一次手动改写。分别在有无规则路由时检查生成和模型列表，路径见[硬边界](architecture.md#硬边界)第 6 条 |
| SillyTavern 旧脚本维护 | 取消时不调用清理。开关不改脚本库。保持快捷键开启并确认清理，刷新、反复开关后脚本不应复原，内置按钮可用。分别验证已停用的脚本和按钮、文件夹内重复项可清理，同 ID 用户修改和其他脚本保留。再次清理应无写入。检查接口缺失、仍有残留和重读失败时的提示 |
| 导览 | 主界面与深度清理动态目标、手机端可见性、正常/首次/错误层 Esc 只关闭导览并恢复入口焦点，不启动处理 |
| 诊断中心布局 | 宽屏上方日志，下方 AI 请求记录与深度清理记录，窄屏或大字号改为单列。检查主题、返回设置、空记录、点按与悬浮问号、Esc 先收帮助。在 320 px 大字号下逐层展开 AI 处理、重试、技术详情和安全 JSON，确认统计、长字段和按钮不遮挡 |
| 深度清理记录 | 让正常和异常记录交错产生，核对本地时间倒序和 JSON 对应关系。对比完成页的保存统计，验证 AI 回退保存、重试恢复、部分写入、停止和旧记录。仅程序隐藏 AI 处理明细，仅正常记录禁用异常导出 |
| 诊断 | 核对旧错误和级别 4 日志。切换全部、需关注和保存相关，检查自动与手动任务、回退和保存未确认。筛选后复制与导出仍包含相同的全部脱敏事件。新事件不打断查看。取消清除不改记录，确认后只清当前区，禁用存储时提示失败。模拟请求失败、冲突和部分写入，核对原因与计数。深度清理异常导出仅含最近两次异常记录，无正文、会话名、模型或凭据，不自动上传 |
| AI 请求记录 | 切换两个来源，核对各自最近 10 条。模拟普通改写收到无效回复、深度清理部分通过和重试。中途停止后立即结束等待，迟到回复不回填，超时仍报错。提示词和回复分别按需展开，收起或关闭移除正文 |
| AI 请求导出 | 取消确认、确认期间切换来源或列表满额轮换均不下载。确认后检查来源、数量、原文件名和 v1 格式，仅含提示词、回复或安全错误及允许的诊断字段。检查空导出和双端下载 |
