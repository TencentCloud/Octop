# 专家工作台（Expert Workbench）示例插件应用

这是一个基于 Octop 插件 `apps` 规范开发的示例前端应用插件，用于在侧边栏「应用」分组中展示实时专家舰队状态大盘。

## 功能亮点

- **实时状态监控**：展示所有专家的当前状态（工作中 / 空闲待命 / 已停止）、活跃比例与最近活跃时间。
- **任务与负载统计**：汇总每个专家的 7 日执行任务数（请求数）、定时任务数（Cron Jobs）与 Token 消耗。
- **快捷交互**：支持按状态筛选与关键词搜索，一键跳转专家对话（`octop:navigate`），以及快速启动/停止专家。
- **宿主深度适配**：通过 `postMessage` 自动同步 Octop 深浅色主题与中英文语言，所有 API 调用均经由宿主代理，不接触主 JWT。

## 安装方式

### CLI 本地安装

```bash
octop plugin install ./examples/plugins/expert-workbench-app
```

### 或打成 ZIP 在管理后台上传安装

```bash
cd examples
zip -r expert-workbench-app.zip expert-workbench-app
```

安装并启用后：
- 管理员刷新页面即可在侧边栏「应用」分组看到 **专家工作台**；
- 管理员可在「用户管理 → 角色/用户权限」的「应用」分组中为普通用户勾选授权，用户也可在「自定义导航」中调整排序、分组或隐藏。
