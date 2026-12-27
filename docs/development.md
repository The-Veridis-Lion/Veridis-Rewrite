# 开发、分支与发布手册

> 类型：手册 | 状态：current | 最后核对：2026-12-27 | 适用：本文所在分支

本页只维护开发工作流。代码任务先走 [README 的任务路由](README.md#任务路由)，产品硬约束以根目录 AGENTS 和当前代码/测试为准。

## 项目形态

- SillyTavern / Luker 浏览器扩展；manifest 指向根 `index.js` 和 `style.css`。
- 原生 ES modules，无打包、转译、构建步骤或运行时 npm 依赖；`package.json` 只定义测试脚本。
- `vendor/` 是随仓库携带的本地库；`style.css` 通过 `@import` 组合 `styles/*.css`。
- 宿主文件只在根 `index.js` 导入；功能层经 `src/host/appContext.js` 访问宿主。

## 分支模型

- 开始前核对分支和工作区。开发、测试、文档和发布准备都在 `test` 分批提交。未经用户明确要求不推送。
- `dev` 仅发布。用户明确确认 `test` 测试完成并同意合并后，才按[发布流程](#发布流程)合入 `dev`。自动检查通过不能替代用户确认。
- `main` 仅作上游同步参考，保持只读。禁止修改、提交、reset 或 rebase。
- 需要吸收上游时，在 `test` 上普通 merge `main`，逐项判断“吸收 / test 已有 / 保留 test / 不采用”。不改写已有历史，禁止整提交 cherry-pick、全选 `ours`/`theirs` 或 force-push 共享分支。
- 仅在合并上游或追查决策时查阅 [D-020](decisions.md#d-020-分支与发布) 与 D-013。

吸收上游前核对双方 HEAD、共同祖先、工作区和 `main` 独有提交。按 `test` 的产品边界与数据保护要求处理冲突，复查最终差异。合并后运行完整检查，并在真实 Luker 验证宿主路径。

## 本地开发

- 建议 Node 20 或 22，与 CI 一致；不需要 `npm install`，测试命令见 [testing.md](testing.md#运行方式)。
- 将仓库放入宿主第三方扩展目录，或使用本地目录/junction；修改后由宿主重载，本项目不生成 `dist/`。
- 不修改真实 Luker/SillyTavern 目录中的其他文件来帮助测试。
- 模板由宿主 `renderExtensionTemplateAsync` 渲染；模板目录由 `src/host/extensionIdentity.js` 推导。

### 推荐规则升级

1. 修改 `rule set/Default rule set.json` 后执行 `node scripts/generate-builtin-rules.mjs` 同步 `src/presets/builtinRules.js`。推荐规则的 `builtinRulesVersion` 独立于导出格式和提示词协议。改规则时递增版本并更新界面说明和测试摘要。
2. 仅把核实过的旧版原厂规则摘要加入 `src/presets/builtin.js` 的 `previousRulesDigests`。摘要取 `stableStringify(rules)` 的 UTF-8 字节计算 SHA-256。运行 [builtin-preset](../tests/builtin-preset.mjs) 与 [preset-save-state](../tests/preset-save-state.mjs)。

自动升级只检查两类默认规则集，即没有版本号的记录，以及版本号为非负整数且低于当前版本的记录。提示词须匹配原厂，默认规则集有未保存改动时跳过。旧版缺原提示词则把版本标为 `null`，防止继承提示词后误升级。规则已是新版时可离线补版本号。替换旧规则须匹配已知摘要，异步返回后复核预设、版本、活动项、提示词、草稿和规则快照。无法核实时保留原配置供手动恢复。

## 代码组织与风格

- 按[修改导航](architecture.md#修改导航)定位职责和[共享工具](architecture.md#共享工具与-canonical-入口)。沿用 `src/<feature>/`，每个文件一个主要职责，新文件顶部用 `Owns ...` 说明边界。新增行为先补测试，不跨层写资源。
- 使用 ESM，源码 `.js`、测试 `.mjs`，4 空格、单引号、分号。文件名沿用 lowerCamelCase 或功能名，函数前缀沿用相邻模块的语义。
- 界面文案用中文，技术注释和测试名可用英文，保留已有职责注释。保持局部风格，不做无关格式化或批量重排。

## 设置与持久数据兼容

- 用户可见名称可以变化；内部设置 `ultimate_purifier*`、DOM id `blai-*`、消息 key `__blai_*` 不随意改名。
- 默认值集中在 `src/settings/defaults.js`，旧设置迁移和形状修复集中在 `src/settings/migration.js`。
- 新设置字段要考虑缺省值、旧预设归一、导出脱敏和 fake settings。规则集归属、提示词与推荐规则升级见[领域契约](architecture.md#不可破坏的领域契约) C-19、C-26、C-27。
- 修改 Diff 持久字段时按[硬边界](architecture.md#硬边界)第 4 条核对读写与迁移，回归范围见[陷阱索引](pitfalls.md#陷阱索引) P-15。

## 产品边界与隐私

- 不恢复已删除功能，不采用 main 的不同预设语义，具体边界见 [AGENTS.md](../AGENTS.md)。
- 诊断仅在本地查看、复制或导出，不上传。日志与持久诊断须屏蔽正文、凭据、自定义请求头和含查询参数的 URL。“AI 请求记录”的内存展示和手动导出范围见[硬边界](architecture.md#硬边界)第 10 条。
- 不提交真实聊天、私有预设、诊断正文或密钥；不得为减少请求而删除深度清理并发保护。

## 提交规范

- 按问题分批，沿用 Conventional Commits 和现有 scope，如 `fix(chat)`、`docs(testing)`。提交体写明边界、失败路径和验证，避免混入无关改动或依赖升级。
- 先跑相关回归，再执行 `npm test` 和 `git diff --check`。按[手工验收矩阵](testing.md#手工验收矩阵)核对受影响的宿主路径。结果如实记录，未执行项写“未实测”。

## 发布流程

1. 在 `test` 核对完整测试和手工验收结果。等待用户明确确认测试完成并同意合并，未获确认时保留在 `test`。
2. 在 `test` 更新 `manifest.json` 的 `version` 和简短 `update_note`，追加 [history.md](history.md) 版本节点。有决策变化时追加 [decisions.md](decisions.md)，并检查用户 README 与 current 手册。
3. 按提交规范复验后，在 `test` 创建 `chore(release): bump version to X` 提交。核对待发布差异和工作区，确保未混入未经用户验收的功能改动。
4. 将 `test` 合入 `dev`，核对发布结果，在 `dev` 的发布提交创建与 manifest 版本一致的 annotated tag，沿用当前签名配置。后续工作回到 `test`。
5. 仅在用户明确要求后推送发布分支和 tag、创建 GitHub Release。当前没有自动 release workflow。用户安装说明以根 README 为准，发布摘要以 manifest 和 GitHub Release 为准。

## 文档维护

按[更新触发](README.md#更新触发)判断需要同步的条目，改文档时执行[文档校验](README.md#校验)。
