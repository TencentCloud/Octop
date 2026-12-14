# 主题开发指南

主题是一套**完整的前端**，不是换肤样式。一次部署只有一个当前主题，所有用户、Web 控制台和桌面客户端都加载这一套静态资源。具备 `app_config` 权限的管理员可以安装、切换和删除主题。

English guide: [themes.md](themes.md).

---

## 切换当前主题

打开 **应用设置 → 主题**（`/admin/advanced?tab=themes`）。

- **使用** 会把 `~/.octop/config.json` 里的 `theme` 写成所选 id，刷新页面即生效，不用重启进程。
- **上传** 安装 `.zip`。**下载模板** 得到仓库里 `examples/theme-starter/` 的压缩包。
- **应用设置 → 应用配置** 里仍保留 `theme` 字段。保存不存在或不可用的 id 会被拒绝，打错字不会把正在使用的主题换掉。
- `OCTOP_THEME` 覆盖本次进程读到的文件值。设置了该变量时，主题页会提示并禁止在页面上切换。

内置主题 id 是 `default`，也就是随 Octop 发布的控制台。它不能删除，也不能被上传覆盖。

## 主题不可用时

配置的主题缺失、`theme.json` 或 `index.html` 不可用、或 `min_octop_version` 高于当前 Octop 时，**不会**悄悄退回 `default`。`theme` 保持原值，访问 `/` 得到说明原因的 503 页面。

恢复方式：把 `config.json` 的 `theme` 改回 `default`，或用 `OCTOP_THEME=default` 启动。没有可以绕过当前主题的公开地址。

## 安装位置

自定义主题放在 `~/.octop/themes/<id>/`（设置了 `OCTOP_HOME` 时用该目录）。目录名必须等于 `theme.json` 的 `id`。

```text
~/.octop/themes/my-theme/
├── theme.json
├── preview.png          # 可选
└── dist/
    └── index.html       # 必填，路径由 entry 指定
```

ZIP 打的是主题根目录（要带上 `theme.json`，不要只压 `dist/`）。限制：压缩包 100 MB、最多 5000 个条目、解压后 250 MB。路径穿越和符号链接会被拒绝。再次上传同一 id 会覆盖该主题。正在使用的主题和 `default` 不能删除。

### `theme.json`

| 字段 | 必填 | 说明 |
|------|------|------|
| `id` | 是 | 1–64 位，只含字母、数字、`.`、`_`、`-`。不能是 `default`，且必须与目录名一致 |
| `name` | 是 | 主题页上的名称 |
| `version` | 是 | 主题版本，例如 `1.0.0` |
| `entry` | 是 | 含有 `index.html` 的相对目录。不能含 `..` 或绝对路径。可以是 `.` |
| `author` | 否 | 卡片上的作者 |
| `description` | 否 | 卡片上的简介 |
| `min_octop_version` | 否 | 当前 Octop 版本更低时拒绝加载 |
| `preview` | 否 | 相对**主题根目录**（不是 `entry`）的图片：png、jpg、webp、gif、svg，最大 8 MB |

```json
{
  "id": "my-theme",
  "name": "My Theme",
  "version": "1.0.0",
  "entry": "dist",
  "author": "Your Name",
  "description": "自定义 Octop 前端。",
  "min_octop_version": "0.1.0",
  "preview": "preview.png"
}
```

## 用 Node.js 构建

能产出静态文件的工具链都可以。常用 Vite：`base` 设为 `"/"`，`build.outDir` 设为 `"dist"`，再把 `theme.json` 和 `preview.png` 放在 `dist/` **旁边**，不要放进 `dist/`。

```ts
// vite.config.ts
export default {
  base: "/",
  build: { outDir: "dist" },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8088",
      "/ws": { target: "ws://127.0.0.1:8088", ws: true },
    },
  },
};
```

把主题根目录拷到 `~/.octop/themes/<id>/`，或把这个根目录打成 zip 后在主题页上传。

Vite 开发服务器（默认 `:5173`）托管的是源码，不读 `config.json`。装好的主题要到 `octop run` 提供的 `http://127.0.0.1:8088/` 上看。

## 与后端的约定

下面这些前缀留给 Octop。其余路径如果不是真实文件，会回退到 `entry/index.html`，前端路由可以照常使用。

| 前缀 | 归属 |
|------|------|
| `/api/` | Octop HTTP API |
| `/ws` | Octop WebSocket |
| `/.well-known/` | Octop |

在 `config.json` 里打开 `"enable_api_docs": true` 后，用 `/api/docs` 看当前接口。需要登录的请求带 `Authorization: Bearer <token>`。内置控制台把令牌存在 `localStorage` 或 `sessionStorage` 的 `auth_token`。响应头里若有 `X-Octop-Access-Token`，用它替换本地令牌。

不要注册接管全站的 Service Worker。内置控制台会注册，缓存的 `index.html` 会让切换看起来没有生效。当前主题不是 `default` 且自己没有 `sw.js` 时，Octop 对 `/sw.js` 返回一段脚本：清掉 Cache Storage 并注销自己，其他浏览器下次请求 `/sw.js` 也会丢掉旧缓存。主题自带 `sw.js` 时仍使用主题自己的文件。

`index.html` 的 `Cache-Control` 是 `no-cache`。`assets/` 下带内容哈希的文件按不可变资源缓存。同级的 `.br` / `.gz` 会按 `Accept-Encoding` 协商。

## 管理接口

均需要 `app_config` 权限。

| 方法 | 路径 | 作用 |
|------|------|------|
| `GET` | `/api/admin/themes` | 已安装主题、当前 id，以及是否被 `OCTOP_THEME` 覆盖 |
| `PUT` | `/api/admin/themes/active` | 请求体 `{ "theme": "<id>" }`。不可用的 id 会被拒绝 |
| `POST` | `/api/admin/themes/upload` | 上传 ZIP |
| `DELETE` | `/api/admin/themes/{id}` | 删除未在使用的自定义主题 |
| `GET` | `/api/admin/themes/{id}/preview` | 预览图 |
| `GET` | `/api/admin/themes/template` | 下载模板 ZIP |

## 试用模板

```bash
mkdir -p ~/.octop/themes
cp -R examples/theme-starter ~/.octop/themes/theme-starter
```

在 **应用设置 → 主题** 里选用 **Octop Theme Starter**，然后刷新 `http://127.0.0.1:8088/`。

## 示例：Octop Bot

`examples/theme-octop-bot/` 把 [Octop Bot](https://github.com/alison-xx/octop-bot) 的 Web 客户端打包成主题：专家以 Bot 形象出现，可以私聊、新建 Bot，专家团队显示为群聊，并在同一个设置中心管理模型、连接器、技能、知识库和定时任务；登录灵策智算账号或连接云端 Octop Bot 实例后，还能用 Bot 市场、和好友一起群聊、云电脑。它演示了怎样按固定版本拉取另一个项目的前端并构建成主题，构建步骤见该目录的 README。
