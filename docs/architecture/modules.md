# 模块索引

各目录模块的职责与关键导出。鸟瞰、边界与不变量见根目录 [ARCHITECTURE.md](../../ARCHITECTURE.md)，改动落点见 [change-map.md](change-map.md)。

## 入口与宿主

| 模块 | 关键导出 / 职责 |
| --- | --- |
| `host/context.js` | `getSillyTavernContextSnapshot`、`getWorldInfoNames`、`getCurrentCharacterContext`、`getCurrentChatIdentity`、`getCurrentChatCompletionPresetName`、`getDeepCleanHostOwnershipSnapshot` |
| `index.js` | `initAppContext` 注入宿主能力；其中 `setWorldInfoCacheAndSyncEditor` 在深度清理写回世界书后同步酒馆编辑器画面与内存缓存 |
| `host/generationLifecycle.js` | 一次生成绑定确定的聊天 / 消息对象 / 楼层 / Swipe；结构变化即终止旧任务，不迁移写回位置 |
| `host/lifecycleEvents.js` | `initRealtimeInterceptor`：订阅酒馆事件，驱动增量净化 |
| `host/streaming.js`、`streamingState.js` | 流式 token 的视觉投影（只改显示，不改数据） |
| `host/extensionIdentity.js`、`extensionManifest.js` | 路径反解、读自身 manifest |

## UI 外壳

| 模块 | 说明 |
| --- | --- |
| `ui/shell.js` | `setupUI`：清旧容器 → 注入 `#blai-wand-btn` / `#blai-extension-settings-entry` → 载入模板 → 建路由。导出 `showResponsivePage`、`updateLegacyPurifierWarning`、`annotateTauriMobileSurfaces` |
| `ui/notifications.js` | `showToast` / `showConfirmModal` / `showAlertModal` / `showPromptModal` / `showRiskConfirmModal` / `showRiskInfoModal` / `showUnsavedChangesModal`（三选一：继续编辑 / 放弃 / 保存，返回 `cancel`/`discard`/`save`） |
| `ui/popover.js` | `openMenuPopover` 等：菜单挂 body，纯手动按视口定位（不用 Popper.js）；关闭时复位锚点标记与活动 id |
| `ui/infoPopover.js` | `bindInfoPopoverEvents`：所有 `data-blai-info-trigger` 说明按钮共用的点击展开/收起，复用 `ui/popover.js` 的 portal 定位 |
| `ui/theme.js` | `bindThemeEvents`：主题清单 `THEME_MODES`（ auto/light/warm/dark/dim）、顶栏图标点开下拉选择、给容器写 `data-theme`；新增主题时同步 `migration.js` 的合法值 |
| `ui/scrollContainer.js`、`modalFocus.js`、`modalScrim.js`、`toggle.js` | 容器内滚动（`scrollIntoContainer`）、弹窗焦点收敛、多层遮罩抑制、开关状态同步 |
| `ui/tour.js`、`ui/personaProtection.js`、`ui/html.js` | 导览定位、人设保护开关同步、`safeHtml` |
| `ui/homeTopbarActions.js`、`ui/menuBoundary.js` | 首页顶栏与「更多」菜单的单一动作清单按端位挂载，双端不出现隐藏副本；排序菜单首尾不可用项收敛 |

## 文本内核

| 模块 | 关键导出 |
| --- | --- |
| `rules/engine.js` | `compileProcessors`（永不含 AI 规则）、内部 `compileReplacementProcessors(rules, options, includeAi)`、`buildProcessors`、`applyCompiledReplacementsWithTrackedRanges` 变体、`applyScopedReplacements` 系列、`countProcessorMatches`、`applyStreamingProgram`、`pickReplacement`、`buildTargetLiteralPattern`、`buildSimpleTargetPattern` |
| `rules/engine/randomMacro.js` | 替换栏 `{{random::a::b::c}}` 宏的纯函数：`expandRandomMacros(text, options)` 按 `::` 切候选、多宏各自独立随机；有 `streamingChoices` 时以「替换串+宏序号」为 key 记住本次选择，跨帧与最终结果不重掷（候选/宏两类记忆以各自字段区分，混存同一 choices 不串）；无候选 / 单项 / 未闭合安全降级。`hasRandomMacro` 供快速判断 |
| `rules/regex.js` | `compileRegexTarget`、`validateRegexTargetInput`、`translateRegexError`（英文错误 → 中文）、`buildSimpleWildcardPattern` |
| `rules/regexHighlight.js` | `tokenizeRegexSource`、`renderRegexHighlightHtml` 行内高亮、`findBracketPairAt(source, caret)` 取光标侧括号与配对符号的两个下标；底纹只加在这两个符号字符上，不覆盖中间文本。配对高亮只由真实 `click/keyup/select` 触发（见下方「配对高亮触发时机」） |
| `rules/view.js` 与 `view/` | 规则卡片与顶栏、编辑弹窗（`syncRuleEditFilterUi`）、规则搜索（`buildRuleSearchView(keyword)`：分组名命中出分组卡，条目命中 ≤5 平铺、>5 按组聚合渐进披露，含历史四件套；`localStorage blai-rule-search-history` 保留 10 条）。`view/` 下按职责拆为 `search.js`、`searchSnippetFit.js`（命中片段左锚定裁剪与高亮：先恢复完整原文，`allocateRulePreviewLayout` 按阅读顺序左优先分配行宽、放不下则整段尾部省略，仅独中替换项时反向保命中，剩余不足 48px 不留碎片，裁剪收益不足则不裁）、`modal.js`、`panels.js`、`mode-sheet.js`、`groupSortModal.js`、`subrule-transfer.js`（子规则跨分组、跨预设移动） |
| `text/sentences.js`、`text/variableUpdates.js` | 句子切分；`collectVariableUpdateRanges` / `omitVariableUpdates` 剥离完整变量块 |

## AI 改写

| 模块 | 关键导出 / 职责 |
| --- | --- |
| `runtime.js` 与 `runtime/` | 自动/手动改写调度、目标校验、过期拒绝、终稿合并；总开关关闭返回空任务。`runtime/` 下拆为 `apply.js`、`lifecycle.js`、`task.js`、`ui.js` |
| `task.js` / `state.js` | 任务快照与新鲜度、运行时状态 |
| `matching.js` | `collectAiScopeSegments`、`getAiScopeRequestText`、`compileAiMatchers`、`collectAiMatches`、`buildRewriteItems`、`resolveRewriteTrackedRanges`、`applyAiProgramFallbackMatches` |
| `planning.js` / `generation.js` / `response.js` | 提示词渲染与分组、`generateRaw` 封装与错误分类、返回结构校验；`response.js` 接受裸 JSON、任意语言 Markdown 代码块与混合文字中的对象，只放宽外层包装，语义校验不变 |
| `promptGuide.js` | 全局提示词格式说明弹窗（只读）与「宏」快速填入；在 `mousedown` 阶段捕获 textarea 选区，插入时恢复焦点与选区后 `setRangeText` |
| `requestOptions.js`、`additionalParameters.js` | `parseAiRequestOptions` 统一解析与校验 YAML / JSON（先 `JSON.parse`，失败回退宿主 `appContext.parseYaml`）；`hasAdditionalParameters` / `buildAdditionalApiParams` 把结果映射成请求参数 |
| `apply.js` | `applyAcceptedRewrites`、`applyProgramFallbackRewrites` |
| `commentProtection.js` | XML 注释与 html 代码块范围不参与匹配 |
| `debug.js` / `debugStore.js` / `debugView.js` / `debugViewFormat.js` / `communicationMonitor.js` | `debug.js` 对外入口（记录事件、导出文本）；`debugStore.js` 管常量、脱敏、localStorage 读写与事件合并（普通与关键共用 100 条上限）；`debugView.js` 与 `debugViewFormat.js` 管中文标签表与时间线排版；`communicationMonitor.js` 通信记录（最近 10 次）。日志页四个视图标签的数据源 |
| `composerButton.js` / `settingsEvents.js` / `settingsEvents/providers.js` | 输入框快捷按钮注入（canonical 脚本固定置顶到脚本树首位，不绑定具体按钮）、AI 页主开关 / 自动触发次级条 / API 预设模式分段联动 |

**执行顺序与失败边界**：开启 AI 改写时，普通聊天、透视重新净化与深度清理「程序 + AI 改写」一律先按序发起所有 AI 改写，AI 全部完成后再按序执行程序改写。`applyAiProgramFallback` 在总开关开启时直接拒绝回退；未发送、请求失败或写回失败只给非交互提示并带原因，绝不改跑程序改写。深度清理的 AI 请求基于原文构建，成功结果先落 AI 候选，最后才把程序规则作用到该候选；AI 失败项保持原文并计入失败摘要。关闭总开关时三条链路都只跑程序改写。

**附加参数**：对齐酒馆原生 API 设置三项（主体参数 / 排除主体参数 / 包含请求标头），做成 API 连接区按钮 + 弹窗，按钮小圆点提示「未填写 / 已填写」。三个字段 `customIncludeBody` / `customExcludeBody` / `customIncludeHeaders` 是全局 AI 设置（不进 API 预设快照），存 YAML / JSON 文本。**关键在透传形态**：TavernHelper（JS-Slash-Runner）把 `custom_api` 三个字段各自 `YAML.stringify` 后交后端，故 `generation.js` 必须把用户文本解析成对象/数组再放入 `custom_api`，不能原样传字符串。解析由 `requestOptions.js` 的 `parseAiRequestOptions` 统一负责：先 `JSON.parse`，失败时回退 `index.js` 注入的宿主 `parseYaml`（`hostLibraries.yaml`），并校验对象形态、循环引用与不支持属性名；`additionalParameters.js` 只把结果映射成 `custom_include_body` / `custom_exclude_body` / `custom_include_headers`。合并策略：用户 `custom_include_body` 为基础，插件必需的 `response_format:{type:'json_object'}` 与 UI 派生的 `repetition_penalty` 后置覆盖；`custom_exclude_body` / `custom_include_headers` 仅非空时加入。

## 净化、差异与深度清理

| 模块 | 关键导出 / 职责 |
| --- | --- |
| `chat/cleanse.js` | `cleanseMessageDataAtIndex`、`performIncrementalCleanse`、`performGlobalChatMaintenance`、`syncMessageDiffMetadata` |
| `chat/messageBranch.js` | `getMessageDiffBranchKey`（有 swipes 时 `swipe:<id>`，否则 `main`）、`commitCurrentMessageText`、`setCurrentSwipeText` |
| `chat/persistence.js` / `chat/display.js` | 串行保存队列、写回后刷新 DOM |
| `diff/messageMeta.js` | `{originalMes, aiMes, programMes, reverted}` 存在 `msg.__blai_diff_branch_meta[branchKey]`；`migrateChatDiffMetadata` 处理旧字段 |
| `diff/revertMerge.js` | `computeRevertedText(currentText, programText, originalText)`：撤回唯一入口 |
| `diff/pickRevert.js` | 撤回所选的 DOM 采集与计算：`assignDiffRevertItemIds` 编号相邻 del/ins，并给组内后续节点打 `blai-diff-change-paired`（一处改写只显示一个复选框），`collectPickedDiffItems` 用 `Map<itemId, 节点[]>` 索引回查勾选项（避免 O(n×m)），`computePickedRevert` 换算阶段文本 |
| `diff/textDiff.js` | 字符级精确差异 `getTextDiffOperations` 的唯一出处（`compare.js` re-export 保持外部接口）；供差异文档与命中分段对齐共用 |
| `diff/hitOperations.js` | 规则改写显示纯函数 `buildOperationsFromHits(originalText, proposedText, hits, section)`：以有效命中原文区间为锚，输出 `del(整段查找) + ins(该处实际写入的替换文本)`，命中间隙用字符级 diff 补齐；替换文本由字符级 diff 的原文→新文坐标映射取得（不用 `hit.replacement` 去正文搜，避免命中别处同名词或随机替换候选不一致），单条命中失效只退回该处而不拖垮整段。重建两侧文本与真实 pair 不一致时返回 `null`，调用方回退字符级 diff（AI / 手改段无命中，本来就走字符级）；已撤回命中留下的陈旧纯删除锚点若原文仍完整存在则跳过，避免显示「删除原文 + 右侧新增同文」的幻影反向替换 |
| `diff/sentenceBlocks.js` | 净化对比逐句档的块切分：对话引号失衡时不吞并后续整段，结构化标签独立成块 |
| `diff/search.js` | 正文搜索：在改写块内增量 `mark` 命中，返回命中 mark 数组供逐条定位；`clearDiffSearchUi` 只移除 mark、不重建正文。搜索态的显隐与计数在 `diff/events/interactions.js`，两者不要混写 |
| `diff/typography.js` | 正文字号 / 行距 / 段距三项偏好的回显与落地：从 settings 归一化后把 `--blai-diff-body-line-height` / `--blai-diff-body-paragraph-gap` 写到弹窗、`data-diff-font-size` 交给 CSS 映射到语义刻度 |
| `diff/preferences.js` | 透视「更多操作」菜单偏好的单一入口：`SPECS`（取值序列 + read/write）+ `cycleDiffPreference(key)` 统一切换并写 settings + `syncRelatedRuleRuntime` 打开弹窗时从 settings 恢复规则定位开关。模板按钮用 `data-blai-pref`（值必须等于 SPECS 键） |
| `diff/events.js` | 透视入口与撤回按钮、`recleanseDiffMessageAtIndex`：AI 改写关闭时以保留的 `meta.originalMes` 只跑程序改写；开启时 `requestManualAiRewriteForMessage(index, {recleanse:true, onSettled})` 在撤回保护仍未解除时按原文发起 AI 任务，AI 原子写回时清除保护并写入「原文 → AI → 程序」阶段链。发起失败只出非交互提示，不降级为程序改写 |
| `diff/compare.js` + `background.js` + `worker.js` | 差异计算；`compareTextPairsInBackground` / `renderDiffDocumentInBackground` 可取消后台任务。片段块与全文块都写 `data-diff-section`（ai/program）供来源筛选按块隐藏；`renderFullTextDiffBlocks` 第 4 参 `section` 可选，深度清理不传则不产生该属性 |
| `diff/tracking.js` / `retention.js` | 谁被记录、按设置裁剪历史 |
| `rules/ruleIdentity.js` | 规则稳定身份：`computeRuleFingerprint(rule, sub)` 用「分组名+模式+查找词+替换词」算指纹（备注不纳入），`findRuleByFingerprint(rules, fp)` 精确回查。不往用户数据写 id，删改规则后指纹自然失配 |
| `diff/ruleHitTrace.js` | 命中痕迹：净化时用 `collectRuleHits` 采集（坐标还原到原文），存 `msg.__blai_diff_rule_trace[branchKey]`（独立于 diff 阶段元数据，单分支上限 300 条以免长回复被截断后退回字符级显示）；`findHitsForChange` 文本为主、原文坐标为兼容兜底：先按删除/插入文本匹配，文本包含失败（公共字改写只留最小差异）时由 `belongsToChange` 以命中范围与差异片段的原文坐标重叠兜底，重叠用半开区间（`start < oldEnd && end > oldStart`）避免端点相接串入相邻规则；坐标锚定净化输入快照，手改属独立 manual 段不参与这套坐标。`renderHitCandidate` 渲染可点击候选；`pruneRuleHitTraceForRevertedText()` 在撤回所选提交后把命中原文坐标映射到撤回后 Program 文本、剔除已还原命中，避免撤回失效与幻影替换。窗口外消息清理时同步清除 |
| `diff/view.js` | 尾部透视按钮投影；`syncBottomDiffButtonOffset` 按 `.swipes-counter` 实测矩形反推 `right/bottom`，与分支计数同行并留 8px，兼容 99/99 |
| `settings/defaults.js` | `diffLineHeight`（1.5 / 1.8）与 `diffParagraphGap`（4 / 8 / 12）唯一默认与归一化来源，菜单切换后写回并持久化 |
| `dom/protection.js` | `isProtectedNode`、`isAllowedChatInputElement`：哪些节点可净化 |
| `dom/message.js` / `observer.js` / `streaming.js` | DOM 取节点与原子换文、观察器、流式投影 |
| `deepClean/` | `inventory`、`contentItems`（`readWorldBookItems` 走 `context.loadWorldInfo`）、`scan`、`programProcessing` / `aiProcessing`（AI 超时跟随 `aiSettings.timeoutMs`，停止时中止底层生成）、`review`、`apply/`（chat / worldBook / character / persona / io 分批写回；`worldBook.js` 调 `index.js` 注入的 `setWorldInfoCacheAndSyncEditor` 同步酒馆编辑器画面与缓存）、`lifecycle`（`startDeepCleanRun` / `runDeepCleanScan` / `runDeepCleanApply`、冻结 `frozenRunInput`）、`view`（`selection.js` 统一输出顶栏常驻说明入口）、`events`、`diagnostics` |

## 其余

- `presets/`：`bindings.js`（`getPresetBindingResolution` 三层解析、`getPresetBindingHistory` 含失效项、`cleanupInvalidPresetBindings`）、`application.js`（`applyPresetByName`、`applyCharacterPresetBinding`）、`view.js`（`updateToolbarUI`、`refreshCharacterBindingUI`、`renderBindingHistory`）。
- `scope/`：`model.js` 标签/分组规范化与内置标签（CoT 跳过、MVU 占位符范围），`view.js` `renderScopeTagsModal`。
- `feedback/`：`view.js` / `events.js` 管运行日志、模型返回、清理诊断与提交反馈四项标签；`swipeGesture.js` / `swipeBindings.js` 管手机端左右滑动的纯判定与 passive DOM 绑定（方向锁后跟手平移，松手按位移 / 速度切页或回弹）；`client.js` / `payload.js` / `config.js` / `diagnosticsFormat.js` 管匿名反馈表单、附件、预览与诊断文案；本地展示、复制、导出与清除沿用原模块路径。
- `update/status.js`：横向紧凑版本区（移除「更新来源」行），raw manifest + commit sha 检测；`APP_READY` 启动或刷新网页自动检测一次（`autoCheckForUpdates`，每会话一次、失败静默）、工具页手动兜底检查、更新对话框；安装来源更新仍走 `updateAndReload()` 的 git 分支切换。
- `zh/`：简繁词典包安装与变体匹配，`conversion.js` 变体函数被 `engine.js` 直接消费。
