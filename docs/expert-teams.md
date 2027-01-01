# 专家团队模式

主持专家是团队主持人：独立工作区、记忆、通道，负责调度。成员仍是普通专家，可单独聊天、可加入多个团队。过程是群聊上墙，收尾由主持人总结并判断是否收工。

## 已确认决策

### 身份与编制

| # | 决策 |
|---|------|
| 1 | 成员仍是独立专家，可同时加入多个团队 |
| 2 | 创建团队至少 2 个成员（不含主持人） |
| 3 | 成员只能是普通专家，不能套团队 |
| 4 | 可加入：自己的专家 + 分享给自己的专家 |
| 5 | 分享来的专家可以真正派工；产出进对方工作区/聊天，不能改对方配置 |
| 6 | 团队按专家的「谁可以用」共享：仅自己、所有人、指定用户分组。被分享的人可以对话，也能让主持人派工给编制里的成员，包括没有单独共享的专家。不能改编制、删除或改配置 |
| 7 | 有在途派工时，不能移出该成员、不能删除该专家 |

### 说话与调度

| # | 决策 |
|---|------|
| 8 | 真群聊：成员气泡直接上时间线 |
| 9 | 主持人只调度：寒暄/说明派工可短答；专业工作一律异步派给成员 |
| 10 | `@` 只提示优先，不强制只派给被点名的人 |
| 11 | 成员结束后仍回叫主持人；主持人总结并判断是否收工 |
| 12 | 用户新消息一律先到主持人（即使成员还在说） |
| 13 | 成员可同步 `ask_agent` 问同事，不能再异步往群里拉人 |
| 14 | 主持人一轮可并行 `dispatch` 多人 |
| 15 | 对方没运行则派工失败，主持人权走失败回叫，不自动启动 |
| 16 | 停止只停主持人本轮；成员继续跑完再回叫 |

### 会话、存储、通道、UI

| # | 决策 |
|---|------|
| 17 | 房间 ID = 主持人 `thread_id`；成员 checkpoint = `主thread~成员id`；网关转播 + `speaker_agent_id` |
| 18 | 派工这一轮的读写和执行走主持人的 backend，工具名不变；技能、记忆、连接器仍在成员侧。用户明确要求用成员自己的文件工具时，这一轮不切换。云端协同选定本地目录时，同一套覆盖指向该目录，经 Bridge WebSocket 执行。团队准则/团体记忆只在主持人侧，派工时写进任务消息 |
| 19 | 通道只绑主持人 |
| 20 | 两边都能看：团队房间转播；成员侧栏多一条「来自团队 XXX」会话 |
| 21 | 团队出现在现有聊天侧栏，用徽章区分；「我的团队」tab 只做创建和编辑 |
| 22 | 右侧成员条只放成员，不含主持人 |
| 23 | 主持人权能只有成员相关工具：`agent_list` + 异步 `ask_agent` + 记忆/时间 + `send_file_to_user`；不挂文件系统/浏览器/搜索/MCP/技能/插件；创建编辑无 skill / subagent / 插件 / 人格 |

## 身份模型

团队不是平行实体，而是 `agents.kind = team` 的特殊专家：

| | 专家 (`kind=expert`) | 团队主持人 (`kind=team`) |
|--|--|--|
| 工作区 / checkpoint / 记忆 | 有 | 有（团队记忆根） |
| 系统提示 | 专家模板 | 隐藏调度模板 + 运行时「先消化再改写」约束（用户不可见专家库） |
| 工具 | 干活用的全套 | 轻量 + `agent_list` + 异步 `ask_agent` + `send_file_to_user` |
| 可见 peer | 默认同用户其它专家 | 仅 `team_peers` = 团队成员 |
| 通道 | 可绑（1:1） | 可绑（团队入口） |

`team_id` = 主持人 `agent_id`。成员编制只写在主持人工作区 `.octop/manifest.json`（`kind` + `members`）。`agents.kind = team` 只作列表索引。

## 数据

团队主持人仍是普通 `agents` 行（`kind=team`，迁移 `016_agent_teams`）。编制只在工作区清单里：

```json
{
  "kind": "team",
  "members": ["expert-a", "expert-b"]
}
```

`GET /api/teams` / `GET /api/agents` 的 `member_ids` 都从这份清单读。没有成员表。

不拆 `threads.thread_id` 的 UNIQUE。LangGraph checkpoint 仍按专家隔离。

历史归属：fan-in 到主持人对话的消息在 `additional_kwargs.speaker_agent_id`（及 history JSON 的 `agent_id`）上标记说话人。不把多个专家写进同一条 checkpoint。

在途派工：进程内 `TeamJobTracker`，按 inbox `job_id` 幂等记账（`prepare_peer_session` 开始；`record_peer_turn` / `on_reply` 任一路径结束，失败也会释放）。重启后锁消失，可再改编制。

专家互调（非团队）只要带了 `source_thread_id`，会话也走 `peer:{房间}`，不再复用被叫方 1:1 DM。升级后旧 DM 里的 peer 历史不会自动跟过来。

## 运行时

### octop-harness

octop-harness 增加 `peer_invoke_mode: "sync" | "async" | "both"`（默认 `both`，保持旧行为）：

- `sync`：只注入同步 `ask_agent`
- `async`：只注入异步派工（发完即返回）
- `both`：一个工具两个 mode

Octop 普通专家设 `peer_invoke_mode=sync`（单聊：结果回工具）；团队主持人设 `async` 且 `team_peers` = 成员 id（群聊：上墙）。主持人自己的对话请求也会带上 `peer_invoke_mode=async`。在仍默认 `ask_agent mode=sync` 的运行时上，Octop 会把主持人对成员的 `call_peer` 改写成 inbox `submit_peer`，保证发完即返回。异步管道按 inbox / 房间走群聊双写，不按 `kind=team` 决定要不要上墙。

inbox 按 callee 并发：同一成员串行，不同成员并行；主持人回叫按源 `thread_id` 串行。

回叫闭环保持现状：inbox 完成后平台再叫醒主持人（`compose_followup`），不是成员自己调主持人。团队主持人的回叫提示要求判收工、不复述成员已上墙的正文。收口走房间 stream（与成员直播同一条 WS），不再整段 `team_snapshot`。

成员被团队派工时，请求级覆盖 `peer_invoke_mode=sync` 且 `team_peers` 收窄为同事，禁止再异步往群里拉人。成员收到的 Human 是主持人改写后的任务说明书，不是用户原话；群聊记录（用户 / 主持人 / 已上墙成员）只作为 System 背景。成员 checkpoint 仍是 `主thread~成员id`。主持人系统提示会要求先消化再改写，禁止原样转发。

### Octop 主持人装配

`_build_harness_config` 在 `kind=team` 时：

- 不挂 cron / knowledge / mobile / plugin / MCP / 技能包
- 启动时 `init_workspace=False`，不拷贝 harness `_builtin_skills` / 内置 subagent
- `tools_disabled` 只保留 `agent_list` / `ask_agent` / 记忆 / `current_time` / `send_file_to_user`（含原本不可关的文件系统与 `task`）。`write_todos` 关闭。用户要文件时由成员写入主持人工作区并回报路径，主持人只调用 `send_file_to_user`，不自己写文件或跑命令
- `team_peers` = 成员
- 种子写入工作区 `SOUL.md`（主持人人格）+ `AGENTS.md`（协调/派工准则）+ `.octop/manifest.json`（`kind=team` 与 `members`）

成员被派工时，这一轮的 `ls` / `read_file` / `write_file` / `edit_file` / `glob` / `grep` / `delete` / `send_file_to_user` 走主持人的 `BackendWorkspace`，并在任务说明里写明主持人的工作区目录。相对路径在进工具前就按这个目录解析，成员自己的文件系统 guard 在这一轮不再把路径改到成员目录。`execute` 和文件工具走同一个 `BackendWorkspace`。`send_file_to_user` 也从该目录读。主持人的 backend 有 shell 时，`execute` 也在那边执行；对象存储则不要调用 `execute`。技能脚本若只存在于成员自己的 backend，这一轮执行不到。用户明确说用成员自己的工作区或文件工具时，这一轮不切换。托管专家另挂一个 MCP `octop-team-workspace`（含 `send_file_to_user`，不再另挂成员自己的 `octop-files`）。运行器自带的写文件和 shell 这一轮会被拒绝；如果运行器仍执行了它们，结果标成写在运行器自己的工作区，不算所选目录。托管专家沿用自己的审批设置。对方 `last_state` 非 running 则 harness 调用失败，主持人走失败回叫。

停止：Dashboard 取消只取消主持人当前 stream；inbox 里已排队/在跑的成员任务不取消。

## 房间与转播

```text
conversation_id = 主持人 thread_id
  ├── 主持人 LangGraph thread = conversation_id
  ├── 成员 A checkpoint = conversation_id~A
  └── 成员 B checkpoint = conversation_id~B
```

- 用户始终跟主持人说话；WS 订房间 `conversation_id`
- 房间流式帧带说话人：`agent` 与 `agent_id`（主持人自己的 token 也打主持人 id；主持人 `done` 不带，方便前端结束本轮）
- 成员自己的会话列表多一条 thread（派生 id），标题「来自团队 {name}」；session_key 为 `team:{房间thread}`，不占用成员 1:1 的 `dm` 会话
- `@` 列表在团队聊天里收窄为成员；只作提示，不预调用

房间 WS 逐 token 转播成员回复；fan-in 只在未 live 推送时补一条 snapshot。流式帧用 `agent` / `agent_id` 标识说话人。IM 通道看不到房间 WS：派工成功后会立刻推一条「已请 {成员} 处理，请稍候…」；成员收口后再推带说话人姓名的完整消息；主持人收口补推为「【主持人总结】…」。团队主持人绑定的通道在注册时强制 `response_mode=stream`，避免 invoke 折叠丢掉派工叙述。

## HTTP

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/teams` | 当前用户能用的团队（自己的，以及别人共享来的；含成员摘要） |
| POST | `/api/teams` | 创建主持人 + 至少 2 名成员。可带 `visibility` / `group_ids` |
| GET | `/api/teams/{team_id}` | 详情。能用的人可读，含未单独共享的成员姓名和头像 |
| PATCH | `/api/teams/{team_id}` | 创建者改名称/模型/欢迎语/头像 `icon_url`/成员/`visibility`（在途则拒改该成员） |
| DELETE | `/api/teams/{team_id}` | 删除团队主持人（仅创建者或管理员） |

`GET /api/agents` 增加 `kind`；团队行带 `member_ids` 和 `members`。共享走 `agents.is_shared`，用户分组授权与专家相同（`resource_type=expert`）。

错误码：`TEAM_NOT_FOUND`、`TEAM_MEMBERS_TOO_FEW`、`TEAM_MEMBER_INVALID`、`TEAM_MEMBER_BUSY`。

## 前端

专家页 tab：`我的专家 | 我的团队 | 专家市场`。专家市场包含门户目录，以及本实例用户发布的模板。

- 我的专家：过滤 `kind !== team`
- 我的团队：卡片/空态指引；创建/编辑有名称、模型、头像、颜色、欢迎语、成员，以及「谁可以使用」。别人共享来的团队只能对话。通道仍绑在主持人，只有创建者能改
- 侧栏：团队带团队徽章
- 团队聊天右侧：成员条（不含主持人）
- 气泡：`speaker_agent_id` 对应专家头像/名称；主持人用自己的头像

## 蜂群协作（Swarm）

在自己的团队中打开私人对话，选择输入框上方的「蜂群协作」。可以先在聊天框写下目标，切换后检查文字、选择自动分工或自定义流程，再按 Enter 或点击「开始协作」。Shift+Enter 换行。普通对话仍由主持人派工，原草稿和附件保留在对话中。协作不带入历史消息或附件。

提交后，目标出现在对话中，输入框回到普通模式。目标下方的进度卡片显示分工、完成数和仍在等待的前置步骤。点击有结果的步骤即可展开答案和交接说明。打开「协作详情」可查看完整依赖和复核意见，也可以指派等待中的步骤。关闭侧栏或切换对话不会停止任务。

完成后卡片自动收起，主持人会在原对话中收到最终回复，可以直接追问。关闭交叉复核时，回复按步骤汇总答案。协作详情仅供团队所有者查看。若之后分享对话，目标和最终回复与其他聊天消息一样可见。

点击「停止协作」取消未完成的步骤。「重新运行」或「重试」允许修改目标、流程和限制，确认后从头运行并追加一条新记录。自动分工会重新规划。若要保留上次自动生成的步骤和依赖，点击「沿用并编辑上次分工」即可转为自定义流程。上次的答案和人员指派不会带入新任务。删除中间步骤时，后续步骤会继承该步骤的前置条件，序号自动调整。

已保存的分步结果会随会话保留，删除会话时一并清除。删除前请先停止正在进行的协作。如果回复未能写入对话，进度卡片会保留协作的最终状态。点击「补发回复」可将已保存的回复写回原对话，无需再次调用模型。服务意外退出时，未完成的运行显示为中断，不会自动再次调用模型。

- **自动分工**由第一位成员提出 2 到 5 个步骤。**自定义流程**允许手动编排最多 8 个步骤。每步只能依赖编号更小的步骤。可让前两步分别统计人数和票款，再让第三步等待这两项完成后计算预算。
- 每名成员独立给出想认领的步骤顺序。调度器根据依赖、成员偏好和已分配次数选择空闲成员。用户可在看板上指派等待中的步骤。每名成员同时最多执行一步。
- 每次调用使用独立的临时会话。成员可以看到本次运行中已完成的结果。执行者可将步骤和交接说明转给另一名成员一次。交叉复核默认开启，由最后一个步骤的执行者以外的成员检查结果。
- 只有团队所有者可以访问看板。团队须有 2 到 8 名本人拥有的原生专家。成员使用其有权调用的模型，禁用工具和外部运行器。输入、交接说明和已完成结果可能发送给团队成员配置的不同模型服务。
- 默认最多并发 2 项、调用 20 轮、运行 10 分钟。每名成员认领消耗一轮，每一步执行和交接各一轮。自动规划需要一到两轮，交叉复核需要一轮。面板会在启动前检查最低轮次，自动规划按两步估算。每段回答最多保留 12,000 个字符，交接说明最多保留 2,000 个字符。截短时看板会提示，后续步骤也仅收到保留部分。默认在下一轮开始前检查已报告的 100,000 Token 阈值。并发、重试和未报告用量的调用可能导致实际消耗更高。
- 每个用户每个进程同时运行一组任务。运行调度和指派依赖当前进程，多实例部署需将运行中的请求路由到同一实例。「专家 → 我的团队」卡片仍提供独立看板入口。直接从该入口发起的任务没有关联会话，仅在进程内保留最近一次看板，每个团队一份，全局最多 64 份。

| 方法 | 路径 | 用途 |
|------|------|------|
| POST | `/api/teams/{team_id}/swarm` | 提交 `goal`，按需提供 `workflow.steps` 和运行限制。通过查询参数 `thread_id` 绑定自己的私人对话 |
| GET | `/api/teams/{team_id}/swarm/{run_id}?thread_id=…` | 读取指定对话中的实时进度或历史详情 |
| GET | `/api/teams/{team_id}/swarm` | 读取当前看板，没有记录时返回 `null` |
| PATCH | `/api/teams/{team_id}/swarm/{run_id}` | 指派等待中的 `step` 和 `worker`，编号从 1 开始。传入 `worker: null` 恢复自动认领 |
| POST | `/api/teams/{team_id}/swarm/{run_id}/stop` | 仅停止指定运行 |
| POST | `/api/teams/{team_id}/swarm/{run_id}/deliver?thread_id=…` | 补发未写入原对话的回复，成功后清除 `delivery_failed` 标记 |

## 隐藏模板

`src/octop/infra/agents/teams/template/`，不进 `GET /api/experts`。`template_name = team-host` 仅内部标记。

## 非目标（第一版）

- 嵌套团队、自动拉起停用成员
- 多个专家共用同一 `threads.thread_id`
- 成员异步往群里拉人
- 共享团队工作区
- harness inbox 进程外持久化（重启丢在途任务）
