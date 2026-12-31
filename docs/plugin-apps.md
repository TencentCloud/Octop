# 插件应用（Plugin Apps）设计文档

> 状态：设计中（待评审后实施）
>
> 本文档定义 Octop 基于现有 `plugin.yaml` 插件体系扩展前端「应用（App）」能力的完整方案，涵盖清单规范、导航与自定义布局、用户权限、双渲染模式（`iframe` / `esm`）、鉴权与安全边界，以及仓库分工与实施计划。

---

## 1. 背景与目标

当前 Octop 的插件（见 [plugin-package.md](plugin-package.md)）主要面向 Agent 运行时能力（`tool`、`skill`、`hook`、`channel`），前端扩展仅限聊天消息内的工具结果卡片渲染（`ui/dist/`）。

本方案希望在**不另造一套安装/分发体系**的前提下，允许插件开发者通过现有插件包开发独立的前端「应用」，并由 Octop 统一挂载到侧边栏与主内容区展示：

- **复用插件载体**：复用 `plugin.yaml`、ZIP/市场安装、热重载、全局启停开关与用户组可见性（`RESOURCE_PLUGIN`）。
- **全局应用定位**：应用不绑定特定 Agent（未来专家模板集成插件目录时，只复用工具/技能等能力，不包含 `apps`）；宿主在打开应用时将当前选中的 `agentId` 作为上下文传入。
- **纯前端应用**：插件不新增自定义后端 HTTP 接口，应用通过 Octop 现有 `/api/...`（对话、工作区、知识库、工具等）完成业务交互。
- **一插件多应用、一应用一入口**：一个插件可声明多个 `app`，每个 `app` 对应侧边栏「应用」分组中的一个独立导航项。
- **支持自定义导航与用户权限**：已安装的插件应用可直接纳入侧边栏「自定义导航」排序/分组/隐藏，以及后台「用户/角色权限」的勾选分配。

---

## 2. 仓库边界与分层

按照 Octop 仓库边界（`AGENTS.md` Runtime Libraries）：

| 变更内容 | 所属仓库 | 说明 |
|----------|----------|------|
| `PluginManifest` 支持 `kind: app`（允许纯前端插件省略 `entry` / `setup(ctx)`） | `octop-harness` | 若插件本身是 `tool`/`skill` 等现有 `kind` 且附带 `apps`，则无需改 harness；仅纯前端 `kind: app` 插件需要 harness 放行清单校验 |
| `plugin.yaml` 中 `apps` 字段解析、应用列表 API、iframe 会话 Cookie 签发 | `Octop` (`infra/agents/plugins/`, `api/routers/plugins.py`) | 与现有 `parse_plugin_ui_meta` 一致，由 Octop 直接读取 `plugin.yaml` |
| 动态权限目录、角色/用户权限校验、侧边栏偏好校验 | `Octop` (`infra/users/permissions.py`, `infra/users/preferences.py`, `api/routers/users.py`) | 支持 `plugin_app:<plugin_id>:<app_id>` 权限与 `app:<plugin_id>:<app_id>` 导航 key |
| 侧边栏「应用」分组、自定义导航、权限选择器、`/apps/:pluginId/:appId/*` 容器 | `Octop` (`dashboard/src/`) | 同时支持 `iframe` 与 `esm` 两种渲染器 |

---

## 3. 插件清单规范（`plugin.yaml`）

在现有 `plugin.yaml` 中新增可选字段 `apps`（列表）。任意 `kind` 的插件均可声明 `apps`；纯前端应用插件可使用 `kind: app`（此时 `entry` 为可选，不要求 `main.py`）。

### 3.1 示例

```yaml
id: workspace-suite
version: 0.1.0
name: 工作台套件
description: 提供看板与文档预览两个前端应用
kind: app
icon: "🧩"
group: tools

apps:
  - id: kanban
    name: 任务看板
    labels:
      zh: 任务看板
      en: Kanban Board
    description: 基于工作区文件的轻量看板
    icon: kanban
    mode: iframe          # 可选，默认 iframe
    entry: ui/kanban/index.html
    order: 10

  - id: report
    name: 周报视图
    labels:
      zh: 周报视图
      en: Weekly Report
    icon: assets/report.svg
    mode: esm
    entry: ui/report/index.js
    order: 20
```

### 3.2 字段校验规则

| 字段 | 必填 | 类型 | 校验规则与默认值 |
|------|------|------|------------------|
| `id` | 是 | `string` | 匹配 `^[a-z0-9][a-z0-9_-]{0,47}$`；同一插件内不可重复 |
| `name` | 是 | `string` | 去除首尾空白后非空，最长 64 字符 |
| `labels` | 否 | `dict[str, str]` | 按 locale 匹配显示名（如 `zh`、`en`），缺省回退 `name` |
| `description` | 否 | `string` | 最长 256 字符 |
| `icon` | 否 | `string` | 支持：① 内置 Lucide 图标名（如 `kanban`、`layout-grid`、`blocks` 等）；② 短 emoji（≤4 字符）；③ 插件内相对图片路径（`.svg/.png/.webp/...`，禁止 `..`）。缺省 `blocks` |
| `mode` | 否 | `string` | `iframe`（默认）或 `esm`；非法值忽略该条目并记 warning 日志 |
| `entry` | 是 | `string` | 相对插件根目录的文件路径，禁止绝对路径和 `..`，且文件必须存在（位于插件根内；静态托管目录默认限定在插件根内已解析的合法路径） |
| `order` | 否 | `int` | 排序权重，默认 `100`；同权重按 `(plugin_id, app_id)` 升序 |

> **向后兼容**：现有工具卡片 `ui: { entry, manifest }` 保持不变，用于聊天内工具结果渲染；`apps` 专门用于独立页面级应用。

---

## 4. 导航、路由与「自定义导航」集成

### 4.1 路由设计

- **SPA 路由**：`/apps/:pluginId/:appId` 及 `/apps/:pluginId/:appId/*`
- **布局模式**：将 `/apps` 加入 `FULLSCREEN_PATHS`（`dashboard/src/routes/index.tsx`），右侧内容区无多余内边距、100% 铺满，保留左侧原生侧边栏。
- **选中态高亮**：`resolveSelectedKey(pathname)` 解析 `/apps/<pluginId>/<appId>...` 返回 `app:<pluginId>:<appId>`，保证刷新页面或深层子路径时侧边栏正确高亮。

### 4.2 侧边栏「应用」分组

- 新增内置导航分组 ID：`"apps"`（多语言标签：`nav.apps` → 中文「应用」/ 英文「Apps」）。
- 同步更新：
  - 后端：`src/octop/infra/users/preferences.py` 中 `_BUILTIN_SIDEBAR_GROUP_IDS` 增加 `"apps"`。
  - 前端：`dashboard/src/layouts/sidebarNav.tsx` 中 `BUILTIN_NAV_GROUP_IDS` 增加 `"apps"`。
- 导航项 Key 格式：`app:<plugin_id>:<app_id>`，正则校验：
  ```
  ^app:[a-z0-9][a-z0-9_-]{0,63}:[a-z0-9][a-z0-9_-]{0,47}$
  ```
- 分组默认位置：位于 `top`（聊天/专家/自动化/Token 统计）之后、`settings` 之前（或位于 `control` 之后，可在实现时确认具体视觉顺序）。
- **空态隐藏**：当用户没有任何可用 `app` 时，不渲染「应用」分组。

### 4.3 自定义导航（`SidebarNavCustomizer`）

- **偏好校验**：`preferences.py` 新增 `is_valid_sidebar_nav_key(key)`，除内置 `SIDEBAR_NAV_KEYS` 外，接受合法的 `app:<plugin_id>:<app_id>`。
- **拖拽与分组**：在自定义导航弹窗中，插件应用与内置菜单同等对待，用户可将其拖到任意分组（包括自定义分组）、调整顺序或隐藏。
- **新装应用的合并策略**（`dashboard/src/layouts/sidebarNavLayout.ts`）：
  - 当用户已有保存的 `sidebar_nav` 布局，新安装或新获得权限的 `app:*` 项若不在已保存列表中，**默认自动追加到 `apps` 分组**（若用户删除了 `apps` 分组则追加到顶层未分组区域），而不是静默归入隐藏列表。
  - 若用户在布局中显式保存了 `{ key: "app:...", hidden: true }`，则尊重隐藏设置。
- **卸载/停用保留**：插件临时停用或卸载时，`preservedPlacements` 保留用户曾保存的 `app:*` 排序位置，重新启用后可恢复原位。
- **热刷新**：管理员在插件管理页安装/卸载/启停插件后，触发前端自定义事件（如 `octop:plugin-apps-updated`），侧边栏与权限上下文无需整页刷新即可更新。

---

## 5. 用户权限与可见性设计

一个用户能否看到并打开某个插件应用，由**三层控制**共同决定（全部满足才可见）：

1. **插件全局启用**：`config.json` 中 `plugins.<plugin_id>.enabled` 不为 `false`。
2. **用户组可见性**：复用现有 `RESOURCE_PLUGIN` 访问控制（管理员及未配置组限制时默认放行，配置了组限制时按用户所属组过滤）。
3. **用户/角色模块权限**：纳入 Octop 现有的模块权限体系（`src/octop/infra/users/permissions.py`）。

### 5.1 动态权限 Key 规范

- 权限 Key 格式：`plugin_app:<plugin_id>:<app_id>`
- 权限校验规则：
  - `admin` 角色默认拥有全部已安装插件应用的访问权限（与现有 `user_has_permission` 一致）。
  - 非 `admin` 用户需在其 `user.permissions`（来自角色模板或用户单独勾选）中包含对应的 `plugin_app:<plugin_id>:<app_id>`。
- **合法性校验与卸载兼容**：
  - `validate_permission_keys(keys, *, valid_dynamic_keys=...)` 校验时，动态注入当前已安装的 `plugin_app:*` 集合，允许管理员在角色/用户表单中保存这些 Key。
  - 当插件卸载后，数据库中角色或用户已保存的旧 `plugin_app:<plugin_id>:<app_id>` 在读取与过滤时**静默跳过**，不会导致接口报错或影响其他权限保存。

### 5.2 权限目录 API 与前端权限选择器

- **`GET /api/users/permissions`**（`src/octop/api/routers/users.py`）：
  - 在返回静态 `PERMISSIONS` 之后，动态扫描 `server.plugin_manager` 中已安装且启用的插件应用，追加条目：
    ```json
    {
      "key": "plugin_app:workspace-suite:kanban",
      "category": "apps",
      "label": "任务看板",
      "page": "",
      "page_label": ""
    }
    ```
  - 按 `Accept-Language` 解析 `labels` 中的本地化名称。
- **角色/用户权限选择器**（`dashboard/src/pages/Admin/Users/permissionPickerLayout.ts`）：
  - 支持渲染 `category === "apps"` 的动态权限分组（「应用」），与「自定义导航」中的「应用」分组保持一致的层级和名称。
  - 在「新建用户」或「角色编辑」弹窗中，管理员可直接按单个应用粒度勾选/取消授权。
- **新装应用的默认授权策略**（待确认小细节）：
  - **推荐**：新装插件的应用默认仅 `admin` 可见，非管理员用户由管理员在「用户/角色权限」中按需勾选授权（符合最小权限原则，且与第三方插件可控发布一致）；若希望某个角色默认获得，可在角色模板中勾选。

---

## 6. 后端 API 设计

均挂载在现有 `/api/plugins` 路由下（`src/octop/api/routers/plugins.py`），遵循 thin router 原则，业务逻辑下沉到 `infra/agents/plugins/`。

| 方法与路径 | 鉴权 | 用途 |
|------------|------|------|
| `GET /api/plugins/apps` | `current_user` | 返回当前用户有权限访问的所有已启用插件应用列表（用于侧边栏、路由守卫与容器加载） |
| `POST /api/plugins/{plugin_id}/apps/{app_id}/session` | `current_user` + 应用权限校验 | 为 `iframe` 模式签发短期、路径受限的 HttpOnly Cookie，返回入口 URL |
| `GET /api/plugins/{plugin_id}/ui/{file_path:path}` | `current_user` **或** 合法的插件应用 Session Cookie | 托管插件静态资源（HTML/JS/CSS/图片/字体），复用路径穿越防护 |

### 6.1 `GET /api/plugins/apps` 响应示例

```json
{
  "apps": [
    {
      "key": "app:workspace-suite:kanban",
      "permission": "plugin_app:workspace-suite:kanban",
      "plugin_id": "workspace-suite",
      "app_id": "kanban",
      "name": "任务看板",
      "labels": { "zh": "任务看板", "en": "Kanban Board" },
      "description": "基于工作区文件的轻量看板",
      "icon": "kanban",
      "mode": "iframe",
      "entry": "ui/kanban/index.html",
      "asset_base_url": "/api/plugins/workspace-suite/ui/",
      "order": 10
    }
  ]
}
```

> 同时需要在 `GET /api/plugins` 返回的插件详情中补充 `apps` 摘要，方便管理员在「插件管理」页面看到该插件提供了哪些应用。

---

## 7. 双渲染模式、鉴权与安全边界

### 7.1 `iframe` 模式（默认）

#### 静态资源鉴权（解决直接 `<iframe src>` 401 问题）
浏览器加载 `<iframe src="/api/plugins/{plugin_id}/ui/...">` 时，不会自动附带 `Authorization: Bearer <token>`。

采用**路径受限的短期 HttpOnly Cookie** 方案：
1. 前端进入 `/apps/:pluginId/:appId` 时，先调用 `POST /api/plugins/{plugin_id}/apps/{app_id}/session`（携带主 Bearer Token）。
2. 后端验证：用户已登录 + 插件已启用 + 满足用户组可见性 + 拥有 `plugin_app:{plugin_id}:{app_id}` 权限。
3. 后端签发一个独立用途的短期签名 Token（HMAC/JWT，`purpose="plugin_app_asset"`，绑定 `user_id` + `plugin_id` + `app_id`，TTL 默认 30 分钟），通过 `Set-Cookie` 写入：
   - 名称：`octop_plugin_app_session`
   - `HttpOnly; SameSite=Strict; Path=/api/plugins/{plugin_id}/ui/`（HTTPS 下附加 `Secure`）
4. `GET /api/plugins/{plugin_id}/ui/{file_path:path}` 在没有 `Authorization` Header 时，校验该 Cookie 是否有效且 `plugin_id` 匹配，通过即返回静态文件；其他 `/api/*` 路由**完全不认这个 Cookie**。
5. 容器在 Cookie 临近过期前可静默续期，切换/卸载组件时不影响主登录态。

> **重要打包约定（单文件自包含 HTML）**：由于沙箱 `<iframe>` 未授予 `allow-same-origin`（处于 opaque origin `"null"`）且上述会话 Cookie 为 `SameSite=Strict`，浏览器仅在父页面导航加载入口 HTML 时附带 Cookie；HTML 内部引用的外部 `<link rel="stylesheet" href="./...">` 或 `<script src="./...">` 子资源请求不会携带该 Cookie 并会收到 `401`。因此 `iframe` 模式的入口文件应将 CSS/JS 内联打包为单文件自包含 HTML（参考内置示例 `examples/plugins/expert-workbench-app/ui/workbench/index.html` 与 `bundled/tailscale/ui/admin/index.html`）。

#### 沙箱与隔离
- `<iframe>` 渲染时显式开启沙箱：
  ```html
  <iframe
    src="/api/plugins/{pluginId}/ui/{entry}"
    sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"
    referrerpolicy="no-referrer"
  />
  ```
- **不赋予 `allow-same-origin`**：iframe 处于 opaque origin，无法读取宿主 `localStorage` 中的主 JWT，无法操作父窗口 DOM。
- **`allow-popups-to-escape-sandbox`**：插件用 `window.open` 打开的窗口是普通标签页，不继承 iframe 的沙箱。少了它，弹窗会沿用 opaque origin，第三方登录页（Google、Tailscale 等）的脚本会被 CORS 拦下，页面无法操作。代价是弹出的页面不再受沙箱约束，和用户点普通链接打开的新标签页一样；iframe 自身的隔离不变。
- 沙箱字符串定义在 `dashboard/src/pages/PluginAppPage/sandbox.ts`，改动它会影响所有 iframe 插件应用。
- 后端返回插件 HTML/静态文件时，附加 `X-Content-Type-Options: nosniff`；若需更严格防护，可附加基础 `Content-Security-Policy`（限制 `frame-ancestors 'self'`）。

#### 宿主 ↔ iframe `postMessage` 桥接协议

由于不开启 `allow-same-origin`，iframe 内发起 Octop API 调用统一通过宿主代理，所有消息以 `source === iframeRef.current?.contentWindow` 校验来源。

1. **握手与上下文同步**
   - iframe 加载完成后发送 `{ type: "octop:ready" }`。
   - 宿主收到后（以及主题/语言/当前 Agent/子路径变化时）向 iframe 推送：
     ```ts
     {
       type: "octop:host-context",
       theme: "light" | "dark",
       palette: string,
       customColor: string | null,
       locale: string,
       agentId: string | null,
       user: { id: number, username: string, role: string },
       pluginId: string,
       appId: string,
       subPath: string, // 当前 /apps/:pluginId/:appId 后的子路径
     }
     ```
2. **API 代理（`octop:api-request` → `octop:api-response`）**
   - iframe 发送：
     ```ts
     {
       type: "octop:api-request",
       requestId: string,
       path: string,        // 必须以 "/" 开头，不含 "://"，指向 /api/... 相对路径
       method?: string,     // GET / POST / PUT / PATCH / DELETE
       body?: unknown,
       responseType?: "json" | "dataUrl", // 默认 json；"dataUrl" 用于图片、音频等二进制响应（如 GET 头像、POST /api/voice/tts）
     }
     ```
   - 宿主校验 `path` 合法性（禁止访问敏感鉴权/管理端点，如 `/auth/login`、`/auth/password`、`/auth/mfa`、`/setup` 等黑名单），使用当前登录态代发请求，将结果回传：
     ```ts
     {
       type: "octop:api-response",
       requestId: string,
       ok: boolean,
       status: number,
       data?: unknown,
       error?: string,
     }
     ```
3. **路由导航（`octop:navigate`）**
   - 应用内部切换子路径时，可通知宿主更新浏览器 URL（`/apps/:pluginId/:appId/<subPath>`），或跳转到 Octop 内置页面（如 `/chat/:threadId`）：
     ```ts
     { type: "octop:navigate", path: string, replace?: boolean }
     ```

> 后续可提供一个轻量前端 SDK（`@octop/plugin-app-sdk` 或单文件 helper），封装上述 `postMessage` 细节，方便插件开发者直接 `const client = createOctopAppClient(); await client.request(...)`。

### 7.2 `esm` 模式

复用现有工具渲染器（`dashboard/src/plugins/toolRenderers/loader.ts`）的加载机制：

- 宿主通过带 Bearer Token 的 `fetch` 拉取 `entry`（自包含 ESM），经 `Blob URL` 动态 `import()` 加载。
- 宿主已挂载 `window.__OCTOP_REACT__` 与 `window.__OCTOP_JSX__`，插件构建时将 React external 化即可与宿主共享同一个 React 实例与主题 CSS 变量。
- 入口模块契约：
  ```ts
  export interface PluginAppHost {
    pluginId: string;
    appId: string;
    getContext(): PluginAppContext;
    subscribeContext(listener: (ctx: PluginAppContext) => void): () => void;
    request<T = unknown>(path: string, init?: RequestInit): Promise<T>;
    navigate(path: string, opts?: { replace?: boolean }): void;
  }

  // 插件导出默认 React 组件，或导出 setup(host) 返回组件
  export default function App(props: { host: PluginAppHost }): React.ReactNode;
  ```
- 外层包裹 `ErrorBoundary`，防止插件运行时异常导致整个 Dashboard 白屏。
- **安全提示**：`esm` 模式与宿主共享 JS 运行环境，仅适用于受信任插件；管理员在插件管理页安装/启用 `esm` 应用时应明确标注渲染模式。

---

## 8. 多实例（Cluster）与持久化注意事项

- 插件文件已通过现有 `PluginManager` 的 `ControlFileRepo.PLUGIN` 同步机制持久化到数据库，节点启动/重载时自动同步到 `~/.octop/plugins/<id>/`，`apps` 作为插件包内静态文件天然随插件同步。
- iframe Session Cookie 使用服务端的统一签名密钥（复用现有 JWT secret 派生子密钥，而非进程内存随机值），确保多副本部署下任意节点都能校验同一 Cookie。

---

## 9. 分阶段实施计划

| 阶段 | 内容 | 验证方式 |
|------|------|----------|
| **阶段 1：后端清单与 API** | 1. `infra/agents/plugins/` 解析 `plugin.yaml` 的 `apps` 字段与校验<br>2. 新增 `GET /api/plugins/apps` 与 `POST /api/plugins/{id}/apps/{app_id}/session`<br>3. `GET /api/plugins/{id}/ui/{path}` 支持受限 Session Cookie 校验<br>4. （若需纯前端 `kind: app`）同步在 `octop-harness` 放开 `kind: app` 与可选 `entry` | `uv run pytest tests/unit/agents/ tests/unit/api/`，验证清单解析、路径安全、Cookie 鉴权与跨插件隔离 |
| **阶段 2：权限与自定义导航后端** | 1. `infra/users/permissions.py` 与 `GET /api/users/permissions` 支持动态 `plugin_app:<pid>:<aid>` 权限<br>2. `infra/users/preferences.py` 支持 `"apps"` 内置分组与 `app:<pid>:<aid>` 导航 key | `uv run pytest tests/unit/users/`，验证动态权限分配、卸载平滑降级、偏好校验 |
| **阶段 3：前端导航、权限选择器与容器** | 1. 侧边栏接入 `GET /api/plugins/apps`，新增「应用」分组与热刷新事件<br>2. `sidebarNavLayout.ts` & `SidebarNavCustomizer.tsx` 支持 `app:*` 排序/分组/隐藏与新装自动展示<br>3. `permissionPickerLayout.ts` 支持「应用」动态权限勾选<br>4. 新增 `PluginAppPage`（`/apps/:pluginId/:appId/*`），实现 `iframe`（Cookie + 沙箱 + `postMessage` 代理）与 `esm` 双模式 | `cd dashboard && npx tsc -b && npx vitest run`，并用示例插件（分别含 iframe 与 esm 应用）端到端验证 |
| **阶段 4：文档与收尾** | 更新 `docs/plugin-package.md` 链接到本规范；全量跑通 `make all` 与 `make build-frontend` | `make all` 全绿 + Dashboard 构建成功 |

---

## 10. 待确认细节

在开始编码前，仅剩 2 个小细节可快速确认：

1. **新装插件应用的默认权限**：是否同意「默认仅管理员可见，非管理员需在用户/角色权限中勾选后可见」？还是希望新装应用默认对所有用户开放（类似 `BASELINE_PERMISSIONS`）？
2. **纯前端 `kind: app` 是否本期同步改 `octop-harness`**：
   - 若本期要支持不含 `main.py` 的纯前端插件包，需要先在 `octop-harness` 加 `kind: app` 并升版本号；
   - 若想先在 `Octop` 单仓库跑通，可先允许任意现有插件（如 `kind: tool` + 空 `setup`）声明 `apps`，后续再同步 `octop-harness` 放开 `kind: app`。
