# ACP (Agent Client Protocol)

Octop integrates [ACP](https://agentclientprotocol.com/) in two directions:

| Direction | ACP server | ACP client | Typical use |
|-----------|------------|------------|-------------|
| **Inbound** | Octop (`octop acp`) | Zed, OpenCode, … | External IDE drives your Octop agent |
| **Outbound** | OpenCode, CodeBuddy, … | Octop (`acp_runner` tool) | Octop agent delegates coding tasks |

Both use **stdio** JSON-RPC today. Octop does not expose an HTTP ACP endpoint.

---

## Dashboard: outbound runners

Open **ACP** in the sidebar (`/acp`).

### What is global vs per-agent

| Setting | Scope | Stored in |
|---------|--------|-----------|
| Runner cards (command, args, enabled, …) | **Per user** — shared by all your agents | `settings` table (`acp_runners:user:{id}`) |
| **Enable acp_runner tool** toggle | **Per agent** | Agent `config_json.acp.tool_enabled` |

Legacy per-agent `config_json.acp.runners` is migrated to the user-global store on first load.

### Built-in runners

| ID | Command | Args |
|----|---------|------|
| `opencode` | `opencode` | `acp` |
| `codebuddy` | `codebuddy` | `--acp` |
| `claude_code` | `npx` | `-y`, `@zed-industries/claude-agent-acp` |
| `codex` | `npx` | `-y`, `@zed-industries/codex-acp` |
| `kimi_code` | `kimi` | `acp` |
| `cursor_cli` | `agent` | `--trust`, `acp` |
| `pi` | `npx` | `-y`, `pi-acp` |
| `qwen_code` | `qwen` | `--acp` |
| `antigravity` | `agy` | `acp` |
| `deepseek_harness` | `dsh` | `acp` |

Install the CLI on the host where `octop run` executes, ensure it is on `PATH` (or set an absolute `command` in the runner drawer). Open a built-in runner to probe it: Octop checks the command, then starts it long enough to complete ACP `initialize` and closes the process. The same drawer offers three installs for the host operating system (Linux, macOS, or Windows): one-click when the official installer needs no password, a copyable manual command, and a prompt you can hand to an Octop agent.

| ID | macOS / Linux | Windows |
|----|---------------|---------|
| `opencode` | `curl -fsSL https://opencode.ai/v2/install \| bash` | no PowerShell installer; use WSL or the GitHub zip |
| `codebuddy` | `curl -fsSL https://www.codebuddy.cn/cli/install.sh \| bash` | `irm https://www.codebuddy.cn/cli/install.ps1 \| iex` |
| `claude_code` | `curl -fsSL https://claude.ai/install.sh \| bash` | `irm https://claude.ai/install.ps1 \| iex` |
| `codex` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | `irm https://chatgpt.com/codex/install.ps1 \| iex` |
| `kimi_code` | `curl -fsSL https://code.kimi.com/kimi-code/install.sh \| bash` | `irm https://code.kimi.com/kimi-code/install.ps1 \| iex` |
| `cursor_cli` | `curl https://cursor.com/install -fsS \| bash` | `irm 'https://cursor.com/install?win32=true' \| iex` |
| `pi` | `curl -fsSL https://pi.dev/install.sh \| sh` | `irm https://pi.dev/install.ps1 \| iex` |
| `qwen_code` | `npm install -g @qwen-code/qwen-code@latest` | `npm install -g @qwen-code/qwen-code@latest` |
| `antigravity` | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `irm https://antigravity.google/cli/install.ps1 \| iex` |
| `deepseek_harness` | `npm install -g @deepseek-ai/dsh@latest` | `npm install -g @deepseek-ai/dsh@latest` |

Claude Code, Codex, and Pi still start over ACP with `npx`, so Node.js has to be on `PATH` as well as the CLI itself. Qwen Code installs with `npm` and requires Node.js 20+. DeepSeek Harness installs with `npm` and requires Node.js 24.9+; ACP starts with `dsh acp`.

Built-in runners cannot be deleted; turning one off keeps the ID. Custom runners can be added from **Add runner**, and a disabled custom ID can be added again to update and re-enable it.

### Enable delegation in chat

1. Configure and enable at least one runner on `/acp`.
2. Switch agent in the top bar and turn on **Enable acp_runner tool** for that agent.
3. In chat, ask the agent to use `acp_runner`, or let it delegate when appropriate.

### `acp_runner` tool workflow

```text
action=list              → enabled runners and session state
action=start             → new session: runner + message (+ optional cwd)
action=message           → continue session
action=respond           → answer [permission_required] with exact option id
action=status            → session open / waiting for permission
action=close             → end session
```

Example user message:

```text
Use acp_runner: action=start, runner=opencode, message=find the README in the workspace and summarize it.
```

Permission prompts from the external agent appear in chat; pick an option or instruct the agent to call `action=respond` with the option id.

After changing global runners, Octop reloads your agents automatically. Changing only `tool_enabled` reloads that agent.

---

## CLI: inbound — expose Octop as an ACP server

Let external clients (e.g. Zed) use an Octop agent as their coding agent:

```bash
octop acp --agent main
```

| Option | Description |
|--------|-------------|
| `--agent ID` | Default expert to expose (id or exact display name). Omit to use CLI `default_agent` or the first agent. |
| `--debug` | Log to stderr |

This starts a **standalone** `OctopServer` (reads `~/.octop`) and speaks ACP on stdin/stdout. It does **not** require `octop run` to be running; it is a separate process. The server answers `initialize` before the default expert finishes starting. The first prompt, `session/load`, or `session/resume` waits for that boot. Startup skips IM channels, cron schedules, plugin dependency installs, the idle reclaim sweep, theme sync, and other background services that an IDE session does not need.

`octop acp` negotiates [ACP protocol v2](https://agentclientprotocol.com/protocol/v2/overview) and still serves v1 on the same stdio connection. A client that requests version 2 gets the v2 baseline: `session/new`, `session/list`, `session/resume`, `session/close`, `session/prompt`, `session/cancel`, and `session/update`. The prompt response returns the inserted user `messageId`; progress and the stop reason arrive as `state_update`. History replay is `session/resume` with `replayFrom: { "type": "start" }`, followed by `replay_complete`. Each model call is reported with a `usage_update` (`used` is the prompt size of that call, `size` the expert's context window). Every finished run of agent text or thought is also sent as a whole-message `agent_message` / `agent_thought` upsert carrying the run's full text under the same `messageId` as its chunks, so a client can render from upserts alone. A `task` tool call is reported as a child session with `subagent_update` (announced `running`, titled once the arguments arrive, closed `idle`); the child cannot be cancelled over ACP, so no capability marker is advertised for it. When the harness compacts the conversation, the session receives `compaction_update` followed by the summary as `compaction_summary_chunk`. The setup responses carry `availableCommands: []` because `octop acp` exposes no slash commands, and a repeated `initialize` after the handshake is refused with `-32600`. Optional v2 surfaces that `octop acp` does not implement are not advertised: plan variants, agent-owned terminal output, background work and per-tool-call cancel, MCP-over-ACP, session delete, fork, and additional workspace roots. A v1 client keeps the previous v1 methods, including `session/load`.

Every enabled local agent is advertised as an ACP session config option. That option is the Octop extension on top of the standard session config list:

| Field | v1 | v2 |
|-------|----|----|
| option id | `id`: `expert` | `configId`: `expert` |
| `category` | `_expert` | `_expert` |
| `type` | `select` | `select` |
| `currentValue` | `--agent` / CLI default / first local agent | same |
| `options[].value` | Octop `agent_id` | same |

A client that supports `session/set_config_option` can switch experts without restarting `octop acp`. The request is discriminated at the params level: `configId` names the option, `value` is the bare expert id, and `type` is `"id"`.

```json
{"sessionId": "<session-id>", "configId": "expert", "value": "<agent_id>", "type": "id"}
```

Do not nest `type` inside `value`; the agent answers that with `-32602` (`Field required: 'type'`). A switch during an active v2 turn is accepted and applies to the next prompt. Clients that ignore config options keep using `currentValue`. The default expert starts during boot; any other expert starts the first time a session selects it.

On v1, `session/load` replays that expert's prior turns and `session/resume` reconnects without replay. On v2, `session/resume` reconnects without replay unless the client asks for `replayFrom`.

The session's `cwd` (the IDE project folder) is the expert's working directory for that session: shell commands start there and relative file paths resolve there, including names such as `AGENTS.md` that the expert also keeps in its own workspace. The expert's own files (skills, memory, `SOUL.md`, `AGENTS.md`, and its `.octop` tree) stay in the Octop workspace and are reached by absolute path. A `cwd` that is missing or is not an existing directory is refused with `-32602`. An expert whose storage cannot reach the folder is refused the same way on `session/new`, `session/load`, `session/resume`, and on a switch to that expert. That covers Docker and other sandboxes, remote storage, a jailed local root that does not contain the folder, and managed experts backed by an external runner. On Windows the default local root is the expert's workspace, so only folders inside it are accepted. Because the check needs the running expert, session setup now waits for the expert to start.

Session records are kept under `OCTOP_HOME/acp/sessions/`, one file per session: working directory, selected expert, title, last activity, and the prompt idempotency keys. The conversation itself stays in the expert's own history. A restarted `octop acp` can therefore list earlier sessions with `session/list` (newest first) and resume them with the same expert, the same user message ids, and the same idempotency keys.

When an expert needs approval before running a tool, `octop acp` sends `session/request_permission` with an allow and a reject option and continues the turn with the answer. On v2 the session reports `requires_action` while it waits. A rejected tool call is reported as cancelled. A question the expert wants to put to the user through its own question tool cannot be relayed over ACP; the expert is told to ask in plain text instead.

A turn that fails ends with `stopReason: "error"` and an `error` object on v2, and with a JSON-RPC error response on v1. Credentials that appear in the failure text are redacted.

The v2 server advertises no MCP transport, so `session/new` and `session/resume` reject `mcpServers` entries with `-32602`. It does not advertise session delete, client-set titles, extra workspace roots, or system prompts. A request that still includes `systemPrompt` is refused with `-32602` and does not create or resume the session. Prompt content is limited to text and `resource_link`. A request whose `id` is `null` is refused with `-32600`. Replay includes every retained message, and a prompt idempotency key stays recognized for as long as that message is retained.

When an acting user is set (`octop --user NAME acp`, or a pinned `default_user`), only that user's experts are advertised.

ACP `sessionId` maps to thread `acp:{sessionId}:{agent_id}` when experts are advertised. A single-agent harness keeps using the session id as the thread id.

Pin the default agent for convenience:

```bash
octop agent use main
# or pass it once:
octop --agent main acp
```

### Zed example

`~/.config/zed/settings.json`:

```json
{
  "agent_servers": {
    "Octop": {
      "command": "octop",
      "args": ["acp", "--agent", "main"],
      "env": {}
    }
  }
}
```

From a dev checkout:

```json
{
  "agent_servers": {
    "Octop": {
      "command": "uv",
      "args": ["run", "octop", "acp", "--agent", "main"],
      "env": {}
    }
  }
}
```

Create an agent thread in Zed and prompt as usual. The session works in the folder Zed opened. The expert's own files stay under `~/.octop/agents/<agent_id>/`. Multi-expert mode and ACP v2 need an `octop-harness` build that accepts `experts` and `resolve_harness` on the inbound ACP server and that depends on `agent-client-protocol` 1.2 or newer.

---

## HTTP API

Interactive docs: `/api/docs` (tag **agents**).

### Global runners (current user)

| Method | Path | Body |
|--------|------|------|
| `GET` | `/api/acp` | — |
| `PUT` | `/api/acp` | `{ "runners": { "<id>": { … } } }` |
| `GET` | `/api/acp/{runner_name}` | — |
| `PUT` | `/api/acp/{runner_name}` | runner object |
| `DELETE` | `/api/acp/{runner_name}` | custom runners only |

### Per-agent tool toggle

| Method | Path | Body |
|--------|------|------|
| `GET` | `/api/agents/{agent_id}/acp` | returns global `runners` + agent `tool_enabled` |
| `PUT` | `/api/agents/{agent_id}/acp` | `{ "tool_enabled": bool, "runners": …? }` — `runners` optional, updates global |
| `PUT` | `/api/agents/{agent_id}/acp/tool` | `{ "tool_enabled": bool }` only |

Runner shape:

```json
{
  "enabled": true,
  "command": "opencode",
  "args": ["acp"],
  "env": {},
  "trusted": true,
  "tool_parse_mode": "update_detail",
  "stdio_buffer_limit_bytes": 52428800
}
```

---

## Prerequisites

- **octop-harness `[acp]` extra** — pulls in `agent-client-protocol` (included in the Octop wheel dependency on octop-harness).
- **Outbound:** install external CLIs (`opencode`, `codebuddy`, …) on the machine running `octop run`.
- **Inbound:** agent must start successfully (provider + model configured).

---

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| Runner missing on some agents | Upgrade to user-global runners; open `/acp` once or `GET /api/acp` to trigger migration |
| `acp_runner` lists runner but start fails with “Unknown runner” | Restart `octop run` after adding a custom runner (ACP service cache is process-wide) |
| External runner returns no text | Check CLI auth/quota (e.g. `codebuddy auth status`) |
| `octop acp` fails immediately | Agent not running or invalid `--agent`; create/start agent in dashboard first |
| Command not found | Use absolute path in runner `command` if `PATH` for the server process differs from your shell |
| Kimi Code fails to start | Install [kimi-code](https://github.com/MoonshotAI/kimi-code) and run `kimi` login on the host |
| Cursor CLI fails to start | Install Cursor CLI; run `agent login` or set `CURSOR_API_KEY` |
| Pi runner fails to start | Requires Node.js for `npx -y pi-acp`; ensure network access for first npm fetch |
| Qwen Code fails to start | Requires Node.js 20+ for `npm install -g @qwen-code/qwen-code`; configure qwen auth on the host |
| Antigravity fails to start | Install the [Antigravity CLI](https://antigravity.google/docs/install?tab=cli) and sign in with `agy` on the host |
| DeepSeek Harness fails to start | Install `@deepseek-ai/dsh` (Node.js 24.9+) and configure a DeepSeek API key and model in the `acp` profile |

---

## Related

- Dashboard: `/acp`
- CLI: `octop acp --help`
- OpenAPI: `/api/docs`
- Harness implementation: `octop-harness` → `octop_harness.acp` (server + `acp_runner` tool)
