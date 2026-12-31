# 项目模式与专家解耦架构设计

> 状态：Phase 1–3 核心架构已在 `feat/project-workspace` 分支落地  
> 基线分支：`feat/project-workspace`（Schema v34，`034_project_workspaces.sql`）

本文定义 Octop「项目模式」的演进架构：将 **项目（Workspace）** 与 **专家（Expert）** 彻底解耦，以统一后端抽象管理项目工作区，使对话支持 **可选关联专家**，并完整适配 **单机部署、单机多用户隔离部署、多副本集群部署** 等不同部署形态。

> **与 `docs/projects.md` 的关系**  
> 仓库中既有的 [`docs/projects.md`](./projects.md)（PR #2877）描述的是「共享项目作为 `agents.kind = 'project'` 存在」的早期方案，保留原样供历史对照。本文提出的是另一条更正交的演进路径：**项目是一等实体 `workspaces`，不复用 `agents` 表**；后续若需支持多人共享项目（可见范围、默认资源、共享任务流），可在本文模型上直接叠加（见 [第 6 节](#6-与多人共享项目能力的平滑演进)），无需把项目退回专家表。

---

## 目录

1. [概述与现状问题](#1-概述与现状问题)
2. [核心领域模型：三轴正交与控制权反转](#2-核心领域模型三轴正交与控制权反转)
3. [项目工作区存放与 Backend 抽象](#3-项目工作区存放与-backend-抽象)
4. [可选对话关联专家设计](#4-可选对话关联专家设计)
5. [多部署形态架构适配](#5-多部署形态架构适配)
6. [与多人共享项目能力的平滑演进](#6-与多人共享项目能力的平滑演进)
7. [分阶段落地路线与关键风险](#7-分阶段落地路线与关键风险)

---

## 1. 概述与现状问题

### 1.1 `feat/project-workspace` 已落地基线

当前分支已建立项目工作区的首版骨架：

- **数据层**：`src/octop/infra/db/migrations/034_project_workspaces.sql`（及 `.pg.sql`）新增 `workspaces` 表，并在 `threads` 表增加 `workspace_id`、`cwd` 列；Repository 位于 `src/octop/infra/db/repos/workspaces.py`。
- **API 层**：
  - `src/octop/api/routers/workspaces.py`：工作区 CRUD、排序与按 `workspace_id` 分组的侧栏树。
  - `src/octop/api/routers/workspace_files.py`：直连宿主机目录的文件浏览、编辑、上传、下载、预览与 Office 文档转换。
  - `src/octop/api/routers/workspace_git.py`：项目工作区 Git 状态/Diff/提交（直接构造 `HostGitTarget`）。
  - `src/octop/api/routers/terminal.py`：项目工作区终端（`/workspaces/{workspace_id}/terminal/*`）。
  - `src/octop/api/common/project_workspace.py`：路径合法性校验与专家兼容性校验。
- **能力判定与中间件**：
  - `src/octop/infra/backend/workspace_capability.py`：将专家后端分类为 `host_local`、`scoped_local`、`sandbox_isolated`。
  - `src/octop/infra/agents/middleware/project_workspace.py`：通过 `WORKSPACE_CWD_KEY` 在 turn 中注入 system prompt 提示。
- **前端**：`packages/dashboard/src/layouts/ProjectWorkspaceLayout/`（`projectStore.ts`、`WorkspaceEditorDialog.tsx`）与 `packages/dashboard/src/pages/Chat/hooks/useProjectChatWorkspace.ts`。

### 1.2 四个核心耦合与缺口

| 编号 | 问题 | 当前代码证据 | 影响 |
|------|------|--------------|------|
| 1 | **工作区硬编码宿主机目录** | `workspaces.path` 为单一本机路径；`workspace_files.py`、`workspace_git.py`、`terminal.py` 直接操作宿主机磁盘 | 无法在容器/远程沙箱/对象存储中承载项目；K8s 多副本下各 Pod 看到的是彼此隔离的临时盘 `emptyDir` |
| 2 | **对话强绑定专家，且反过来受专家后端制约** | `threads.agent_id` 必填，聊天路由强绑 `/api/agents/{agent_id}/chat/ws`；`projectStore.ts` 必须选出一个 `running` 专家才能发起对话；`validate_agent_for_workspace_dir` 拒绝 Docker、CubeSandbox、OpenSandbox、E2B、S3/COS/PG 及越界 `bwrap` 专家 | 用户无法「打开项目直接聊」；专家配置了沙箱或远端存储就无法参与本地项目 |
| 3 | **运行时状态仍挂在专家目录下** | 聊天上传附件写入专家 Agent Home 的 `inbound/`（`project_workspace.py` 明确提示去读 `Agent Home/inbound`）；部分 checkpoint/session 落盘与专家 `workspace_dir` 绑定 | 项目对话无法脱离特定专家存在，也无法在不迁移专家目录的情况下切换专家或跨节点恢复 |
| 4 | **执行目录未接通底层 & 容器多用户隔离缺口** | `src/octop/infra/gateway/process/processor.py` 的 `_stamp_turn_project_workspace` 仅把 `WORKSPACE_CWD_KEY` 写入 `configurable` 给 middleware 拼提示词，未传递 `octop-harness` 实际切 `cwd` 与约束相对路径的 `ChatRequest.working_dir`（`octop-harness/src/octop_harness/working_dir.py`）；`src/octop/infra/users/resource_policy.py` 的 `effective_workspace_root_dir` 在 `running_in_container()` 为真时直接返回 `None` | 工具实际 `cwd` 与 prompt 声明不一致；多用户共享同一容器部署时，`workspace_root_dir` 策略失效，存在跨用户目录越界风险 |

### 1.3 设计目标与非目标

**目标**

1. **项目与专家解耦**：项目独立拥有工作区、存储/执行后端和项目级上下文；专家变为会话上的可选叠加层。
2. **工作区 Backend 化**：复用 Octop 既有 `storage_backends` 与 `octop-harness` 的 `BackendWorkspace` 抽象，统一文件、Git、终端和 Shell 执行能力。
3. **支持无专家对话与会话内切换专家**：同一项目内可以不开专家直接对话，也可以按需挂载/切换/解除专家而不丢失历史与项目文件。
4. **原生适配多种部署形态**：同一套领域模型通过策略配置覆盖单机、单机多用户隔离、多副本集群部署。

**非目标（本文不展开）**

- 不在本阶段强制替换既有「专家独立对话」（非项目模式）的路由与存储习惯。
- 不在本阶段实现完整的 Git 协作工作流、PR 评审、看板或工单系统。
- 不通过 NFS 跨多副本共享 `OCTOP_HOME`（仍严格遵守 [`docs/cluster_CN.md`](./cluster_CN.md) 的节点本地目录铁律）。

---

## 2. 核心领域模型：三轴正交与控制权反转

### 2.1 控制权反转

解耦的本质是 **控制权反转**：

- **旧模型**：对话 → 选定专家 → 专家决定后端与工作区 → 试图把项目目录塞进专家运行时。
- **新模型**：对话 → 归属项目 → **项目决定工作区与执行后端** → 可选叠加某个专家的人格与能力包。

```text
                    ┌───────────────────────────────────┐
                    │       Project (workspaces)        │
                    │  storage_kind / BackendWorkspace  │
                    │  Files · Git · Terminal · Shell   │
                    │  Project AGENTS.md · Memory       │
                    └─────────────────┬─────────────────┘
                                      │ 拥有执行底座与工作区
                                      ▼
┌───────────────────┐       ┌───────────────────┐       ┌───────────────────┐
│  Expert (agents)  │─ ─ ─ ▶│  Thread (threads) │◀──────│  Composer / Turn  │
│  可选 Profile 叠加 │ 0..1  │  workspace_id     │       │  Model / Temp KB  │
│  SOUL / Skills    │       │  expert_id?       │       │  Temp MCP/Skills  │
│  KB / MCP / Mem   │       │  History / Ckpt   │       │  Approval Policy  │
└───────────────────┘       └───────────────────┘       └───────────────────┘
```

### 2.2 三轴职责边界

| 维度 | 核心实体 | 负责拥有什么 | 明确不拥有什么 |
|------|----------|--------------|----------------|
| **项目** | `workspaces` | 工作区存储与执行后端（`BackendWorkspace`）、文件/Git/终端能力、项目元数据（标题、简介、置顶、排序）、项目级说明（如 `AGENTS.md` / `CLAUDE.md`）、项目级记忆、项目附件隔离区、（未来）项目可见范围与默认资源 | 不绑死某个专家；不假设底层一定是宿主机目录；不要求必须有 `default_agent_id` |
| **对话** | `threads` | 归属 `workspace_id`（可空，兼容无项目自由聊）、消息历史、LangGraph Checkpoint、产物清单、模型/审批覆盖设置、**可选的 `expert_id`** | 不依赖必须有专家才能发起对话；不把状态写入某专家的本地目录 |
| **专家** | `agents` | 人格与指令（`SOUL.md` / Prompt）、技能（Skills）、知识库、连接器/MCP、默认模型、审批偏好、专家自身长期记忆；以及**非项目独立聊天**时的默认后端 | 进入项目对话时，**不接管项目工作区**（`env_bound` 与 `external_runtime` 特殊专家除外，见 [4.3 节](#43-专家可移植性分级)） |

> **为什么不偷偷绑定 `general-assistant` 作为无专家兜底？**  
> `general-assistant` 本质上是普通专家，用户会修改它的 `SOUL.md`、技能、记忆甚至把它切到远程沙箱后端。若项目无专家时隐式回退到它，既违背解耦原则，也会在用户修改默认专家后意外改变所有「无专家项目对话」的行为。正确做法是在运行时提供干净、无状态的 **中立 Base Harness**（见 [4.2 节](#42-turnruntimecomposer-运行时装配)）。

---

## 3. 项目工作区存放与 Backend 抽象

Octop 已有完整的 `storage_backends` 配置体系与 `octop-harness` 的 `BackendWorkspace` 协议（参见 `src/octop/infra/backend/resolver.py` 与 [`docs/agent-backend-file-io.md`](./agent-backend-file-io.md)）。项目工作区不应继续维护另一套直连宿主机 `Path` 的文件/Git/终端实现，而应直接复用这套后端抽象。

### 3.1 `workspaces` 表结构演进

在保持 SQLite 与 PostgreSQL 双后端 schema 一致的前提下（遵循 [`docs/dev/database-and-runtime.md`](./dev/database-and-runtime.md) 的迁移规范），将 `034_project_workspaces` 中的单一 `path` 列演进为后端描述符：

```sql
-- 演进示意（实际落地时按当前未发布迁移号编写成对的 .sql / .pg.sql）
ALTER TABLE workspaces ADD COLUMN storage_kind TEXT NOT NULL DEFAULT 'host_dir';
    -- 取值: 'host_dir' | 'managed_local' | 'sandbox' | 'remote_storage' | 'bridge_dir'
ALTER TABLE workspaces ADD COLUMN storage_backend_name TEXT;
    -- 关联 storage_backends.name（用于 sandbox / remote_storage 等命名后端）
ALTER TABLE workspaces ADD COLUMN location TEXT NOT NULL DEFAULT '';
    -- storage_kind='host_dir'      -> 宿主机规范化绝对路径（与历史 path 一致）
    -- storage_kind='managed_local' -> 托管相对键或绝对路径
    -- storage_kind='sandbox'       -> 沙箱内工作区路径，如 /workspaces/{workspace_id}
    -- storage_kind='remote_storage'-> 对象前缀，如 projects/{workspace_id}/
    -- storage_kind='bridge_dir'    -> bridge_id + 远端目录描述
ALTER TABLE workspaces ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}';
    -- 存储后端覆盖参数（如 sandbox_scope、镜像模板覆盖、ephemeral_sandbox_backend 等）
ALTER TABLE workspaces ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private';
    -- 预留：为第 6 节多人共享项目预留 ('private' | 'all' | 'groups')
```

**老数据兼容策略**：
- 保留 `path` 列或将其值镜像至 `location`（过渡期双写 / 读回退），迁移时已有记录自动视为 `storage_kind = 'host_dir'`、`location = path`。
- 原有唯一索引 `uq_workspaces_user_active_path` 演进为按 `(user_id, storage_kind, COALESCE(storage_backend_name, ''), location) WHERE deleted_at IS NULL` 约束，避免不同存储后端下的同路径字符串冲突。

### 3.2 五类工作区存储类型

| `storage_kind` | 物理存放位置 | 适用场景 | 执行 / Git / Terminal 能力 | 集群共享 |
|----------------|--------------|----------|-----------------------------|----------|
| **`host_dir`** | 宿主机已有目录（如 `/Users/alice/repo/app`） | 单机开发、桌面端零拷贝直接操作本地代码库 | 原生 `HarnessLocalShellBackend`、`HostGitTarget`、Host PTY | 否（绑定单机） |
| **`managed_local`** | 平台在受控目录下自动创建（如 `{user_root}/projects/{workspace_id}/`） | 单机免手动选目录；单机多用户轻隔离部署（配合项目级 `bwrap` jail） | `BubbledLocalShellBackend`（Linux+bwrap）或 `HarnessLocalShellBackend`、受限 Git/PTY | 否（除非挂载 RWX 存储，见 5.4） |
| **`sandbox`** | `docker`、`opensandbox`、`cubesandbox`、`e2b_compat` 等沙箱内工作区 | 强隔离多租户、多副本集群代码型项目 | 沙箱 FS、`SandboxGitTarget`、容器/远程 exec PTY | 远程沙箱：**是**；本地 Docker：否 |
| **`remote_storage`** | `s3`、`cos`、`oss`、`obs`、`tos`、`postgres`（前缀 `projects/{workspace_id}/`） | 文档/资料/知识协作型项目，低成本持久化与备份 | 文件读写/预览完整；Git/Shell/Terminal 默认关闭，或**按需挂接 Ephemeral 沙箱**同步执行 | **是** |
| **`bridge_dir`**（预留） | 用户本机目录，经 Bridge/ACP 反向代理暴露给云端控制面 | 混合形态：Octop 部署在云端，操作开发者本地仓库 | 经 Bridge 转发文件/Git/执行命令 | 视桥接端在线状态 |

#### 沙箱作用域扩展：`sandbox_scope = project`

现有沙箱后端（`docker`、`cubesandbox`、`e2b_compat`）支持 `agent` 与 `user` 两种持久化作用域（参见 [`docs/agent-backend-file-io.md`](./agent-backend-file-io.md) §13）。解耦后需要引入项目维度：

- **`project`（推荐默认）**：按 `workspace_id` 命名与复用持久化沙箱（如 Docker `{prefix}_project_{workspace_id}`、Cube/E2B `octop_scope = "project"`、`octop_project = workspace_id`）。容器/沙箱重建时通过命名 Volume（Docker）或平台持久化快照（Cube/E2B）保活项目文件；**删除项目默认只软删元信息，显式销毁才删除沙箱与文件**。
- **`user` + 项目子目录**：同用户多项目共享一个用户级沙箱，各项目落在 `/workspaces/{workspace_id}` 子目录下，适合成本敏感且同用户互信的多租户场景。
- **跨副本锁**：多节点同时首次打开同一 `project` 沙箱时，必须复用既有托管锁（如 `OCTOP_CUBESANDBOX_LOCK_DSN`、`OCTOP_E2B_COMPAT_LOCK_DSN`）确保不会重复创建两个沙箱实例。

### 3.3 `ProjectWorkspaceResolver` 与能力契约

新增统一解析器 `src/octop/infra/backend/project_workspace_resolver.py`（名称可在实现时按仓库惯例微调），输入 `WorkspaceRow` 与部署策略，输出：

- `workspace: BackendWorkspace`：供 Runtime 与 HTTP 文件接口统一调用的内容 I/O 实例。
- `capabilities: WorkspaceCapabilities`：供前后端协商 UI 展示与 API 放行。

```python
@dataclass(frozen=True)
class WorkspaceCapabilities:
    storage_kind: str
    can_browse_files: bool      # 文件树、读取、编辑、上传、下载、预览
    can_write_files: bool       # 是否允许修改项目文件（只读/无写权限控制）
    can_exec_shell: bool        # Agent 是否可执行 shell 命令
    can_git: bool               # Git 状态、Diff、提交、历史
    can_terminal: bool          # 交互式 PTY 终端
    is_cluster_shared: bool     # 多副本/Pod 间是否共享同一真相源
    execution_mode: Literal["host", "bwrap_jail", "sandbox", "ephemeral_sandbox", "none"]
```

三个现有直连宿主机磁盘的路由随之统一收口：

1. **`src/octop/api/routers/workspace_files.py`**
   - 移除直接 `os.scandir` / `Path.read_bytes` / `Path.write_bytes` / `shutil.move` 等宿主磁盘假设，全部经 `BackendWorkspace` 协议执行。
   - `host_dir` / `managed_local` 下路径逃逸与符号链接检查继续由底层本地后端与安全校验负责。
   - `remote_storage` / `sandbox` 场景下天然复用同一套 API 契约。
2. **`src/octop/api/routers/workspace_git.py`**
   - 按 `capabilities.execution_mode` 分派到既有 `HostGitTarget`（`host_dir` / `managed_local`）或 `SandboxGitTarget`（`sandbox`）。
   - `remote_storage` 且未挂载执行沙箱时，`can_git = False`，前端自动隐藏 Git 面板并给出清晰提示。
3. **`src/octop/api/routers/terminal.py`**
   - 按 `execution_mode` 分派到 Host PTY 或 Sandbox exec PTY（如 Docker/远程沙箱终端协议）。
   - `execution_mode = "none"`（纯对象存储）时返回明确能力错误，前端提示「为项目绑定执行环境后可用终端」。

### 3.4 非工作区内容数据的存放边界

解耦的关键红线：**任何项目对话产生的状态，都不得再写入 `~/.octop/agents/<agent_id>/`**。

| 数据类型 | 旧存放位置 | 新存放位置 | 设计说明 |
|----------|------------|------------|----------|
| **LangGraph Checkpoint** | 绑定专家本地 `workspace_dir` | 按 `thread_id` 存控制面数据库（SQLite Checkpointer / PostgreSQL Checkpointer） | 支持无专家对话、会话内切换专家、集群跨节点恢复 |
| **对话上传附件** | `{agent_home}/inbound/` | 项目作用域隔离区：<br>• `host_dir`：优先放宿主托管元数据区 `{OCTOP_HOME}/project-data/{workspace_id}/inbound/`（避免污染用户 Git 仓库）；或按需放 `{workspace}/.octop/inbound/` 并自动写入 `.git/info/exclude`<br>• `managed_local` / `sandbox`：工作区内 `.octop/inbound/`<br>• `remote_storage`：同一存储后端的 `.octop/inbound/` 前缀 | 与具体专家彻底解耦；`ProjectWorkspaceMiddleware` 注入的附件提示改为项目附件区路径；用户显式上传到项目文件夹仍走 `/workspaces/{id}/upload` |
| **上下文压缩 Offload 历史** | 专家 `.octop/conversation_history/` | 项目/线程作用域 `.octop/conversation_history/{thread_id}.md` | 避免与专家个人对话混淆，集群下可随项目后端或 DB 持久化 |
| **项目级记忆** | 无（借用专家记忆） | 按 `workspace_id` 隔离：单机 SQLite / 集群 PostgreSQL schema `project_{workspace_id}`（或独立命名空间） | 项目内所有对话共享同一份项目记忆，不因切换专家而断裂或串味 |
| **项目级规则文件** | 无统一约定 | 项目工作区根目录 `AGENTS.md` / `CLAUDE.md`（存在时自动读取注入） | 无专家时也有完整的项目背景与规范约束 |

---

## 4. 可选对话关联专家设计

### 4.1 数据模型与 API 路由演进

#### `threads` 表调整

```sql
-- 1. 允许无专家对话：历史 agent_id 逐步转为可空，或显式引入 expert_id
--    过渡期建议：保留 agent_id 兼容非项目路由；新增 expert_id 表示项目对话当前关联的可选专家
ALTER TABLE threads ADD COLUMN expert_id TEXT;
-- 2. 记录项目工作区快照明细（防止后续项目位置变更影响历史追溯）
ALTER TABLE threads ADD COLUMN workspace_snapshot_json TEXT;
```

- **非项目对话**（专家独立聊天）：保持 `workspace_id IS NULL`，`agent_id` 必填，走既有 `/api/agents/{agent_id}/chat/ws`。
- **项目对话（无专家）**：`workspace_id` 必填，`expert_id IS NULL`（过渡期若底层表尚要求 `agent_id NOT NULL`，仅在迁移阶段允许临时占位，Phase 1 目标是解除 `NOT NULL` 约束）。
- **项目对话（已关联专家）**：`workspace_id` 必填，`expert_id = <agent_id>`。

#### `workspaces.default_agent_id` 语义降级

- 仅作为 **UI 新建对话时的可选预选专家**（默认为空，表示「无专家」）。
- **取消** `create_workspace` / `patch_workspace` 中 `validate_agent_for_workspace_dir` 的强兼容性拦截（除非用户显式选了 `external_runtime` 且希望直接以项目目录启动外部进程，见 [4.3 节](#43-专家可移植性分级)）。

#### 聊天入口路由

新增项目/线程级对话端点，解除 URL 对 `agent_id` 的强依赖：

- `WS /api/workspaces/{workspace_id}/chat/ws`（新建或续聊项目对话，请求体携带可选 `thread_id` 与可选 `expert_id`）
- `PATCH /api/threads/{thread_id}/expert`（在既有项目对话中绑定、切换或解除 `expert_id`，不影响 `thread_id` 与消息历史）
- 既有 `WS /api/agents/{agent_id}/chat/ws` 保持完全兼容；当其携带 `workspace_id` 时，内部复用同一套 `TurnRuntimeComposer` 装配逻辑。

### 4.2 `TurnRuntimeComposer` 运行时装配

不再为每个「项目 × 专家」组合创建独立的持久化 Agent 目录或拷贝文件，而是在 Turn 调度时动态装配：

```text
                    ┌──────────────────────────────┐
                    │   Project BackendWorkspace   │  ← 由 workspaces 解析（决定 FS / Shell / Git / cwd）
                    └──────────────┬───────────────┘
                                   │ 注入为唯一执行底座
                                   ▼
┌────────────────────┐    ┌──────────────────┐    ┌──────────────────────────────┐
│ Optional Expert X  │───▶│  TurnRuntime     │◀───│ Thread & Composer Overrides  │
│ (expert_id != None)│    │    Composer      │    │ · 模型 / 推理档位             │
│ · SOUL / Prompt    │    │  (动态组装图配置) │    │ · 本轮临时 KB / MCP / Skills  │
│ · 只读 Skills 视图  │    └────────┬─────────┘    │ · HITL 审批策略               │
│ · 默认模型/KB/MCP   │             │              └──────────────────────────────┘
│ · 只读专家 Memory   │             ▼
└────────────────────┘    ┌──────────────────┐
                          │   HarnessAgent   │
                          │ (复用轻量运行时池) │
                          └──────────────────┘
```

#### 模式 A：未关联专家（`expert_id = None`）

- **运行时**：启动或复用轻量的 **中立 Base Harness**，直接挂载项目的 `BackendWorkspace`。
- **System Prompt**：通用极简助手指令 + 项目工作区路径与附件区提示 + 项目根目录的 `AGENTS.md` / `CLAUDE.md`（若存在）。
- **工具集**：项目工作区能力（文件读写、Shell 执行等，受 `WorkspaceCapabilities` 裁剪）+ 时间/基础内置工具 + 用户在 Composer 本轮显式勾选的知识库、连接器/MCP、已启用全局技能。
- **记忆**：仅读写当前项目的 **项目记忆**。
- **用户心智**：类似打开一个干净的 IDE / CLI 项目会话，零专家配置负担。

#### 模式 B：关联了专家（`expert_id = X`）

执行底座依然是项目的 `BackendWorkspace`（`root_dir` / `workspace_dir` 对齐项目，从根本上解决此前 `processor.py` 只拼 prompt 不切 `cwd` 的问题），从专家 `X` 动态叠加以下配置层：

| 叠加项 | 叠加策略 | 关键约束 |
|--------|----------|----------|
| **SOUL / 系统指令** | 将专家 `X` 的 `SOUL.md` / 人格提示作为叠加层注入到项目基础指令之上 | 不覆盖项目根目录的 `AGENTS.md` 规范，冲突时项目级工程约束优先 |
| **Skills（技能）** | **严禁复制到项目工作区**（防止污染用户代码库）。通过 `CompositeBackend` 只读路由（如 `/.octop/expert_skills/`）或直接从 `skill_packages` 数据库/专家目录只读挂载 | 技能脚本执行仍落在项目工作区上下文，但只读源与项目文件物理隔离 |
| **模型** | 专家默认模型作为缺省值 | 若对话或本轮 Composer 已指定模型，以用户选择为准 |
| **知识库 & 连接器/MCP** | 专家绑定资源作为默认层，叠加用户在 Composer 中临时选中的资源 | 权限校验复用现有规则（他人共享专家时按当前用户可见范围过滤；后续接入共享项目模式时可再叠加项目主人默认层） |
| **记忆（Memory）** | **分层读写**：<br>• 项目记忆（`project_{workspace_id}`）：**可读写**<br>• 专家记忆（`agent_{expert_id}`）：**默认只读召回** | 防止把项目私有代码/机密写回专家全局记忆导致跨项目泄露；后续可提供显式开关允许「沉淀至专家经验」 |

### 4.3 专家可移植性分级

大多数专家本质上是「指令 + 技能 + 知识库 + 连接器」的配置包，与自身默认存储后端无关。仅少数强绑定外部运行时的专家需要区分可移植性（可在 `agents.config_json` 中显式标记 `portability`，默认自动推断）：

| 等级 | 典型专家 | 判定规则 | 在项目模式中的行为 |
|------|----------|----------|--------------------|
| **`portable`**（绝大多数） | 普通专家（即使专家独立聊天时配了 Docker / COS / S3 / `bwrap`） | `kind == 'expert'` 且未标记强依赖特定环境镜像 | **直接关联项目对话**：执行底座使用项目的 `BackendWorkspace`，临时忽略专家自身的默认存储后端，彻底消除以往「后端不兼容无法选中」的问题 |
| **`env_bound`** | 强依赖特定自定义容器镜像/依赖链的专家（如嵌入式交叉编译、特定 CUDA 环境） | 显式配置 `portability: "env_bound"`（或专家声明了必需运行环境模板） | 前端提示环境需求；二选一：<br>1. 由项目主动采用该环境模板作为项目沙箱；<br>2. 不直接接管项目，改为通过 `ask_agent` 工具协同调用 |
| **`external_runtime`** | `managed`（外部 ACP 进程，如本地 CLI Agent）或 `bridge`（远端对端节点专家） | `kind == 'managed'` 或 `row.bridge == True` | • 本地 `managed` 仅在项目为 `host_dir` / `managed_local` 时，允许通过 `ChatRequest.working_dir` 传入项目目录直接工作<br>• 远端 `bridge` 专家不直接接管项目工作区，只能通过 `@专家` / `ask_agent` 协同调用 |

### 4.4 会话内切换专家与 `@专家` 协同

1. **会话内切换 / 解除专家**：
   - 在项目对话顶栏或输入框提供可选专家选择器（`无专家` / 选择任意可用专家）。
   - 切换或解除时：**保留同一个 `thread_id`、完整消息历史、项目文件与 LangGraph Checkpoint**；下一轮由 `TurnRuntimeComposer` 使用新的 `expert_id` 装配叠加层，并在时间线中插入一条轻量系统分隔提示（例如「已切换关联专家：代码审查专家」或「已解除专家关联，恢复默认项目对话」）。
2. **与单轮 `@专家` / `ask_agent` 正交并存**：
   - 即使当前对话处于「无专家」状态，或已关联专家 A，用户仍可在单条消息中 `@专家 B` 或由 Base Harness 通过 `ask_agent` 工具临时调用专家 B。
   - 被调用的专家以子任务/工具调用形式返回结果到当前项目线程，不改变当前线程的主关联 `expert_id`。

---

## 5. 多部署形态架构适配

不同部署形态在 **信任边界**（单人 vs 多租户）和 **存储/计算拓扑**（单机本地盘 vs 多节点无状态）上存在根本差异。建议引入统一的 **部署工作区策略（`DeploymentWorkspacePolicy`）**，由系统配置、运行环境探测（单机/容器/集群）和管理员 per-user `resource_policy` 共同决定：

- 允许创建的 `storage_kind` 集合；
- 默认新建项目使用的 `storage_kind`；
- 是否允许浏览器端自由填写宿主机绝对路径；
- 附件、Checkpoint 与记忆的物理落点。

### 5.1 部署形态总览矩阵

| 维度 | 单机部署（个人 / Desktop） | 单机多用户隔离部署（共享机 / 单容器多租户） | 多副本集群部署（K8s / 多 VM） | 混合形态（云端 + 本机） |
|------|----------------------------|---------------------------------------------|-------------------------------|-------------------------|
| **典型基础设施** | 单进程 + SQLite + 本机磁盘 | 单进程 + SQLite/PG + 多用户账号 | 多无状态 Pod（`emptyDir`）+ 共享 PostgreSQL（pgvector）+ Ingress Cookie Sticky | 云端控制面 + 本地 Bridge/ACP |
| **默认 `storage_kind`** | `host_dir`（直选本地文件夹） | `sandbox`（强隔离，推荐）或 `managed_local`（轻隔离） | 代码/全能：`sandbox`（远程）；文档/协作：`remote_storage` | `bridge_dir` |
| **是否开放自由 `host_dir`** | **开放** | **默认关闭**（仅受控根内或管理员白名单） | **严禁开放**（Pod 重建即丢且跨节点不可见） | 仅在用户本机侧解析 |
| **执行与隔离机制** | `HarnessLocalShellBackend` + 原生 Git/PTY | • 轻隔离：`managed_local` + **以项目目录为根的 `bwrap`**<br>• 强隔离：`docker`（`scope=project` 或 `user` 子目录） | • 远程沙箱：`cubesandbox` / `e2b_compat` / `opensandbox`（`scope=project`）<br>• 对象存储：纯文件，或按需拉起 ephemeral 沙箱 | 经 Bridge 转发至开发者本机 |
| **Checkpoint & 元数据** | SQLite | SQLite 或 PostgreSQL | **PostgreSQL**（含 PG Checkpointer） | 控制面 DB |
| **项目记忆** | SQLite（按 `workspace_id`） | SQLite / PG（按 `workspace_id`） | **PostgreSQL**（`project_{workspace_id}`） | 控制面 DB |
| **跨节点一致性 / 并发控制** | 进程内锁 | 进程内锁 + per-user/per-project 目录隔离 | DB lease（Thread Turn Lease）+ 沙箱分布式锁（`OCTOP_*_LOCK_DSN`）+ `OCTOP_AFFINITY` | Bridge 会话绑定 |

### 5.2 单机部署（个人 / Desktop / 单机开发）

- **首选方案**：`storage_kind = 'host_dir'`，直接挂载用户本机已有代码库，零拷贝、直接复用本机编译器/工具链与 `.git`。
- **备选方案**：`storage_kind = 'managed_local'`，在 `~/.octop/projects/{workspace_id}/` 自动创建目录，适合用户不想关心目录位置的轻量任务。
- **需要补齐的细节**：
  - 将 `BackendWorkspace` 的 `workspace_dir` / `root_dir` 直接对齐项目目录，消除当前 `processor.py` 只注入提示词而未真实切换 `cwd` 的问题（对于 `external_runtime` 本地 `managed` 专家，同步透传 `ChatRequest.working_dir`）。
  - 聊天附件默认写入 `~/.octop/project-data/{workspace_id}/inbound/`，避免污染用户 Git 工作树；如项目开启「随项目存放」，写入 `.octop/inbound/` 并自动追加到 `.git/info/exclude`。

### 5.3 单机多用户隔离部署（共享 Linux / 单容器多租户）

在多用户共用一台 Octop 实例时，**绝不能让普通用户随意输入宿主机路径**（如 `/etc`、`/data/users/other_user`）。提供两档隔离策略：

1. **轻隔离档（资源受限 / 内网可信团队）**
   - 禁用自由 `host_dir`，统一走 `managed_local`，路径强制规范在 `{user_workspace_root}/projects/{workspace_id}/`。
   - Linux 下启用 `BubbledLocalShellBackend`，将 **该项目目录作为 `bwrap` jail 的根目录**，同时限制 `workspace_files`、`workspace_git` 与 PTY 均不能逃逸出该目录。
2. **强隔离档（推荐生产多租户）**
   - 统一走 `storage_kind = 'sandbox'`（`docker` 后端）。
   - `sandbox_scope = 'project'` 为每个项目分配独立容器与命名 Volume（配额控制 `cpus` / `memory` / `pids_limit` / `allow_network`）；对成本敏感的场景可选 `sandbox_scope = 'user'` + 容器内 `/workspaces/{workspace_id}` 子目录。
   - **容器环境下必须保留 per-user 隔离策略（安全修复项）**：当前 `src/octop/infra/users/resource_policy.py` 的 `effective_workspace_root_dir()` 在 `running_in_container()` 为真时直接返回 `None`——这在「单用户独占容器」下合理，但在「多用户共享同一容器」下会直接废除 `workspace_root_dir` 隔离边界。需新增显式配置区分 `single_tenant_container` 与 `multi_tenant_container`，后者必须保留 per-user 根目录限制或强制只开放 `sandbox` 存储类型。

### 5.4 多副本集群部署（K8s / 多 VM + 共享 PostgreSQL）

对照 [`docs/cluster_CN.md`](./cluster_CN.md) 的现有架构约束，集群模式下每个 Pod 的本地盘是临时的 `emptyDir`，且不同 Pod 的 `OCTOP_HOME` 严禁共享：

1. **严禁使用 `host_dir` 与节点本地 `managed_local`**
   - `DeploymentWorkspacePolicy` 在集群模式（如检测到 `replica_mode = cluster` 或显式配置 `OCTOP_CLUSTER_MODE=true`）下直接禁用 `host_dir`，前端创建项目界面不展示宿主机路径选择器。
2. **两类推荐项目后端**
   - **代码 / 全能型项目（首选）**：`sandbox` + 远程持久化沙箱（`cubesandbox` / `e2b_compat` / `opensandbox`），使用 `sandbox_scope = 'project'`。任意 Pod 接到请求时通过同一个 `workspace_id` 连接到同一远端沙箱，并使用既有分布式锁（`OCTOP_CUBESANDBOX_LOCK_DSN` / `OCTOP_E2B_COMPAT_LOCK_DSN`）防并发建沙箱。
   - **文档 / 知识协作型项目**：`remote_storage`（`s3` / `cos` / `oss` / `postgres`），前缀为 `projects/{workspace_id}/`。零常驻算力成本、天然跨 Pod 一致、易备份。若某次对话确需执行代码/脚本，可按配置拉起 **Ephemeral 沙箱**（启动时同步项目前缀 → 执行 → 回写变更 → 销毁）。
   - **内网 K8s 可选变体（RWX PVC）**：若企业内网已具备 CephFS / CFS / NFS 等 RWX 共享存储，**仅允许**将「项目工作区根目录」单独挂载为 RWX PVC 供 `managed_local` 使用；**各 Pod 的 `OCTOP_HOME`（含 `feishu-dedup.sqlite`、`connector-cli` 登录态等）仍必须保持各自独立的本地盘**，严守 `cluster_CN.md` §4.1 的约束。
3. **全量状态入 PostgreSQL**
   - `workspaces`、`threads`、`thread_messages`、LangGraph Checkpoint、项目记忆（`project_{workspace_id}`）、`hitl_pending` 全部存于共享 PostgreSQL。
   - 当 `remote_storage` 使用 `postgres` 时，可直接复用同一数据库备份（`pg_dump`）。
4. **并发与粘性会话控制**
   - **保持入口 Cookie Sticky**：沿用 `cluster_CN.md` 的 Ingress `OCTOP_AFFINITY` cookie 机制，确保同一浏览器流式对话和本机内部 MCP 回调落到同一 Pod。
   - **新增 Thread Turn Lease**：复用 `src/octop/infra/db/lease.py`（`claim_lease_sql` / `renew_lease_sql` / `release_lease_sql`，90s 崩溃超时 + 30s 续期），为同一 `thread_id` 的执行回合增加单写者租约。即使发生浏览器刷新切 Pod、定时任务并发触发或多人同时向同一项目任务追问，也能防止两个 Pod 并发修改同一 Checkpoint 或同时写沙箱。
   - **未来演进（跨 Pod 实时推送）**：目前流式输出由持有回合的 Pod 本地 `WebSocketHub` 推送。若后续需要支持多用户在不同 Pod 上同时实时观看同一项目对话，可在 PG `LISTEN/NOTIFY` 或 Redis Pub/Sub 上增加一层跨 Pod 事件转发，而不必改变本设计的存储与运行时模型。

### 5.5 混合形态（云端控制面 + 本地目录）

预留 `storage_kind = 'bridge_dir'` 扩展点：控制面、账户、项目元数据与对话历史托管在云端，而实际文件 I/O、Git 与命令执行经既有 Bridge / ACP 通道转发到开发者本机。前端与 `TurnRuntimeComposer` 面向统一的 `BackendWorkspace` 和 `WorkspaceCapabilities` 编程，无需感知底层是否经过桥接。

---

## 6. 与多人共享项目能力的平滑演进

采用本文的三轴正交模型后，若后续要落地 [`docs/projects.md`](./projects.md) 所规划的多人共享项目能力，只需在 `workspaces` 上做轻量增量扩展，无需将项目塞回 `agents` 表：

1. **可见范围**：复用既有 `private` / `all` / `groups` 权限模型，作用于 `workspaces.visibility` 及分组关联表（不另建点名成员表）。
2. **共享任务流**：能打开项目的人可看到该项目下所有 `threads`、继续追问、处理待审批（复用现有 `hitl_pending` 与共享会话路径）。
3. **项目默认资源**：在 `workspaces` 上增加可选的项目级默认知识库与连接器配置，按项目主人身份授权，叠加在会话级资源之下。
4. **跨成员 × 跨专家协作**：因为工作区、附件、Checkpoint、项目记忆全部归属项目/DB 而非某个专家或个人目录，成员 A 可以用「无专家」发起任务，成员 B 可以在同一任务上挂接「审查专家」继续追问，整套模型天然闭环。

---

## 7. 分阶段落地路线与关键风险

### 7.1 三阶段路线图

| 阶段 | 核心目标 | 关键改动范围 | 完成与验证标准 |
|------|----------|--------------|----------------|
| **Phase 1：对话与专家运行时解耦**（最小可交付闭环） | 项目对话不再强绑专家，且无专家也能开聊 | • `threads` 新增 `expert_id` 可空支持（兼容既有 `agent_id`）<br>• 新增项目级聊天路由 `/api/workspaces/{id}/chat/ws` 与 `PATCH /api/threads/{id}/expert`<br>• 实现 `TurnRuntimeComposer`（Base Neutral Harness + `portable` 专家叠加层：SOUL、只读 Skills、KB/MCP、分层记忆）<br>• 项目对话 Checkpoint 与附件迁出 Agent Home，对齐 `cwd`<br>• `ProjectWorkspaceLayout` 支持「无专家」新建对话及会话内切换专家 | 1. 单机模式下可在无任何专家关联的情况下创建项目对话并正常读写项目文件、跑命令<br>2. 任意 `portable` 专家（含平时配置为 Docker/COS 的专家）都能直接关联本地项目工作区<br>3. 对话中途切换/解除专家，历史、Checkpoint、项目文件保持完整<br>4. 专家目录与项目 Git 树均不被对方污染 |
| **Phase 2：工作区 Backend 化与多用户隔离** | 摆脱宿主机目录硬编码，支持多用户安全隔离 | • `workspaces` 迁移增加 `storage_kind`、`storage_backend_name`、`location`、`config_json`、`visibility`<br>• 实现 `ProjectWorkspaceResolver` 与 `WorkspaceCapabilities`<br>• `workspace_files.py`、`workspace_git.py`、`terminal.py` 全面改为经 `BackendWorkspace` / `GitTarget` / PTY 抽象调用<br>• 扩展 `docker` 后端 `sandbox_scope = 'project'`，支持 `managed_local` 项目级 `bwrap`<br>• 修复 `resource_policy.py` 多租户容器下 `workspace_root_dir` 被跳过的问题 | 1. 同一套文件/Git/终端 API 可同时服务 `host_dir`、`managed_local`、`docker` 三种项目<br>2. 多用户共享同一容器部署时，用户 A 无法通过路径或终端访问用户 B 的项目目录<br>3. 老 `034` 工作区数据平滑迁移为 `host_dir` 无损可用 |
| **Phase 3：集群级持久化与分布式协同** | 无状态多 Pod 完整支持项目模式 | • `cubesandbox` / `e2b_compat` / `opensandbox` 补齐 `sandbox_scope = 'project'` 与分布式锁<br>• 支持 `remote_storage`（`s3` / `cos` / `postgres`）及可选按需 ephemeral 沙箱<br>• `DeploymentWorkspacePolicy` 在集群模式下自动禁用 `host_dir` 并切换默认后端<br>• 复用 `infra/db/lease.py` 实现 Thread Turn Lease；全量项目记忆与 Checkpoint 入 PostgreSQL | 1. 双副本/K8s 部署下，Pod A 创建的项目对话与文件，在 Pod A 重启或切到 Pod B 后可完整继续<br>2. 并发请求同一线程或同一项目首次拉起沙箱时，无双写与重复创建<br>3. 对象存储项目在无沙箱时可正常浏览/预览文件并优雅隐藏 Git/终端入口 |

### 7.2 关键风险与缓解

| 风险 | 表现 | 缓解策略 |
|------|------|----------|
| **专家技能污染项目代码库** | 若将专家技能直接写入项目 `skills/` 目录，会产生大量无关 Git 未跟踪文件 | 严格通过 `CompositeBackend` 只读路由或包源内存挂载注入专家 Skills，绝不向用户项目目录落盘拷贝 |
| **专家记忆跨项目泄密** | 在项目 A 关联专家 X 后，项目 A 的业务机密被自动提取写入专家 X 的全局记忆，随后在项目 B 被召回 | 项目模式下分层记忆：**项目记忆读写共享，专家记忆默认只读召回**；跨项目沉淀需显式人工触发 |
| **历史 `agent_id NOT NULL` 迁移成本** | 大量旧查询、统计与前端组件假设 `thread.agent_id` 一定存在 | 过渡期区分「专家独立线程（`workspace_id IS NULL`）」与「项目线程（`workspace_id IS NOT NULL`）」，按接口逐步收敛，避免一次性大面积破坏旧接口 |
| **多副本下对象存储并发覆盖** | 两个节点/用户同时编辑 `s3`/`cos` 上同一文件 | 引入 Thread Turn Lease 防同线程并发写；文件编辑器保存支持 `etag` / `mtime` 乐观锁冲突检测 |
| **容器多租户路径逃逸** | 依赖 `running_in_container()` 判断导致 `workspace_root_dir` 被整体跳过 | 引入显式租户模式配置，多租户容器强制开启 `managed_local + bwrap` 或 `sandbox` 隔离 |
| **切换专家后的上下文风格突变** | 同一线程前半段是无专家/专家 A，后半段切为专家 B | 在时间线插入轻量系统分隔消息记录切换点；保持历史消息角色归属清晰，避免模型混淆先前承诺的约束 |
