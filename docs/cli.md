# CLI Reference

`octop` is a single Click app installed as `octop` on `pip install octop`.
It is registered in `src/octop/cli/main.py`; commands are loaded
lazily from `src/octop/cli/registry.py`.

```
$ octop --help
Usage: octop [OPTIONS] COMMAND [ARGS]...

  Octop command-line interface.

Options:
  -v, --version           Show the installed octop version.
  --user TEXT             Default --user for subcommands (admin acting on behalf
                          of a user). [env: OCTOP_USER]
  --agent TEXT            Default --agent for subcommands. [env: OCTOP_AGENT]
  --json                  Emit machine-readable JSON for list-style commands.
  -h, --help              Show this message and exit.

Commands:
  a2a        Serve an expert or contact a remote A2A agent.
  acp        Run Octop agent as ACP server (stdio).
  admin      Admin commands.
  agent      Agent lifecycle commands.
  backup     Export and restore Octop backups.
  bridge     Manage remote Octop bridge peers.
  chat       [deprecated] Alias for `octop chats`.
  chats      Chat REPL and session management.
  cls        Configure and test Tencent Cloud CLS tracing.
  channel    Channel management commands.
  clean      Remove CLI state or wipe all of ~/.octop.
  completion Shell completion utilities.
  config     CLI state (base URL, defaults).
  doctor     Local health checks.
  cron       Cron job management commands.
  init       Bootstrap an Octop server install.
  migrate    Migrate SQLite to PostgreSQL or import an OpenClaw or Hermes Agent setup.
  models     Model catalog and active-model settings.
  plugin     Install and manage plugins.
  provider   Provider management (admin write).
  run        Run octop-server in the foreground.
  service    System service lifecycle (start/stop/restart/status).
  skills     Per-agent skill enable/disable.
  update     Check for and install a newer Octop release.
  user       User management commands.
  version    Show the installed octop version.
```

> **Tip.** Regenerate the per-subcommand listings below with
> `make docs-cli` (each `octop <cmd> --help` is captured to stdout).

## Global options

| Option | Env | Effect |
|--------|-----|--------|
| `--user NAME` | `OCTOP_USER` | Default `--user` for subcommands (admin acting on behalf of a user) |
| `--agent ID` | `OCTOP_AGENT` | Default `--agent` for subcommands |
| `--json` | — | Emit machine-readable JSON for list-style commands |
| `-v, --version` | — | Print version and exit |

## Transport layers

Octop commands pick one of these transports:

| Layer | When | Login? | Examples |
|-------|------|--------|----------|
| **Offline** (local DB only) | Need to read/write `~/.octop` without a running server | No | `init`, `backup`, `plugin`, `agent list`, `chats list/get/create/update/delete`, `cron list`, `user *`, `admin overview/audit`, `models presets/list/active`, `cls config`, `bridge list/get` |
| **Attach** (HTTP / WS) | Need a live `octop run` process (IM, streams, model pulls) | Yes (`octop user login`) | `chats send/repl`, `models ollama-*`, `skills enable/disable`, `provider test` |
| **Live channel status** | Query the running gateway | `OCTOP_ACCESS_TOKEN` | `channel status` |
| **Embedded** (in-process) | CLI boots `OctopServer` for a single command | No | `channel test/probe`, `octop acp`, `octop chats repl`, `octop chats send` (defaults to embedded), `octop agent create/from-expert/start/stop/reload` |
| **Embedded (bridge)** | In-process `BridgeManager` (no full server); CLI cannot keep the WS after exit | No | `bridge probe/create/patch/delete/connect/disconnect/agents` |

The dashboards and HTTP callers manage their own JWTs and do **not**
share `~/.octop/cli_state.json`.

## `octop a2a`

Octop can receive [A2A 1.0](https://a2a-protocol.org/latest/specification/)
requests and delegate to a remote peer during the same task. Use JSON-RPC,
HTTP+JSON or gRPC. Start a standalone listener explicitly with `octop a2a serve`.
For everyday sharing on an existing dashboard, use **Experts → Cross-platform
collaboration**. This uses the dashboard host for HTTP+JSON and JSON-RPC.
[See the dashboard controls](api.md#cross-platform-collaboration-a2a).

### Serve an expert

Set `OCTOP_A2A_SERVER_TOKEN` to a unique, high-entropy bearer token in the
server environment. Select one enabled native expert, managed expert or
team owned by the acting user. Use the team host ID for a team.

```sh
octop --user alice a2a serve --agent EXPERT_ID --port 9001 --grpc-port 9003
```

The public card at `/.well-known/agent-card.json` advertises JSON-RPC at
`/a2a`, HTTP+JSON at the origin and gRPC when enabled. Its ETag supports
conditional requests. Authenticated callers can fetch the extended card
with the expert description. All three bindings use the same task store.
The standard chat skill includes one Octop tag identifying the role.

| Card tag | Execution | Delegating to an A2A peer |
|---|---|---|
| `octop/expert` | Native Octop expert with its configured knowledge, tools and skills | Attach the peer as a default MCP connector. |
| `octop/managed` | The expert's ACP runner with its own workspace and approval policy | Attach the connector to an MCP-capable runner. |
| `octop/team` | The host dispatches to members asynchronously and summarizes their work. | Attach the connector to a member. The host retains its dispatch-only tool policy. |

A team task stays active after the initial dispatch notice. The response
includes the host's follow-ups as the room's jobs finish. Internal member
tool calls, private approval details and reasoning are excluded. The host
can deliver files from its workspace. Cancellation targets the task's own
room and signals active member turns there. Completed external actions cannot
be undone. Separate callers should use separate listeners and tokens.

**Use one listener per trusted caller.** The token permits invoking the
expert and accessing every task on that listener. Choose an expert with
only the tools and data the caller may use. Disabling the expert or changing
its owner or role revokes access. Start a fresh listener when rotating credentials.
The standalone listener keeps tasks, callback configurations and context
mappings in memory until shutdown. Dashboard invitations use separate
[encrypted task snapshots](api.md#deployment-and-recovery). Octop retains underlying threads and workspace files under its
normal retention policies.

### Approve a task as the owner

For experts that can pause for approval, start the dashboard on a separate
loopback port in the same process. Managed sessions and team members wait
for decisions in that process. A separate `octop run` cannot resume those
in-memory waits.

```sh
octop --user alice a2a serve --agent EXPERT_ID --port 9001 --dashboard-port 9002
```

Sign in to `http://127.0.0.1:9002` with the owner's Octop account. Open the
expert's pending conversation and review the request. This optional port
serves the regular Octop API and dashboard (when enabled). Keep it private.
Forward only the A2A listener to the peer. The A2A token grants no dashboard
access. After the owner decides, the peer can continue with `--task-id`.
For a team, this collects the host summary without dispatching the job again.

### Listener security

Listeners bind to `127.0.0.1`. Use plain HTTP only for local development.
For production, provide `--tls-cert chain.pem --tls-key key.pem` or terminate
TLS at a trusted reverse proxy. Set `--public-url https://expert.example.org`.
Forward the discovery route and both HTTP bindings, preserve Authorization
and A2A headers and turn off SSE buffering. Expose the advertised gRPC port
over HTTP/2 with TLS. For signed cards, supply a P-256 PEM private key via
`--signing-key`. Share the matching public key out of band. Keep signing
keys separate from TLS keys.

### Publish selected native skills

Use `--publish-skill` once per enabled native skill slug. Only authenticated
callers can see these skill names and descriptions in the extended card.
Public discovery continues to show the chat skill. Use distinct credentials
for inbound and outbound calls.

```sh
octop --user alice a2a serve --agent EXPERT_ID --publish-skill summarize --publish-skill review
octop a2a call http://127.0.0.1:9001 GetExtendedAgentCard
octop a2a send --skill summarize http://127.0.0.1:9001 "Summarize the release"
```

The example assumes both skills are installed. The server runs in its own
terminal. In the client terminal set `OCTOP_A2A_CLIENT_TOKEN` to the
credential the listener expects. The extended skill ID has the form
`octop/skill/SLUG`. A client using the generic SendMessage or
SendStreamingMessage operation can put `{"octop.skill":"summarize"}` in
request `metadata`. Standard clients can omit this field.

With published skills, the native chat skill filter defaults to those slugs.
An explicit choice narrows the filter for that turn. A missing, disabled or
unpublished selection is rejected before invoking the expert. Restart the
listener to update the signed catalog after a skill change. Without these
flags, the expert keeps its usual skill set. This filter controls what the
model sees in its skill catalog. Tool and workspace permissions still apply.
Managed runners and teams retain their own resource policy and reject native
skill selection. Requests cannot set the owner, runner, workspace, approval
mode, connector list or knowledge-base grants through arbitrary metadata.

### Contact a peer

Set `OCTOP_A2A_CLIENT_TOKEN` if required. Use the base URL without the card
path. HTTP bindings must use the discovery origin. gRPC uses that host and
port unless explicitly pinned with `--grpc-peer-port`. Use `--ca-cert` to
trust a private TLS CA and `--verify-key` to require an ES256 card signature
with a pinned PEM public key or X.509 certificate. Octop checks certificate
validity dates. Raw public keys have no expiry information. To revoke or
rotate a pin, remove or replace its file. Each card check reads the file
again, including in long-running MCP sessions. The operator manages this
trust store locally. Octop does not fetch keys from card URLs or query
online certificate revocation services. See the
[A2A verification matrix](dev/a2a-conformance.md) for coverage and limits.

```sh
octop a2a send http://127.0.0.1:9001 "Summarize the release"
octop a2a send --stream --context-id CONTEXT_ID http://127.0.0.1:9001 "Explain the changes"
octop a2a send --no-wait http://127.0.0.1:9001 "Draft the report"
octop a2a task http://127.0.0.1:9001 TASK_ID
octop a2a send --task-id TASK_ID http://127.0.0.1:9001 "Use English"
octop a2a task --cancel http://127.0.0.1:9001 TASK_ID
octop a2a --binding HTTP+JSON call http://127.0.0.1:9001 ListTasks
octop a2a --binding GRPC --grpc-peer-port 9003 call http://127.0.0.1:9001 GetExtendedAgentCard
```

For a task response, read `task.id`, `task.contextId` and `task.status.state`.
Use `--task-id` to answer a task in `TASK_STATE_INPUT_REQUIRED`. For
`TASK_STATE_AUTH_REQUIRED`, the expert owner must handle the approval in
Octop before the caller continues the task. The original response stream
stays open during authorization. After approval, send a follow-up with
`--task-id` from another client or terminal. Never send credentials or
tool approvals in a message. Keep one active task per context. After
completion, reuse the context ID to start a new task. Streaming prints one
JSON event per line. Concatenate text parts in order and honor `append` and
`lastChunk` on artifact updates.

### Call protocol operations

`octop a2a call URL METHOD --params FILE` accepts the standard protobuf JSON
request object. Omit `--params` for an empty object or use `-` for stdin.
The client selects the tenant from the advertised interface. It supports
all eleven operations and the `GetAgentCard` discovery shortcut.

| Method | Request fields |
|---|---|
| `GetAgentCard`, `GetExtendedAgentCard` | Empty object |
| `SendMessage`, `SendStreamingMessage` | `message`, optional `configuration` and `metadata` |
| `GetTask`, `CancelTask`, `SubscribeToTask` | `id` |
| `ListTasks` | Optional filters, `pageSize`, `pageToken`, `historyLength`, `includeArtifacts` |
| `CreateTaskPushNotificationConfig` | `taskId`, `url`, optional `id`, `token`, `authentication` |
| `GetTaskPushNotificationConfig`, `DeleteTaskPushNotificationConfig` | `taskId`, `id` |
| `ListTaskPushNotificationConfigs` | `taskId`, optional `pageSize`, `pageToken` |

For example, save the following as `request.json` and run
`octop a2a call http://127.0.0.1:9001 SendMessage --params request.json`.

```json
{
  "message": {
    "role": "ROLE_USER",
    "messageId": "example-1",
    "parts": [
      {"text": "Return the result as a JSON object."},
      {"data": {"language": "en"}},
      {"raw": "aGk=", "filename": "notes.txt", "mediaType": "text/plain"},
      {"url": "https://example.org/guide.pdf", "mediaType": "application/pdf"}
    ]
  },
  "configuration": {"acceptedOutputModes": ["application/json"]}
}
```

The gateway renders structured input as JSON text. Protobuf represents JSON
numbers as doubles. Use strings for precision-sensitive identifiers. Octop
stores inline files under the expert's `inbound/` directory subject to its
upload limit. HTTPS links are passed as references without automatic download.
The expert can return text, JSON or file artifacts. For JSON-only output, ask
the expert to generate valid JSON. Invalid JSON fails the task. Octop rejects
slash commands. To request a direct agent message, set request metadata
`{"octop.responseMode":"message"}`. A task is still used for interruptions,
failures, continuations, immediate returns and push delivery.

### Receive push notifications

On the agent, allow each exact public HTTPS destination with a repeatable
`--push-url https://client.example.org/webhook`. Without an allowlist the
server advertises no push support. Registration and delivery both check
the destination. Private addresses and redirects are disallowed.

On the client, set a dedicated `OCTOP_A2A_WEBHOOK_TOKEN`. Optionally set
`OCTOP_A2A_NOTIFICATION_TOKEN` for a second per-configuration check. Run
`octop a2a webhook --task-id TASK_ID --port 9002` behind an HTTPS reverse
proxy forwarding `POST /webhook`. Repeat `--task-id` to accept several tasks.
Register the URL with `CreateTaskPushNotificationConfig`, using
`authentication.scheme` of `Bearer` and the webhook secret in
`authentication.credentials`. If configured, set `token` to the second
secret. Pass secrets through protected stdin. The receiver acknowledges
authenticated events for allowed tasks and prints each event as JSON.
Consumers should tolerate redelivery and check `GetTask` after interruptions.

### Delegate from an Octop agent

Register a custom stdio MCP server with command `octop`, arguments
`["a2a", "mcp", "https://expert.example.org"]` and the peer's token in its
environment as `OCTOP_A2A_CLIENT_TOKEN`. Select the connector in the
expert's default connectors. A managed runner must accept stdio MCP. For a
team, configure this on the member that should contact the peer.

The tools `delegate`, `get_task` and `a2a_call` use that pinned peer.
`delegate` accepts optional `context_id`, `task_id` and `skill` arguments.
Use `a2a_call` with `GetExtendedAgentCard` to discover the peer's advertised
skills. Grant `a2a_call` only to experts trusted to cancel tasks and manage
callback configurations. Point the connector at a different listener to
avoid a delegation loop.

## `octop cls`

Run `octop cls config` on the target machine under the Octop service account, using
the service's `OCTOP_HOME` (default `~/.octop`). It saves to the instance database
without a running server or an `OCTOP_ACCESS_TOKEN`. Restart Octop to apply the settings.

For a live update, explicitly pass `octop cls --server-url URL config ...`.
The `show`, `test`, and `create-api-key` commands also use HTTP. These operations
require an Octop access token with the `observability` permission. Set
`OCTOP_ACCESS_TOKEN` in scripts or enter it at the terminal prompt.
HTTP commands default to `http://127.0.0.1:8088` and support `OCTOP_SERVER_URL`.
Setting this variable alone keeps `config` local.

Deployments can also supply `OCTOP_AGENTOBS_ENABLED=1`, `CLS_ENDPOINT`,
`CLS_TOPIC_ID`, and `CLS_API_KEY` in the service environment or in
`$OCTOP_HOME/env` and restart Octop. This fallback takes effect when neither
CLS nor Langfuse is configured and enabled in the database.

```bash
octop cls config
octop cls config --new --region ap-guangzhou --app-name octop-prod
octop cls config --existing --region ap-guangzhou --topic-id YOUR_TRACE_TOPIC_ID
octop cls config --cls-endpoint ap-guangzhou.cls.tencentcs.com --cls-topic-id YOUR_TRACE_TOPIC_ID --cls-api-key YOUR_CLS_API_KEY
octop cls create-api-key --region ap-guangzhou --application-id agent-app-xxxx --name octop-key
octop cls show
octop --json cls test
```

The wizard offers a new application, an existing Trace Topic ID, or a selection
from the region's applications. The new-application flow reuses a matching name
and access type on a repeat run. Binding a known Topic ID works with either a
CLS API Key (`x-cls-apikey`, no CAM policy required) or push-only AK/SK
credentials. Enabling CLS switches an active Langfuse backend to CLS when Octop applies
the settings.

For API Key authentication, pass `--cls-endpoint`, `--cls-topic-id`, and
`--cls-api-key` (or set `CLS_ENDPOINT` and `CLS_API_KEY`, or pass
`--auth-mode api_key` and enter the key at the hidden prompt). `--cls-endpoint`
accepts a standard CLS domain (such as `ap-guangzhou.cls.tencentcs.com` or
`https://ap-guangzhou.cls.tencentyun.com/v1/traces`, automatically inferring the
region and public/internal network) or a custom OTLP URL. For Cloud API
keys, enter `SecretId` and `SecretKey` at the hidden prompts or supply
`TENCENTCLOUD_SECRET_ID` and `TENCENTCLOUD_SECRET_KEY` together. When both are
present without `--auth-mode`, `CLS_API_KEY` takes precedence (except with
`--new`, which requires Cloud API keys). Omitting credentials reuses the saved
credential for the chosen auth mode. Use `--access-type Langfuse|Agent`,
`--internal` / `--public`, and `--mask-content` / `--no-mask-content` to change
the saved options. For STS, use the server's CLS environment configuration,
including `TENCENTCLOUD_TOKEN`. Use `octop cls create-api-key` to call CLS
`CreateApiKey` for an application using saved or environment Cloud API keys.

### Custom CLS trace fields

Pass `--metadata` as a flat JSON object to `octop cls config` when binding a
topic or on its own to update an enabled database-backed configuration.
The object replaces the saved fields. Omit it to keep the fields on the same
topic. Changing topics clears them unless you provide a new object.

```bash
# Send one synthetic span with temporary fields, leaving the saved fields unchanged.
octop --json cls send-test-trace --metadata '{"cls_uin":"12345","user_id":"test-machine","user_name":"demo","agents":"example"}'

# Save fields for all spans on this instance. Restart Octop after local changes.
octop cls config --metadata '{"tenant":"demo","release":12,"trial":true}'

# Send one synthetic span with the saved fields, or clear them for future runs.
octop --json cls send-test-trace
octop cls config --metadata '{}'
```

`send-test-trace` uses the enabled CLS settings in the local instance database.
It sends no chat messages and needs no LLM or running server. An accepted
request returns a `trace_id`. Search for `traceID:"<trace_id>"` in the CLS
Trace Topic to verify ingestion. The existing `cls test` connection probe
sends an empty OTLP request.

Use letters, digits, or underscores at the start of a field name. Subsequent
characters may also include dots and hyphens. Values can be strings up to 200
characters, finite numbers (integers must fit in signed 64 bits), or booleans.
Quote identifiers to preserve leading zeros. Each field becomes an individual
span attribute. For a key named `tenant`, inspect
`attribute.langfuse.trace.metadata.tenant` in Langfuse mode or
`attribute.agent.custom.tenant` in Agent mode. Existing request attributes
take precedence in Langfuse mode. A custom `user_id` does not change `user.id`.

These fields are visible in CLS settings and survive content masking.
Keep credentials, message text and sensitive personal data out of metadata.

`show` identifies the active backend and displays masked settings. `test` probes
the management API and the configured OTLP ingestion endpoint from the server.
Both use the server's environment when its active backend is `cls_env`.
`config` (`configure` is also accepted as an alias) saves to the database. When switching from environment-based
tracing, it retains the active region, access type, endpoint and masking options
and uses a saved or explicitly supplied long-lived credential pair. All three commands accept
the global `--json` option before `cls`. A failed probe exits with status 1.

## `octop init`

Bootstrap a fresh install (DB migrations, JWT secret, first admin).
Idempotent on the DB; pass `--force` to delete application state under `~/.octop` first. The install runtime (`venv/`, `bin/`) is kept.

```
Usage: octop init [OPTIONS]

  Bootstrap an Octop server (~/.octop dir, DB migrations, JWT secret, first admin).

Options:
  --admin-username TEXT       [env: OCTOP_ADMIN_USERNAME]
  --admin-password TEXT       [env: OCTOP_ADMIN_PASSWORD]
  --admin-display-name TEXT   [env: OCTOP_ADMIN_DISPLAY_NAME]
  --force                     Delete Octop data under ~/.octop. Keeps venv/ and bin/.
  --yes                       Skip all interactive prompts.
  -h, --help                  Show this message and exit.
```

## `octop run`

Start the FastAPI app in the foreground (delegates to
`octop.launch.run_foreground_blocking`).

```
Usage: octop run [OPTIONS]

  Start the Octop server (foreground; uvicorn).

Options:
  --host TEXT                 Override OCTOP_BIND_HOST.
  --port INTEGER RANGE        Override OCTOP_PORT (0-65535, 0 = OS-assigned).
  --reload / --no-reload      Enable uvicorn auto-reload (dev only).
  --ssl / --no-ssl            Enable HTTPS with a self-signed cert (or a real one).
  --certfile PATH             TLS certificate (PEM).
  --keyfile PATH              TLS private key (PEM).
  --log-level [debug|info|warning|error]
  -h, --help                  Show this message and exit.
```

## `octop service`

Install and manage the Octop system service. The backend is detected
automatically (systemd on Linux, launchd on macOS); the scope
(`user` vs `system`) can be forced via `--scope` or
`OCTOP_SERVICE_SCOPE`.

```
Usage: octop service [OPTIONS] COMMAND [ARGS]...

  Manage the Octop system service (systemd on Linux, launchd on macOS).

Commands:
  start     Install (if missing) and start the service.
  stop      Stop the service.
  restart   Restart the service.
  status    Print whether the service is installed / running / healthy.
```

`status` probes the HTTP health endpoint and prints journal/log hints
on failure.

On Linux, `start` and `restart` install a systemd drop-in
(`octop.service.d/10-nofile.conf`) with `LimitNOFILE=65535` (user
units are capped to the process hard rlimit so systemd cannot fail to
spawn). The main unit file is not rewritten unless it is missing or
you pass `--force-install`. `restart` always runs `systemctl restart`
even if writing the drop-in fails, so an upgrade that only restarts
still comes back. To undo: delete the drop-in, then
`systemctl daemon-reload && systemctl restart octop`.

## `octop user`

Local-DB user management. `login` requires a running server; the
rest are offline.

```
Usage: octop user [OPTIONS] COMMAND [ARGS]...

  User management commands (local DB; no server login required).

Commands:
  create    Create a new user.
  list      List all users.
  passwd    Reset a user's password (admin).
  role      Set a user's role.
  disable   Disable a user.
  delete    Delete a user.
  login     Login against a running server; stores JWT for optional remote HTTP attach.
```

## `octop agent`

Lifecycle and templates. Most commands boot an embedded
`OctopServer` to operate on the local DB without a remote round-trip.

```
Usage: octop agent [OPTIONS] COMMAND [ARGS]...

  Agent lifecycle commands.

Commands:
  create        Create a new agent.
  from-expert   Create an agent from a bundled expert template.
  list          List agents.
  use           Pin this agent as the default for subsequent commands.
  start         Start the agent runtime.
  stop          Stop the agent runtime.
  reload        Reload the agent runtime.
  delete        Delete the agent row (and runtime).
  experts       List bundled expert templates.
```

`create` and `from-expert` accept `--user` (admin only) to create
agents on behalf of another user. `use` writes the agent id into
`~/.octop/cli_state.json` so subsequent commands default to it.

## `octop chats`

Thread CRUD + interactive REPL. The REPL and `send` use an embedded
server (no separate `octop run` needed); `list` / `get` / `create` /
`update` / `delete` work fully offline against `~/.octop/octop.db`.

```
Usage: octop chats [OPTIONS] COMMAND [ARGS]...

  Thread list/history and interactive chat (CLI channel / local DB).

Commands:
  list        List conversation threads for an agent.
  get         Show message history for a thread.
  create      Start a new thread (/new equivalent).
  update      Rename or pin a thread.
  delete      Delete a thread.
  send        Send one message and stream the response.
  repl        Interactive chat REPL (embedded server + CLI gateway channel).
```

`octop chat` is a deprecated alias that prints a stderr warning and
forwards to `chats`.

## `octop bridge`

User-scoped Octop-to-Octop peer links (same surface as Dashboard **远程桥接**).
`--user` / pinned `default_user` selects the local owner. `--peer-user` is
the **remote** login. `probe` talks HTTP only; `create --connect` /
`connect` / `agents` verify the Bridge WebSocket then close it — start
`octop run` to keep a link alive (auto-reconnect).

```
Usage: octop bridge [OPTIONS] COMMAND [ARGS]...

  Manage remote Octop bridge peers (add / edit / probe / connect).

Commands:
  list        List saved bridge connections.
  get         Show one saved connection.
  probe       Test peer credentials (login + list experts).
  create      Add a peer (optional Bridge WS handshake).
  patch       Update name / notes / icon / credentials / auto-reconnect.
  delete      Delete a saved connection.
  connect     Dial and verify Bridge WS, then close the CLI session.
  disconnect  Mark a connection disconnected in the local DB.
  agents      Dial, list remote experts via the tunnel, then close.
```

`probe` without `CONNECTION_ID` requires `--url` and `--peer-user`.
`probe CONNECTION_ID` reuses the stored password when `--peer-password`
is omitted. `create` always needs the remote password: pass
`--peer-password` or type it at the hidden prompt.

## `octop channel`

Use `octop channel kinds` to discover available types, including installed channel
plugins. `list` shows the saved channels of one agent. The CLI and dashboard
share the built-in form fields and defaults in
`src/octop/infra/gateway/channels/catalog.json`.

```bash
octop --json channel kinds
octop channel describe telegram
octop --agent AGENT_ID channel config --kind telegram
octop --agent AGENT_ID channel list
octop --agent AGENT_ID channel get CHANNEL_ID
octop --agent AGENT_ID channel config --channel-id CHANNEL_ID
```

| Built-in kind | Manual credentials | QR binding |
|---|---|---|
| `weixin` | `bot_uin`, `token` or an `accounts` array | `bind weixin` |
| `qq` | `app_id`, `secret` | `bind qq` |
| `wecom` | `bot_id`, `secret` | `bind wecom` |
| `feishu` | `app_id`, `app_secret` | `bind feishu` or `feishu-setup --platform lark` |
| `yuanbao` | `app_key`, `app_secret` | `bind yuanbao` |
| `dingtalk` | `client_id`, `client_secret` | `bind dingtalk` |
| `telegram`, `discord`, `slack` | `bot_token` and platform-specific options | — |
| `whatsapp` | Cloud uses `access_token` and `phone_number_id`. WAHA and Evolution use `bridge_url` and optional `bridge_api_key` and `session_name`. | `bind whatsapp` for bridges |
| `xiaoyi` | `ak`, `sk`, `agent_id` | — |
| `mqtt` | `host` | — |

Run `octop --agent AGENT_ID channel bind dingtalk` to start a scan. Pass
`--channel-id CHANNEL_ID` to rebind an existing channel of the same kind.
DingTalk checks the connection before saving. The interactive `config` wizard
also offers manual entry, display settings, QQ group permissions, and an
optional probe. Cancelling the wizard does not save a partial channel.

Use `--config -` to read a JSON object from standard input and keep credentials
out of shell history. The following examples assume a private local JSON file.

```bash
octop --agent AGENT_ID channel probe --kind mqtt --config - < mqtt.json
octop --agent AGENT_ID channel create --kind mqtt --disabled --config - < mqtt.json
octop --agent AGENT_ID channel patch CHANNEL_ID --config '{"port":8883}' --enabled
octop --agent AGENT_ID channel test CHANNEL_ID
octop --agent AGENT_ID channel status CHANNEL_ID
octop --agent AGENT_ID channel delete CHANNEL_ID
```

`patch` merges nested objects and replaces supplied arrays. Omitted credentials
and masked values keep the stored secret. To clear an optional secret, set it to
`null` or an empty string in JSON. In the interactive editor, leave password
prompts blank to keep the saved value. `get` returns `secrets_set` paths and
omits secret values. JSON list output omits configuration.

`probe` uses an embedded gateway without saving. Add `--channel-id` to test a
partial draft against stored credentials. `test` checks the saved configuration.
Both can briefly open a platform connection. `status [CHANNEL_ID]` reads the
running server's live status with `OCTOP_ACCESS_TOKEN` (channels permission).
Use `OCTOP_SERVER_URL` or `--server-url` to override `http://127.0.0.1:8088`.
A missing runtime record indicates unknown connectivity. Other channel commands
use the local Octop installation.

## `octop cron`

Local DB cron management. `run-now` requires a running `octop run`
because the actual fire is dispatched through the live
`CronManager`.

```
Usage: octop cron [OPTIONS] COMMAND [ARGS]...

  Cron job management commands.

Commands:
  list        List cron jobs for an agent.
  create      Create a cron job.
  delete      Delete a cron job.
  run-now     Trigger a cron job immediately.
```

`create --trigger` accepts cron expressions (`"0 9 * * *"`) and the
`interval:N` / `date:ISO8601` aliases. A `date:` job runs once and
then disables itself, whether the run succeeds or fails. If the
server is down for more than 24 hours past that time and the job
never ran, it is marked `missed` and disabled. The row stays in the
list. `--task-type text` pushes the prompt verbatim; `--task-type
agent` (default) runs the LLM and pushes the reply. `--prompt` is
required, must be non-empty and ≤ 2000 characters.

## `octop provider`

Local DB provider CRUD. `test` requires a running server.

```
Usage: octop provider [OPTIONS] COMMAND [ARGS]...

  Provider management commands (local DB).

Commands:
  list      List providers.
  create    Create a provider.
  delete    Delete a provider.
  test      Ping the provider (requires running server).
```

## `octop models`

Provider presets and active model management.

```
Usage: octop models [OPTIONS] COMMAND [ARGS]...

  Model catalog and active-model settings.

Commands:
  presets       List built-in provider templates from octop-harness.
  list          List all resolved models across enabled providers.
  active        Show or set the global default model (admin).
  config        Interactively create a provider from presets and set the active model.
  ollama-list   List local Ollama models (requires a running server).
  ollama-pull   Pull a model via Ollama (requires a running server).
  ollama-rm     Remove a local Ollama model (requires a running server).
```

## `octop skills`

Per-agent skill enable / disable. All subcommands need a running
server (the dashboard's Skill Hub and bundled `~/.octop/skills/`
library are queried at boot).

```
Usage: octop skills [OPTIONS] COMMAND [ARGS]...

  Manage agent skills (enable / disable / list).

Commands:
  list      List skills for an agent.
  enable    Enable a skill for the agent.
  disable   Disable a skill for the agent.
  config    Show / edit the per-agent skills config.
```

## `octop admin`

Local DB admin operations. `rotate-jwt-secret` works without a
running server (it edits the SQLite secret row directly).

```
Usage: octop admin [OPTIONS] COMMAND [ARGS]...

  Admin commands (local DB).

Commands:
  overview             Show admin overview (user count, agent state distribution).
  audit                Show audit log entries.
  providers            Global (admin) providers.
  rotate-jwt-secret    Rotate the JWT secret directly via the local DB.
```

## `octop captcha`

Login captcha maintenance against the local database. Works fully offline
(edits the SQLite settings row directly) — the escape hatch for when a
misconfigured captcha provider (wrong keys, unreachable vendor, hostname
not allowlisted) locks everyone out of the dashboard, since the settings
UI itself requires login to reach.

```
Usage: octop captcha [OPTIONS] COMMAND [ARGS]...

  Login captcha maintenance against the local database.

Commands:
  reset    Clear stored captcha settings so login falls back to the slider default.
```

Boot-env captcha (`OCTOP_CAPTCHA_*`) is not touched by `reset` — unset
those in the environment file if they are the actual lockout cause.
Restart `octop run` (if already running) for the change to apply.

## `octop doctor db`

Use `octop doctor db` for a SQLite quick check. Add `--full` for an integrity
check or `--path FILE` to inspect one file. These checks open a fresh SQLite
connection and cannot verify the handles held by a running server.

On Linux, collect a process snapshot before restarting the server. Supply the
PID of the Octop server as seen from the same PID and mount namespaces. In
Docker, run the command inside the container and verify the server PID there.
Set `OCTOP_HOME` to the same directory used by that instance.

```sh
octop doctor db --pid "$OCTOP_SERVER_PID"
octop --json doctor db --pid "$OCTOP_SERVER_PID" --path "$OCTOP_HOME/octop.db"
```

This mode compares open database, WAL and SHM handles in `/proc` with the
device and inode of each current file. It only considers existing databases
discovered under `OCTOP_HOME`. A missing main file or a different mount path can
prevent matching. The command never connects to SQLite, changes files, or
signals the server. It cannot be combined with `--full`, `--fix`, `--reset`
or `--yes`.

The report uses database numbers in discovery order to avoid printing private
paths. Use `--path` to check a specific database. For each matched component,
`deleted` counts unlinked handles and `stale` counts handles whose current path
is missing or has a different file identity. These counts can overlap.
`generations` counts distinct file identities across handles and the current
path. Several handles for the same WAL count as one generation.

Exit code 0 means all matched handles agreed at inspection time. Exit code 1
covers stale handles and inconclusive checks. Check the JSON `status` for
`no_match`, `unsupported`, `unavailable` or `incomplete`. Verify the PID,
mounts and procfs permissions before retrying.

If stale handles persist, preserve the report and relevant redacted logs.
Plan a maintenance window to stop every writer, including the server, and
make a consistent backup before further checks. Leave the WAL and SHM files
in place. A stale handle alone cannot establish corruption or its cause.
Do not run `--fix` or `--reset` based on this snapshot.

## `octop backup`

Export and restore Octop backups. Works fully offline.

```
Usage: octop backup [OPTIONS] COMMAND [ARGS]...

  Backup and restore database + local agent workspaces.

Commands:
  create     Create a backup archive (DB + workspaces + config).
  restore    Restore a backup archive into ~/.octop.
  auto       Automatic backup status and one-shot run.
```

### `octop backup auto`

Automatic backups are scheduled **inside** a running `octop run` process
(via the same system-job mechanism as TLS renewal). Configure in
`config.json` under `backup`, with env overrides
`OCTOP_BACKUP_AUTO_ENABLED`, `OCTOP_BACKUP_SCHEDULE`,
`OCTOP_BACKUP_RETENTION_COUNT`, or via the dashboard Backup settings.

```
Usage: octop backup auto [OPTIONS] COMMAND [ARGS]...

Commands:
  status  Print automatic backup settings from config.json.
  run     Create one automatic backup now and prune by retention.
```

Default schedule when enabled: `cron:0 4 * * *` (daily 04:00, server
timezone). Automatic archives are named `octop-auto-backup-*.tar.gz`;
retention only deletes those files and never touches manual
`octop-backup-*.tar.gz` archives.

## `octop update`

Check for and install a newer Octop release from the configured
channel (PyPI by default).

```
Usage: octop update [OPTIONS]

  Check for and install a newer Octop release.

Options:
  --check / --no-check     Only check; do not install.
  --channel TEXT           Release channel (pypi, testpypi, custom index).
  -h, --help               Show this message and exit.
```

## `octop plugin`

Install and manage third-party plugins (drop into `~/.octop/plugins/`).
The same plugin manager powers the dashboard's "Plugins" page.

Octop also **seeds bundled plugins** into `~/.octop/plugins/` during
`octop init` and every `octop run` start. They are listed in Admin →
Plugins but stay **globally disabled** until you turn them on. An id
already recorded in `config.json` → `bundled_plugins_seeded` is not
copied again after uninstall.

```
Usage: octop plugin [OPTIONS] COMMAND [ARGS]...

  Install and manage plugins.

Commands:
  list       List installed plugins.
  install    Install a plugin (local path or git URL).
  uninstall  Remove an installed plugin.
  reload     Reload all installed plugins without restart.
```

## `octop migrate`

### SQLite to PostgreSQL

Use `octop migrate sqlite-to-postgres` to move the **control plane** of an existing
installation. It copies accounts, secrets, experts, providers, channels, jobs,
chat history and other database rows. It leaves the source and server configuration
unchanged. The source must match the current Octop schema. Extra tables and
columns cause the import to fail.

**Check the scope first.** If the installation has knowledge bases or global
skill packages, keep using SQLite. The command refuses those installations
because their local files and indexes need a separate transfer. Keep the original
workspaces, memory and checkpoint files accessible on the same host. Agents
with no explicit memory backend are pinned to SQLite on the target so they can
still read those files. Explicit backend choices stay intact.

1. Back up the installation. If needed, upgrade the SQLite instance by starting
   this version of Octop once. Stop every writer, including background services.
2. Create a dedicated PostgreSQL database with an empty `public` schema and no
   custom schemas. Set `OCTOP_MIGRATE_DATABASE_URL` in the CLI environment to its
   connection URL using a trusted secret source. The role needs permission to
   create tables. Even a dry run sends **all data, including credentials**, to
   this database. Use a trusted target and protected connection.
3. Run both commands with the actual path to the control-plane database. The
   first performs the full transfer and rolls it back. The second commits schema
   and data together after checking each table's row count. A failed transfer
   rolls back. A populated target is always refused.

   ```sh
   octop --json migrate sqlite-to-postgres --from ~/.octop/octop.db --dry-run
   octop --json migrate sqlite-to-postgres --from ~/.octop/octop.db
   ```

4. Compare the reported counts with the source. Before accepting new traffic,
   set [the server database configuration](configuration.md) to point to the
   target, restart on the same host and verify logins, conversations and memory.
   To revert before new writes, stop the service and restore the old configuration.
   After cutover, new PostgreSQL writes are absent from the SQLite snapshot.

### OpenClaw and Hermes Agent

Bring an existing OpenClaw or Hermes Agent setup into one Octop expert. The
source is read where it lives (`~/.openclaw`, `~/.hermes`, or `--from`) and is
never modified.

```
Usage: octop migrate openclaw [OPTIONS]
       octop migrate hermes [OPTIONS]

Options:
  --from DIRECTORY     Source home directory (default: auto-detect).
  --agent TEXT         Expert to migrate into.
  --user TEXT          Owner of the migrated connectors.
  --skip [models|files|skills|mcp|channels]
                       Leave one kind of content out (repeatable).
  --overwrite          Replace existing workspace files and skills, and the
                       default model.
  --dry-run            Show what would happen; write nothing.
  -h, --help           Show this message and exit.
```

| Section | OpenClaw | Hermes Agent | Lands in Octop as |
|---------|----------|--------------|-------------------|
| `models` | `models.providers`, `agents.defaults.model`, keys from `.env` / `env` / legacy `auth-profiles.json` | `model`, `providers` / `custom_providers`, keys from `.env` | Model providers and, when none is set yet, the default model |
| `files` | Workspace `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `USER.md`, `MEMORY.md`, `TOOLS.md`, `HEARTBEAT.md`, `memory/*.md` | `SOUL.md`, `memories/MEMORY.md`, `memories/USER.md` | Files in the expert's workspace |
| `skills` | `<workspace>/skills`, `~/.openclaw/skills` | `~/.hermes/skills` except the bundled ones | Workspace skills of the expert |
| `mcp` | `mcp.servers` | `mcp_servers` | Custom MCP servers of the acting user (stdio and streamable HTTP) |
| `channels` | `channels.*` for Telegram, Discord, Feishu, QQ, WeCom, DingTalk | The same platforms' variables in `.env` | Channels of the expert, **disabled** |

Nothing that already exists is replaced: a second run reports everything as
skipped. `--overwrite` replaces workspace files, skills and the default model;
providers, MCP servers and channels are never overwritten. Channels arrive
disabled so the old assistant and Octop do not both answer on the same bot —
stop the old one, then enable the channel.

Scheduled jobs, SSE-only MCP servers, OAuth-only model logins and platforms
Octop has no channel for are listed after the table and left behind. Start
with `--dry-run`; root `--json` prints the same report as JSON. The command
exits with status 1 when any item failed.

```text
$ octop --agent <id> migrate openclaw --dry-run
$ octop --agent <id> migrate hermes --from /srv/hermes --skip channels
```

Like `agent create`, the command boots a short-lived in-process server; if
`octop run` is already running, restart it afterwards to load the migrated
providers and channels.

## `octop acp`

Expose an Octop agent as a stdio JSON-RPC ACP server. Boots a
standalone `OctopServer` (reads `~/.octop`); does **not** require
`octop run` to be running.

```
Usage: octop acp [OPTIONS]

  Run Octop agent as ACP server (stdio).

Options:
  --agent TEXT   Agent to expose (default: OCTOP_AGENT or first agent).
  --debug        Log to stderr.
  -h, --help     Show this message and exit.
```

See [ACP integration](./acp.md) for the Zed setup example and the
runner object schema.

## `octop clean`

Reset CLI state, or delete Octop data under `~/.octop`. `--all` keeps the
install runtime (`venv/`, `bin/`). Destructive — read the help carefully.

```
Usage: octop clean [OPTIONS]

  Remove CLI state, or delete Octop data under ~/.octop (keeps venv/ and bin/).

Options:
  --state / --all       What to remove.
  --yes                 Skip the confirmation prompt.
  -h, --help            Show this message and exit.
```

## `octop config`

Inspect / edit `~/.octop/cli_state.json` (default base URL, user,
agent).

```
Usage: octop config [OPTIONS] COMMAND [ARGS]...

  CLI state (base URL, defaults).

Commands:
  show       Print the current CLI state.
  set-user   Pin the default --user.
```

## `octop completion` / `octop version`

```text
$ octop completion show bash   # dump a shell snippet
$ octop completion install     # append to ~/.zshrc / ~/.bashrc
$ octop version                # print the installed octop version
```

## CLI state file

`~/.octop/cli_state.json` stores:

```json
{
  "base_url": "http://127.0.0.1:8088",
  "token": null,
  "default_user": null,
  "default_agent": null
}
```

The path is exposed as `octop.cli.support.state.default_state_path()`
and can be overridden via `OCTOP_HOME`. Delete the file to log out
the CLI without hitting the server. The dashboard and HTTP callers
do not share this file — they manage their own tokens.
