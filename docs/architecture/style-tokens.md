# 样式体系

令牌分区、界面令牌落点、日志页高亮约束。`!important` 台账见 [important-exceptions.md](important-exceptions.md)，样式文件职责见 [style-map.md](style-map.md)。

`styles/` 是唯一真源，五层。`styles/ORDER.json` 的 `order` 数组即层叠顺序：同特异性靠先后决胜，**调顺序会改视觉结果**，故顺序写在 JSON 而非脚本；新增分文件只改 ORDER.json。

| 目录 | 职责 | 约束 |
| --- | --- | --- |
| `tokens/` | 调色板、五套主题、刻度 | 唯一来源，其他文件不许重定义 |
| `base/` | 重置与元素级默认值 | 只放元素级 |
| `components/` | 按钮、输入框、卡片、toast、统一对话框 | 新组件必须建独立文件 |
| `layouts/` | 覆盖层骨架、顶栏、侧栏、底部导航、响应式 | 不含业务页规则 |
| `pages/<page>/` | 单页排版 home/ai/clean/tools/feedback/diff/tour | 只写该页，禁止通用组件样式 |
| `pages/99-mobile.css` | 手机端跨页收尾：标题降档、弹窗背景、字段底色等既有差异 | 按既有 `@media` 分段压过各页桌面声明 |
| `pages/99-mobile-split.css` | 手机端日志 / 净化双页分端布局收口：容器色、页内标签 | 最后加载；每条带声明的规则都必须在 `@media (max-width: 600px)` 内，块外声明由 `mobile-layout-guard.mjs` 拦截；桌面基线由 `styles/split-layout-baseline.json` 固定；其余页面手机样式就近写 |

五组令牌文件：`01-palette.css`（状态色、正则高亮 `--re-*`、差异来源色、菜单危险项 `--blai-menu-danger-ink`）、`02-themes.css`（auto/light/warm/dark/dim 五套主题的 `--bg-*` / `--text-*` / `--border-color` / `--accent-*`）、`03-scale.css`（`--blai-space-*` / `--blai-fs-*` 字号档 / `--blai-radius-*` / `--blai-border-*` / `--blai-size-*` 与语义层）、`05-diff-head.css`（净化对比顶栏控件尺寸与手机端间距档）、`04-icons-1/2/3.css`（构建期生成的图标 mask，见 [change-map.md](change-map.md)「换图标 / 加图标」）。同类重复值先在 `03-scale.css` 找，别在各页重写字面量。

- **过渡节奏**（`03-scale.css`）：`--blai-duration-fast` 80ms（微过渡）、`--blai-duration-base` 120ms（segmented 滑块）、`--blai-duration-switch-knob` 180ms / `--blai-duration-switch-track` 120ms、`--blai-duration-slow` 140ms、`--blai-duration-press-in` 100ms / `--blai-duration-press-out` 160ms（桌面按压）、`--blai-duration-pulse` 320ms（手机端一次性脉冲）、`--blai-ease-out`。只用于控件微交互；切页 / 弹窗 / 下拉即时显示（见 [mechanics.md](mechanics.md)）。新增 transition 必须在 `@media (prefers-reduced-motion: reduce)` 下降级 `transition:none`，降级规则与定义写同文件末尾。
- **动效只动合成层**：位移用 `transform: translateX`（开关 `--blai-switch-offset` = 轨道宽 − 滑块宽 − 左右内边距，不用 `margin-inline-start` 免重排）；高亮淡入淡出用 `background-color`/`color`，桌面按压 100ms 进场 / 160ms 退场，手机端 320ms 一次性脉冲（按下瞬间最深中性色，随后淡回，按住不持续亮，见 [decisions-interaction-states.md](../decisions-interaction-states.md)）；编辑弹窗 segmented 用容器 `::before` 滑块 + `:has(.option:nth-child(2).is-active)` 平移，按钮只切文字色。
- **高亮几何**（`03-scale.css`）：`--blai-highlight-radius`(8px)、`--blai-hit-pad-x`(10px)、`--blai-hit-pad-y`(4px)、`--blai-highlight-inset-x` 为横向别名；顶栏文字按钮 / 整行入口 / 工具绑定行共用，底色四边不贴文案。底栏导航不铺高亮底，选中只换强调色文字 / 图标。
- **导航字号**：桌面 `.rail-btn` 与手机 `.nav-item` 各 5 项，flex column 图标上、文案下；共用 `--blai-nav-icon-size`（桌 20 / 手 18px）与 `--blai-nav-label-size`（`--blai-fs-nav-label` 双端 11px、`--blai-weight-normal`，不随手机放大、不加粗）。选中只换 `--accent-ink`；新增项只加按钮节点。
- **触控热区与视觉盒分离**（`pages/99-mobile.css` 的 `@media (pointer: coarse)`）：视觉盒紧凑——桌面 `--blai-header-button-size` 32px（中屏 36）/ 手机 28px，44px 热区由居中透明 `::after`（`--blai-size-44`、`pointer-events:auto`）外扩。高亮底只画视觉盒，**不要**放大本体再 `background-clip: padding-box` 裁回（图标会大一圈、每态补裁切）。需 44px 热区的图标加入 `::after` 列表（`.blai-global-icon-button`、`.blai-home-toolbar-button`、`.blai-icon-btn` 等），新增只加类名。首页两行图标同走手机 28px、`--blai-topbar-icon-gap`（8px），右边界贴 `--blai-canvas-pad`，`--blai-home-sticky-row-h` 按 28px 算。
- **重复几何**：`--blai-focus-offset`、`--blai-ring-inset`、`--blai-focus-ring-gutter`(2px，包输入框的滚动容器加这圈防焦点环被裁)、`--blai-icon-row-align`/`--blai-icon-row-line-height`、`--blai-icon-inline-shift`（inline 图标 em 级基线补偿）、`--blai-topbar-trigger-pad`（`0 var(--blai-space-8)`，顶栏「图标 + 文字」筛选触发器的 hover / 按压高亮内边距，纯图标方按钮靠自身尺寸 token 定热区）。
- **复选框几何**：`--blai-checkbox-size` / `--blai-checkbox-radius` / `--blai-checkbox-border-width` 管方框，`--blai-checkbox-ink-size` 管所有圆形 / 圆角复选框的对勾尺寸，基准是首页分组启用框里的对勾，取 `--blai-fs-note`（桌 11 / 手 12），不是把 16px 方框撑满；选中底色与勾号色继续走 `--blai-checkbox-checked-bg` / `--blai-checkbox-ink`，页面不写死尺寸或颜色。`--blai-rewrite-check-gap`(4px) 只用于净化对比与深度清理的**改写项**复选框左右留白，左右同值、按盒中线对齐，不做光学补偿；规则列表 / 分组列表等其它复选框不使用这个间距 token。勾号在方框内的水平偏移必须由同一组 token 推导：`gap + (box - ink) / 2`（净化对比的 `::after`），不能把勾号的 `left` 直接写成和方框一样——勾号比方框小 5px，同 `left` 会贴左；深度清理的原生复选框用 `inset:0 + margin:auto` 居中，两者中心必须重合。净化对比的 `::before` / `::after` 与深度清理 `.preview-change-check` 在换行时都锚定首行：`top: calc(var(--blai-diff-body-line-height) / 2 * 1em)`，不用 `top:50%`（多行时复选框漂到整块中线）。`/hide` 与改写项复选框统一左置在文字前，正文加左 padding 让开。
- **两行顶栏间距**：`--blai-head-row-gap` 是全站唯一行距（桌 8 / 手 6px），在 `.blai-scope` 与其手机媒体块各定义一次（写 `:root` 会被类层级压制），净化对比弹窗另在 `tokens/05-diff-head.css` 对 `#blai-diff-modal` 恢复桌面档；页面不写 padding-top 死值。同行 `--blai-modal-head-control-gap`、第二行工具行 `--blai-modal-head-toolbar-gap`、控件尺寸 `--blai-diff-head-control`，反馈栏更新间距 `--blai-feedback-update-gap`。
- **顶栏末行下方留白**：`--blai-head-bottom-gap` 是首页 / 日志页顶栏末行到正文的唯一距离（桌 8 / 手 10px），同样在 `.blai-scope` 与其手机块各定义一次，`layouts/01-responsive.css` 用 `:is()` 把两个页内顶栏 `padding-bottom` 指向它。与 `head-row-gap` 分工：前者顶栏到正文、后者行与行。
- **UI 图标字号三档**：`--blai-icon-fs-follow`（`1em`，基类 `.blai-ico` 默认）、`--blai-icon-fs-action`（取自 `--blai-fs-control-icon`，桌 16 / 手 18，给纯图标按钮与行尾箭头）、`--blai-icon-fs-emphasis`（hero / 双端 18px，只给弹窗返回箭头 / 参数右箭头 chevron）；参数右箭头 32px 热区，`font-size` 与 `mask-size` 必须同时取强调档；弹窗返回箭头由 `components/13-icon-optics.css` 按角色覆盖 `button > .blai-ico:only-child` 的 `width/height`，只改按钮 `font-size` 管不到 mask 尺寸。角色判据见 [`03-text-icon.md`](../design/03-text-icon.md)「图标」。悬浮球 hover / drag 只做 `translateX`，不叠 `scale` 放大图标。
- **层级与滚动条**：`--blai-z-*` 见 [mechanics.md](mechanics.md)。滚动条默认隐藏但保留滚动：`--blai-scrollbar-mode` / `--blai-scrollbar-display` 双端压条，代码块与长列表在 `base/00-reset.css` 改回 `thin`/`block`，portal 浮层自身也读 `display`。可见时中性灰拇指 `--blai-scrollbar-thumb`（不用强调色），尺寸 `--blai-scrollbar-size`，内缩按方向拆 `--blai-scrollbar-inset`（滚动方向两端）/ `--blai-scrollbar-inset-edge`（侧向贴轨道），真值以 `01-palette.css` 为准。桌面悬停显示、手机常显；圆角盒用 `clip-path: inset(0 round <容器圆角>)` 裁端角。

令牌挂在一组**容器选择器**而非 `:root`：`#blai-purifier-popup`、`.blai-modal-shell`、`#blai-scope-tag-editor-modal`、`#blai-rule-transfer-modal`、`#blai-diff-modal`、`#blai-rule-search-modal`、`#blai-preset-import-choice-modal`、`.blai-toast`、`#blai-loading-overlay`、`#blai-tour-layer`。弹层与 toast 不在主容器内——增删容器要同步令牌、`theme.js` 的 `data-theme` 列表与 `03-scale.css` 语义层。

### 界面令牌落点

术语与项目偏好见 [`docs/design/`](../design/)（03-text-icon「文案 / 术语」、01-overlay「浮层」等）；本节只记插件令牌与坑。

- **颜色三层**：`--bg-base`（画布）→ `--bg-surface`（卡片）→ `--blai-control-bg`（仅 AI 字段）。静态主题控件色 solid：light `#F6F7F9`、warm `#F2EEE5`、dark `#31353E`、dim `#3B4048`，hover/pressed 再抬一档。auto 跟宿主，容器从酒馆底色提白 12%，控件色只混少量 `--text-main`（94/6、88/12、82/18），不混强调色。
- **字段表面**：`--blai-field-bg / --blai-field-bg-hover / --blai-field-border-color / --blai-field-border / --blai-field-focus-border`：非 AI 页与对话框取容器表面 + 1px 边框，只有 AI 页 / AI 弹窗白名单接 `--blai-input-bg` 并用透明边框占位；非 AI 不写 `background:transparent`。字段自身用颜色变量合成 `--blai-field-border`，焦点只换颜色变量；焦点色 token 在 `.blai-scope` 内取 `--accent-color`，不能挂 `:root`（读不到继承的主题变量）。
- **结构分隔线**：走 `--blai-border-soft`（低对比半透明），不与控件描边共用。滚动条尺寸 `--blai-scrollbar-size`、内缩 `--blai-scrollbar-inset`（滚动方向两端）/ `--blai-scrollbar-inset-edge`（侧向）；portal 菜单令牌由 `popover.js` 从锚点复制。
- **匹配测试红删 / 绿增**：`--blai-regex-replace-del-ink` / `--blai-regex-replace-ins-ink` 在 `01-palette.css` 给浅底档低饱和砖红与灰绿，`02-themes.css` 深底档（dark / dim 与 auto 深底）整体提亮一档；不跟随 `--status-danger` / `--status-success` 随主题漂出鲜红亮绿，五套主题下对底色均 ≥4.5:1。`.blai-regex-replace-del` 加删除线、`.blai-regex-replace-ins` 不叠下划线，与净化对比 insert 口径一致。
- **手机端高亮 / AI 连接配置**：手机只保留聚焦 / 按下 / 选中态的强调色内描边，触摸 hover 不高亮；AI 连接触发器与右侧图标各自成块，hover 只提亮对应控件。
- **滑动开关**：轨道与滑块全用 CSS 绘制，与同行铅笔 / 竖三点同规格 `32×32`，开启态同图标色，间距 `--blai-switch-gap`。只有滑块位移动画，不铺按压底、不画 focus 描边：`11-feedback-states.css` 按压与 `02-controls.css` 焦点环对 `[class*="switch"]` 排除，各页 `:focus-visible`/`:focus-within` outline 已删；动态切换就地更新（`skipRender:true`），不走整块重建。三条宿主坑（FA 盖字号、checked 被压、隐藏 checkbox 热区同尺寸）见源码相邻注释。盾牌图标只用于酒馆页人设保护按钮，面板内人设开关不得改其 `<i>`。
- 占位提示字走 `--blai-input-placeholder = --text-secondary`（默认灰在 dark/dim 冷灰字段上对比仅 2.3~2.7:1 且显黄）。酒馆对 `.text_pole`/`textarea` 的 `::placeholder` 用 `--SmartThemeEmColor !important`，只在这些控件把该变量重定向到占位符令牌，不新增 `!important`。色温层级保持：dark `#1B1D23`→`#262A33`→`#31353E`，dim `#262A30`→`#31363E`→`#3B4048`，B-R 8~13、层级比 1.16~1.19。
- 交互反馈态：`01-palette.css` 的 `--blai-state-*` 是组件层唯一入口，按 hover/active/selected/primary/danger/row 分类，裸 `color-mix()` 只在令牌层。轻按钮 hover 走 `--blai-state-hover-bg`/`--blai-state-hover-ink`（仅 `@media (hover:hover)`），按下 `--blai-state-active-bg`，选中 `--blai-state-selected-active-bg`，主 / 危险按钮用同色加深令牌；active/focus/选中不包进 hover 查询。手机端一次性脉冲由 `pages/99-press-pulse.css` 用 `@property` 与 `--blai-active-bg` 逃生口接管，零新增 `!important`；规范见 [decisions-interaction-states.md](../decisions-interaction-states.md)。深色控件底只比容器微亮一档、沿用本主题色相：墨夜 `#31353E`、柔灰 `#3B4048`。
- 弹窗背景按语义分层：中小对话框卡片 `--bg-surface`，大工作区弹窗（编辑分组 / 子规则、全局提示词、深度清理、净化对比、已撤销改写）显式 `--bg-base`；提示词格式说明按对话框用容器色、内部块用画布底。不要把大弹窗的画布底带到普通对话框。
- 焦点态两类：普通字段常驻 1px `--blai-field-border`，focus 只把 `--blai-field-border-color` 换成 `--blai-field-focus-border`；`pages/99-field-focus.css` 必须最后加载，用变量覆盖页面级 `border: ... !important` 的透明占位边框，不再用外扩 ring / `border:0`，因此零位移。**仅字段内 UI 图标按钮**用 `--blai-focus-fill`（强调色 18% + 容器表面）铺满自身方块、不画描边。`.blai-native-select-trigger` 不做点击高亮；菜单项沿用 `--blai-state-selected-bg`。通用 outline 排除 `.blai-ai-icon-button`、`.blai-ai-embedded-button`、`.blai-native-select-trigger`、`.blai-preset-menu-item`。
- AI 连接区字段：输入框 / 下拉铺 `--blai-field-bg` + `--blai-control-radius`，字段本体与自绘下拉触发器同样常驻 1px 透明边框、聚焦换强调色；右侧眼睛 / 清空 / 保存 / 刷新 / ⋮ 是框外独立圆角控件；`.blai-ai-compound-control` / `.blai-ai-key-control` 外层只排列不铺色；模板保留 `.blai-ai-embedded-field` 让通用规则跳过，由 AI 页自己的 `:focus` 规则接管焦点色。第三方主题强声明通过 `--ui-color-sec` 重定向到 `--blai-field-bg`，复合内层 `--blai-surface-none`，不写裸 `!important`。`.pages` / `.page-panel` 保持 `--blai-surface-none` 让 `--bg-base` 透上。
- 自绘菜单三态统一走 `--blai-state-hover-bg`/`--blai-state-active-bg`/`--blai-state-selected-bg`（配套 ink）；`popover.js` 的 `THEME_VARS` 必须复制这组，否则 var 取不到值。不用实心 `--accent-color` + `--accent-contrast`（像原生 select）。AI 页 API 预设 / 模型由 `nativeSelectMenu.js` 包装，原生 select 只做数据锚点且 `display:none`。
- 图标为构建期内联 Lucide（CSS mask data URI，离线可用），格式 `<i class="blai-ico blai-ico-<名>" aria-hidden="true"></i>`；禁内联 `<svg>` / CSS 拼三角对勾 / 字符箭头。伪元素勾选与下拉箭头走同一组 mask token；新增图标先加生成器映射再跑构建，不手写生成文件；省略号只用竖向 `ellipsis-vertical`。
- 图标间距分三档：顶栏 / 卡片头部纯图标组用 `--blai-topbar-icon-gap`（8px）；编辑弹窗大图标组用 `--blai-icon-action-gap`（20px）+ `--blai-icon-action-inset`；连接配置右侧独立图标按钮盒 40px（左右各 8px 内边距），与字段 gap = `--blai-field-icon-gap`（8px），字形间距与顶栏同档；只改 gap 不改按钮盒会得到假间距。
- 字号只用 5 档 `--blai-fs-*`（数字别名 `--blai-font-*` 已删，档值见 [`docs/design/03-text-icon.md`](../design/03-text-icon.md)）。次级入口图标（AI chevron、消息 history）固定 `--blai-fs-entry-icon`（11px）不随手机放大；mask 图标必须放按钮内 `<i>`、hover 底色加外层容器，挂按钮自身用 `background` 简写会盖 `currentColor` 使其悬停消失。手机页内标签标题 `--blai-fs-body` + `--blai-weight-normal`。间距语义层（`03-scale.css`）：`--blai-canvas-pad`(12)、`--blai-panel-pad`、`--blai-panel-pad-tight`(10)、`--blai-panel-gap`、`--blai-column-gap`、`--blai-head-gap`(6)、`--blai-head-pad`(8)、`--blai-row-pad`(10)、`--blai-head-row-gap`（桌8/手6）、`--blai-feedback-update-gap`。弹窗底栏按钮统一读 `--blai-modal-btn-font-size`/`--blai-modal-btn-font-weight`/`--blai-modal-btn-pad`/`--blai-modal-btn-margin`/`--blai-modal-btn-height`。页面不写裸 `gap:14px`。
- 桌面滚动区：AI / 净化 / 工具 / 日志四页的 `.pages` padding 为 0，滚动视口铺满；内容留白统一走页面根容器 padding `--blai-canvas-pad`，随内容一起滚走。首页规则卡与日志正文沿用同一 token，不要在 `.pages` 上再设固定上下 padding。
- 视口高度走 `--blai-viewport-h`（`100vh` 回退、支持时 `100dvh`），适配手机端软键盘弹出时的视口变化；弹窗打开不自动聚焦输入框。
- 两栏统一 `minmax(0, 5fr) minmax(0, 3fr)`（两端都要 `minmax(0, ...)`）与 `align-items: stretch`，不退回 `start`；断点、`box-shadow`、`grid-template-columns`、`transform` 保留字面量是刻意的。

### 日志页与高亮的实现约束

实现约束详见 [`docs/design/`](../design/)（03-text-icon「字号与字重」、01-overlay「字段与占位符」）；本节只留关键约束。

查找区高亮态 `color: transparent` 与 token 颜色保留强声明（控件基线同属性带 `!important`，加特异性压不住）。

测试区命中高亮：overlay 叠在 textarea 之下，命中只把 `--blai-field-bg` 设为 `--blai-surface-none`；**可见文字与光标始终由 textarea 渲染**，overlay 文字（含 `<mark>`）一律 `color: transparent`、`mark` 不加水平 padding、只画底色块。反过来让 overlay 重画文字会因 mark padding 把字推离光标。overlay 与 textarea 边框 / 内边距必须完全一致，否则高亮块偏移。命中统计放测试框右上角。

**查找框（`#blai-modal-sub-target`）语法高亮**与此相反：textarea 文字转 `transparent`、**光标保留**（`caret-color`），彩色字由 `.blai-regex-highlight` 逐 token 重画。两层度量必须逐项一致：`font-size` 同弹窗 13px、`line-height` 同 `.blai-regex-input-wrap .blai-textarea` 的 **1.55**（非普通 textarea 的 1.5）、`font-weight` 一律 **normal**、各 token **只颜色区分禁加粗**（`\A`、`(?<=` 加粗会叠字）；两层 `border:0`、padding 同 `--blai-input-pad-area`、`word-break:normal`。旧写法补 1px padding 抵边框，DPR≠1 时边框缩 0.51px 致错位；实测量「光标 x − 前一字符右边缘 x」并注入 bold 反证。配对符号只加下划线（`text-decoration`，不改字形度量）、不铺背景，线色走专用 `--re-pair-underline`、厚 2px（1px 淡线在密集正则里看不清）；测试区命中底纹仍用直角（`border-radius:0`，跨行接缝不留缺口）。

配对高亮只在 `#blai-modal-sub-target` 真实 `click/keyup/select` 时调 `syncRegexBracketPairHighlight()`；打开弹窗 / 切模式 / 改开关 / 输入一律走无参 `renderRegexHighlightPreview()`，不读 `selectionStart`（刚 `.val()` 进去光标在开头符号会被误判贴括号）。

两个规则弹窗顶栏叉号统一 `.blai-modal-close-x`，走 `.blai-icon-btn` 的 `border:none` 基线，不再需要 `!important` 例外。各页样式按职责拆分在 `styles/pages/` 下，具体文件见 [style-map.md](style-map.md)。

### !important 例外登记

逐条台账与闸门上限见 [important-exceptions.md](important-exceptions.md)，拦截时按此核对。
