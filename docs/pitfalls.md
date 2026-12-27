# 复发陷阱与防护手册

> 类型：手册/经验库 | 状态：current | 最后核对：2026-12-27 | 适用：本文所在分支

从[修改导航](architecture.md#修改导航)或下方索引定位 P-xx，按需查看失误原因、防护、回归和剩余风险。C-xx 指[领域契约](architecture.md#不可破坏的领域契约)。代码和测试是最终事实。

## 陷阱索引

| ID | 一句话问题 | 主要回归 |
|---|---|---|
| P-01 | 流式 AI/Program 预览不得落为终稿 | `streaming-final-text` |
| P-02 | deferred apply 失败必须交还 Program | `finalization`、`finalization-requests` |
| P-03 | 用户编辑后自动 AI 不得按旧快照覆盖 | `finalization` |
| P-04 | 定时任务必须可取消、异常不得悬挂 | `finalization-requests` |
| P-05 | 切聊天不能串写，卸载不能丢保存 | `persistence`、`host-order` |
| P-06 | Luker 新 Swipe 槽未物化时只写 `mes` 并延迟保存 | `host-order` |
| P-07 | retention 与 cleanse/apply 不得重复入队 | `incremental-save-count` |
| P-08 | 无异常不等于保存已确认 | `persistence` |
| P-09 | 深度清理不得用局部校验覆盖整份资源 | `deep-clean-write-safety`、`deep-clean-write-chat`、`world-info-editor` |
| P-10 | Shujuku V1 迁移失败不得重复迁移 | `deep-clean-v1-retry` |
| P-11 | 深度清理部分失败不得报告全部成功 | `deep-clean-summary`、`deep-clean-write-lifecycle`、`deep-clean-result-view`、`deep-clean-execution` |
| P-12 | 任意完整 EJS 模板必须跳过 | `deep-clean-summary` |
| P-13 | 简易规则、空候选和 sticky flag 必须统一语义 | `rules-input` |
| P-14 | 边界回抄只做有证据的裁剪，不能越修越激进 | `boundary-*`、`narration-copies` 等 |
| P-15 | Diff 是持久 schema，字段和迁移必须全链路同步 | `unchanged-targets`、`diff-render-cache`、`finalization`、`event-bindings` |
| P-16 | 不得借合并/重构复活已删除功能 | `removed-features`、`luker-host` |
| P-17 | Shujuku V2 回放和真实存档兼容风险 | `shujuku-replay`、`shujuku-replay-timeline`、`shujuku-realtime` |
| P-18 | 用户正则没有 ReDoS 隔离，不得声称已有防护 | 无专项测试 |
| P-19 | 顶层事件绑定和原生对话框是已知技术债 | `event-bindings`、`guided-tour`、`ui-flows`，命名空间冲突仍缺测 |
| P-20 | 自动预设绑定不得绕过未保存检查 | `presets` |
| P-21 | 深度清理超时必须用预设配置，停止必须用请求 id | `streaming`、`ai-transport` |
| P-22 | 消息栏原生 button 会带出浏览器默认外观 | `diff-button-live` |
| P-23 | SillyTavern 后台 AI 请求不得占用或干扰宿主生成状态 | `ai-transport`、`sillytavern-lifecycle`、`tavern-helper-boundary`、`composer-button`、`legacy-maintenance`、`ai-model-list` |
| P-24 | 滚动后点击规则组，透明复选框获得焦点使整窗滚出视口 | `rules-focus` |
| P-25 | 净化结果保留多层时，旧楼层的改动明细按钮行挤窄正文 | `diff-button-live` |
| P-26 | 手机端改动明细弹窗上半部越过屏幕顶端 | `ui-markup` |
| P-27 | 手机端可见 Swipe 旁的改动明细时钟覆盖末行 | `diff-button-live` |
| P-28 | 深度清理切回仅程序后，隐藏的聊天范围仍扩大本地替换 | `deep-clean-selection`、`deep-clean-view` |
| P-29 | 思考标签合并显示后，编辑、分组和恢复必须识别实际成员 | `scope-tags`、`scope-inspection` |
| P-30 | 正文范围迁出 API 预设后仍可能被覆盖 | `ai-settings`、`deep-clean-view`、`ai-markup` |

索引中的测试名均位于 `tests/`。正文保留证据和剩余风险；不要仅凭这一行的摘要修改防护条件。

## P-01 流式预览被当成终稿写回

- **现象**：AI 规则候选或流式临时替换进入聊天正文，或仅残留在界面，导致显示与保存的正文不一致。
- **根因**：把 `streamingFrame.programText` 直接当成最终 Program 结果；流式 frame 只是视觉投影，包含临时替换和 AI 候选。
- **当前防护**：`chat/cleanse.js` 的 `cleanseMessageDataAtIndex` 始终从源文本调用 `applyScopedReplacements`。绘制前复核当前生成、processor、消息、Swipe 和原文，终稿或宿主报错撤销待绘制帧。Luker 自动续写中间轮也会传 `isFinal: true`，`host/streaming.js` 按外层 `suppressEmit` 将这帧限制为预览。真正终稿也会传 `deferEmit`，不能据此跳过终稿。此时宿主已重绘正文，禁止再次绘制预览，避免正文没变时临时替换残留。
- **回归**：`tests/streaming-final-text.mjs` 模拟两轮生成，使用跨轮匹配、重复执行会再次改变正文的规则，核对原文、Swipe、Diff 和插件保存次数。另模拟两宿主关闭自动改写、仅命中 AI 候选时的终帧显示。
- **禁止**：为了“保持流式视觉一致”直接提交预览帧；在 UI/流式模块里另跑终稿规则。
- **剩余风险**：宿主 processor 的补丁与宿主版本耦合，仍需真机验证。

## P-02 deferred apply 失败却占有终稿

- **现象**：AI 改写失败/过期/未应用，但普通规则没有接管终稿，消息停在旧内容或被错误标记。
- **根因**：忽略 `flushPendingAiRewriteApplyForMessageKey` 的返回值，或在 fallback 未应用时无条件 `return true`。
- **当前防护**：`aiRewrite/finalization.js` 的 `resolveAiRewriteFinalCleanse` 处理延迟结果时核对实际提交或回退是否成功。部分目标未改写或被拒绝时，已提交的结果仍拥有终稿。未提交才交还 Program。AI 已接管终稿时，主动终止定时任务或在途请求均尝试 Program 回退。原目标无法定位且消息仍有效时，由宿主事件或晚到的回退路径执行一次普通净化。
- **回归**：`tests/finalization.mjs`、`tests/finalization-requests.mjs`。
- **禁止**：只判断“有任务”而不判断“写回真的发生”；把 pending apply 的失败当作成功。
- **剩余风险**：部分目标被边界检查拒绝时仍需核对真实宿主顺序。

## P-03 用户编辑后自动任务继续写回

- **现象**：用户手动编辑正文后，自动 AI 仍按旧快照覆盖编辑。
- **根因**：自动任务只比较最初文本；如果直接全量比较，又会把宿主正常追加的尾部误判为 stale。
- **当前防护**：`MESSAGE_EDITED` 按分支标记编辑。宿主终稿事件使用确认前的分支标记，在重置 Diff 前复核目标。已有请求时比对认领正文，尚未认领时保护已编辑的分支，XML 提前调度也不能重新认领。定时任务已因目标失效而结束时，后续终稿事件不能再清除其他分支的阶段。`aiRewrite/task.js` 的 `hasEditedAiRewriteTarget` 也用于写回前复核。
- **回归**：`tests/finalization.mjs` 覆盖编辑、响应、终稿交换顺序，保留旧阶段及其他消息的手动请求。
- **禁止**：绕过任务身份直接写消息；仅凭文本长度或尾部变化判断安全。
- **剩余风险**：其他扩展直接改 `mes` 但不触发 `MESSAGE_EDITED` 时无法证明安全。

## P-04 定时任务无法取消或异常后悬挂

- **现象**：用户取消后定时器仍发起请求；回调抛错后任务永久停在 scheduled。
- **根因**：`setTimeout` 句柄没有保存；回调没有统一 catch。
- **当前防护**：`aiRewrite/runtime.js` 保存 `scheduledRun.timer`，取消时 clear 并终止请求；调度回调有统一错误处理。
- **回归**：`tests/finalization-requests.mjs` 的“cancelling a scheduled automatic run prevents it from starting”。
- **禁止**：使用不可取消的裸 `setTimeout`；在调度任务里吞掉异常。
- **剩余风险**：底层 fetch/TavernHelper 不响应 abort 时，取消只能丢弃结果，不能保证立即停止上游。

## P-05 切换聊天后存错聊天或关闭页面丢保存

- **现象**：净化后快速切聊天，旧内容被写入新聊天；关闭页面丢失最后一次修改。
- **根因**：异步保存没有聊天身份校验；`CHAT_CHANGED` 触发时宿主已经切换，不能在事件里补存旧聊天。
- **当前防护**：`host/context.js` 用群组 ID 或角色头像标识（缺少时用角色 ID）区分同名聊天。保存队列在 `CHAT_CHANGED` 时递增会话序号，防止重开同一聊天后误用旧任务。延迟 Swipe、待保存和重试均核对入队身份，切换后跳过并记录 `discarded-chat-switch`。`pagehide`/`beforeunload` 的 flush 也处理延迟任务并等待在途保存。
- **回归**：`tests/persistence.mjs` 覆盖保存队列。另由 `tests/host-order.mjs` 冻结队列定时器，分别派发两个卸载事件，验证已填槽立即保存、连续事件不重复保存，以及取消生成后仍等待空槽填充。
- **禁止**：在切换事件中保存旧聊天；每个调用点直接 `saveChat`；移除身份守卫；把不同聊天的待保存合并成一条。
- **剩余风险**：同一聊天在保存途中再次入队、且在保存返回前切换聊天时，仍只能放弃并记录，无法补存；宿主是否在调用时冻结保存上下文需真实 Luker 验证。

## P-06 Luker 新 Swipe 槽尚未物化

- **现象**：非流式或流式生成后，保存的 Swipe 数组中新槽是 `null`，界面或下次加载异常。
- **根因**：Luker 和 SillyTavern 的 `saveReply` 先扩展 `swipes`，等消息与渲染事件处理完才把 `mes` 复制到槽。单次定时器可能早于异步监听器结束。
- **当前防护**：`getPendingHostSwipeSlot` 可在 Swipe 消息事件前阻止保存。只有绑定的消息回执允许 `commitCurrentMessageText` 在空槽时只写 `msg.mes`。队列复核真实槽位，目标变化记 `swipe-target-changed`，等满 30 秒仍为空记 `swipe-slot-timeout`，两者均跳过本次保存。
- **回归**：`tests/host-order.mjs` 在 Program、AI 和回退写回后直接观察宿主保存快照。验证自动入队时手动补入队或提前 flush 会掩盖漏存，重复请求合并需单独验证。
- **禁止**：直接写未物化的槽；把 pending slot 当成 `null` 分支拒绝；把延迟保存改成同步保存。
- **剩余风险**：页面若在宿主填槽前关闭，异步 flush 可能来不及完成。超时后需核实宿主存档。

## P-07 retention 与 cleanse 双重入队

- **风险**　净化和裁剪分别入队，可能重复保存。队列合并可能掩盖重复入队。
- **当前防护**　`chat/cleanse.js` 和 `aiRewrite/apply.js` 调用 `maintainDiffRetention({ queueSave: false })`，合并变更后统一入队。独立裁剪保留默认保存行为（C-10）。
- **回归**　`tests/incremental-save-count.mjs` 核对合并后的宿主保存次数和快照。
- **禁止**　在同一操作中重复入队，或从 Diff 渲染、UI 投影触发保存。

## P-08 把“没有异常”当作保存成功

- **现象**：`saveChat` 返回 undefined 或没有抛错，但 Luker integrity 没变，实际没有确认落盘。
- **根因**：Luker 的 `saveChatConditional` 可能内部吞错；integrity 是服务端确认信号，不是普通的返回布尔值。
- **当前防护**：只有保存前后属于同一会话且两次 integrity 均非空、值不同才记 `success`。切换后收到回执、缺失或未变化时记 `unconfirmed`。缺少保存函数记 `unavailable`。同步或异步返回 `false`、抛错或拒绝时只在原会话重试一次，再失败记 `failed`。
- **回归**：`tests/persistence.mjs` 分别记录上下文和备用入口的调用，覆盖上下文更换、保存函数缺失、返回 `false`、抛错重试和 integrity 观测。
- **禁止**：只看函数是否抛错；把 `saveChat` 返回 undefined 当作成功；把 integrity 未变化直接认定为失败并反复重试；把诊断结果展示给用户时泄漏聊天正文。
- **剩余风险**：无 integrity 环境只能报告 `unconfirmed`，无法得到强确认。

<a name="p-09-deep-clean-只校验目标条目就整文件写回"></a>

## P-09 深度清理只校验目标条目就整文件写回

- **风险**　局部校验通过后整份写回，仍会覆盖其他字段的并发修改。按 C-15 回归以下情况。
  - **世界书**　两次读取间比较整本 `stableStringify`，逐条核对原文。Luker 条件写后重读整本，普通 SillyTavern 在确认保存后使用提交副本。两者都等待 `setWorldInfoCache` 完成。
    - 旧缓存有草稿时不替换整本。只向旧对象和控件投影已提交且仍等于原文的条目。缓存、渲染对象或文本框中有异于写前和写后内容的草稿，即使不在本次选择内，也跳过整页重绘并报告部分写入。
    - 不同世界书可复用 uid。先核对选书和可用的渲染身份，再按 uid 找控件。仅编辑器可见且有更新时重绘，返回后复核身份和原值。
  - **人设**　比较完整 settings，写前和回执后复核实时条目与当前描述。Luker 还检查 `user_avatar` 和受影响的当前描述，包括字段缺失。
  - 聊天分支指纹含聊天头、非目标消息、其他 Swipe 和 Shujuku。回执后核对实时指纹和消息引用，再同步正文、清理 `display_text`、更新 integrity。冲突报 `DeepCleanPartialWriteError`，需复核，不自动重试。
  - 仅缺少 `swipes` 或值为 `null` 时按主分支处理。跳过空槽和畸形容器。对象槽只改 `mes`，清理目标槽及对应 `swipe_info` 的显示缓存。仅当前槽还需核对并同步消息正文、清理消息缓存（普通聊天见 P-06）。
  - 角色核对目标标量、受影响的备用开场白或内嵌世界书条目的完整数组，忽略无关统计。内嵌条目按唯一 ID 重新定位，精简镜像与自身快照比较。回执后重读确认目标值且本地未变才同步。
- **剩余风险**　普通 SillyTavern 最后重读到写入间仍有并发窗口。Luker `/patch` 在同一请求执行 `test` 和 `replace`，路径段转义 `~` 和 `/`。409 拒写，成功但缺回执须复核。角色 404 也可能已删除，不能切回无条件保存。

## P-10 Shujuku V1 迁移后保存失败

- **风险**　迁移与修改分两次保存。若以首次读回的存档为新基准，直接更新实时版本号，下次整档保存可能覆盖另一端新增的消息。
- **回归**　先在迁移副本排查唯一约束冲突和同隔离区 V1/V2 混用。每次写前复查运行归属和实时聊天（P-09）。按 C-16 固定首次提交的迁移快照，只按回执更新 `chat_metadata.integrity`。Luker 必须返回版本，SillyTavern 缺版本时保留原值。版本冲突（Luker 409、SillyTavern 400）不重试。`Date` 按 JSON 序列化值比较。
- **剩余风险**　迁移后停止或冲突须保留部分写入回执，提示保留本地编辑、重新加载核对，禁止重复迁移。真实 V1 样本和复杂分支仍需手验。

## P-11 深度清理部分失败却报告“全部完成”

混算 AI 计划组、写入单元和修改项会误报成功。`deriveDeepCleanCompletionSummary` 遇到失败组、部分成功组或写入单元失败时将 `hasFailures` 设为真。写入失败和无回执项均不能算作保留原文。

| 场景 | AI 统计 | 写入与诊断 |
|---|---|---|
| 单条提示词超限 | 不发请求，计入 `oversizedAiItemCount` | 走程序回退，超限本身不触发 `hasFailures` |
| 401/403 后拦截后续组 | 未发出的计划组计失败，记 `auth_blocked`，不增加调用次数 | 回退写入成功仍保留失败记录 |
| 恢复请求全部修复 | 原计划组最终成功，另记恢复调用和恢复组数 | 初次失败原因仍可追踪 |
| 恢复后仍有失败 | 保留有效条目。按组计部分成功或失败 | 回退条目可写入或保留原文 |

- **AI 诊断**　`aiAttemptCount` 计进入传输层的尝试，不能证明供应商已收到。`aiFailureCounts` 同次同类只计一次，含部分成功和后来恢复的尝试。缺配置也会回退。
  - `recentAiFailures` 从新到旧保留最近 10 次失败或部分成功的主要原因、规模和可用响应统计。区分纯空白、仅推理、截断、过滤、拒答、结构不支持、外层或流式 JSON 错误、改写 JSON 错误。
  - `aiRequestMax` 分别取单次计划条目数、目标数、提示词和已取得响应文本长度的最大值。长度按字符串 `length` 计算。
- **写入诊断**　`writeFailureCounts` 对每个失败单元只计一次。一个单元可含多项，分记 `failedUnitCount` 和 `failedItemCount`。其中服务端已接受、仍需核对的单元计入 `partialWriteUnitCount`。迁移后可同时记录后续请求的 HTTP 状态。
- **完成页**　不能用 `hasFailures` 判断保存失败。AI 改写失败后仍可保存其他修改。按内容项汇总保存结果，成功回执优先。同一写入单元可以涉及多个位置，不能将单元数当作项目数。先判断 `partialWrite` 再读失败原因，迁移已写入后即使遇到冲突也要提示核对，不能标为未保存。回执不明时不建议直接重试。
- **诊断中心**　`outcome=failure` 和 `completed_with_failures` 用于保留异常记录。AI 最终有失败但保存正常时显示「已完成，AI 改写异常」。单次请求的错误原因可能来自后来恢复的尝试，不能据此判整次改写失败。
  - 仅在明确没有已保存或未确认项、`partialWriteUnitCount` 明确为零、全部失败单元均能匹配写前拒绝原因时标为「保存失败」。部分写入、回执不明或原因计数不全都提示先核对。不要将旧版混合的 `failedItemCount` 当作需复核项数。
  - 时间排序只作用于视图。展开 JSON 按原位置取值，不能用排序后的下标。保留异常导出的原格式和脱敏边界，不导出页面、资源位置或本机模型名。
- **停止和中止**　直接应用遇当前批次写入全部失败时中止，记 `direct_apply_all_failed`。由外层统一上报直接写入和预处理错误，避免误判为主动停止。清理运行状态前汇总各批回执，单列无回执项。错误页保留已应用项数和失败资源明细。
  - 直接应用和审核应用停止时均等待当前单元，按回执区分已应用、失败和需复核。取消不计失败。有失败才记 `stopped_with_failures`，主动停止不覆盖最近成功记录。
  - 诊断和安全 JSON 仅保留固定类别、有效 HTTP 状态、布尔值和数值。禁止持久化正文、原始异常、资源名称、定位信息、目标 ID 和失败明细。旧记录缺字段不推算。存储不可用或配额耗尽仍须返回汇总或错误。
- **请求结束与清除**　深度清理主动停止时，宿主调用可能迟迟不返回。监听 `abort` 立即结束等待，回复后校验前停止也要结束等待。每次请求只结算一次，已清除的旧请求不得递减新请求的计数。主动停止不新增失败记录或导出提示词，超时仍按请求失败处理。
- **隐私确认**　请求列表已满 10 条时，新回复会挤掉最旧一条。只比较条数无法保证导出的就是用户确认的记录。确认期间切换来源、清空或替换记录都应取消本次导出。
- **排查“输出达到长度限制”**　同一请求若有 `finishReason=length`、`contentType=reasoning_only`、`contentLength=0`，且推理和输出 token 数相等并大于零，则仅生成推理，未返回改写正文。完成页和诊断按最近失败、AI 请求记录按单次请求提示关闭思考。仍计 `output_truncated`，不自动拆批。“稳定”限制每批内容和目标数，无法限制推理用量。
  - `length` 不能说明上限来源。对照「AI 配置 → 生成参数」、深度清理预览与[请求诊断](architecture.md#6-深度清理)。Max Tokens 为 0 仅表示设置未指定，模板可补默认值，附加和排除字段也会改变请求。核对[模板转换](architecture.md#供应商与请求参数)后的两个上限字段，切换规则集不改变 API 参数。
  - DeepSeek 官方接口可选 DeepSeek 模板关闭思考，小范围复测。`custom` 默认保留通用格式，仅在显式选择「按模型名匹配」时按名称匹配参数。核对实际匹配结果、附加参数及中转支持，禁止据此更换供应商或地址。
- **回归**　另查 `deep-clean-review-view`、`deep-clean-progress-view` 和 `ai-transport`。停止无法撤销已发请求，宿主无响应仍需等待，断连后先核对存档再决定是否重新扫描（[D-015](decisions.md#d-015-deep-clean-停止后保留写入回执)）。

## P-12 EJS 模板被当作普通正文

- **现象**：深度清理修改了包含单个 `<%= ... %>` 的模板内容。
- **根因**：旧启发式要求多个标签或代码占比阈值，单标签漏判。
- **当前防护**：`deepClean/contentItems.js` 的 `isSuspectedEjsTemplate` 对任意完整 `<% ... %>` 跳过；Program 处理也复用该标记。
- **回归**：`tests/deep-clean-summary.mjs`。
- **禁止**：用“估计代码占比”代替完整标签检测；只在 UI 层跳过。
- **剩余风险**：不完整/跨行异常模板的识别边界需按真实样本确认。

## P-13 规则输入的隐藏语义

- **现象**：
  - 替换候选因分隔符/尾部换行产生空项，意外删除命中内容；
  - 简易规则里的 `|` 被当正则 alternation；
  - 未闭合 `{` 报错或行为不一致；
  - `?` 在旧/新编译器行为不同；
  - `/a/gy` 只从 `lastIndex` 匹配，静默漏匹配。
- **根因**：两套简单编译器分叉；空字符串既表示“删除”又表示“解析产物”；保存时没有统一校验；sticky flag 未规范化。
- **当前防护**：保存前由 `rules/events.js` 分别调用 `rules/engine.js` 的 `validateSimpleTargetInputs` 和 `rules/regex.js` 的 `validateRegexTargetInput`。简易模式复用 `compileSimpleTargetPattern`，正则模式去掉 `y`、补齐 `g`。零宽匹配的检查范围见 P-18。
- **回归**：`tests/rules-input.mjs`。
- **禁止**：在 `diff/relatedRules.js` 或 UI 预览中另写简易编译器；只修复一条路径。
- **范围标签**由 `scope/model.js` 的 `resolveScopeRanges` 统一配对。取第一个结束标记会漏掉同名嵌套的外层尾部。AI 匹配与提示词在配对前屏蔽变量块和启用保护的注释，回归见 `tests/scope-tags.mjs`。

## P-14 边界回抄启发式越修越激进

- **风险**　按相似度去重可能误删事实、否定、引用或相邻目标。须有原文锚点、保留后缀及范围证据才裁剪，不能同时放宽多项保护。
- **回归**　检查裁剪幂等性，保持 `sourceText` 和源范围不变（含 `tests/manual-rebase.mjs`）。普通改写由 `execution.js` 对同组边界拒绝项最多追加一次纠正，核对 `tests/boundary-writeback.mjs` 的请求次数。

## P-15 Diff 元数据是持久 schema，不是临时对象

- **风险**　写入和读取的格式不一致会使旧阶段失效。裁剪或删除 Swipe 时还可能误删撤回保护、错配分支。
- **迁移**　`migrateChatDiffMetadata` 要求旧 `hasAiTrace`/`finalSource` 记录含原文和 Program 文本。有 AI 轨迹时还需 `finalSource === "program"` 和 AI 文本。不兼容的阶段记录会被删除。旧 `__blai_is_reverted` 独立迁移，保护范围仍跨 Swipe（C-07）。
- **失效**　按[硬边界](architecture.md#硬边界)第 4 条维护字段。写入、裁剪、清空、迁移或 Swipe 重编号时清除对应消息的渲染缓存（C-29）。迁移逐条判断，整段聊天的变更标志只用于汇总。
- **删除 Swipe**　同一事件源只绑定一次（P-19）。删除后分支与撤回标记一起前移，不能重复重排。删除活动 AI 目标所在或更早的分支时取消旧任务。
- **调小保留数量**　提示按将清理的明细份数计算，不能用楼层差估算。以 `getRetainedDiffIndices` 和实际裁剪的分支筛选为准，保留最新占位楼已有分支和撤回保护。确认期间聊天、数量或待删分支发生变化就撤销本次操作。不要仅按数量相等判定安全。见 `tests/event-bindings.mjs`。
- **回归**　索引中的用例覆盖撤回、裁剪、迁移和重排。查看器异步复核见 C-29，真实时序见[缺测区](testing.md#已知缺测区)。

## P-16 以“恢复上游完整功能”为由复活已删除模块

- **风险**　合并上游时可能重新引入已删除模块，或覆盖本分支的预设语义。
- **防护**　在 `test` 逐项核对[分支模型](development.md#分支模型)与 [AGENTS.md](../AGENTS.md) 的产品边界。禁止整文件照搬或删除防回归测试。
- **回归**　`tests/removed-features.mjs` 与 `tests/luker-host.mjs`。

## P-17 Shujuku V2 和真实数据格式风险

- **风险**　只读 `perSheetCheckpoints`、按表名排序事件或按行号和 DDL 顺序猜单元格，都可能写错位置或破坏 revision 链。
- **回归**
  - 最新 full 损坏，或 `compatTransitionCheckpoint` / `spv79TransitionCheckpoint` 截止位置仍覆盖该 full 时，停止回放，不得改用旧快照。截止位置按宿主消息下标计算，不计聊天头。
  - 分隔离区合并新旧时间线，结构事件按表头和 `row_id` 复用行。行和元数据操作只认已校验的 `sheet_` 表。行索引限本隔离区复用，切换 SQL、结构事件或替换表前先写回回放副本。旧列去向不明、事件序号重复或新日志排在目标表事件之前均拒写。
  - 表身份按规范化显示名和 `sourceData.tableAliases` 判定，排除作为键或自身 UID 的别名。结构事件沿用旧名，按身份隐藏。无模板依据禁止按字典序挑活动表。
  - 重排或缺列时只写宿主与 SQL 映射均可见的列。核对行标识和原值，整批赋值后重新入库校验。快照装载用 `INSERT OR ABORT`，防止唯一约束冲突时静默丢行或覆盖。
  - `realtime.js` 收集新增日志失败时清除本次登记。`updateRow` 抛错或未返回 `true` 时保留登记，等下一次回调重读并核对原值，不立即循环重试。此前已成功写入的行按 `partial` 报告。期间另有新任务登记并收到回调时继续处理新任务。
- **剩余风险**　实时回调见 C-24，V1 迁移见 P-10。离线回放缺少宿主模板时可能拒绝共享别名的表。合成样本无法证明兼容，复杂历史和新格式须在真实存档副本验证。

## P-18 用户正则没有 ReDoS 隔离

- **现象/风险**：用户输入灾难性回溯正则时，主线程可能长时间阻塞。
- **当前防护**：`compileRegexTarget` 检查空串和固定探测文本，可能漏掉依赖特定上下文的零宽匹配。规则计数、AI 匹配与 Diff 选区遍历用 `matchAll` 跳过零宽命中，避免手动递增一个 UTF-16 单元后在代理对起点反复命中。`applyCompiledReplacementsWithTrackedRanges` 跳过零宽替换并置 `valid: false`。这些检查无法限制回溯耗时。
- **内置整句规则**：以 `[^。！？\n]*` 开头的六条启用目标限定从文本开头、句末标点、换行或 `>` 后尝试，减少长无标点正文的重复扫描。`>` 保留 XML 正文起点。默认规则集升级见 C-27，用户正则保留。
- **回归**：`tests/rules-input.mjs` 覆盖零宽拒绝、Unicode 零宽命中后的有效匹配和替换防护。`tests/builtin-preset.mjs` 检查整句命中的位置、捕获和 XML 起点。通用 ReDoS 隔离无专项测试。
- **禁止**：声称已有 ReDoS 防护；为了“性能”随意把用户正则放到无界 `exec` 循环。
- **剩余风险**：这是待评估风险，不是已确认事故。是否引入 worker、输入上限或超时需单独决策。

## P-19 顶层事件绑定与原生对话框的遗留问题

- **风险**　多个模块在 `document` 上绑定事件，`.off(event, selector)` 可能解除其他扩展的绑定。规则、预设和 AI 设置仍有原生对话框，在移动端或无头环境下难以控制。
- **当前防护**　`bindHostLifecycleEvents` 用 `WeakSet` 防止重试启动时重复注册（P-15）。新弹窗使用 `ui/modal.js`，切换供应商清除已填连接、API 预设的同名覆盖、放弃改动后切换、删除以及自动预设绑定等操作共用 `ui/notifications.js` 的 `showRiskConfirmModal` 队列。确定、取消、Esc 或背景点击只回答当前问题。程序关闭或重建界面时通过 `onDispose` 取消所有等待中的确认，避免一次点击批准多项操作。
- **快捷键**　两宿主的聊天快捷键在 `document` 冒泡阶段处理。主窗口和弹窗只在打开期间捕获冲突键，保留原生输入、选区和插件局部按键。组合输入中的 Enter 和 Esc 不提交或退出。宿主原生对话框优先，导览优先于底层工作区，楼层数滑块自行处理 Esc。
- **移动端返回**　Luker 安卓和鸿蒙客户端先处理全屏及网页历史。交给网页后，宿主可能直接关闭聊天，不一定派发 Esc。`bindLukerBackHandler` 只在有原回调时接入。最后一层关闭或重置时恢复原回调，若已有其他扩展接管则仅停用本层并透传。不改网页历史。
- **回归**　`event-bindings` 验证重绑后单次处理、快捷键和草稿清理。`guided-tour`、`ui-flows` 验证 Escape、确认队列、焦点和快捷键隔离。真实传播顺序与命名空间冲突仍缺测。
- **禁止**　未核实选择器冲突范围就批量改绑，或新增裸 `confirm`/`prompt`。
- **剩余风险**：已知技术债，暂缓处理。

## P-20 自动预设绑定绕过未保存检查

- **风险**　切换角色或补全预设时，临时预览没有活动规则集名称，单查具名规则集的未保存标志会漏掉它。
- **防护**　自动绑定切换前，具名规则集有改动时询问是否保存，临时规则非空或仅有自定义提示词时询问是否放弃。取消或确认失败时保留现场。确认后重新核对角色、补全预设、当前规则集和绑定目标，即使新角色使用同一目标也不沿用旧确认。保存或放弃前复核草稿。
- **设置页**　区分当前使用的规则集与按优先级匹配到的目标。用户取消自动切换后不能显示目标已生效。更换绑定时复核原绑定和将解除的具体对象，数量相同也可能换了对象。更换全局默认时复核原默认和当前规则集。
- **回归**　`tests/presets.mjs`、`tests/preset-save-state.mjs`。真实宿主切换时序见[手工验收矩阵](testing.md#手工验收矩阵)。
- **禁止**　自动丢弃临时规则、把临时内容存成无名预设，或在确认前调用 `applyPresetByName`。

## P-21 深度清理超时与停止身份

- **风险**　固定 300 秒会绕过冻结预设的 `timeoutMs`（1–120 秒）。助手传输用空 ID 停止可能误停主生成。每次请求独立分配 `veridis-deep-clean-*`，取消见 C-25、C-28 和 P-23。
- **回归**　主聊天生成期间调用 `requestDeepCleanStop`，核对主聊天状态和下一请求是否发出。代理只走 fetch abort，直接断言助手全局对象读取次数为零，避免访问异常被捕获而漏报。
- **剩余风险**　真实助手按 ID 精确停止和宿主超时后能否立即中断上游均未实测。

## P-22 消息栏原生 button 带出浏览器默认外观

- **现象**：消息操作栏的“改动明细”显示为灰色圆角方块，时钟图标几乎不可见，和相邻的宿主图标按钮不一致。
- **根因**：为键盘可访问性把入口从 `<div class="mes_button fa-solid ...">` 改成原生 `<button>` 后，宿主 `.mes_button` 样式仍按 `div` 编写，只设置 cursor/透明度和间距，没有重置原生控件的 `appearance`、背景与边框；浏览器默认的 `buttonface` 背景、outset 边框和默认 padding 直接可见。
- **当前防护**：`styles/diff.css` 的 `.blai-diff-btn` 显式重置 `-webkit-appearance/appearance`、`background`、`border`、`padding`、`margin` 和 `color`，同时保留原生 button 的键盘语义；消息 DOM 仍由 `diff/view.js` 唯一投影。
- **回归**：`tests/diff-button-live.mjs` 的原生键盘控件测试与 `reset native button chrome` 样式断言。
- **禁止**：为消除外观把入口改回不可聚焦的 `div`/`role="button"` 点击模拟；依赖宿主主题替我们重置原生按钮外观。
- **剩余风险**：真实 Luker 主题（尤其自定义主题）下的实际渲染、焦点轮廓和移动端间距未实测；静态 CSS 断言不能替代宿主查看。

## P-23 SillyTavern 后台 AI 请求不得占用或干扰宿主生成状态

- **风险**　`generateRaw` 默认绑定宿主停止按钮。后台取消触发的 `GENERATION_STOPPED` 若按主聊天处理，会清除仍在进行的流式状态。
- **回归**
  - 测试连接复用生成路由，使用独立的 `veridis-ai-rewrite-probe-*`。确认前更换配置不得发送，发出后更换配置或超时要取消并忽略迟到结果。不要把模型列表状态当作生成测试结果。见 `tests/ai-model-list.mjs`。
  - 按 C-28 检查 `should_silence: true` 和单次取消，编排层不重复监听。底层兼容空 ID 调用时只需 `generateRaw`，不得调用 `stopGenerationById`。只对 `veridis-ai-rewrite-*` 和 `veridis-deep-clean-*` 的停止事件保留主流式状态，其他或无 ID 事件照常处理。
  - 普通消息 `getAiConfigIssue` 同步检查生成和取消能力，可在调度前返回。助手传输和深度清理预检可限时等待就绪，预检失败保留选择。禁止无界轮询或改用裸 quiet 代理。
  - SillyTavern 曾在开关开启时补建已清理的脚本，停用旧脚本还会触发同 ID 冲突。两宿主现在只挂载原生按钮，禁用时断开观察并移除自有按钮栏。不得恢复脚本同步或旧事件监听。挂载抛错时保留原设置，启动同步失败只警告。
  - 旧版维护须先确认，递归扫描全局脚本库。只接受两种历史说明，允许 `enabled` 和 `button.enabled` 各自为布尔值，其他字段必须完整匹配。按钮可见性、名称、正文或数据有变化时保留。空数组、`null`、缺字段和自定义字段均不能代替 `data: {}`。
  - 更新时重新过滤回调提供的脚本树，避免覆盖扫描后发生的编辑。回调运行后重读脚本库，按匹配数的净减少报告部分清理。更新明确失败或未调用回调时不报完成，重读失败时提示无法确认。重读只能验证当前脚本库，仍需刷新验证持久化。
- **剩余风险**　真实 SillyTavern 1.19.1 / 酒馆助手 4.13.0 的按钮状态、并发主生成与插件取消、延迟加载、模型供应商差异和脚本树持久化均未实测。

## P-24 滚动后点击规则组只剩背景色

- **现象**　在长列表中滚动数屏后点击规则组名称或开关，连顶栏和导航都消失。批量选择框和编辑弹窗的子规则开关也受影响。
- **根因**　可见标签随列表滚动，但绝对定位的透明复选框以外层窗口为定位基准。点击标签会聚焦复选框，浏览器为显示它而滚动外层窗口。`overflow: hidden` 仍允许这种滚动。
- **当前防护**　`styles/home.css` 给这三类标签设置 `position: relative`，让真实输入框随标签滚动。新增同类控件时检查输入框的 `offsetParent` 与标签位置。
- **回归**　`tests/rules-focus.mjs` 检查标签定位与键盘焦点样式。按[手工验收矩阵](testing.md#手工验收矩阵)在列表深处点选，核对开关状态、外层窗口和列表的 `scrollTop`。静态测试无法验证浏览器的自动滚动。
- **禁止捷径**　不要用 `display: none`、强制失焦或点击后重置整窗滚动来掩盖定位错误。

## P-25 净化结果保留多层时旧楼层变成半宽

- **现象**　显示尾部按钮，将“净化结果楼层数”调到 3。最新回复正常，前两条回复的工具栏、卡片和正文一起变窄。缩回 1 后，空按钮行仍可能占位。
- **根因**　Luker 的 `.mes` 横向排列，`.mes_block` 和 `.swipeRightBlock` 是同级节点。最新层的 Swipe 可见，插件用绝对定位放置尾部按钮。旧层的箭头和计数隐藏后，插件把宽度为 100% 的独立行挂到 Swipe 的父节点，与正文列争用同一行宽度。移出范围时仅删除按钮会留下整行。
- **当前防护**　`bottomEntryPlacement.js` 只把独立行放到消息直属的 `.mes_block` 末尾，避开 `.mes_text`。缺少该列时保留绝对定位按钮。重投时修正错位行，`view.js` 通过一次查询按先子后父的顺序清除过期按钮和空行，避免增加流式预览的页面扫描次数。
- **禁止捷径**　不要用 Swipe 的父节点推断正文列，也不要改宿主的 flex 样式或强制显示 Swipe。隐藏控件仍可能有尺寸，须同时核对可见性。
- **回归**　`tests/diff-button-live.mjs` 覆盖同级与嵌套 Swipe、楼层数 1 → 3 → 1、显隐切换和空行清理。合成 DOM 仅核对节点关系和偏移，实际宽度按[手工验收矩阵](testing.md#手工验收矩阵)核对。

## P-26 手机端改动明细只露出下半部

- **现象**　Luker 手机上，从任意楼层打开改动明细都看不到标题、关闭按钮和工具栏。弹窗底边落在屏幕中部，与净化结果楼层数无关。
- **根因**　宿主给 `html` 设置了变换，移动布局又将 `body` 固定定位，使它脱离普通文档流。此时 `html` 可以成为固定定位的包含块且高度塌陷。遮罩只设 `inset: 0`，卡片独自按视口高度计算，居中时就会越过屏幕上沿。
- **当前防护**　`styles/diff.css` 让遮罩使用宿主测量的 `--doc-height`，缺省时使用 `100dvh`。遮罩内边距兼顾安全区，卡片按剩余高度布局，长正文仍在内容区滚动。
- **禁止捷径**　不要通过移动宿主根元素、修改全局滚动位置或给卡片写固定的顶部偏移来补偿。
- **回归**　`tests/ui-markup.mjs` 检查遮罩高度、安全区及卡片尺寸。按[手工验收矩阵](testing.md#手工验收矩阵)在手机端核验真实视口和触控。

## P-27 手机端最新回复的时钟覆盖正文

- **现象**　保留三层净化结果时，最新层末尾靠右的字被时钟盖住，旧层正常。开启所有消息的 Swipe 后，旧层也可能触发。
- **根因**　Swipe 可见时，时钟绝对定位在箭头与计数左侧。宿主给原生控件预留的右边距容不下新增的时钟。隐藏 Swipe 的楼层已有独立按钮行（P-25）。
- **当前防护**　两宿主在宽度不超过 1000px 时切换移动布局。`styles/diff.css` 只在时钟直接挂于 `.mes` 时，通过 `.mes_block::after` 在正文下方预留计数、间距和图标高度。切换到独立行、隐藏按钮或移出追踪范围，留白随之消失。
- **禁止捷径**　不要只判断 `.last_mes`，也不要给所有楼层增加右边距或底部空行。
- **回归**　`tests/diff-button-live.mjs` 检查移动端选择器、预留高度及 Swipe 显隐。实际字体、主题和触控按[手工验收矩阵](testing.md#手工验收矩阵)核验。

## P-28 隐藏的聊天范围影响仅程序模式

- **现象**　选「程序 + AI → 整条消息」再切回「仅程序」，AI 规则的本地替换可能修改正文标签外的文字。
- **根因**　扫描和程序回退共用 AI 规则匹配器。隐藏按钮后仍把上一次选择直接传给了匹配器。
- **当前防护**　冻结输入和扫描匹配共用 `resolveDeepCleanMessageScope`。仅「程序 + AI」允许显式扩大范围。编辑中的选择可以保留，普通程序规则的处理范围保持不变。
- **禁止捷径**　不要只在切换按钮时重置选项，也不要根据零命中推断缺标签或自动扩大 AI 读取范围。
- **回归**　`tests/deep-clean-selection.mjs` 比较标签内外的实际替换结果和重新扫描时的读取次数。`tests/deep-clean-view.mjs` 核对提示、问号和返回入口。

## P-29 合并显示的思考标签只改了一条

- **现象**　两个思考标签在列表中显示为一项。编辑后仍显示固定示例，移动分组或整组关闭时另一种写法可能继续生效。
- **根因**　界面保存代表行的 ID，编辑和分组操作没有使用与显示一致的成员集合。
- **当前防护**　`getScopeTagRows` 从实际配置生成行，保留各成员名称和状态。编辑先校验两个名称，再统一提交分组和备注。启停、删除及检查按行处理，匹配仍使用真实标签。手动恢复只补缺失项并默认关闭。
- **禁止捷径**　不要用固定示例代替已保存的标签名，也不要在打开页面时把部分启用改成全部启用。
- **回归**　`tests/scope-tags.mjs` 覆盖改名、移动、整组开关、部分启用、删除和恢复。`tests/scope-inspection.mjs` 验证嵌套标签和两种写法按一项统计。

## P-30 正文范围迁出 API 预设后仍可能被覆盖

- **风险**　只移动输入框，切换 API 预设时仍会覆盖正文范围。用真值判断旧设置还会把用户明确选定的「整条消息」改回默认标签。
- **当前防护**　迁移先取当前 `aiRewrite.xmlScopeTag`，空字符串有效。字段缺失时依次取当前 API 预设的旧标签、默认 `content`。有差异时在 `legacyXmlScopes` 只保留预设名和标签，供用户核对。重复迁移不覆盖当前值。
- **禁止捷径**　API 预设快照和差异比较都排除正文范围。规则集导入导出的过滤不能仅依赖新快照字段，还要清除旧标签和历史映射。深度清理选择「仅正文标签内」且全局标签为空时仍使用 `content`。
- **回归**　`tests/ai-settings.mjs` 覆盖旧值、切换、重复迁移和回退风险。`tests/ai-markup.mjs` 和 `tests/deep-clean-view.mjs` 核对入口和本次运行范围。

## 维护这份手册

根因、防护或回归变化时更新对应条目。编号或索引中的测试有变动时同步[陷阱索引](#陷阱索引)。未解决的风险明确标注，开放问题和阶段记录按[文档地图](README.md#文档地图)与[更新触发](README.md#更新触发)处理。
