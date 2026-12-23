# 改动落点速查

「想改什么 → 改哪里」速查表与样式文件职责速查。模块职责见 [modules.md](modules.md)，机制约束见 [mechanics.md](mechanics.md)。

## 改动的典型落点

| 想改什么 | 改哪里 |
| --- | --- |
| 加一个页面 | 模板 `section.page-panel` → `.rail` 与 `.bottom-nav` 各加按钮 → `ui/shell.js` 元数据 → 新建 `src/<page>/` |
| 加一条设置项 | `settings/defaults.js` + `migration.js` 的 `ensureSettingsShape` + 对应页 view/events |
| 改匹配或替换行为 | `rules/regex.js`（编译）与 `rules/engine.js`（替换）；替换文本的 `{{random::}}` 宏在 `rules/engine/randomMacro.js` 展开、`patterns.js` 的 `resolveProcessorReplacement` 三模式统一套用并透传 `streamingChoices`，匹配测试的确定性随机在 `rules/events/testPreview.js` 注入 |
| 改匹配测试输入框高度 / resize handle | 模板 `#blai-regex-test-resize-handle` 在 `purifier-forms.html`，样式 `pages/home/home-regex-highlight.css`，拖拽 / 键盘绑定 `rules/events/testPreview.js` 的 `bindTestResizeHandle()`；命中 / 替换后两视图共用这一块 |
| 改正则报错文案 | `rules/regex.js` 的 `translateRegexError` |
| 改 AI 改写调度 | `aiRewrite/runtime.js`；写回范围在 `matching.js`；终稿合并与 `chat/cleanse.js` 一起看 |
| 改撤回算法 | 只改 `diff/revertMerge.js` |
| 改撤回所选交互 / 性能 | `diff/pickRevert.js`（编号 + 采集索引）+ `diff/events/interactions.js`（计数缓存、apply 提交）+ `bindings.js`（勾选事件） |
| 改净化对比撤回条 / 顶栏布局 | `templates/purifier-diff.html` 的 `#blai-diff-pick-bar` 是吸顶容器内独立兄弟，**不在第二行状态槽内**；`styles/pages/diff/02-diff-search.css` 只在 `[data-blai-diff-mode='pick']` 显示撤回条、第二行计数 / ↑↓ 导航常驻。改动别把撤回条塞回第二行，否则遮挡计数与定位箭头 |
| 改改写显示粒度（整词 / 字符级） | `diff/wholeWord.js` 的 `refineProgramOperationsWithHits`（纯函数：用命中痕迹把字符级 del/ins 折叠成整词，文本与坐标同步扩展）；接入点 `diff/compare.js` 的 `renderDiffDocument`（compose 前只对 program 段折叠），命中痕迹由 `diff/events/core.js` 随 pair 传入 worker。痕迹必须在净化提交时落盘，两条入口都要记：不开 AI 走 `chat/cleanse.js`（正文替换时 `onRuleHit` 收集），开 AI 走 `aiRewrite/apply.js` 的 `applyRewritePlan`（`applyScopedCompiledReplacements` 传 `onRuleHit`，`commitRewriteText` 在刷新弹窗前 `recordRuleHitTrace`，坐标锚在 aiText / originalText）。漏记任一入口，该路径就退回字符级 diff 共享公共字（如「身躯→身体」只划「躯」写「体」）。无痕迹的 AI / 手改段保留字符级；撤回算法 `revertMerge.js` 不动——折叠后的坐标本就指向整词。一处一框在 `pickRevert.js` 的配对循环里给组内后续节点打 `blai-diff-change-paired`（`00-diff.css` 隐藏其复选框），计数按 revert-item id 去重 |
| 改来源筛选 / 逐条定位 | `diff/state.js`（开关 / 多选 / 导航索引，会话内不持久化）+ `diff/events/interactions.js`（`syncDiffFilterState` 隐藏未选块、`navigateDiffItems` 跳转）+ `bindings.js`；块标记 `data-diff-section` 在 `compare.js`、DOM 在 `purifier-diff.html`。机制见 [mechanics.md](mechanics.md) |
| 改改写项计数 / 来源图例 / 说明文字 | 计数 `diff/diffStats.js` 的 `collectDiffStats`（`interactions.js` 只回显）、投影 `diff/compare.js` 的 `projectDifferenceText`、非正文剔除 `text/nonBody.js` 的 `stripNonBody`、文案 / 图例 `diff/diffCopy.js` 的 `renderSourceLegend`（到 `#blai-diff-sources`，深度清理复用）；来源色 `--blai-diff-source-*`。口径见 [mechanics.md](mechanics.md) |
| 改零命中空态文案 | `diff/emptyHint.js`（按 AI 开关与 AI 模式规则数给原因），由 `diff/events/core.js` 渲染；不要把长段说明塞回事件核心文件 |
| 改「更多操作」菜单偏好 | `diff/preferences.js` 的 `SPECS` 加一项（取值 + read/write）→ 模板按钮加 `data-blai-pref="<键>"`；键名必须与 SPECS 一致，否则点击无效 |
| 改阅读模式入口 / 文案 | 净化对比：模板 `purifier-diff.html` 的菜单首项 `#blai-diff-mode-toggle`（不放顶栏）+ `diff/events/core.js` 的 `syncDiffModeToggleState` + `bindings.js` 的点击绑定；深度清理：`deepClean/previewTypography.js` 的 `VIEW_MODE_LABELS` + `view/preview.js` 菜单首项。双端文案统一「阅读模式: 全文 / 片段」 |
| 改移动规则弹窗步骤 | `rules/view/subrule-transfer.js`（步骤切换）+ `templates/purifier-modals.html` 的 `#blai-subrule-transfer-*` + `styles/pages/home/home-overview.css`（`.blai-transfer-step`） |
| 改分组排序弹窗 | 模板 `purifier-modals.html` 的 `#blai-group-sort-modal`；行渲染 / 开合 `rules/view/groupSortModal.js`，草稿 / 保存 `rules/events/sort.js`（`groupSortDraft` / `groupSortBaseline` 在 `rules/state.js`）；样式 `pages/home/home-group-sort-modal.css` 登记 ORDER.json。页内排序勿挂回卡片 |
| 换图标 / 加图标 | 改 `build-icons.mjs` 的 `ICON_MAP` / `EXTRA_ICONS` → `npm install && node build-icons.mjs`；产物 `tokens/04-icons-*.css` + `components/00-icons.css`（已登记 ORDER.json）。用 `blai-ico blai-ico-<名>`，动态拼类带基础类；生成文件勿手改。抽屉展开态在 `components/01-entry.css` 按宿主 `.up`/`.down` 换 mask |
| 改下拉滚动关闭行为 | `ui/popover.js` 的 scroll 捕获：portal 菜单内部滚动必须 return，外部才 `closeAllMenuPopovers` |
| 改反馈页「涉及区域」交互 | 模板 `purifier-modals.html` 的 `#blai-feedback-area-modal`（常驻对话框）+ `#blai-feedback-area-grid`；`feedback/view.js` 填选项同步计数 / 摘要，`feedback/events.js` 快照草稿（完成才写回、取消 / Esc 还原、清空只改草稿）；样式 `feedback-workspace.css` + `99-mobile-split.css`。清空按钮走 class，勿按 id 绑定 |
| 改首页「更多」菜单分组 | 模板 `purifier-page-overview.html` 的 `#blai-home-more-menu`：不用 `.blai-home-more-section` 小标题、预设动作自带后缀，`.blai-home-more-separator` 仅手机显示；桌面顶栏「新建 / 重命名」保持两字，不跟菜单加长 |
| 改首页分组排序菜单 | 文案 `rules/view/modal.js` 的 `.blai-rule-move-label--single` / `--double`（601px 断点切换「上移 / 下移」与「前移 / 后移」），动作仍是 `data-rule-action="up"/"down"`、首尾 `disabled`；跨行语义在 `rules/events/card.js` 按数组顺序提前 / 延后；样式 `home-topbar.css` |
| 改任何「滚动到某项」 | 统一用 `ui/scrollContainer.js` 的 `scrollIntoContainer(target, container, {block, behavior})`：只改传入容器的 `scrollTop`，支持 `center` / `start` / `nearest`，自动 clamp。**禁止在插件界面内部用 `scrollIntoView`**——它会连带滚动祖先与手机 visualViewport，`ui/viewportLock.js` 锁高后底部露黑底且上滑不消失。弹窗 / 导览的 `.focus()` 一律带 `{preventScroll:true}`。唯一例外：`events.js` 关闭旧版入口时目标是宿主页面元素、弹窗正在淡出，滚动宿主页面就是目的。现有调用点：`diff/events/interactions.js`、`rules/view/search.js`、`feedback/events.js`（滚 `#blai-feedback-rail`）、`deepClean/view/preview.js`（滚 `.blai-deep-clean-preview-list`）；导览手机分支 `ui/tour/runtime.js` 自己算可见区，仍是只滚 `.page-panel` / 选择区 |
| 改新建分组后的列表定位 | `rules/view/search.js` 的 `focusLatestRuleCard`（`rules/events/shared.js` 保存新分组后延时调用）：先判断最新卡片是否已完整可见，不可见才调 `scrollIntoContainer` 滚 `container.closest('.page-panel')`。容器为 `.page-panel[data-page="overview"]`，卡片在 `#blai-home-rule-grid` |
| 改滚动条内缩 / 圆角漏角 | `tokens/01-palette.css` 的 `--blai-scrollbar-inset`（滚动方向两端）/ `--blai-scrollbar-inset-edge`（侧向）；`base/00-reset.css` 用 `border-block` / `border-inline` 按 `:vertical`/`:horizontal` 分配。portal 自身 `::-webkit-scrollbar` 读 `--blai-scrollbar-display`；圆角长内容容器按半径加 `clip-path`，不要把整页滚动条改成可见 |
| 改下拉外观 / 限高 | `tokens/02-themes.css` 的 `--blai-dropdown-*`，组件不写裸值。`ui/popover.js` 的 `positionManually` 只把 max-height 写成 `min(var(--blai-dropdown-max-height), 可用空间px)`，**不要锁成测量高度**（亚像素误差造假滚动条）；行高走 `--blai-dropdown-item-height`（28px），别用 padding + 负 margin；portal 菜单必须带 `.blai-portal-menu` |
| 改导览卡定位 | `ui/tour/steps.js` 的 `calculateTourPopoverPlacement` / `positionTourPopover` + `styles/pages/tour/00-tour.css`。导览卡不挂 `.blai-modal-card`（通用 `width:100%!important` 会撑到视口宽，手机再被 clamp 推成负 left） |
| 检查界面显隐时不要伪造外壳 display | `#blai-purifier-popup.blai-app-shell` 自身是 grid；调试写 `shell.style.display='flex'` 会覆盖 grid 让 `.rail` 竖排、内容塌到下方像「没显示完」。走真实入口或只清 inline `display:none`，不要强设 flex |
| 改滑动开关 | `components/02-controls.css`：轨道 / 滑块全 CSS 绘制、模板只输出空 track；开启改 `--blai-switch-knob` / `--blai-switch-offset`（行程 = 轨道宽 − 滑块宽 − 内边距），位移 `transform` 180ms。**动态开关就地更新、不整块重建**——`renderScopeTagsModal` / `renderGroupSortModal` 是 `.html()` 整块替换，用于状态切换会销毁节点吞 transition；不铺按压底 / 焦点环（`11-feedback-states.css` 对 `[class*=switch]` 排除） |
| 改分组开关（独立状态） | 分组启用是 `settings.scopeTagGroups[].enabled`（`scope/model.js` 补字段、默认 true），与 `tag.enabled` 独立。`scope/events.js` 点击只 `persistScopeTagGroups` 改该组、`scope/view.js` 直读 `group.enabled`（无 `is-partial`）；净化走 `getEffectiveEnabledScopeTags`（标签 + 所属分组都启用才生效）。所有 settings 快照带 `scopeTagGroups`：`aiRewrite/task.js`、`deepClean/lifecycle/selection.js`、`deepClean/scan.js` |
| 改 API 手动模型 | `aiRewrite/settingsEvents/core.js` 的 `syncAiModelControl` / `removeManualAiModel`（手动在前），`bindings.js` 的管理弹窗绑定，模板 `#blai-ai-model-manage-modal` |
| 改 AI 改写快捷入口位置 | `aiRewrite/composerButton.js` 的 `updateManagedComposerButtonTree`：canonical 脚本合法且已在树首才原样保留，否则 `unshift` 重排；只认树首，不绑定具体按钮 |
| 改手机端双页布局 / 页内标签 | `styles/pages/99-mobile-split.css`（唯一落点、最后加载，声明只能在 `@media (max-width:600px)`）；桌面两栏由 `split-layout-baseline.json` + `mobile-layout-guard.mjs` 守。日志四标签与「提交反馈」互斥在 `feedback/view.js` / `events.js`，净化两标签在 `ui/cleanMobileTabs.js`（每次回 `scope` 不记忆） |
| 改反馈页提交按钮位置 | 桌面：`feedback/view.js` 的 `.blai-feedback-form-actions` 位于右列附件区之后，`feedback-workspace.css` 靠右、与附件区 10px，底栏只留隐私说明；手机：提交反馈是第 4 个页内标签，表单作正文单栏显示且切页保留内容 |
| 给原生 select 选项加图标 | `ui/nativeSelectMenu.js` 读 `data-blai-icon`（值须匹配 `blai-ico-*`），自绘 trigger / menu 渲染 `<i class="blai-ico …">`；图标类须在 `build-icons.mjs` 映射中存在 |
| 改交互反馈态 | `tokens/01-palette.css` 的 `--blai-state-*` 是唯一语义入口（hover/active/selected/primary/danger），组件不写裸 `color-mix()`；hover 包 `@media (hover:hover)`、其余不包；按下集中在 `components/11-feedback-states.css`，portal 菜单在 `popover.js` 的 `THEME_VARS` 复制状态令牌。`css-frame-guard: allow` 只给紧贴输入框 / 下拉框的组合控件；不铺按压底的开关 / 分段用 `:not()` 排除 |
| 改删除 / 危险按钮外观 | 按控件形态三分：确认框主按钮红底白字、同排按钮 / 图标（含首页批量删除）红字透明底、菜单项红字透明底；规范见插件 `AGENTS.md` + `docs/design/06-form.md`。**红底覆盖坑**：`03-toasts.css` 的 `:is(...#id...) :is(.blai-secondary-btn,.blai-primary-btn)` 盖确认框。批量删除走 `.blai-home-batch-actions button:not(.blai-home-danger-action)` + danger 红字，别再做红底。菜单项统一映射 `--blai-menu-danger-ink` → `components/16-menu-danger-map.css`，不在各页散写 danger 覆写 |
| 改首页「更多」菜单高度 | `pages/home/home-toolbar.css` 的 `.blai-home-more-menu` 单独把 `--blai-dropdown-max-height` 降到 340px、去掉全局 60vh，并隐藏滚动条视觉；`ui/popover.js` 的 portal 可用空间限高仍保留，极矮屏仍可滚。不要用 `overflow:visible` |
| 改深色控件底色 | `styles/tokens/02-themes.css` 的 dark / dim 段：墨夜 `#31353E / #3C4048 / #474B53`，柔灰 `#3B4048 / #454A51 / #4E535B`；只比容器微亮并沿用本主题色相，别再让柔灰借墨夜的深蓝灰 |
| 改首页顶栏布局 | 模板 `purifier-page-overview.html` 的 `.blai-home-topbar`；只留标题 + 三图标。统一视觉盒（桌 32 / 手 28px）、间距 `--blai-topbar-icon-gap`、44px 热区由 `99-mobile.css` 透明 `::after` 外扩、行距 `--blai-head-row-gap`。手机 `99-mobile-split.css` 摊平为 sticky 一条（左预设、右新建 / 批量 / 更多），顶栏 `align-self:start`。更多菜单绑定在 `rules/events/sort.js` 的 `bindTopbarMenu`（portal）；样式 `home-topbar.css` / `home-toolbar.css`，菜单坑见 [mechanics.md](mechanics.md) |
| 改弹窗顶栏字号 | `styles/tokens/03-scale.css` 的 `--blai-fs-control`（双端 14）：顶栏所有字形统一这一档；纯图标按钮不再靠文字字号补偿，改读 `--blai-icon-fs-action`；两弹窗顶栏几何在 `home-breakpoints.css`，关闭叉号在 `home-rule-edit-modal.css`，按钮盒仍 28px |
| 改图标光学尺寸 | `tokens/03-scale.css` 的 `--blai-icon-fs-follow` / `--blai-icon-fs-action` / `--blai-icon-fs-emphasis` 三档；`components/13-icon-optics.css` 用 `button > .blai-ico:only-child` 统一覆盖纯图标按钮，行尾箭头显式登记；页面层不写裸 14px，局部覆盖只引用动作档 |
| 改处理方式分段切换 | 模板 `#blai-modal-sub-rewrite-mode-segment` 是视觉层，`#blai-modal-sub-rewrite-mode` 仍是隐藏数据锚点（`.blai-visually-hidden`，不被自绘 select 接管）；`rules/events/ui.js` 的 `applySubruleRewriteModeUI()` 同步选中态与 AI 输入框显隐，点击绑定在 `subrule.js` |
| 改正则语法高亮配色 | `tokens/01-palette.css`（浅底档）/ `02-themes.css`（深底档 + auto 深底 `data-scheme` 切换）的 `--re-*`：固定色不混正文色，按主流设计的「语义色相身份表」取色——每个 token 锁一个色相，深浅只调明度 / 饱和度、色相不动：转义砖红 10° / 量词棕黄 42°（深底保留 `#D4AC5C`，不用浅麦黄 `#DCDCAA`——与浅色正文同亮度、深底分不出着色）/ 锚点绿 125° / 字符类青 170° / 分组蓝 210° / 分支紫 275° / 错误品红 332°。改色守三条：同一 token 深浅色相差 ≤20°、同主题相邻色相 ≥30°（错误色独占品红不与量词抢暖色）、WCAG 对底色 ≥4.5:1（按最亮底算）；**不用 Tailwind 400 级荧光色**，深灰底刺眼。`--re-alt` 是分支符（简易 `,` / 正则 `\|`）专用色，别复用 `--re-group`（两色相同会让简易语法满屏同色）。auto 明暗由 `theme.js` 的 `refreshAutoColorScheme()` 读宿主底色判定。`home-regex-highlight.css` 覆盖层与 textarea 同字号 / 行高 / 字重，禁止加粗；括号配对只加 2px 下划线不铺底，线色走专用 `--re-pair-underline`（不复用焦点环）。配对逻辑 `rules/regexHighlight.js` 的 `findBracketPairAt()` 右侧优先（相邻 `](` 时光标在 `(` 上配 `()` 而非 `[]`），回归单测 `temp/test-bracket-pair.mjs` |
| 改模型行操作 | 模板 `#blai-ai-model-actions-toggle` / `-menu` 复用 `.blai-preset-menu` 与 `popover.js`；菜单项保留原 `#blai-ai-model-manual-add` / `-manage` / `-fetch` 三个 id，绑定与禁用态不用改；入口在 `aiRewrite/settingsEvents/bindings.js` |
| 改差异记录 | `diff/tracking.js`（谁被记录）+ `messageMeta.js`（存取）+ `view.js` / `compare.js`（渲染） |
| 改命中规则定位 | `rules/ruleIdentity.js`（指纹）+ `engine/patterns.js`（processor 带来源）+ `replace.js`（命中回调）+ `diff/ruleHitTrace.js`（`findHitsForChange` 文本失败时以原文坐标重叠兜底、半开区间避免串相邻规则）+ `diff/events/diffRelatedRules.js`（`buildClickedHead` 只渲染定位片段 chip，弹窗 header 已有标题，body 不重复） |
| 改全文改写上色 | 公共基础态在 `styles/components/12-diff-change.css`（`.blai-diff-change` + `data-blai-diff-type` 的删除线 / 底纹 / 字重，消费 `--blai-diff-stage-*`），净化对比与深度清理共用；`styles/pages/diff/00-diff.css` 只保留 `[data-blai-diff-section]` 的 stage 变量注入与 pick-mode 勾选态，`styles/pages/clean/clean-deep-preview.css` 只保留 ins 圆角微调。`--blai-checkbox-*` 统一复选框配色 / 尺寸，pick-mode 伪元素与原生 `.blai-check-native` 同源 |
| 改深度清理范围 | `inventory.js`（列什么）+ `contentItems.js`（读什么）+ `apply/`（写回什么）+ `view.js`（界面说明）。`/hide` 开关 `data-deep-clean-option="includeHidden"` 在 `view/apply.js`，label 按「复选框在文字左侧」输出，勾选才纳入隐藏楼层 |
| 改深度清理完成按钮位置 | `styles/pages/clean/clean-deep-processing.css` 的完成页底栏 `justify-content:flex-end`（「完成」靠右）；别在 `clean-deep-results.css` 另写覆盖 |
| 改深度清理预览交互 | `deepClean/events/preview.js`（入口、筛选、逐条定位、差异勾选、取消在途请求）；主流程在 `deepClean/events.js`，执行阶段由 `startDeepCleanProcessing` 回调接回 |
| 改扫描结果指标文案 / 布局 | `deepClean/view/selection.js` 的 `renderDeepCleanScanResult`（指标名 + 口径 + 按钮文案）+ `clean-deep-processing.css` + `clean-deep-responsive.css`；计数口径以 `deepClean/scan.js` 为准 |
| 改新手指引步骤 / 锚点 | `ui/tour/steps.js`（文案）与 `targets.js`（目标函数）。目标必须桌面/手机都存在且可见；手机端滚动由 `runtime.js` 的 `phoneTourScrollOwner` 处理。改完在桌面与手机双视口实测锚点与显隐 |
| 改对话框外观 | `ui/notifications.js` + `components/02-controls.css` 的 `.blai-plugin-dialog-card`。`openPluginDialog` 按钮绑 `click touchend` 双通道（部分 WebView 合成 click 丢失），**touchend 必须 `event.preventDefault()`**：close() 经 `motion.js` 的 `fadeOutThen` 同步移除 modal，不掐断合成 click 会落到下方按钮误开别的编辑框。全项目仅此一处双绑定 |
| 改菜单定位 | `ui/popover.js` + 对应 `*-menu` 的 CSS |
| 改说明气泡 | 模板按钮加 `data-blai-info-trigger="<面板 id>"`、面板用 `.blai-info-popover`；交互 `ui/infoPopover.js`、样式 `components/08-info-popover.css`、几何 `tokens/03-scale.css`。文案真源 `diff/diffCopy.js` 的 `REWRITE_HELP_ROWS`；限高 `--blai-info-popover-max-height`（桌 360 / 手 300），超出滚动 |
| 改主题配色 | `styles/tokens/02-themes.css` 对应主题的令牌段 + 该主题的特殊分区规则；新主题还要扩展 `select option` 与 `data-theme` 容器列表 |
| 改弹窗尺寸 | `styles/pages/home/home-breakpoints.css` 的 `@media (min-width: 601px)` 段（四处同一把尺子） |
| 改容器内字号层级 | `tokens/03-scale.css` 的 `--blai-fs-*` 五档（title/sub/note）；说明文 `--text-secondary`，字号随标题层级：大标题下 body、二级下 note。落点 `pages/ai/00-ai.css`、`01-ai.css`、`clean/clean-main.css`、`tools/00-tools.css`、`feedback/feedback-*.css`；手机标签 `--blai-fs-body` + `--blai-weight-normal`，差异在 `99-mobile-split.css` |
| 改 AI 连接标题行 | `styles/pages/ai/01-ai.css` 的 `@media (max-width: 600px)` 段：开关绝对定位到最右，标题在整条栏里居中 |
| 改两行顶栏留白 | `tokens/03-scale.css`：`--blai-head-row-gap`（桌 8 / 手 6）管行间、`--blai-head-bottom-gap`（桌 8 / 手 10）管顶栏到正文、`--blai-head-inner-gap`（双端 10）管顶栏框内；`layouts/01-responsive.css` 用 `:is()` 把首页 / 日志顶栏 padding 指向它们、全局头留白归零。日志页 header 内部留白改加在标签 `span` 的 `padding-bottom`（指示条随 span 底边、压分隔线），**勿垫回 header** 否则分隔线离指示条成双线 |
| 改弹窗 / 对话框背景 | `components/02-controls.css` 的 `.blai-modal-card` 基线 `--bg-surface`，中小对话框继承、手机 `99-mobile.css` 补齐；工作区型大弹窗各自显式 `--bg-base`（编辑分组 / 子规则在 `home-breakpoints.css`、全局提示词在 `pages/ai/00-ai.css`、深度清理在 `clean-deep-shell.css`、净化对比在 `pages/diff/01-diff-polish.css`） |
| 改字段底色 / 输入框边框 | `tokens/02-themes.css` 的 `--blai-field-bg/-hover/-border`：默认容器表面 + 边框，只有 AI 页 / 弹窗接 `--blai-input-bg` 去边框；落点 `02-controls.css`、`03-toasts.css`、`06-native-select.css`、`99-mobile.css`，非 AI 不写 `background:transparent`。编辑规则 / 分组弹窗例外在 `home-rule-dialogs-detail.css`（`:is(#id,#id) :is(...)` + `!important` 盖回 0）；查找框 `.blai-regex-input-wrap` 外壳边框在 `home-regex-highlight.css` 去掉，已有 `css-frame-guard: allow` 登记 |
| 改跟随酒馆控件色 | `styles/tokens/02-themes.css` 的 auto 段：混少量 `--text-main` 决定明暗方向，浅色宿主比容器略深、深色略浅；不要再混 `--accent-color` |
| 改 AI 返回格式兼容 | `aiRewrite/response.js` 的 `collectJsonObjectCandidates` / `getAiRewriteResponseFormat`；只放宽外层包装（裸 JSON、四种代码块、混合文字中的对象），id / 数量 / 值类型语义校验不放松 |
| 改提示词格式说明 / 宏 | `aiRewrite/promptGuide.js` + `purifier-page-ai.html`、`purifier-modals.html`、`purifier-prompt-guide.html`；说明弹窗只读、不提供插入按钮；宏按钮 `mousedown` 捕获选区再 `setRangeText`。新增模板登记 `ui/shell.js` 的 `templateIds` 与初始化清理选择器。全局提示词副标题「对所有规则生效，与规则提示词合并。」在 `purifier-page-ai.html`，工具页手动 AI 改写按钮说明「在输入框显示按钮，改写最新一条助手消息。」在 `purifier-page-tools.html` |
| 改编辑弹窗底距 / 替换项胶囊 | `pages/home/home-breakpoints.css`：正文末尾留白只由滚动区 `padding-bottom` 提供，底栏不再叠 `padding-top`；替换项胶囊用容器色 `--bg-surface` |
| 改软键盘避让 | `ui/keyboardAvoidance.js`（唯一判定 / 滚动逻辑，`ui/shell.js` 初始化）+ `styles/pages/99-keyboard.css`：只给两个编辑弹窗正文补滚动行程，卡片总高与贴底底栏不动，沿用 `viewportLock.js` 锁定的 `--blai-viewport-h`；不改成缩弹窗或顶底栏 |
| 改日志显示 / 操作 | `aiRewrite/debugView.js` 管中文文案映射，`feedback/diagnosticsFormat.js` 是诊断时间 / 标题 / 摘要表 / 可复制文本的唯一真源；页签断言写 `button[data-feedback-view]`，复制 / 导出 / 清空统一纯图标。前三个标签副标题在 `feedback/view.js`（按「正序 / 倒序」偏好显示，别写死「倒序」），诊断用 `processingModeLabels` / `terminalStageLabels` / `failureCodeLabels` 全中文映射，界面不出现英文状态词 |
| 改语法标签 / 启用复选框外观 | `components/14-mode-tag.css` 是分组列表（首页 `.blai-home-rule-badge[data-blai-mode]`：纯文字、强调色、无底、正文号加粗）与规则列表（编辑分组 `.blai-mapping-badge[data-blai-mode]`：强调色圆角实底 + 对比字）标签外观的**唯一来源**，含顶栏档位按钮 `#blai-modal-sub-mode-pill[data-blai-mode]` 与下拉当前项；别的文件不要再重复定义，加载顺序会让覆盖反噬。`.blai-home-rule-badge` / `.blai-mapping-badge` 的基础布局也在此文件。启用复选框圆形 / 方形共用 `tokens/01-palette.css` 的 `--blai-checkbox-*`，双端定位在 `components/15-control-placement.css`。分隔线边界：编辑分组**每条规则卡片**顶栏下方在 `pages/home/home-rule-dialogs.css` 的 `.blai-subrule-header`，**弹窗总顶栏不加** |

## 样式文件职责速查

目录名只分层，不表职责；`pages/` 下用职责名，改样式前按此表定位。下表按 `styles/ORDER.json` 的加载顺序列出。

| 文件 | 管什么 |
|---|---|
| `components/16-menu-danger-map.css` | 菜单危险项语义映射：规则 / 子规则 / 标签 / 预设的删除类菜单项统一取 `--blai-menu-danger-ink`，各页不再散写 danger 覆写 |
| `pages/home/home-overview.css` | 首页规则卡、分组卡、批量操作、子规则字段（含 `[hidden]` 先例） |
| `pages/home/home-regex-highlight.css` | 正则语法高亮、标志提示、匹配测试区 |
| `pages/home/home-import-transfer.css` | 规则导入选择与转移弹窗 |
| `pages/home/home-rule-edit-modal.css` | 规则编辑弹窗：头部、字段、语法模式、测试区 |
| `pages/home/home-toolbar.css` | 首页页头、预设下拉、工具栏、批量面板 |
| `pages/home/home-preview-search.css` | 规则预览文本、分组详情、搜索框与最近搜索 |
| `pages/home/home-topbar.css` | 首页顶栏、卡片菜单、编辑弹窗筛选、手机窄屏 |
| `pages/home/home-breakpoints.css` | 首页宽屏断点；四个大弹窗尺寸统一在此 |
| `pages/clean/clean-main.css` | 净化页主列、模式卡、标签分组列表与分组开关 |
| `pages/clean/clean-scope-tags.css` | 标签（分组详情）编辑器弹窗 |
| `pages/clean/clean-tag-list.css` | 净化页标签列表、分组开关、下拉菜单 |
| `pages/clean/clean-deep-shell.css` | 深度清理外壳：遮罩、头部、内容区、选择与配置 |
| `pages/clean/clean-deep-modes.css` | 深度清理：规则预设、处理模式、执行面板、处理范围信息行 |
| `pages/clean/clean-deep-processing.css` | 深度清理：批处理进度、扫描与完成态 |
| `pages/clean/clean-deep-results.css` | 深度清理：进度、结果、完成态 |
| `pages/clean/clean-deep-responsive.css` | 深度清理响应式：900 / 600 / 920 / 700 四档媒体查询 |
| `pages/feedback/feedback-workspace.css` | 反馈页工作区、视图标签、提交表单 |
| `pages/feedback/feedback-form.css` | 反馈页表单控件：勾选框、按钮、状态与提示 |
| `pages/feedback/feedback-diagnostics.css` | 反馈页本地诊断与预览、手机窄屏顶栏 |
| `pages/99-field-focus.css` | 输入框 / 文本域 / 下拉焦点色收口；必须最后加载，用 `--blai-field-border-color` 覆盖页面级透明边框强声明 |
