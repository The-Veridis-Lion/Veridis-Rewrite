# 样式文件职责速查

目录名只分层，不表职责；`pages/` 下用职责名，改样式前按此表定位。下表按 `styles/ORDER.json` 的加载顺序列出（69 个源文件）。

模块职责见 [modules.md](modules.md)，「想改什么 → 改哪里」见 [change-map.md](change-map.md) 与 [change-map-ui.md](change-map-ui.md)，令牌分区见 [style-tokens.md](style-tokens.md)。

| 文件 | 管什么 |
|---|---|
| `tokens/01-palette.css` | 状态色、正则高亮 `--re-*`、差异来源色、滚动条与菜单危险项等令牌 |
| `tokens/02-themes.css` | auto / light / warm / dark / dim 五套主题配色、字段与下拉令牌 |
| `tokens/03-scale.css` | 空间、字号、圆角、边框、尺寸、交互时长与语义几何令牌 |
| `tokens/05-diff-head.css` | 净化对比顶栏控件尺寸与手机端间距档覆盖（消费既有语义令牌，无裸 px） |
| `tokens/04-icons-1/2/3.css` | 构建期生成的 Lucide 图标 mask 令牌（勿手改） |
| `base/00-reset.css` | 宿主重置、滚动条、自绘复选框与全局元素基线 |
| `components/00-icons.css` | `.blai-ico` 基类与 mask 通用规则 |
| `components/01-entry.css` | 魔法棒、设置抽屉入口与 quick-reply 按钮组 |
| `components/02-controls.css` | 按钮、输入框、字段与统一确认对话框基线 |
| `components/03-toasts.css` | 吐司、提示与对话框变体、底栏按钮内边距 |
| `components/04-motion.css` | 说明注释：切页 / 弹窗不设转场动画 |
| `components/05-loading-overlay.css` | 加载遮罩与取消入口 |
| `components/06-native-select.css` | 原生 select 自绘触发器与菜单 |
| `components/07-menu-fill.css` | 下拉菜单每行圆角统一清单 |
| `components/08-info-popover.css` | 说明气泡与触发按钮 |
| `components/09-mini-mode.css` | 悬浮球收起 / 展开与贴边位移 |
| `components/10-mode-sheet.css` | 语法模式胶囊与顶部下拉面板 |
| `components/11-feedback-states.css` | 交互反馈态与不铺按压底的排除清单 |
| `components/12-diff-change.css` | 改写 `del` / `ins` 公共基础态（净化对比与深度清理共用） |
| `components/13-icon-optics.css` | 图标光学尺寸按角色分档、弹窗返回箭头强调档覆盖 |
| `components/14-mode-tag.css` | 处理方式语法标签外观（唯一来源） |
| `components/15-control-placement.css` | 启用复选框圆形 / 方形双端定位 |
| `components/16-menu-danger-map.css` | 菜单危险项语义映射 |
| `layouts/00-shell.css` | 主面板外壳、导航与隐藏真控制 |
| `layouts/01-responsive.css` | 顶栏吸顶与响应、日志页顶栏底色 |
| `pages/tour/00-tour.css` | 新手指引浮层与定位 |
| `pages/home/home-overview.css` | 首页规则卡、分组卡、批量操作、子规则字段（含 `[hidden]` 先例） |
| `pages/home/home-regex-highlight.css` | 正则语法高亮、标志提示、匹配测试区 |
| `pages/home/home-import-transfer.css` | 规则导入 / 转移与规则搜索弹窗（含顶栏返回箭头） |
| `pages/home/home-rule-search-groups.css` | 规则搜索结果分组卡、条目渐进披露与命中片段排版 |
| `pages/home/home-rule-edit-modal.css` | 规则编辑弹窗头部、字段、语法模式、测试区 |
| `pages/home/home-toolbar.css` | 首页页头、预设下拉、工具栏、批量面板 |
| `pages/home/home-preview-search.css` | 规则预览文本、分组详情、搜索框与最近搜索 |
| `pages/home/home-topbar.css` | 首页顶栏、卡片菜单、编辑弹窗筛选、手机窄屏 |
| `pages/home/home-group-sort-modal.css` | 分组排序弹窗、占位空槽拖动与幽灵卡 |
| `pages/home/home-breakpoints.css` | 首页宽屏断点；四个大弹窗尺寸统一在此 |
| `pages/home/home-rule-dialogs.css` | 编辑分组 / 子规则筛选菜单与规则卡 |
| `pages/home/home-rule-dialogs-detail.css` | 编辑分组 / 子规则整卡画布底、顶栏网格与吸顶行 |
| `pages/diff/00-diff.css` | 净化对比弹窗基础、来源筛选与导航按钮 |
| `pages/diff/01-diff-polish.css` | 净化对比顶栏、工具行、筛选面板与底栏 |
| `pages/diff/02-diff-search.css` | 净化对比搜索行与撤回所选条 |
| `pages/diff/03-diff-entry.css` | 消息尾部的净化对比入口 |
| `pages/clean/clean-main.css` | 净化页主列、模式卡、标签分组列表与分组开关 |
| `pages/clean/clean-scope-tags.css` | 标签（分组详情）编辑器弹窗 |
| `pages/clean/clean-tag-list.css` | 净化页标签列表、分组开关、下拉菜单 |
| `pages/clean/clean-deep-shell.css` | 深度清理外壳：遮罩、头部、内容区、选择与配置 |
| `pages/clean/clean-deep-modes.css` | 深度清理：规则预设、处理模式、执行面板、处理范围信息行 |
| `pages/clean/clean-deep-processing.css` | 深度清理：批处理进度、流程线、批次摘要与停止按钮 |
| `pages/clean/clean-deep-results.css` | 深度清理：完成统计、错误态与复核页 |
| `pages/clean/clean-deep-preview.css` | 深度清理预览顶栏、筛选、三档显示与正文 |
| `pages/clean/clean-deep-reverted-modal.css` | 已撤回改写弹窗：顶栏、单行条目、展开片段 |
| `pages/clean/clean-deep-responsive.css` | 深度清理响应式：900 / 600 / 920 / 700 四档媒体查询 |
| `pages/clean/clean-deep-polish.css` | 深度清理细节润色 |
| `pages/clean/clean-mobile-tabs.css` | 手机端净化页两标签 |
| `pages/tools/00-tools.css` | 工具页布局、预设绑定解析与绑定记录 |
| `pages/tools/01-tools.css` | 工具页附加功能与按钮 |
| `pages/feedback/feedback-workspace.css` | 日志页工作区与视图标签 |
| `pages/feedback/feedback-form.css` | 本地记录与操作按钮，沿用原文件名 |
| `pages/feedback/feedback-diagnostics.css` | 清理诊断与预览、手机窄屏顶栏 |
| `pages/ai/00-ai.css` | AI 页连接配置、字段、提示词与参数区 |
| `pages/ai/01-ai.css` | AI 页标题行、设置行、生成 / 附加参数入口 |
| `pages/ai/02-prompt-guide.css` | 提示词格式说明弹窗 |
| `pages/ai/03-ai-mode.css` | API 连接区头部主开关、自动触发次级条、API 预设模式双端单行与桌面端两列等宽收口 |
| `pages/99-mobile.css` | 手机端跨页收尾：标题降档、弹窗背景、44px 热区外扩 |
| `pages/99-mobile-split.css` | 手机端日志 / 净化双页分端布局收口；带声明的规则只能在 `@media (max-width: 600px)` 内，由 `mobile-layout-guard.mjs` 拦截；其余页面手机样式就近写在各自文件 |
| `pages/99-field-focus.css` | 输入框 / 文本域 / 下拉焦点色收口；必须最后加载，用 `--blai-field-border-color` 覆盖页面级透明边框强声明 |
| `pages/99-press-pulse.css` | 手机端一次性按压脉冲（`@property` + `--blai-active-bg`），末位加载 |
