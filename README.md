<p align="center">
  <img src="images/veridis-logo.svg" width="110" alt="Veridis Rewrite">
</p>

<h1 align="center">词汇映射 · Veridis Rewrite</h1>

<p align="center">
  <strong>让酒馆的回复，更接近你想看的文字。</strong><br>
  为 SillyTavern、VeridisTavern 与 TauriTavern 准备的文本净化与局部 AI 改写扩展。
</p>

<p align="center">
  <a href="#安装与更新">安装与更新</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="https://github.com/The-Veridis-Lion/Veridis-Rewrite/issues">问题反馈</a>
</p>

## 有哪些不一样？

- **不喜欢的表达，交给规则**：自动替换或删除反复出现的套话、用词和标点。不配置 AI 也能用。
- **需要理解语境时，再用 AI**：只处理命中规则的句子，不必把整条回复重新生成一遍。
- **每一处改动都能查看**：对照原文和处理后的文字，不喜欢的改动可以单独撤回。
- **旧内容也可以清理**：对已有聊天和关联世界书进行批量处理，先预览，满意后再应用。
- **不同角色，不同写法**：规则可分组保存、按需启停，也可以跟随角色或聊天预设切换。
- **不碰不想改的地方**：可以保护指定标签、用户输入、人设等内容。
- **记录与反馈都在一处**：日志页分运行日志、模型返回、清理诊断、提交反馈四个标签；工具页的版本信息每次打开自动检测更新。

## 把不喜欢的套话留在故事之外

把你不想再看到的表达写进规则，之后就不必每次手动编辑。普通规则直接处理，难以机械替换的句子则交给 AI 按上下文改写。

<p align="center"><img src="images/rewrite-rules.svg" width="960" alt="规则命中与局部改写示意"></p>

## 改了哪里，自己决定保不保留

打开消息旁的「净化对比」，就能看到具体哪里发生了变化。想保留原文时，可以只撤回这一处。已有聊天和关联世界书也可以通过「深度清理」批量预览和处理。

<p align="center"><img src="images/rewrite-review.svg" width="960" alt="净化对比、撤回和深度清理示意"></p>

## 给不同的故事准备不同规则

同一套写法不必适用于所有角色。你可以切换自己保存的预设，也可以按需导入推荐规则。AI 改写使用自己的模型连接，不会自动替换酒馆原本的聊天模型。

<p align="center"><img src="images/rewrite-presets.svg" width="960" alt="规则预设与 AI 连接管理示意"></p>

## 3.7.4 更新

- 规则搜索可按分组名查找；分组名完整显示，分组与规则缩进统一、左对齐，长文本按阅读顺序自然省略。
- 匹配测试区分柔和红删绿增，纯删除也能看到命中原文；撤回所选不再留下幻影反向替换。
- 日志页恢复「提交反馈」与右侧反馈栏，版本检测改为横排并每次启动自动检测；手机端日志页支持内容区左右滑动切页。
- AI 页「API 连接」精简开关与副标题，统一双端单行高度与桌面列宽；手机端按压反馈按主题明暗自适应。

## 3.7.2 更新

- 修复与双马尾同时使用时，AI 改写可能收不到正文的问题。
- 支持酒馆助手返回的分段正文。没有可用正文时保留原文，避免重复发送同一批请求。

## 3.7.1 更新

- 修复重复净化、旧痕迹与撤回时的坐标错位。
- 修复 think 与 UpdateVariable 区块的保护范围识别。
- 修复 AI 请求超时、重试与调试日志显示。

## 3.7.0 更新

- 首页可按需导入 23 组、303 条推荐规则，导入后不会自动启用。
- 新增 12 家供应商、17 个站点的连接选项，已有自定义接口照常使用。
- API 预设模式可选全局或独立：独立模式下提示词随规则预设、生成参数随 API 预设，不同规则与模型连接可以分别切换。
- 优化规则分组、批量操作、长文搜索、净化对比和深度清理，保留已有宿主兼容路径。

完整更新内容见 [CHANGELOG.md](CHANGELOG.md)。

## 安装与更新

1. 打开酒馆的「扩展」→「安装扩展」。
2. 粘贴下面的仓库地址，分支留空即可。

   ```text
   https://github.com/The-Veridis-Lion/Veridis-Rewrite
   ```

3. 安装后刷新酒馆，打开工具栏的「词汇映射」。

已经安装的用户，在扩展管理里更新并刷新即可。原有的规则和自定义连接无需重新导入。

### 第一次使用

在首页创建预设或按需导入推荐规则，选中你想用的规则即可。只想删除或替换文字，不用配置 AI。需要 AI 改写时，先安装并启用酒馆助手，再到「AI」页填写你自己的模型服务信息并开启相关规则。

## Contributors

<p align="center">
  <a href="https://github.com/The-Veridis-Lion"><img src="https://avatars.githubusercontent.com/u/272630202?v=4" width="64" height="64" alt="The-Veridis-Lion"></a>&nbsp;
  <a href="https://github.com/TwilitWind"><img src="https://avatars.githubusercontent.com/u/264949976?v=4" width="64" height="64" alt="TwilitWind"></a>&nbsp;
  <a href="https://github.com/qiyuebuyuan1993"><img src="https://avatars.githubusercontent.com/u/65844881?v=4" width="64" height="64" alt="qiyuebuyuan1993"></a>&nbsp;
  <a href="https://github.com/scftuestc"><img src="https://avatars.githubusercontent.com/u/90780918?v=4" width="64" height="64" alt="scftuestc"></a>
</p>
<p align="center">
  <a href="https://github.com/The-Veridis-Lion">The-Veridis-Lion</a> ·
  <a href="https://github.com/TwilitWind">TwilitWind</a> ·
  <a href="https://github.com/qiyuebuyuan1993">qiyuebuyuan1993</a> ·
  <a href="https://github.com/scftuestc">scftuestc</a>
</p>

相关贡献见 [GitHub Contributors](https://github.com/The-Veridis-Lion/Veridis-Rewrite/graphs/contributors) 和 [PR #19](https://github.com/The-Veridis-Lion/Veridis-Rewrite/pull/19)。

## License

原作者：Veridis。使用、修改和分发请遵守项目的 [LICENSE](LICENSE)。