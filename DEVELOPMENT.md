# 开发说明

面向改代码的人：环境、构建、闸门、提交与发布。运行形态与模块职责见 [ARCHITECTURE.md](ARCHITECTURE.md)，使用者说明见 [README.md](README.md)，版本差异见 [CHANGELOG.md](CHANGELOG.md)。

本文档是源码开发文档，不随发布包，所以可以完整记录构建、闸门、自查、调试与发布的工具和命令；路径按各自环境处理。随包文档只写结论，不写具体脚本路径。

## 环境

- SillyTavern 1.16.0；扩展目录 `data/<handle>/extensions/<folder>`，装的是源码直连副本。
- 无打包器、无 npm 依赖；Node 只用来跑共享脚本库 `sillytavern-extension-dev/scripts/code-audit/` 里的构建、闸门与自查脚本。
- `src/` 与 `templates/` 必须随扩展安装，不能只装产物。

## 构建

`style.css` 是产物，`styles/` 分文件是唯一真源。先按本机环境设置共享脚本库路径（下面用 `SCRIPTS` 代指 `sillytavern-extension-dev/scripts/code-audit`），在本插件根目录按序执行：

```bash
SCRIPTS="<本机共享脚本库>/scripts/code-audit"
node "$SCRIPTS/build-css.mjs" .     # 拼接压缩 + token 级等价校验 + sourcemap
node "$SCRIPTS/build-check.mjs" .   # 构建闸门，与上一命令独立，必须单独跑
```

`build-css.mjs` 在写产物前做 token 级等价校验：源码与产物 token 序列逐项相同，不一致即报错、不写文件。改 JS 后先做语法检查；跨模块导入名还要静态核对——ESM 漏写 `import` 不会被语法检查发现，只有运行到那条分支才报错。

改完 JS 跑静态自查（只读，只出线索）：

```bash
node "$SCRIPTS/project-audit.mjs" .        # 每类默认显示 8 条
node "$SCRIPTS/project-audit.mjs" . --all  # 看全部线索
```

它检查 import 路径与导出名、调用却没导入的函数、循环依赖、单入口渲染、事件未解绑、hover 与几何 API 冲突、`[hidden]` 被覆盖、双状态源、定时器未清理与文件体积。

## 构建闸门

`build-check.mjs` 的机械校验：

- 单文件体积超阈值 fail/warn；`src/` 下 `.js` 还有行数上限；花括号不平衡 fail（少 `}` 会把桌面规则吞进手机 `@media`）。
- `styles/` 下每个 `.css` 必须登记 `ORDER.json`，孤儿 fail；顶层只允许 tokens/base/components/layouts/pages，层级不得倒挂。
- 非 tokens 文件不许重定义刻度名；禁 `@import` / `@charset`；输入框不许透明底；tokens 外不许硬编码颜色。
- `!important` 相对 `styles/quality-baseline.json` 有 5 处预算：`+1~+5` 只记一行 info，`>5` 直接 fail。确需豁免时按 `docs/architecture/style-tokens.md`「!important 例外登记」写明原因并更新基线。
- 弹窗正文挂 `.blai-dialog-body-text`，移动端把普通 `p` 压到 note 档的规则按这个类排除。
- manifest 指向的 js/css 与根 `style.css` 必须存在且非空。

具体阈值以脚本为准，不在此抄数。

## 提交前

验证截图只放 `shots/current/`；每轮交付验证截图前先清空该目录旧图，再截本轮图。`temp/` 只放一次性脚本，用完删除；两者都不随包、不写入用户文档目录。

`.git/hooks/pre-commit` 调用仓库根目录的 `pre-commit-size.mjs`：暂存文件超过 30KB（约 5000 token）直接拒绝；`vendor/`、`images/`、`shots/`、`style.css`、`*.map`、lockfile 豁免。被拦就按职责拆文件，不压缩空白或改扩展名绕过；拆分方向见 [ARCHITECTURE.md](ARCHITECTURE.md) 与 [change-map.md](docs/architecture/change-map.md)。钩子脚本本身不入库，换机器从版本库取回脚本并重设。

## 发布

写入 GitHub（push、推 tag、建仓改名、API 写入、网页上传）需用户对当次版本明确同意；本地 `git add` / `git commit` 不需要。流程：本地完成并验证 → 给出仓库与分支、commit 标题、改动摘要、版本变化与不可逆操作 → 等明确同意 → 推送后校验远端与线上 `manifest.json`。

发布包只生成一个安装 zip：`Veridis-Rewrite-<version>.zip`，由仓库根目录的 `build-release.mjs` 生成，零依赖。源码以 GitHub 仓库为准，不另发源码 zip。

安装 zip 包含运行闭包和样式源码：`manifest.json`、声明的 js/css、`src/`、`templates/`、`vendor/`、`images/`、`styles/`、`README.md` / `ARCHITECTURE.md` / `CHANGELOG.md` / `LICENSE`、`docs/architecture/`。样式标准不变：`styles/` 是唯一真源，根 `style.css` 必须由 `styles/` 构建生成，禁止手改或写成 `@import` 外壳；`styles/` 随包用于开源查看与二次开发。

```bash
node build-release.mjs          # 默认输出到 ./dist/Veridis-Rewrite-<version>.zip
node build-release.mjs <输出目录>
```

打包前机械校验：manifest 入口、`src/` / `templates/` / `vendor/` / `images/` / `styles/` 非空，根 `style.css` 不得含 `@import`，所有相对 import / `new URL(..., import.meta.url)` / `templateIds` 都能在包内解析，且不含临时目录与文档外部工具路径。生成的 zip 不等同于 git 仓库，不要把 `dist/` 的产物提交或同步到装机副本。

交付前确认：先跑上面的构建与闸门命令，再生成 zip 并核对清单，最后才考虑是否发布到 GitHub。
