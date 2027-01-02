# 改动落点速查

「想改什么 → 改哪里」速查表。样式文件职责见 [style-map.md](style-map.md)，模块职责见 [modules.md](modules.md)，机制约束见 [mechanics.md](mechanics.md)。
界面 / 交互 / 样式 / 主题类落点见 [change-map-ui.md](change-map-ui.md)。

## 改动的典型落点

| 想改什么 | 改哪里 |
| --- | --- |
| 加一个页面 | 模板 `section.page-panel` → `.rail` 与 `.bottom-nav` 各加按钮 → `ui/shell.js` 元数据 → 新建 `src/<page>/` |
| 加一条设置项 | `settings/defaults.js` + `migration.js` 的 `ensureSettingsShape` + 对应页 view/events |
| 改匹配或替换行为 | `rules/regex.js`（编译）与 `rules/engine.js`（替换）；替换文本的 `{{random::}}` 宏在 `rules/engine/randomMacro.js` 展开、`patterns.js` 的 `resolveProcessorReplacement` 三模式统一套用并透传 `streamingChoices`，匹配测试三态渲染与确定性随机在 `rules/events/testPreviewText.js`（纯函数，可单测）计算、`rules/events/testPreview.js` 应用视图 |
| 改匹配测试输入框高度 / resize handle | 模板 `#blai-regex-test-resize-handle` 在 `purifier-forms.html`，样式 `pages/home/home-regex-highlight.css`，拖拽 / 键盘绑定 `rules/events/testPreview.js` 的 `bindTestResizeHandle()`；命中 / 替换后两视图共用这一块。所有带拖动手柄的多行文本框由 `components/02-controls.css` 的 `.blai-textarea { min-height: var(--blai-size-88) }` 统一保底，弹窗内再由 `components/03-toasts.css` 把通用单行档拉回多行档，拖到最小仍看得见手柄 |
| 改正则报错文案 | `rules/regex.js` 的 `translateRegexError` |
| 改 AI 改写调度 | `aiRewrite/runtime.js`；写回范围在 `matching.js`；终稿合并与 `chat/cleanse.js` 一起看 |
| 改附加参数文本框拖拽 | 三个框关原生 resize，用 `.blai-ai-additional-field-wrap` + `.blai-ai-additional-resize-handle` 自绘手柄（模板 `purifier-modals-additional.html`、样式 `pages/ai/01-ai.css`、逻辑 `aiRewrite/settingsEvents/additionalFieldsResize.js`）；手柄盖在滚动条上，空框多行 placeholder 出滚动条也不挤掉，交互同匹配测试框。手柄图形是 `::after` 的内联 SVG 三道斜线（原生同款观感，不走图标 token），附加参数与匹配测试框两处同为一份；别换回 chevrons 双箭头。弹窗底栏按钮 padding 全站统一读 `--blai-modal-btn-pad`（桌面/手机同为 8px 12px），已删 `--blai-dialog-btn-pad`，收窄弹窗不再单给 6/10；实现在 `components/03-toasts.css`、`pages/tools/01-tools.css`、`tokens/03-scale.css` |
| 改撤回算法 | 只改 `diff/revertMerge.js` |
| 改撤回所选交互 / 性能 | `diff/pickRevert.js`（编号 + 采集索引）+ `diff/events/interactions.js`（计数缓存、apply 提交）+ `bindings.js`（勾选事件） |
| 改净化对比撤回条 / 顶栏布局 | `templates/purifier-diff.html` 的 `#blai-diff-pick-bar` 是弹窗卡片内、正文之后的底部固定条；`styles/pages/diff/02-diff-search.css` 只在 `.blai-diff-pick-bar-open` 显示它。第三行只服务搜索，撤回与搜索、筛选三者共存；改动别把撤回条塞回吸顶行，否则会重新挤掉来源图例与定位箭头 |
| 改净化对比搜索 / 两套导航 | `src/diff/search.js`（命中 mark + `clearDiffSearchUi`）+ `diff/events/interactions.js`（`syncDiffToolbarMode` 管搜索态显隐、`runDiffSearch` / `navigateSearchHits` 管命中计数）。两套定位高亮必须分开：改写项用 `.blai-diff-nav-current`、搜索命中用 `.blai-diff-search-current`，别复用同一个 class，否则两套箭头互相清高亮。搜索态隐藏第二行总计数与上下箭头（`[data-blai-diff-mode="search"]` 的 CSS），只留第三行命中口径；退出恢复。搜索行不回滚勾选、不整段 `innerHTML` 重建，隐藏块里的勾选项由 `pickRevert.js` 只收可见项，不会被误撤回 |
| 改净化对比筛选语义 | `diff/events/interactions.js` 的 `syncDiffFilterControls` 用 `diffSelectedSources.length` 决定漏斗持续高亮、`diffFilterPanelOpen` 决定浮层显隐，两者解耦：漏斗点击只切浮层（`setDiffFilterPanelOpen`），不改变筛选生效；`clearDiffSourceFilters` 才清空选中并熄灭。状态在 `diff/state.js`，别把「点漏斗」等同于「取消筛选」 |
| 改改写显示粒度（整词 / 字符级） | 见下方「改写显示粒度（整词）」 |
| 改来源筛选 / 逐条定位 | `diff/state.js`（开关 / 多选 / 导航索引，会话内不持久化）+ `diff/events/interactions.js`（`syncDiffFilterControls` 隐藏未选块、`navigateDiffItems` 跳转）+ `bindings.js`；块标记 `data-diff-section` 在 `compare.js`、DOM 在 `purifier-diff.html`。机制见 [mechanics.md](mechanics.md) |
| 改净化对比渲染缓存 | `diff/renderCache.js`：按消息对象弱引用缓存 worker 的 HTML 片段，变体键是分支 + 显示档位 + 来源筛选，输入签名覆盖全部 pair；`diff/events/core.js` 唯一查缓存 / 写缓存入口，命中不进 worker、不显示「正在比较文本…」；`diff/messageMeta.js` 在清理阶段文本、清除分支记录或删除 swipe 时同步释放。缓存只存派生 HTML，不写聊天数据 |
| 改世界书读取 / 写回同步 | 读取 `deepClean/contentItems.js` 的 `readWorldBookItems` → `context.loadWorldInfo`（酒馆 `worldInfoCache`）；写回 `deepClean/apply/worldBook.js` 的 `applyWorldBookUnit` → `index.js` 注入的 `setWorldInfoCacheAndSyncEditor`（就地同步旧对象与已展开文本框 + `showWorldEditor(name)` 重绘兜底）；内嵌副本同步在 `apply/character.js` 的 `syncEmbeddedWorldBookEntries`。别把世界书扫描当成插件派生缓存，也别只 `worldInfoCache.set` 而不管编辑器画面 |
| 改版本检查时机 | `index.js` 在 `initializeUpdateStatus()` 完成后调用 `update/status.js` 的 `autoCheckForUpdates()`，启动即检查一次；`events.js` 的工具页入口仅兜底，`autoCheckDone` 按会话去重，失败静默且不写设置 |
| 改改写项计数 / 来源图例 / 说明文字 | 计数 `diff/diffStats.js` 的 `collectDiffStats`（`interactions.js` 只回显）、投影 `diff/compare.js` 的 `projectDifferenceText`、非正文剔除 `text/nonBody.js` 的 `stripNonBody`、文案 / 图例 `diff/diffCopy.js` 的 `renderSourceLegend`（到 `#blai-diff-sources`，深度清理复用）；来源色 `--blai-diff-source-*`。口径见 [mechanics.md](mechanics.md) |
| 改零命中空态文案 | `diff/emptyHint.js`（按 AI 开关与 AI 模式规则数给原因），由 `diff/events/core.js` 渲染；不要把长段说明塞回事件核心文件 |
| 改「更多操作」菜单偏好 | `diff/preferences.js` 的 `SPECS` 加一项（取值 + read/write）→ 模板按钮加 `data-blai-pref="<键>"`；键名必须与 SPECS 一致，否则点击无效 |
| 改显示范围档位 / 文案 | 真源 `diff/typography.js` 的 `DIFF_VIEW_MODES` / `LABELS` / `ICONS` / `nextDiffViewLabel`，三档逐句→片段→全文；双端共用。净化对比：`purifier-diff.html` 菜单首项 `#blai-diff-mode-toggle` + `diff/events/core.js` + `bindings.js`；切句原语 `diff/sentenceBlocks.js`（句边界 + 引号保护），`diff/compare.js` 按 mode 取用。深度清理：`deepClean/previewTypography.js` + `diff/preferences.js` 的 `deepCleanPreviewViewMode` + `migration.js` 守卫 + `view/preview.js` 菜单首项，同为三档；逐句渲染 `deepClean/view/previewSentence.js`（展平 blocks 坐标→复用切句原语→equal 切片、diff 块按起点整块取回）。title 写下一档「切换为…」 |
| 改移动规则弹窗步骤 | `rules/view/subrule-transfer.js`（步骤切换）+ `templates/purifier-modals.html` 的 `#blai-subrule-transfer-*` + `styles/pages/home/home-overview.css`（`.blai-transfer-step`） |
| 改分组排序弹窗 | 模板 `purifier-modals.html` 的 `#blai-group-sort-modal`；行渲染 / 开合 `rules/view/groupSortModal.js`，草稿 / 保存 `rules/events/sort.js`（`groupSortDraft` / `groupSortBaseline` 在 `rules/state.js`）；样式 `pages/home/home-group-sort-modal.css` 登记 ORDER.json。页内排序勿挂回卡片。拖动走「占位空槽」方案：拖动逻辑在 `events/sort.js` 的 `startSortDrag` / `updateSortDropTarget` / `clearSortDrag`——源行 `display:none`、插入等高 `.blai-group-sort-placeholder` 随指针搬到落点，幽灵卡 `.blai-group-sort-ghost` 跟随指针且不旋转（旋转会让分组看着歪）；指针捕获挂在 `#blai-group-sort-list` 容器（不挂会被隐藏的把手）；落点下标 = 空槽在「去掉源行后的行列表」里的位置，保存时 splice 草稿。已删除序号 `.blai-group-sort-index`（view 与样式均无）。无插入线、无逐行让位动画 |
| 换图标 / 加图标 | 改 `build-icons.mjs` 的 `ICON_MAP` / `EXTRA_ICONS` → `npm install && node build-icons.mjs`；产物 `tokens/04-icons-*.css` + `components/00-icons.css`（已登记 ORDER.json）。用 `blai-ico blai-ico-<名>`，动态拼类带基础类；生成文件勿手改。抽屉展开态在 `components/01-entry.css` 按宿主 `.up`/`.down` 换 mask |
| 改深度清理 AI 超时 / 停止 | `deepClean/aiProcessing.js` 的 `callDeepCleanGenerateRaw` 读冻结 `aiSettings.timeoutMs`（与「AI」页设置一致，默认 120 秒），超时或停止时调用 `aiRewrite/generation.js` 的 `stopTavernHelperGeneration` 中止底层生成；不另设硬编码超时 |

## 改写显示粒度（整词）

规则命中按「查找整段删除线 + 替换整段强调色」显示，一处一框；AI 自由改写与手改仍走字符级 diff。

- **运算**：`diff/hitOperations.js` 的 `buildOperationsFromHits` 以命中原文区间为锚，输出 `del(整段查找) + ins(实际写入的替换文本)`，间隙用 `diff/textDiff.js` 的字符级 diff 补齐。替换文本由原文→新文坐标映射取得，不用 `hit.replacement` 去正文搜索（避免命中同名词或随机替换候选不一致）；单条锚点自洽校验失败只退回该处，不拖垮整段。回归测试见 `tests/whole-word-rewrite.test.mjs`（`npm test`，已挂 pre-commit）。
- **接入**：`diff/compare.js` 的 `renderDiffDocument` 只对 program 段使用命中构造，命中痕迹由 `diff/events/core.js` 随 pair 传入 worker。`diff/hitOperations.js` 与 `diff/textDiff.js` 是两处唯一出处，不要重复实现。
- **命中坐标**：`rules/engine/replace.js` 的 `applyCompiledReplacementsWithTrackedRanges` 逐字符维护「当前 text → source」映射，链式替换不混算位移。净化提交时两条入口都要记录痕迹：不开 AI 走 `chat/cleanse.js`（`onRuleHit` 收集），开 AI 走 `aiRewrite/apply.js` 的 `applyRewritePlan`（`commitRewriteText` 在刷新弹窗前 `recordRuleHitTrace`，坐标锚在 aiText / originalText）。漏记任一入口，该路径就退回字符级 diff（如「身躯→身体」只划「躯」写「体」）。
- **一处一框与撤回**：`diff/pickRevert.js` 的配对循环给组内后续节点打 `blai-diff-change-paired`（`00-diff.css` 隐藏其复选框），计数按 revert-item id 去重。撤回算法 `diff/revertMerge.js` 不动：`ins.newStart/newEnd` 落在替换词上，撤回时把替换词换回 `deletedText`（查找词）即完成反向替换，无需考虑公共字。
- **深度清理复用**：入口 `deepClean/review.js` 的 `getProgramRewriteOperations`，重放基准与 `resolveFinalProposedText` 一致（`program` 模式先做 AI 规则程序回退，`program-ai` 模式以 AI 写回文本为源）；`deepClean/reviewHits.js` 把前置阶段命中与程序命中统一映射回内容项原文坐标，仅完整落在前置 `equal` 段内的命中整词显示，其余局部退回字符级。
