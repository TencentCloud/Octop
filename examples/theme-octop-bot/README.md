# Octop Bot 主题

[Octop Bot](https://github.com/alison-xx/octop-bot) 是基于 Octop 的 AI 团队客户端。这个主题把它的 Web 客户端装到 Octop 上：每位专家都是一个有形象的 Bot，可以一对一私聊、看流式回复，用角色模板新建 Bot，也能让 Chief 拉几位 Bot 建群；模型、连接器、IM 渠道、技能、知识库、记忆和定时任务都在同一个设置中心里管理，支持深浅色和手机浏览。登录灵策智算账号后，还能用 Bot 市场、和好友一起群聊，并让 Bot 用云电脑。

![Octop Bot 主题预览](preview.png)

## 三种连接方式

登录页先展示 Octop Bot 的演示工作区，点 **登录** 后选择连接哪里：

| 入口 | 去向 | 能用什么 |
|------|------|----------|
| **灵策智算账号** | 跳转 bot.lynxce.cn 登录 | 云端 Bot、群聊、Bot 市场、云电脑，多端同步 |
| **本机账号** | 这台 Octop 的用户名和密码（含滑块验证） | 和这台 Octop 上的专家私聊、用专家团队建群 |
| **云端实例** | 输入自己部署的 Octop Bot 地址，跳转过去登录 | 该实例的全部功能 |

用本机账号登录后：

- 侧栏列出你在这台 Octop 上的专家，名为 Chief 的专家排在最前，和每位专家的私聊走 Octop 原有的对话接口。侧栏分组和置顶保存在浏览器里。
- 每位专家以 Octop Bot 的形象出现：Chief 是八爪鱼，其他 Bot 按角色名或 ID 分配形象，和 Octop Bot 服务器的规则一致。在 Bot 资料里可以换形象，选择保存在浏览器里。
- Bot 资料里的「即将运行」读取 Octop 的定时任务，可以直接开关或删除。
- 群聊就是 Octop 的专家团队。跟 Chief 说「帮我建一个电商群，拉上资料研究员和内容编辑」，Chief 会建好团队，对话里出现「已创建群聊」，侧栏「群聊」里马上能点开；也可以从 **+ → 新建群聊** 选成员来建。群聊资料里可以改名、增减成员或删除群聊。
- Bot 市场、和好友一起的群聊需要 Octop Bot 服务器。入口照常显示，点开会提示登录灵策智算账号；侧栏也有一张可以关掉的提示卡。好友、用量、语音通话、手机 App、API Token，以及 Bot 资料里的资料库、电脑、侧聊、团队记忆和照片库先不显示。
- 账号菜单里可以 **登录灵策智算** 或 **连接云端实例**。管理员还可以 **切回 Octop 默认界面**，效果和在主题页选用 Octop Default 一样。

## 构建

需要 Git、Node.js 20+ 和 npm。脚本按 `build.py` 里固定的提交（`OCTOP_BOT_REF`）拉取 Octop Bot 源码，以 `VITE_OCTOP_THEME=1` 构建 Web 客户端，再打包：

```bash
uv run python examples/theme-octop-bot/build.py
```

已经有 Octop Bot 源码时，可以直接用它构建：

```bash
uv run python examples/theme-octop-bot/build.py --source ~/octop-bot
```

产物在 `examples/theme-octop-bot/build/`：

```text
build/
├── src/                    # 拉取的 Octop Bot 源码
├── octop-bot/              # 主题根目录，可直接拷到 ~/.octop/themes/octop-bot/
│   ├── theme.json
│   ├── preview.png
│   └── dist/
└── octop-bot-1.0.0.zip     # 在主题页上传
```

要跟进 Octop Bot 客户端的更新，把 `OCTOP_BOT_REF` 改成新的提交后重新构建。

## 安装

打开 **应用设置 → 主题**，点 **上传主题** 选择 ZIP，再点 **使用** 并刷新页面。要切回默认界面，在主题页选用 **Octop Default**，或在 Octop Bot 的账号菜单里点 **切回 Octop 默认界面**。
