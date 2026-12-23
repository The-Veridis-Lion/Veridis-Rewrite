# !important 例外台账

> 随包文档。这里记录「为什么必须保留这处 `!important`」，供构建闸门拦截时核对。常规样式写法与令牌见 [style-tokens.md](style-tokens.md)，实现约束见 [mechanics.md](mechanics.md)。

构建闸门按「相对基线的单次累计增量」设置 3 处上限：`+1~+2` 只记一行 info，不逐条 warn；达到 3 直接拦截并要求改写消除新增 `!important`。只有被拦截并确认无法用特异性 / token / `@layer` / 结构调整改写时，才在下表补一行，然后同步更新 `styles/quality-baseline.json` 的基线登记。

| 文件 | 选择器 / 属性 | 对抗对象 | 不能用 token / 特异性的原因 | 登记日期 |
| --- | --- | --- | --- | --- |
| `styles/pages/home/home-regex-highlight.css` | `.blai-regex-input-wrap .blai-textarea { border: 0 !important }` | `03-toasts.css` 给 `.blai-modal-shell .blai-textarea` 的 `border:var(--blai-border-1) solid var(--border-color) !important` | 同特异性，去掉 `!important` 就被基线压回 0.51px，与无边框高亮层差出 0.51px 偏移；token 会改到所有弹窗输入框 | 2026-12-03 |
| `styles/pages/ai/01-ai.css` | `#blai-ai-model-manage-close, .blai-ai-model-manage-delete { border: none !important; box-shadow: none !important }` | 主题对裸 `button` 的边框/阴影强声明 | 与既有叉号同类，提高特异性仍压不过；管理弹窗两个叉号必须无边框 | 2026-11-24 |
| `styles/components/01-entry.css` | `#qr--bar > .qr--buttons { width: auto !important }` | 酒馆 quick-reply 给脚本按钮组设 `width:100%` | 只改插件自身的组仍会被两侧满宽组挤到中间行；三组同属一行快捷按钮，必须统一按内容宽 | 2026-11-27 |
| `styles/base/00-reset.css` | 滚动条 `::-webkit-scrollbar-thumb` 及 `:vertical`/`:horizontal` 变体 `{ background-color: var(--blai-scrollbar-thumb) !important; box-shadow:none !important }`；track `{ background: ... !important }` | 酒馆全局 `::-webkit-scrollbar-thumb:vertical{background:var(--grey7070a)}` + `:hover` 轨道灰底；浮到 body 的下拉菜单实测被染成蓝紫 | 已排除：仅加颜色声明（被 :vertical 高特异性压过）、仅提特异性（方向伪类同分后加载者胜）、token 重定向（酒馆用固定变量非插件 token）。浏览器实测只有 `!important`+方向伪类能压住 | 2026-11-29 |
| `styles/base/00-reset.css` | 浮层自身 `.blai-feedback-area-options::-webkit-scrollbar-thumb` 等无空格选择器 + 方向变体 `{ background-color: ... !important; box-shadow:none !important }` | portal/popover 自身即滚动容器（overflow:auto），带空格的后代选择器匹配不到；酒馆 `:vertical` 把它染紫 | 已排除：带空格后代选择器（实测完全不作用于浮层自身）、提特异性（同分后加载者胜）。无空格 + `!important` + 方向伪类是浏览器实测唯一生效组合 | 2026-11-29 |
| `styles/base/00-reset.css` | `input[type=checkbox].blai-check-native` 基础态/选中态/`:focus-visible` 的 appearance、尺寸、边框、底色 `!important` | 酒馆 `input[type=checkbox]` 原生外观 + `:focus-visible` 主题色 outline | 已排除：提特异性（酒馆部分属性带 !important）、token（酒馆不读插件 token）。锁死 token 值才能真正不被主题覆盖 | 2026-11-29 |
| `styles/components/02-controls.css` | `:is(input:not([type=checkbox]):not([type=radio]), textarea, select):focus { border-color: var(--blai-border-highlight) !important }` | 酒馆对裸 `input/textarea:focus` 下 `border-color:主题色 !important`（实测反馈页 textarea 聚焦边框变紫） | 已排除：提特异性（对方也带 !important）、只设 box-shadow（实测出现强调色内环+宿主紫外框双色叠加） | 2026-11-29 |
| `styles/pages/ai/00-ai.css` | AI 设置页提示词展开框、字段内层控件的尺寸 / 底色 / 边框 `!important` | 酒馆对裸 `input/textarea/button` 的强声明；提示词展开框必须精确贴近容器，字段底色必须盖住主题注入色 | 已排除：提特异性（同分后加载者胜）、token 重定向（酒馆不读插件 token）；几何与底色锁死才能跨主题一致 | 2026-12-09 |
| `styles/pages/clean/clean-deep-shell.css` | 深度净化工作区与遮罩的 `background: var(--bg-base) !important` | 基础 `.blai-modal-shell` 的 `:not(#id)` 链特异性高于普通 ID 规则，去掉后顶栏与正文之间的空隙漏出遮罩色 | 已排除：提特异性（对方 `:not(#id)` 链更高）、token（问题在特异性不在取值） | 2026-12-09 |
| `styles/components/11-feedback-states.css` | 通用 active / 危险 active / 选中 active / 字段内 active 的 `background-color: var(--blai-state-*) !important` | 各页 hover 规则为压宿主裸 `button` 样式带 `!important`，同属性普通声明在按下的瞬间被 hover 压回 | 已排除：提特异性（hover 与 active 同元素同伪类，特异性无法分先后）、删 hover 强声明（宿主裸按钮会重新漏色）；active 必须双端可见，因此用同组强声明对齐 | 2026-12-10 |
| `styles/components/02-controls.css` | `.blai-primary-btn:active` / `.blai-plugin-dialog button.blai-danger-btn:active` 的 `background(...) !important` | 同页主按钮、危险按钮 hover 带 `!important`，按下会被悬停态覆盖 | 已排除：提特异性（同元素同伪类无法分优先级）、改 hover（宿主按钮底色会漏）；按下用同色加深令牌压住悬停态 | 2026-12-10 |
| `styles/pages/99-mobile.css` | `.blai-diff-related-mode .blai-diff-change:hover` 与 `.blai-diff-change-selected` 各保留一份 `outline/box-shadow !important` | hover 必须只在 `@media (hover:hover)` 生效，选中态要双端常驻；原合并规则在触屏会把 hover 高亮粘在已点元素上 | 已排除：合并选择器（触屏会粘滞）、只留选中态（桌面失去 hover 指向）；拆成两份强声明是唯一同时满足两端语义的写法 | 2026-12-10 |
| `styles/pages/home/home-rule-dialogs-detail.css` | `#blai-subrule-edit-modal .blai-subrule-back-btn { height/min-height: var(--blai-size-28) !important }` | 酒馆主题给 `.blai-icon-btn` 设 34px 高，把编辑子规则顶栏撑高 | 已排除：提特异性（宿主规则由主题样式后加载）、token（问题在尺寸覆盖不在取值）；补登记基线遗漏的 1 处 | 2026-12-10 |
| `styles/pages/99-mobile-split.css` | `#blai-feedback-workspace .blai-feedback-rail-toggle { border-radius: 0 !important }` | 宿主 `.text-btn` 在移动端给这枚伪标签按钮的圆角 | 浏览器实测去掉后计算值由 0px 变 6px，宿主圆角抢回；提特异性压不过宿主后加载规则，伪标签必须直角 | 2026-12-15 |
| `styles/pages/clean/clean-deep-preview.css` | `#blai-deep-clean-workspace .blai-deep-clean-preview-entry-bar h3 { font-weight: var(--blai-weight-normal) !important }` | `03-toasts.css` 的 `.blai-modal-shell h3 { font-weight: var(--blai-weight-bold) !important }` | 浏览器实测去掉后字重由 400 变 600（全局加粗抢回）；对方带 `!important`，普通声明与提特异性都压不过，条目名必须不加粗 | 2026-12-15 |
| `styles/pages/diff/02-diff-search.css` | `#blai-diff-modal .blai-diff-search-input::-webkit-search-cancel-button { display: none !important }` | webkit 内核对 `type=search` 的原生灰底叉号 | 只写 `appearance:none` 在部分 Chrome 版本仍露出原生叉号，必须叠 `display:none`；伪元素 display 计算值读不出，无法证明剥离零差异，保守保留 | 2026-12-15 |

新增条目时写明原因与已排除方案再登记这张表；不要只改 `styles/quality-baseline.json` 绕过闸门。
