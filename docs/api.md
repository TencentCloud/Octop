# API Reference

Dashboard routes are mounted under `/api`. A2A invitations use a separate
`/a2a/` path on the same host. JSON unless otherwise noted; SSE
endpoints emit `text/event-stream`; chat turns use a WebSocket
described in [Chat (WebSocket)](#chat-websocket).

> **Interactive docs** (Scalar) live at `/api/docs` when
> `enable_api_docs=true` (or `OCTOP_ENABLE_API_DOCS=1`). The schema
> is at `/api/openapi.json`.

## Authentication

For external Codex memory extraction, the dashboard publishes with
`PUT /api/memory-mcp/tokens/{token_id}/codex-model?space_id=...&apply=true` using the signed-in user's
space management session. An opted-in hook calls `POST /api/memory-mcp/codex-config` with its own writable
Memory bearer token. An empty request object fetches the published mode and revision. Sending
`applied_revision` acknowledges the matching revision. Terminal status and completed model runs remain separate.

`POST /api/memory-mcp/codex-review` accepts the terminal's captured event IDs and reviews up to three
independently updateable facts per turn. Each proposed fact carries a standalone assertion and an exact
quote from its owning user event. Temporary directives and informational questions are skipped.
A repeated fact appends evidence to the original record. An explicit, evidenced change supersedes the
previous confirmed value and retains its history. An uncertain change creates a conflict for review. A successful nonempty response includes `candidate_ids` and the first
`candidate_id` for older uploaders. An empty review returns `status: skipped`. Review credentials and
existing completed-turn receipts retain their original scope.

The dashboard pins the terminal installer to the octop-memory v1.0.8 release. Writable Codex
installations opt in with `OCTOP_CODEX_PANEL_SYNC=1` and the dashboard's review URL. A build
can also supply a matching same-origin wheel with `VITE_CODEX_HARNESS_WHEEL` and a SHA-256
fragment. Installation commands prompt for a token locally, and manual JSON contains a
`<TOKEN>` placeholder. Copying setup leaves the current credential active. Explicit rotation
first resolves the token in the managed space, then returns its replacement once.

| Header | Value |
|--------|-------|
| `Authorization` | `Bearer <access_token>` from `POST /api/auth/login` |

Tokens expire after `OCTOP_ACCESS_TOKEN_TTL` seconds (default 24 h).
An authenticated request renews the token once less than two-thirds of that
lifetime remains, so active use extends the session from the last renewal.
Changing the password invalidates outstanding tokens; the change-password
response returns a replacement in `X-Octop-Access-Token`.
Rotating the JWT secret (`octop admin rotate-jwt-secret`) invalidates
every outstanding token immediately. Login attempts are rate-limited
(`OCTOP_LOGIN_MAX_ATTEMPTS` / `OCTOP_LOGIN_LOCKOUT_SECONDS`); the
admin can clear the lockout with `POST /api/users/{id}/unlock-login`.

### Auth column legend

- **public** — no token required.
- **user** — any logged-in account.
- **owner** — same user that owns the resource (or admin).
- **admin** — admin role required.

### Public endpoints (no token)

`/api/docs`, `/api/openapi.json`, `/api/health`, `/api/health/ready`, `/api/setup/*`,
`/api/auth/login`, `/api/auth/captcha`, `/api/auth/oidc/status`, `/api/auth/oidc/start`,
`/api/auth/oidc/callback`, `/api/auth/oidc/exchange`, `/api/auth/oauth/status`,
`/api/auth/oauth/start`, `/api/auth/oauth/callback`, `/api/auth/oauth/exchange`,
`/api/auth/ldap/status`, `/api/auth/passkey/status`,
`/api/connectors/oauth/callback`, and `/api/internal/mcp/*`. All other routes are JWT-gated by
`api/middleware/jwt_auth.py`; the setup lockdown middleware
(`api/middleware/setup_lockdown.py`) additionally blocks non-setup
routes until the wizard finishes.

Both health probes are available before the wizard finishes. `GET /api/health`
checks liveness. Its `db` field means the control plane has been bound.
`GET /api/health/ready` returns HTTP 200 with `{"status":"ready"}` when the
server has started and the current database pool can run `SELECT 1`. It returns
HTTP 503 with `{"status":"unready"}` during setup without a bound database,
while draining, or on database errors and timeouts. Each request waits up to
two seconds. Concurrent probes share one database check per process.

Password login may require a vendor captcha token. `GET /api/auth/captcha`
returns `{provider: "slider"}` by default (dashboard slider only; no server
check). When a strong provider is active (`turnstile`, `hcaptcha`,
`recaptcha`, `recaptcha-v3`, `tencent`), `POST /api/auth/login` must include
`captcha_token` (max 4096 characters; for `tencent` the dashboard sends the
callback pair as `ticket:randstr`, verified via GET with the client IP).
Captcha failures do not increment
login lockout. OIDC login is unchanged. A request for an unknown username
with a garbage token still triggers one outbound siteverify request (bounded
by a 10s timeout and the token length limit); a known locked user is
rejected before siteverify.

Offline recovery: delete the `captcha.settings` row via local CLI /
`settings_repo` if a settings-sourced strong provider is unreachable. If
the process refused to start because `OCTOP_CAPTCHA_PROVIDER` is strong
without both keys and no readable settings blob, edit `~/.octop/env` on
disk — the dashboard and `PUT /api/envs` are unreachable until the
process starts. `GET /api/envs` redacts `OCTOP_CAPTCHA_SECRET` as
`********`; sending that sentinel on PUT keeps the on-disk value.

If you serve the dashboard behind a CSP, allow
`challenges.cloudflare.com`; `js.hcaptcha.com`, `newassets.hcaptcha.com`,
`api.hcaptcha.com`; `www.google.com`, `www.gstatic.com`;
`turing.captcha.qcloud.com`, `captcha.qq.com`, `ssl.captcha.qq.com`. Octop
does not set these headers itself.

## Setup & auth

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/setup/status` | public | `{required, completed, has_admin}` |
| `GET`    | `/setup/presets` | public | Provider templates for the wizard |
| `POST`   | `/setup/begin` | public | Begin a wizard session (no password) |
| `POST`   | `/setup/verify-password` | public | Exchange the wizard password for a session token |
| `GET`    | `/setup/validate-token` | public | Check a wizard session token |
| `POST`   | `/setup/initial-admin` | public | body `{username, password, display_name?, email?}` → `201` |
| `POST`   | `/setup/test-provider` | public | Ping a provider draft (kind/base_url/api_key/model) |
| `POST`   | `/setup/finish` | public | Finalise setup and unlock the rest of the API |
| `GET`    | `/auth/captcha` | public | `{provider, site_key?}` for the login widget; 503 while setup is required |
| `POST`   | `/auth/login` | public | body `{username, password, captcha_token?}` (`username` may be email) → `{access_token, role, user, ...}`. When no local password matches, the credentials are retried against the configured LDAP directory; a first directory login provisions an Octop account (unless `auto_provision` is off) and derives the role from `admin_groups` |
| `GET`    | `/auth/oidc/status` | public | OIDC login availability and provider display name |
| `POST`   | `/auth/oidc/start` | public | body `{redirect_after?}` → identity-provider authorization URL |
| `GET`    | `/auth/oidc/callback` | public | Identity-provider callback; redirects to dashboard login completion |
| `POST`   | `/auth/oidc/exchange` | public | body `{code}` → same JWT response as `/auth/login` |
| `GET`    | `/auth/oidc/config` | admin | OIDC provider configuration and callback URL; client secret is omitted |
| `PUT`    | `/auth/oidc/config` | admin | Write OIDC provider configuration; `client_secret` is write-only |
| `POST`   | `/auth/oidc/config/test` | admin | Verify configured discovery metadata and JWKS endpoint |
| `GET`    | `/auth/oauth/status` | public | `{providers:[{kind, display_name, enabled}]}` |
| `POST`   | `/auth/oauth/start` | public | body `{kind, redirect_after?}` → authorization URL |
| `GET`    | `/auth/oauth/callback` | public | App OAuth callback (`code` or DingTalk `authCode`); same completion page as OIDC |
| `POST`   | `/auth/oauth/exchange` | public | Same one-time code exchange as `/auth/oidc/exchange` |
| `POST`   | `/auth/oauth/bind/start` | user | body `{kind, redirect_after?}` → bind the identity to the current user |
| `POST`   | `/auth/oauth/unbind` | user | Unlink one SSO identity by `kind` (requires a local password when it is the last login method) |
| `GET`    | `/auth/oauth/providers/{kind}` | admin | Provider config; `kind` is `oidc`, `feishu`, `dingtalk`, or `wecom` |
| `PUT`    | `/auth/oauth/providers/{kind}` | admin | Upsert provider config; `client_secret` is write-only; WeCom uses `extra.agent_id` |
| `POST`   | `/auth/oauth/providers/{kind}/test` | admin | Test provider credentials |
| `GET`    | `/auth/ldap/status` | public | `{enabled, display_name}` for the login page hint |
| `GET`    | `/auth/passkey/status` | public | `{passwordless_login}` — whether the login page offers “Sign in with a passkey”. Default `false` until an admin enables it |
| `GET`    | `/auth/ldap/config` | admin | Directory settings; `bind_password` is never returned (`has_bind_password` instead) |
| `PUT`    | `/auth/ldap/config` | admin | Upsert directory settings; `bind_password` is write-only (omit to keep the stored one) |
| `POST`   | `/auth/ldap/config/test` | admin | Service bind + probe of `user_base_dn` → `{ok, detail}` |
| `POST`   | `/auth/logout` | user | `204` |
| `GET`    | `/auth/me` | user | `{id, username, role, display_name, locale, ...}` |
| `PATCH`  | `/auth/me` | user | body `{display_name?, locale?, ...}` |
| `POST`   | `/auth/change-password` | user | body `{old_password, new_password}` → `204`, with a replacement access token in `X-Octop-Access-Token`. Outstanding tokens stop working. Accounts without a local password (directory/SSO-provisioned) get `PASSWORD_NOT_SET` |
| `GET`    | `/health` | public | `{status: "ok", version}` |

## Users (admin)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/users` | admin | `[{id, username, role, display_name, email, enabled, ...}]` |
| `POST`   | `/users` | admin | body `{username, password, role, display_name?, email?, permissions?, workspace_root_dir?, token_quota?, token_period?}` → `201`. `token_period` is `daily`, `monthly`, or `null` (lifetime). Role policies store the same window as `token_quota` values `N`, `N:daily`, or `N:monthly`. |
| `GET`    | `/users/{id}` | admin | full user row |
| `PATCH`  | `/users/{id}` | admin | body subset of `{role, display_name, email, enabled, locale, token_quota?, token_period?}`. Omitting `token_period` keeps the stored window. |
| `POST`   | `/users/{id}/reset-password` | admin | body `{new_password}` → `204` |
| `POST`   | `/users/{id}/unlock-login` | admin | `204` (clears the lockout) |
| `DELETE` | `/users/{id}` | admin | `204` |

## Agents

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/agents` | user | `[{id, agent_id, name, persona_mbti, state, unread_count, last_active, ...}]` — `last_active` is this user's latest thread touch (unix seconds), or `null` |
| `POST`   | `/agents` | user | body `{name, persona_mbti?, default_model?, system_prompt?, description?, icon?, template_name?, config?}` → `201` |
| `GET`    | `/agents/{id}` | owner | full agent row |
| `PATCH`  | `/agents/{id}` | owner | body subset of create body |
| `DELETE` | `/agents/{id}` | owner | `204` |
| `POST`   | `/agents/{id}/start` | owner | `204` |
| `POST`   | `/agents/{id}/stop` | owner | `204` |
| `POST`   | `/agents/{id}/reload` | owner | `204` (rebuild harness runtime) |
| `POST`   | `/agents/{id}/read` | owner | `204` (mark unread badge cleared) |
| `GET`    | `/agents/{id}/status` | owner | `{state, last_error?, memory_maintenance?, ...}` |
| `POST`   | `/agents/from-expert/{expert_id}` | user | body `{name, ...}` → `201` (creates from bundled expert template) |
| `GET`    | `/agents/{id}/tool-settings` | owner | built-in + installed plugin tools with enable / disableable / available flags |
| `PUT`    | `/agents/{id}/tool-settings` | owner | body `{disabled_builtin: string[], plugins?}` — persists denylist + plugin flags (hot-sync, no reload) |
| `PATCH`  | `/agents/{id}/tool-settings/{tool_name}` | owner | body `{enabled, source, plugin_id?}` — toggle one tool (hot-sync) |

Create and patch accept the same per-expert runtime fields the dashboard shows
under advanced options (`max_iters`, sampling, `compaction`, tool-call limit,
model retry, tool retry). They are stored on the agent and returned as
top-level fields, not inside `config`. Omit a field to keep its default;
send `null` to clear a stored override.

Tool calls in one user turn default to 40 (`tool_call_run_limit`). Reaching
the cap ends that turn. `tool_call_limit_enabled: false` removes the cap.
Model retry defaults to on, 2 extra attempts, 1s–60s, and fails the turn when
exhausted. Tool retry defaults to on, 5 extra attempts, 1s–60s, and only
retries a tool that raises; the error is then handed back to the model.
These middleware settings apply the next time the expert starts.

## Cross-platform collaboration (A2A)

Open **Experts → Cross-platform collaboration**. Both sides can use their
existing dashboard without starting another listener.

1. In **Share an expert**, select an enabled native expert, managed expert
   or team you own. Choose permissions, duration and limits, then confirm.
   The web form defaults to seven days and a single-use link or QR code.
   A recipient on the same instance can be named by username. Otherwise
   anyone with the link can claim it once within 15 minutes. A caller label
   is for your records and does not restrict redemption.
2. In **Remote experts**, open the invitation in your own Octop or paste it
   into the address field. Check the issuing host, permissions and expert
   name before adding it. For other A2A services, use the address and an
   optional bearer key. A public card alone cannot confirm access. Choose
   **Add and chat** to open the conversation. You can also mention the
   expert with `@`, add it to a team or send a task. The current chat text
   goes to the remote service. Pasting an Octop invite in chat opens a
   preview. A request like "Share my expert with Li, 7 days, chat only"
   prepares a draft for review. Check the actual recipient and limits.
3. In **Collaboration tasks**, inspect results and attachments, reply to
   requests for input or cancel. The owner reviews tool approval in the
   associated chat. The caller can then continue the original task.
   Octop peers also support team progress and cooperative pause at an
   execution boundary. A tool already running can still finish. Check for
   side effects before confirming a retry or sending the input to another
   expert. Either choice creates a new task.
4. In the **Directory**, search opted-in experts on this instance and
   your own saved connections. Request access, mark favorites, view recent
   experts or filter by source. Listing publishes the expert name, owner
   display name and selected summary. It grants no access. Probe a saved
   connection to check availability without running a model. The open
   dashboard polls for pending requests, task changes and watched peers
   approximately every 25 seconds. Collaboration history omits message
   bodies and keys.

### Permissions and limits

Native sharing defaults to chat without tools or selectable skills. The
skills template requires a selection. Skills and custom permissions both
limit tool access to the selected tools within the expert's configuration.
A skill filter by itself cannot constrain what a tool can read. Inherited
permissions use the expert's current capabilities, knowledge and approval
rules. Managed experts and teams support inherited permissions, duration
and daily call limits. Share a dedicated expert when data must be isolated.

Daily calls reset on the configured server date. For native experts, a
token ceiling or estimated CNY budget uses cumulative measured thread usage
and the owner's price per million tokens. Admission checks run before the
next turn. One turn can exceed the remaining amount. If usage is missing,
subsequent metered turns are blocked until usage is reported. Expiration,
key replacement and revocation prevent further access. Renew or revoke
each invitation separately. When a replacement link matches a saved
connection, preview it and confirm **Update connection**. The expert
keeps its name, favorites and group. Tasks from the old connection
will no longer appear.

### Deployment and recovery

Use a reachable HTTPS origin. Route the dashboard, `/join-expert`, `/api/`
and `/a2a/` through the reverse proxy and preserve scheme and host. Outbound
requests follow the server's URL policy. Keep invitation links private.
The short-lived code travels in the URL fragment. Preview and redemption
use POST bodies. Long-lived credentials stay on the servers in pairing
mode. API callers opt in with `pair: true`. Direct key mode is available
for compatible clients. Never include bearer keys in URLs.

Use one dashboard worker. The settings store encrypts connection records,
invitation credentials, recent task snapshots and context handles. Each
invitation has its own task history. Key replacement invalidates previous
handles. After restart, clients can reopen stored results and check active
remote tasks. Interrupted local work is marked failed to avoid repeating
tool calls. Waiting task and approval references can be restored, but
continuation depends on the underlying runtime retaining the session.
Chat history and audit events have separate retention policies.

Dashboard requests require the expert permission. Remote connections and
outbound calls also require custom connector access. The authenticated user
must own the expert. Agent API tokens cannot manage these resources.

| Dashboard path | Methods | Purpose |
| --- | --- | --- |
| `/api/a2a` | GET | My experts, invitations and remote connections |
| `/api/a2a/discover` | POST | Preview an address and optional bearer key |
| `/api/a2a/peers` | POST | Save or reconnect a private remote expert |
| `/api/a2a/peers/{agent}` | PATCH, DELETE | Set source, favorite or availability reminder, or remove the connection |
| `/api/a2a/peers/{agent}/probe` | POST | Check connectivity and latency |
| `/api/a2a/peers/{agent}/renew` | POST | Request an extension from the owner |
| `/api/a2a/catalog` | GET | Browse listed experts on this instance |
| `/api/a2a/catalog/{agent}` | PUT | Set listing visibility and summary |
| `/api/a2a/catalog/{agent}/access` | POST | Request access |
| `/api/a2a/catalog/{agent}/access/{username}` | DELETE | Dismiss a request |
| `/api/a2a/experts/{agent}/skills` | GET | Enabled native skills |
| `/api/a2a/experts/{agent}/links` | POST | Issue an invitation |
| `/api/a2a/experts/{agent}/links/{key}/rotate` | POST | Replace the bearer key |
| `/api/a2a/experts/{agent}/links/{key}/renew` | POST | Extend an invitation |
| `/api/a2a/experts/{agent}/links/{key}` | DELETE | Stop sharing |
| `/api/a2a/peers/{agent}/send` | POST | Send or continue a task |
| `/api/a2a/tasks` | GET | Recent inbound and outbound tasks |
| `/api/a2a/tasks/{agent}` | POST | Inspect, pause, resume or cancel a task |
| `/api/a2a/monitor` | POST | Refresh active remote tasks and return alerts |
| `/api/a2a/activity` | GET | Recent collaboration activity |

Each invitation mounts a scoped `/a2a/{agent_id}/{key_id}` base with a public
`/.well-known/agent-card.json` below that base. Use the bearer key for protected
operations. Octop adds `POST /pair` for invitation preview and redemption
and authenticated `POST /control` for extension requests and pause/resume
under this base. Standard clients can use the direct key without either
extension. See [standalone A2A](cli.md#octop-a2a) for gRPC, card signing
and webhook options.

## Skills and skill packages

Skill copy operations create snapshots; they do not keep the source and
destination synchronized after the request completes.

Packages default to private (`shared=false`). The creator and administrators
can see private packages. Sharing can make a package available to everyone or
only to selected groups.

To allow viewing and mounting without package management, grant
`skill_packages_use` and remove `skill_packages` from the user or role.
The read-only catalog respects package visibility and group membership.
The list and detail endpoints return `can_write`, `can_copy` and `can_download`
as false for this grant alone. Creation, import, editing, sharing, deletion,
copying into a workspace, pushing to a package and downloads still require
`skill_packages`. Ownership, `copy_policy` and `allow_download` continue to apply.
On a supported expert the owner can browse, mount and unmount packages with
`skill_packages_use` alone. No `experts` or `skills` grant is needed for those
actions. Enabling or disabling an individual skill requires `skills`.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/skill-packages` | `skill_packages` or `skill_packages_use` | Own packages and visible shared packages |
| `GET` | `/skill-packages?writable_only=true` | `skill_packages` or `skill_packages_use` | Returns an empty list with only `skill_packages_use` |
| `POST` | `/agents/{id}/skill-packages/{package_id}/copy` | owner (`skill_packages`) | body `{skill_slugs: string[], overwrite?: boolean}`; copy selected package skills into the workspace |
| `POST` | `/agents/{id}/skills/{slug}/push-to-package` | owner (`skill_packages`) | body `{package_id, overwrite?: boolean}`; copy a workspace skill into a package created by the user (or any package for admins) |

## Knowledge bases (read & browsing)

To let users manage personal knowledge bases without sharing them, grant
`knowledge_bases_private` and remove `knowledge_bases`. Users can still read
and use shared bases visible to them. Creating or updating with `shared=true`,
`visibility=all`, `visibility=groups` or nonempty `group_ids` returns HTTP 403.
Previously shared bases remain read-only, including as move destinations.
An owner can revoke sharing with a separate
`PATCH /knowledge-bases/{kb_id}` containing `{"visibility":"owner"}`, then
resume editing. Configuring instance-wide embedding and retrieval settings
still requires `knowledge_settings`.

Both limited grants are opt-in. Administrators retain full access, and a full
management grant takes precedence when both are selected. Existing users and
the default role keep their permissions. Update existing users separately
when changing a role template.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/knowledge-bases/capability` | user | Feature capability, limits, OCR/rerank/graph status, and `document_browsing_v2: true` when paginated directory browsing, batch views, and navigation endpoints are available |
| `GET` | `/knowledge-bases/{kb_id}/documents` | readable base | Omit `prefix` for the full-base document array (legacy). Pass `prefix=""` for root direct children or `prefix="<folder>"` for immediate children. When `prefix` is explicit, supports `limit` (1–100), `after_id` (requires `limit`; returns `409` if missing, cross-base, moved out of folder, or wrong kind), and `kind` (`all` \| `folders`). Ordered folders-first, path ascending. `include_excerpt` defaults to `true`; `false` skips index reads and returns empty `chunk_excerpt` |
| `POST` | `/knowledge-bases/{kb_id}/documents/batch` | readable base | Read-only batch projection: body `{"ids": [...], "view": "metadata" \| "status" \| "excerpt"}`. `ids` accepts 1–100 items before deduplication and returns an array in deduplicated input order; missing, moved-out, or cross-base IDs are omitted. `metadata` returns full rows with accurate `has_original` and empty `chunk_excerpt`; `status` returns `{id, status, chunk_count, error_message, updated_at}`; `excerpt` returns `{id, updated_at, chunk_excerpt}` for readable, ready files |
| `GET` | `/knowledge-bases/{kb_id}/documents/navigation` | readable base | Lightweight full-base file list (excluding folders) in path order with only `{id, path, filename, content_type, source_url}` for preview prev/next; performs no original-file or excerpt reads |

## Chat (WebSocket)

Submit a dashboard approval with its `pending_id`. The server continues an
accepted resume if the SSE connection closes during a reload. Read thread
history to recover the result or the next approval. Replaying the same
pending ID cannot start another resume. A stalled SSE reader can lose live
frames while the server finishes the turn. Restarting the server can still
interrupt that work.

| Path | Auth | Notes |
|------|------|-------|
| `WS /agents/{id}/chat/ws?token=<jwt>` | owner | Primary dashboard turn endpoint. Send `{"type":"user_turn", ...}` frames (optional `hitl_policy` is a thread-scoped tool-approval bypass); server replies with harness stream chunks ending in `{"type":"done"}` or `{"type":"error","message":"..."}`. `{"type":"ping"}` → `{"type":"pong"}`. `{"type":"subscribe","thread_id"}` → `{"type":"turn_status","thread_id","active"}` plus a `steer.queue_snapshot` baseline (attach to an in-flight turn without cancelling on disconnect). `{"type":"cancel","thread_id"}` stops the active turn and discards its queued steers (explicit stop; disconnect alone does **not** cancel). See [Mid-turn steering](#mid-turn-steering) for steer frames. |
| `GET /agents/{id}/chat/welcome` | agent access | `{welcome_message, quick_prompts, task_examples}`; `task_examples` is `null` when the workspace field is absent |
| `POST /text/assist` | JWT | Unified polish/generate: body `{kind, text?, context?, locale?, default_model?, agent_id?}` → `{text}`. Form kinds require `context.name`; `chat.prompt` requires `text`. Model defaults to automatic routing. |
| `POST /agents/{id}/chat/polish` | owner | **Deprecated** compat alias for `POST /text/assist` with `kind=chat.prompt` |
| `POST /agents/{id}/chat/hitl/resume` | owner | body `{thread_id, decisions: [...], hitl_policy?}` → SSE chunk stream; finishes with `{"type":"done"}`. When the resume stops on another approval, the done frame is `{"type":"done","hitl_paused":true}` and parked steers stay queued. Optional `hitl_policy` (`ask` / `allow_all` / `allow_tools`) is a thread-scoped bypass and does not change global tool-approval settings. |

Model calls retain LangChain's default retry eligibility and the configured
retry budget/backoff. Exhausted calls raise and remain failed
checkpoint tasks, without a synthetic assistant reply. WebUI, IM and team tasks
display the failure separately. Team rooms publish an `error` frame followed by
`done`; stored error bubbles carry `additional_kwargs.octop_stream_error` for
history display. These diagnostics and automatic team failure notifications do
not become long-term memory.

### IM conversation updates

For incoming IM turns, the user's `/api/notifications/ws` connection receives
`{"type":"im.thread_changed","agent_id":"…","thread_id":"…"}` when the
question is projected and when the turn ends or pauses. Refresh the session
list and active history on receipt. The notification contains no message text
and should not raise a toast. Ready projections store the question immediately
and deduplicate it by ID at completion. While the turn runs, `turn_active`
is local to the serving process. IM reply tokens are not mirrored to this socket.

### Legacy SSE

The previous `POST /agents/{id}/chat/stream` is gone. The dashboard
streams turns over the WebSocket above; HITL resume stays on SSE
because each request is a one-shot continuation.

### Mid-turn steering

While a turn is active, a `user_turn` frame may carry `delivery`
(`auto` \| `steer` \| `follow_up`), `client_pending_id` (client UUID for
correlation) and `expected_turn_id` (the `turn.started` id, for optimistic
concurrency). The server is authoritative: busy `auto`/`steer` steers the
active turn (queued server-side, bounded by depth and byte caps); idle `auto`
starts a normal new turn; `follow_up` while busy is rejected; new steers are
rejected while a HITL card is pending. Replies arrive on the thread:

| Frame | Meaning |
|-------|---------|
| `turn.started` / `turn.resumed` / `turn.ended` | logical turn lifecycle; `turn.ended` carries `hitl_paused: true` when steers stay parked across an approval pause |
| `steer.ack` | direct reply on the sending socket (`queued` / `rejected` / `removed`, with `reason`) |
| `steer.queued` | steer accepted into the active turn queue (`pending_id`, `queue_length`, `preview`) |
| `steer.drained` | queued steers injected as a user message; the same turn continues (`turn.resumed` follows) |
| `steer.discarded` | queue dropped (`turn_cancelled` / `turn_failed` / `continuation_exhausted` / `park_expired`) |
| `steer.removed` / `steer.rejected` | `steer_remove` confirmation / structured rejection |
| `steer.queue_snapshot` | server-authoritative queue baseline (on subscribe) |

Drain happens only at safe boundaries: when tools have run, the first model
output after the completed tool batch preempts the stream (that chunk and
anything after it, except `done` / `error`, are not forwarded) and the queued
steers continue the same logical turn; after a pure-text answer steers drain
at the natural turn end. Image and file blocks on the `user_turn` are queued
with the text and replayed on drain. Steers parked across an HITL pause drain
after the approval resumes, and only when that resume does not stop on a new
approval card. A park older than 30 minutes is discarded (`park_expired`).
`{"type":"steer_remove",...}` withdraws one queued item before it drains. The client puts the draft back only after `steer.ack` with `status: "removed"` and without `already_drained`; an already-drained item stays in the continuation.

## Threads & history

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/agents/{id}/chat/sessions` | owner | `[{id, thread_id, title, archived, last_active, unread, ...}]` |
| `POST`   | `/agents/{id}/chat/sessions` | owner | body `{session_key?}` → `{thread_id, session_key}` |
| `PATCH`  | `/agents/{id}/chat/sessions/{thread_id}` | owner | body `{title?, pinned?}` → updated row |
| `DELETE` | `/agents/{id}/chat/sessions/{thread_id}` | owner | `204` (archives the active row) |
| `GET`    | `/agents/{id}/chat/sessions/{thread_id}/history` | owner | paginated message history; `turn_active` tells a reconnecting client whether to re-`subscribe` over the chat WebSocket |
| `POST`   | `/threads/search/warmup` | user | activate conversation indexing; body `{retry_failed?, agent_id?, as_user?}`; returns the search status snapshot |
| `GET`    | `/threads/search/status` | user | `{activated, state, build_epoch, total_threads, ready_threads, pending_ready_threads, pending_legacy_threads, failed_threads, running}` |
| `GET`    | `/threads/search/recent` | user | Optional `agent_id`, admin `as_user`, and `limit` (1–20, default 8). Returns visible conversations in `items` ordered by `last_active` then `thread_id`, both descending. Each title row includes `agent_name`. No query or search index is required. |
| `GET`    | `/threads/search` | user | `q`, `scope=conversations\|files` (default `conversations`), optional `agent_id`, `thread_id`, `as_user`, `cursor`, `limit`. Conversation pages default to 20 hits. Each matching title or message appears separately in `items`, with title hits first, then exact phrases, then messages matching all terms separately. Conversation hits include `agent_name` and `role` (`title`, `user`, or `assistant`). File hits include `producer_agent_name`. Pass `next_cursor` as `cursor` to continue. |
| `GET`    | `/agents/{id}/threads/{thread_id}/history/around` | visible thread | `anchor` (`msg:<id>` or `seq:<gen>:<seq>`), `direction`, bidirectional cursors, `anchor_stale` |

**Tool result blocks.** `tool_result` blocks in history (and `tool_result`
frames on the chat WebSocket) carry the tool's return value in `output`. When a
plugin returns a large `octop_ui` payload, the backend offloads the envelope's
`data` field: `output` then contains the slim envelope with
`data_ref: "artifact"`, and the full payload is on the block's `artifact` key
(absent otherwise). An explicit `data` key always takes precedence over
`data_ref` when both appear. Clients that render plugin UIs must resolve
`data_ref` from `artifact`; clients that only read `output` keep working.

### Trajectory ledger

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/agents/{id}/threads/{thread_id}/trajectory` | owner | paginated event summaries; use `before_seq` for older rows |
| `GET` | `/agents/{id}/threads/{thread_id}/trajectory/events/{event_id}` | owner | full event payload |
| `GET` | `/agents/{id}/threads/{thread_id}/trajectory/metrics` | owner | aggregated turn, timing, and token metrics |
| `GET` | `/agents/{id}/threads/{thread_id}/trajectory/stream` | owner | live SSE events; resume with `after_seq` or `Last-Event-ID` |
| `GET` | `/agents/{id}/threads/{thread_id}/trajectory/export` | owner | full ledger download as JSONL (default) or JSON |

## Channels

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/agents/{aid}/channels` | owner | list of channel rows |
| `POST`   | `/agents/{aid}/channels` | owner | body `{kind, name, config}` → `201` |
| `GET`    | `/agents/{aid}/channels/{cid}` | owner | channel row |
| `PATCH`  | `/agents/{aid}/channels/{cid}` | owner | body subset → updated row |
| `DELETE` | `/agents/{aid}/channels/{cid}` | owner | `204` |
| `POST`   | `/agents/{aid}/channels/{cid}/test` | owner | `{ok, error?}` (instantiate → start → stop) |
| `POST`   | `/agents/{aid}/channels/probe` | owner | `{ok, reason?, detail?}` — preflight a candidate config |
| `POST`   | `/agents/{aid}/channels/{platform}/qrcode/generate` | owner | platform-specific bot creator (wecom, weixin, feishu, yuanbao) |
| `POST`   | `/agents/{aid}/channels/{platform}/qrcode/poll` | owner | poll bot creator state |
| `POST`   | `/agents/{aid}/channels/{platform}/bot-creator/start` | owner | start a bot-creator flow |
| `POST`   | `/agents/{aid}/channels/{platform}/bot-creator/poll` | owner | poll progress |
| `POST`   | `/agents/{aid}/channels/{platform}/bot-creator/stop` | owner | stop an in-flight bot creator |

## Application branding

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/branding` | public | Returns `page_title` (empty for the default), `show_version`, `revision` (empty for built-in artwork), and independent `mark`, `light`, `dark` and `use_mark` flags. Available before setup. |
| `GET` | `/branding/image?slot=mark` | public | Normalized PNG for `mark`, `light`, `dark`, `apple`, `pwa`, or `maskable`. Unconfigured slots return 404. |
| `GET` | `/branding/manifest.webmanifest` | public | Web app manifest with versioned icons. |
| `PUT` | `/admin/app-config/branding` | `app_config` | Multipart form with `show_version`, optional `mark`, `light` and `dark` files (static PNG/JPEG/WebP, up to 2 MiB and 4096 × 4096 each). Use 1:1 for the main logo and 753:289 for both wordmarks after EXIF orientation. Omitted files are kept. Repeat `clear` for any slot or send `reset=true` to restore all built-in images. Set `use_mark=true` to explicitly use the main logo only for missing wordmarks. |

In App Config, the dashboard opens a local editor if the selected image does not match its frame. Both wordmarks use the built-in 753 × 289 px canvas. The main logo uses a square frame. All three editors open and reset with the whole image centered. Use the slider, minus and plus buttons, mouse wheel or a two-finger pinch to zoom. Drag or use the arrow keys to move the image. Empty space is transparent and content outside the frame is cropped. You can adjust any newly selected image before saving. Applying a crop only updates the preview. Saving branding sends the resulting image and discards the local editing draft. To change the crop after saving, select the original file again. Direct API clients must supply images with the required aspect ratios.

The optional `page_title` form field sets the public browser tab title, including on the sign-in page. It accepts a single line of plain text up to 64 Unicode code points after trimming. Omit the field to preserve the current title or send an empty string to restore Octop. Resetting logos preserves the title. Shared conversations keep their own title and append the custom title when set.

Version visibility controls the navigation and startup display. With the version hidden, the desktop wordmark aligns with the navigation icons and the fold button lines up with the chat toggle. The mobile wordmark remains centered. Update management, diagnostics, and API version reporting remain available.

## Cron

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/settings/timezone` | user | process-level `{timezone}` from `default_timezone` |
| `GET`    | `/settings/upload` | user | `{max_upload_mb, max_upload_bytes}` from `max_upload_mb` |
| `GET`    | `/settings/hitl` | user | `{enabled, tool_guard_require_approval, show_approval_ui}` — `show_approval_ui` is true when tool HITL is on or command guard is `require_approval` |
| `GET`    | `/settings/captcha` | `captcha` | `{active, available, providers, source, v3_min_score}`; secrets omitted |
| `PUT`    | `/settings/captcha` | `captcha` | merge `{active?, providers?}`; empty secret keeps ciphertext; `null` removes a pair |
| `GET`    | `/settings/webauthn` | `captcha` | `{rp_id, origins, passwordless_login}`; `passwordless_login` defaults to `false` |
| `PUT`    | `/settings/webauthn` | `captcha` | merge `{rp_id?, origins?, passwordless_login?}`; omitted fields keep the stored value |
| `GET`    | `/cron/settings` | user | compat alias of `/settings/timezone` |
| `GET`    | `/agents/{aid}/cron/examples` | agent access | `{task_examples}` from workspace `.octop/manifest.json` (`{zh,en}` string arrays, display-normalized to 3 or 6); `null` if the field is absent (dashboard keeps default cards). Prefer `GET /agents/{aid}/chat/welcome` which includes the same field. |
| `GET`    | `/agents/{aid}/cron` | owner only | list cron rows; non-owners (including admin) get `[]` |
| `POST`   | `/agents/{aid}/cron` | owner only | body `{name?, trigger, prompt, session_key?, fresh_thread?, enabled?, model?, task_type?}` → `201` |
| `GET`    | `/agents/{aid}/cron/{cid}` | owner only | cron row |
| `PATCH`  | `/agents/{aid}/cron/{cid}` | owner only | body subset → updated row |
| `DELETE` | `/agents/{aid}/cron/{cid}` | owner only | `204` |
| `POST`   | `/agents/{aid}/cron/{cid}/run-now` | owner only | `204` (fire immediately, off-schedule) |

`task_type` is `"text"` (push prompt directly to the session) or
`"agent"` (run the prompt through the LLM and push the reply).
Default: `"agent"`. `trigger` accepts cron expressions
(`"0 9 * * *"`) plus the `interval:N` / `date:ISO8601` aliases
documented in `infra/cron/trigger.py`. A `date:` job runs once and
then disables itself, whether the run succeeds or fails; the row stays
in the list. If the process is down for more than 24 hours past that
time and the job never ran, `last_status` is `missed` and the job is
disabled. `prompt` must be non-empty and ≤ 2000 characters. `name` is
an optional display label; when omitted, the server derives one from
`prompt`. `session_key` omitted or `latest` uses the owner's Dashboard
channel and, on each run, that channel's most recent conversation.
A Dashboard or CLI direct-message key keeps its local delivery channel
even when the selected conversation originated on an IM channel.
`thread:{thread_id}` pins the job to that conversation. `fresh_thread`
starts a new conversation on the channel and ignores the history pin.

## Providers

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/providers` | user | providers visible to the user (own + shared) |
| `POST`   | `/providers` | user | body `{name, kind, base_url?, api_key?, model?, ...}` → `201` |
| `PATCH`  | `/providers/{id}` | owner | body subset → updated row |
| `DELETE` | `/providers/{id}` | owner | `204` (refuses if any agent references it) |
| `POST`   | `/providers/{id}/test` | user | `{ok, latency_ms?, error?}` (one-token ping with 10 s timeout) |
| `GET`    | `/admin/providers/magpie/discovery` | providers | Local Magpie hello on the Octop host. `{available, base_url, version}`. Misses stay `available: false` and omit the upstream body. No URL parameter. |
| `POST`   | `/admin/providers/fetch-models` | providers | OpenAI-compatible `GET /models` for a draft. Magpie responses keep model ids and optional capability fields. |
| `POST`   | `/admin/providers/codex-oauth/sync-models` | providers | Refresh the saved ChatGPT catalog for the signed-in account. Sign-in also runs this sync. New models start enabled, existing toggles are preserved, and retired models are removed. Returns `{ok, total, enabled, added, removed, changed}` on success. On discovery failure or an empty result, returns `{ok: false, reason}` and keeps the saved catalog. |
| `POST`   | `/admin/providers` | admin | same body as user POST; row has `user_id = NULL` |
| `PATCH`  | `/admin/providers/{id}` | admin | as user PATCH but works on shared rows |
| `DELETE` | `/admin/providers/{id}` | admin | `204` |

## Models

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/models/presets` | user | provider templates from `octop-harness` |
| `GET` | `/models` | user | resolved models across enabled providers |
| `GET` | `/models/active` | user | `{provider_name, model}` |
| `PUT` | `/models/active` | admin | body `{provider_name, model}` |

### Media generation models

These instance-wide endpoints require the `providers` permission (administrators bypass
permission checks). The Ark API key is write-only and encrypted at rest. Saving settings
reloads running agents so the image and video tools receive the new configuration.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/admin/media-generation` | providers | Return Volcengine Ark image/video settings; never returns the API key |
| `PUT` | `/admin/media-generation` | providers | Save enabled tools and Seedream/Seedance model IDs; an included API key is verified before saving |
| `POST` | `/admin/media-generation/test` | providers | Test credentials or a selected image/video model; model tests submit real, potentially billable requests |

## Voice

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`  | `/voice/presets` | user | voice provider presets |
| `GET`  | `/voice/providers` | user | user's voice providers |
| `GET`  | `/voice/active` | user | active TTS / STT configuration |
| `PUT`  | `/voice/active` | user | update active voice configuration |
| `POST` | `/voice/stt` | user | body `{audio, format?, language?}` → `{text, segments?}` |
| `POST` | `/voice/tts` | user | body `{text, voice?, format?}` → audio bytes |
| `GET`/`POST`/`PATCH`/`DELETE` | `/admin/voice/providers` | admin | admin voice provider CRUD |

## MBTI & personas

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/mbti/codes` | user | `[{code: "INTJ", ...}, ...]` (16 codes + `_default`) |
| `GET`    | `/mbti/codes/{code}` | user | full profile (dimensions, behaviour, UI metadata) |
| `GET`    | `/mbti/preview/{code}` | user | rendered persona template (legacy `/api/personas/{code}`) |
| `PUT`    | `/agents/{aid}/mbti` | owner | body `{code}` → apply persona and reload |
| `GET`    | `/personas` | user | `[{code}, ...]` (compat shim) |
| `GET`    | `/personas/{code}` | user | rendered template (compat shim) |

Persona content lives in `src/octop/infra/agents/persona/mbti_profiles.py` —
see [Personas](./personas.md).

## Experts

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/experts` | user | bundled expert catalog (includes `task_examples` `{zh,en}` when present) |
| `GET`    | `/experts/{expert_id}` | user | full expert template (SOUL.md, skills, files, `task_examples`) |
| `POST`   | `/agents/from-expert/{expert_id}` | user | body `{name, locale?, quick_prompts?, ...}` → `201`; optional `quick_prompts` overwrites workspace cards after seed |

Bundled experts live in `src/octop/infra/agents/experts/library/`
(en/zh divisions); the catalog is locale-aware via
`Accept-Language` / user preference.

## Workspace, skills, subagents, memory, files

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/agents/{aid}/workspace/tree` | owner | list dir (default `.`) |
| `GET`    | `/agents/{aid}/workspace/file` | owner | read a content file |
| `PUT`    | `/agents/{aid}/workspace/file` | owner | write a content file (via `BackendWorkspace`) |
| `DELETE` | `/agents/{aid}/workspace/file` | owner | delete a content file |
| `POST`   | `/agents/{aid}/workspace/rename` | owner | rename / move |
| `POST`   | `/agents/{aid}/workspace/upload` | owner | multipart upload → backend (not `max_upload_mb`) |
| `GET`    | `/agents/{aid}/workspace/download` | owner | download a file |
| `GET`    | `/agents/{aid}/workspace/mention-index` | owner | bounded `@` file names via the workspace backend (`truncated` when capped; short cache) |
| `GET`    | `/agents/{aid}/workspace/glob` | owner | glob backend paths |
| `GET`    | `/agents/{aid}/workspace/grep` | owner | grep backend files |
| `GET`    | `/agents/{aid}/workspace/...` | owner | see `api/routers/workspace.py` |
| `GET`    | `/agents/{aid}/skills` | owner | list installed skills |
| `GET`    | `/agents/{aid}/skills/{slug}/export` | owner | download one workspace skill as a ZIP (`{slug}/SKILL.md` plus siblings) |
| `POST`   | `/agents/{aid}/skills/export` | owner | body `{slugs: string[]}`; one ZIP, each slug a top-level folder |
| `GET`    | `/skill-packages/{id}/export` | user (`skill_packages`) | download every skill in the package as one ZIP. `allow_download=false` returns 403 for users other than the creator and admins |
| `PUT`    | `/agents/{aid}/skills/{slug}` | owner | enable / disable a skill |
| `GET`    | `/agents/{aid}/skills/hub/search` | user | Skill Hub search |
| `GET`    | `/agents/{aid}/skills/hub/rankings` | user | Skill Hub rankings |
| `POST`   | `/agents/{aid}/skills/hub/install` | owner | body `{slug, version?}` → `201` |
| `GET`    | `/subagent-catalog/divisions` | user | bundled subagent divisions |
| `GET`    | `/subagent-catalog` | user | bundled subagent catalog |
| `GET`    | `/subagent-catalog/{slug}` | user | full subagent definition |
| `GET`    | `/agents/{aid}/subagents` | owner | installed subagents for an agent |
| `POST`   | `/agents/{aid}/subagents` | owner | install a bundled subagent |
| `GET`    | `/agents/{aid}/heartbeat-config` | owner | read heartbeat YAML |
| `PUT`    | `/agents/{aid}/heartbeat-config` | owner | write heartbeat YAML |
| `GET`    | `/agents/{aid}/memory/daily` | owner | list daily memory files |
| `GET`/`PUT` | `/agents/{aid}/memory/extract-config` | owner/admin | Read/update memory runtime and extraction options. `aux_model_mode` and `extract_rules_mode` independently accept `inherit` or `custom`. Omitted fields keep their values. A legacy `aux_model: null` leaves the selection unchanged. Explicit `custom` with a null model follows the expert’s chat model. For a selected extraction model such as HY4, `extract_thinking: "auto"` or `"off"` uses the provider’s request-body switch when available. Explicit `extract_extra_body` values take priority. |
| `GET`/`PUT` | `/settings/memory-defaults` | `memory_defaults` | Read or patch the global `aux_model`, `extract_keep_rules` and `extract_skip_rules`. The caller must have access to a newly selected model. On save, `affected_agent_count` counts enabled experts inheriting a changed setting, including stopped experts that will pick it up when started. |
| `GET`/`PUT` | `/agents/{aid}/memory/strong` | owner | read/edit user-maintained MEMORY.md, including for stopped agents; new sessions snapshot full content once, existing sessions keep their snapshot |
| `GET`/`PUT` | `/agents/{aid}/memory/user` | owner | read/edit user-maintained USER.md with the same session snapshot policy; distinct from the derived profile |
| `GET` | `/agents/{aid}/memory/manual-review` | owner | read persisted reconciliation status against current documents; no model call or memory mutation |
| `POST` | `/agents/{aid}/memory/manual-review` | owner | reconcile saved USER.md + MEMORY.md against up to 100 unchecked atoms; duplicates remain stored, proven conflicts retire the old atom and create a replacement review candidate with evidence |
| `GET`    | `/agents/{aid}/memory/daily/{filename}` | owner | read one daily memory |
| `DELETE` | `/agents/{aid}/memory/daily/{filename}` | owner | delete one daily memory |
| `GET`/`PUT` | `/agents/{aid}/proactive-care` | owner/admin | Read or save the care schedule and generation settings |
| `GET`/`POST` | `/memory/...` | user | memory API (dashboard memory tab) |

For proactive care, `model_ref` accepts an enabled `provider/model` or `null` to
follow the effective memory extraction model (expert override or global default).
If unset, unavailable or unauthorized, the authorized chat default or automatic
route is used. A pinned care model that loses access stops the round. The
response includes `default_model_ref` for the inherited selection. Only the
model is inherited. Reasoning and timeout are specific to care. Set `reasoning_effort` to `auto`, to `disabled` if the model supports
switching reasoning off, or to one of its advertised efforts.
`generation_timeout_seconds` is an integer from 1 to 3600 and defaults to 30
per attempt. A generation timeout gets one more attempt in the same round
while delivery is still appropriate. Empty visible text ends the round before
any message or push record is written. Clients sending only the schedule
preserve previously saved generation settings.

Automatic capture skips expert-to-expert assignments and generated inbox
follow-ups. They remain in conversation history. Proactive care also excludes
older episodes from the receiving expert's peer threads before ranking them.

The extraction-config API accepts independent `memory_capture_enabled` and
`memory_recall_inject_enabled` booleans. Both default to `true`: set the first to
`false` to stop automatic conversation-event capture, or the second to `false` to
stop automatically injecting recalled memory into model context. These switches
do not disable explicit memory tools. Check `supported_call_options` before using
them with an older harness; unsupported options are not forwarded to its config.

### Manual document reconciliation

The manual editors save files first, then request reconciliation. The response reports
`complete`, `partial` (continue checking), `uncertain`, `unavailable`, `failed`, `stale`,
`disabled`, `too_large`, or `not_checked`, plus conflict/duplicate counts and candidate IDs.
Semantic checks use the configured memory auxiliary model and require literal document
evidence; unavailable or uncertain checks never silently retire facts. Combined document
input above 100,000 characters is explicitly refused. Current documents are checked again
when accepting a document-derived candidate; stale candidates require review of the new
version. The file save remains successful if the subsequent semantic check fails.

### Current-expert memory storage maintenance

SQLite restore requires a harness runtime with `MemoryMiddleware.pause_background`
([octop-harness #69](https://github.com/TencentCloud/octop-harness/pull/69)). Older runtimes
reject restore before stopping the expert or changing its database. Independent retry
controls also require this runtime; the extraction config API reports supported options.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/agents/{aid}/memory/storage/check` | owner/admin | Read-only inspection; backend, scope, per-expert statistics and cleanup preview |
| `GET` | `/agents/{aid}/memory/storage/maintenance` | owner/admin | Current progress and this expert's last result, retained until host restart |
| `POST` | `/agents/{aid}/memory/storage/maintenance` | owner/admin | Body `{confirmed: true}` → `202`; run one host-owned maintenance job |
| `GET` | `/agents/{aid}/memory/storage/backups` | owner/admin | List this expert’s maintenance and pre-restore SQLite backups from disk |
| `DELETE` | `/agents/{aid}/memory/storage/backups` | owner/admin | Body `{confirmed: true, backup_id: "server-generated filename"}` → `204`; permanently delete only the selected backup; rejected while maintenance/restore is active |
| `POST` | `/agents/{aid}/memory/storage/restore` | owner/admin | Body `{confirmed: true, backup_id: "server-generated filename"}` → `202`; back up current state, restore and reload only this expert |

The job waits for the selected expert to become idle and reserves only that
expert's turn admission. Ownership and storage isolation are checked again after
waiting. Other experts' conversations can continue. Shared SQLite files and
colliding PostgreSQL namespaces reject maintenance.

SQLite creates a full file backup before checkpoint deduplication and compaction.
SQLite restore accepts only regular sibling backup files matching the host’s naming scheme; arbitrary paths and symlinks are rejected. It validates SQLite integrity, namespace ownership and checkpoint references, drains this expert’s background workers, closes its runtime, and creates and fsyncs a full current-state backup before overwriting. SQLite’s backup API manages the database and WAL; files are not blindly replaced. A failed post-restore validation rolls back from the safety snapshot. The expert is recreated before waiting conversations are released. Backups remain discoverable after restart. The control-plane conversation lists/message archives, attachments and configuration are not restored.
Its inspection uses a separate read-only connection and a consistent snapshot.
`memory_counts` reports only the selected namespace's logical categories, excluding
full-text index duplicates. `checkpoint_counts` reports checkpoints, writes, shared
content blocks and distinct session IDs in a dedicated expert file. Shared files
omit checkpoint counts because those tables have no expert namespace, and disable
file maintenance, including when residual foreign namespaces are detected.
Each count has `rows`, `status` (`ok`, `missing`, `timed_out`) and `elapsed_ms`;
unavailable counts are null, never zero. Count queries share a five-second budget.
`elapsed_ms` and `file_check_ms` measure server-side inspection only, excluding
network transfer; they are not a performance benchmark. Completed SQLite jobs
include `inspection_before` and `inspection_after` snapshots in `report`, alongside
file/WAL totals, deduplication statistics and backup size. Counts may remain stable
because maintenance preserves history; concurrent background writes may affect them.

PostgreSQL limits every read/delete to the live expert's verified namespace and
backs up exact target rows to a private JSONL file under
`OCTOP_HOME/backups/memory-maintenance/` before committing a single transaction:

- Rejected candidates decided more than 30 days ago, with no atom referencing them.
- Operational journal entries older than 14 days (`extract_run`, `gc_*`,
  `page_regen`, `page_regen_failed`; only the fixed action allowlist is eligible).
- At most 500 rows per category per pass; locked rows are skipped and another pass
  can process remaining eligible records.

Active memories, raw evidence, decision journals (including consolidation), and
all checkpoints remain intact. PostgreSQL results report deleted rows and backup
size, **not physical disk reclamation**. No shared-table `VACUUM` or host-wide
orphan sweep runs from this page. Row-byte statistics are estimates that exclude
indexes, shared overhead and checkpoints. The JSONL header identifies the format,
namespace and row count; subsequent records contain table names and original rows
excluding generated search columns. PostgreSQL JSONL restore is not supported by this endpoint.

To verify the PostgreSQL isolation/backup/rollback gate against a dedicated test
database, set `OCTOP_MEMORY_MAINTENANCE_TEST_DSN` and run
`uv run pytest tests/integration/test_postgres_memory_storage.py -q`. Never point
this gate at production: it creates test namespaces and a temporary failure trigger.

## ACP (Agent Client Protocol)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/acp` | user | current user's global runner list |
| `PUT`    | `/acp` | user | replace global runners |
| `POST`   | `/acp/probe` | admin | probe command + ACP initialize; returns host install script and Octop prompt |
| `POST`   | `/acp/ask` | admin | send `who are you?` over ACP and return the reply text |
| `POST`   | `/acp/install` | admin | best-effort install of a built-in runner, then probe again |
| `GET`    | `/acp/{runner_name}` | user | one runner |
| `PUT`    | `/acp/{runner_name}` | user | upsert one runner |
| `DELETE` | `/acp/{runner_name}` | user | delete a custom runner (built-ins are protected) |
| `GET`    | `/agents/{aid}/acp` | owner | global runners + this agent's `tool_enabled` flag |
| `PUT`    | `/agents/{aid}/acp` | owner | update `tool_enabled` and optionally the global list |
| `PUT`    | `/agents/{aid}/acp/tool` | owner | toggle the `acp_runner` tool only |

See [ACP integration](./acp.md) for the runner object schema and the
Zed setup example.

## Storage backends

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`/`POST`/`PATCH`/`DELETE` | `/storage-backends` | user | per-user remote backend connections |
| `GET`/`POST`/`PATCH`/`DELETE` | `/admin/storage-backends` | admin | admin-managed backends |
| `GET` | `/admin/storage-backends/cube-status` | admin | detect local CubeSandbox API and return install guidance |
| `POST` | `/admin/storage-backends/ensure-cube` | admin | best-effort CubeSandbox install on Linux with KVM |
| `GET` | `/admin/storage-backends/opensandbox-status` | admin | detect local OpenSandbox health and return install guidance |
| `POST` | `/admin/storage-backends/ensure-opensandbox` | admin | best-effort start of the local OpenSandbox server |
| `GET` | `/admin/storage-backends/cube-cert-files` | admin | browse host CA certificate files for CubeSandbox |
| `POST` | `/admin/storage-backends/cube-templates` | admin | list CubeSandbox templates from the form API URL |

## Host filesystem (dashboard)

Browse the host OS directory tree when configuring a local backend
`root_dir` (`local_shell` / `filesystem`). Authenticated users only;
sensitive mounts (`/proc`, `/sys`, `/dev`, `/etc`, `/root` on POSIX)
are rejected, except the process home and its subdirectories (so a
server running as root may use `/root` as the default `root_dir`).
Listing is single-level and capped; write probe runs only
for non-`/` paths.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/filesystem/dirs?path=<abs>` | user | `{path, entries: [{path, name}]}` — one directory level |
| `POST`   | `/filesystem/probe` | user | body `{path}` → `{ok, path?}` or `{ok: false, code, detail?}` (`not_directory`, `permission_denied`, `write_failed`, `not_allowed`) |
| `POST`   | `/filesystem/mkdir` | user | body `{path, base_name?}` → `{path, name}` — create child dir (`base_name` defaults to `New Folder`; collisions become `Name (2)`, …) |
| `POST`   | `/filesystem/rename` | user | body `{path, new_name}` → `{path, name}` — rename basename only |

## Connectors & OAuth

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/connectors/catalog` | user | connector catalog (Notion, Figma, …) |
| `GET`    | `/connectors/test-credentials` | user | preflight credentials |
| `GET`    | `/connector-instances` | user | list instances |
| `POST`   | `/connector-instances` | user | create instance |
| `GET`/`PATCH`/`DELETE` | `/connector-instances/{id}` | user | CRUD on an instance |
| `POST`   | `/connector-instances/{id}/test` | user | test a configured instance |
| `POST`   | `/connector-instances/{id}/refresh` | user | refresh OAuth tokens |
| `GET`    | `/connectors/auth/{kind}/info` | user | auth flow info |
| `GET`    | `/connectors/auth/{kind}/authorize-url` | user | build the authorize URL |
| `POST`   | `/connectors/auth/{kind}/exchange-code` | user | exchange auth code |
| `POST`   | `/connectors/oauth/start` | user | start OAuth (catalog or custom MCP via `target`) |
| `POST`   | `/connectors/oauth/{kind}/start` | user | legacy catalog OAuth start |
| `PUT`    | `/connectors/custom-mcp` | user | save custom MCP server map |
| `PATCH`  | `/connectors/custom-mcp/servers/{name}` | user | patch `enabled` / `default_open` on one server |
| `POST`   | `/connectors/custom-mcp/test` | user | probe a custom MCP server (inline spec or saved name) |
| `GET`    | `/connectors/oauth/callback` | public | OAuth redirect target |
| `GET`    | `/connectors/oauth/pending/{state_id}` | user | poll the OAuth result |

Custom MCP OAuth (streamable HTTP, public HTTPS URL only): Octop discovers the authorization
server from the MCP URL (401 / RFC 9728 protected-resource metadata), registers a client
dynamically (DCR), stores encrypted tokens in the custom MCP spec, and injects `Authorization:
Bearer` when loading tools. Loopback and LAN MCP URLs may use HTTP and do not use remote OAuth
discovery.

When the authorization server has no DCR, the probe answers `oauth.client_required: true` and the
server needs a pre-registered client in its spec:

```json
{
  "transport": "streamable_http",
  "url": "https://mcp.example.com/mcp",
  "oauth_client": {
    "client_id": "…",
    "client_secret": "…",
    "scope": "read write",
    "authorization_endpoint": "https://auth.example.com/authorize",
    "token_endpoint": "https://auth.example.com/token"
  }
}
```

Only `client_id` is required. `client_secret` is write-only: responses carry
`has_client_secret` instead, and omitting the field on save keeps the stored secret. `scope`
overrides the scopes the server advertises. The two endpoints go together and replace discovery,
for servers that publish no metadata; both must be public HTTPS URLs. Register
`<public base>/api/connectors/oauth/callback` as the redirect URI of the OAuth app. Changing
the client drops the stored tokens, so the server asks for authorization again.

## Internal MCP (octop-harness agents)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `POST`/`GET`/… | `/internal/mcp/*` | public (mTLS / network-isolated) | MCP gateway used by octop-harness agents (not the dashboard) |

## Octop Agent MCP Gateway

External agents call installed Octop experts through the authenticated
Streamable HTTP endpoint:

`POST/GET/DELETE /mcp/agents`

Use the same JWT bearer token as the REST API. Use HTTPS when the endpoint is
available outside the local host. The default token lifetime is 24 hours.

The server exposes three tools:

| Tool | Purpose |
|------|---------|
| `list_octop_experts` | List experts visible to the authenticated user |
| `call_octop_expert` | Start a new isolated expert conversation, or continue one with `thread_id` |
| `resume_octop_expert` | Resume a call that stopped for tool approval or user input |

`call_octop_expert` returns `thread_id`. Store this value in the external
agent's working state. Pass it only when the next task must use the same Octop
conversation. Omit it for a new task. MCP threads cannot attach to dashboard,
CLI, or IM threads.

When a tool needs approval, the call returns `status: "approval_required"` and
an `approval` object. Read `approval.request.action_requests` and
`approval.request.review_configs`. Send one allowed decision for each action to
`resume_octop_expert`. A resumed call can return another approval request.

Example client configuration:

```json
{
  "mcpServers": {
    "octop-agents": {
      "type": "streamable_http",
      "url": "http://127.0.0.1:8090/api/mcp/agents",
      "headers": {
        "Authorization": "Bearer <octop-access-token>"
      }
    }
  }
}
```

The exact transport key differs by MCP client. Some clients use `http`
instead of `streamable_http`.

## Observability & security

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`/`PUT` | `/admin/observability` | admin | Langfuse configuration (host, project, env) |
| `GET`/`PUT` | `/admin/observability/cls` | `observability` | Read or save CLS configuration (`aksk` or `api_key`). Optional [`metadata`](cli.md#custom-cls-trace-fields) replaces custom span fields. Omit to preserve them on the same topic, or pass `{}` to clear. |
| `POST` | `/admin/observability/cls/api-keys` | `observability` | Create a CLS AgentObs API Key (`CreateApiKey`) for an application |
| `GET` | `/admin/observability/cls/effective` | `observability` | Masked CLS settings, including deployment settings when `active_backend=cls_env` |
| `POST` | `/admin/observability/cls/effective/test` | `observability` | Probe the configured Trace Topic from the server, using the same source as the effective settings view |
| `GET`    | `/admin/security` | admin | global security policy |
| `PUT`    | `/admin/security` | admin | update global policy |
| `GET`    | `/admin/security/tool-guard/rules` | admin | active command guard rules |
| `GET`    | `/admin/security/tool-guard/rules/raw` | admin | editable YAML |
| `PUT`    | `/admin/security/tool-guard/rules/raw` | admin | save YAML |
| `POST`   | `/admin/security/tool-guard/rules/reset` | admin | reset to shipped defaults |
| `GET`    | `/admin/security/defaults` | admin | defaults + rule catalogs |

## TLS (Let's Encrypt)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`  | `/admin/tls/status` | admin | current cert + issuance task status |
| `POST` | `/admin/tls/preflight` | admin | preflight (port 80, DNS) |
| `POST` | `/admin/tls/issue` | admin | start HTTP-01 issuance |

`GET /.well-known/acme-challenge/{token}` is the HTTP-01 challenge
endpoint (public, mounted directly in `api/app.py`).

## Browser, terminal, uploads

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `WS`/`POST`/`GET`/… | `/agents/{aid}/terminal` | owner | AI-assisted remote PTY |
| `GET` | `/agents/{aid}/terminal/context` | owner | recent terminal context for the AI helper |
| `WS`/`POST`/`GET`/… | `/browser/...` | user | octop-browser sessions, live stream, record/replay |
| `POST` | `/browser/shutdown` | user | stop the current user's Octop-managed Chrome |
| `POST` | `/agents/{aid}/upload` | user | multipart upload → `{workspace}/inbound/` |
| `POST` | `/agents/{aid}/files/access-urls` | user | refresh inbound media URLs (signed) |
| `GET`  | `/agents/{aid}/files/{path}` | owner | read an inbound file |
| `POST` | `/downloads/link` | user | multipart `file` → `{url, filename, expires_in}`: short-lived link for in-app browsers (WeChat, …) that cannot save `blob:` downloads; capped at `max_upload_mb` |
| `GET`  | `/downloads/link/{token}` | public (token) | serve that file as an attachment until it expires (10 min); the token is the only credential |

## Updates, ollama, i18n, plugins, slash, preferences

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`/`POST` | `/update/status`, `/check`, `/upgrade`, `/progress`, `/restart` | admin | in-place server update flow |
| `GET`/`POST`/`DELETE` | `/ollama-models/...` | `ollama_models` | Ollama model discovery + downloads |
| `GET`/`PUT` | `/ollama-models/service` | `ollama_models` | Local daemon toggle; omit `enabled` to set `models_dir` only |
| `GET` | `/i18n/tools` | user | server-owned tool display names (locale-aware) |
| `GET` | `/i18n/locales` | public | available locales + fallback chain |
| `GET` | `/i18n/locales/{locale}/{namespace}` | public | one namespace bundle (errors, tools, channel, slash) |
| `GET`/`POST` | `/preferences` | user | UI preferences (per-user key/value) |
| `GET` | `/slash/commands` | user | slash command catalog for the composer menu |
| `GET`/`POST` | `/plugins` | user | installed plugin list / install flow |
| `POST` | `/plugins/reload` | admin (`plugins`) | reload plugins from disk into process |
| `PATCH` | `/plugins/{id}` | admin (`plugins`) | enable/disable plugin (`{ "enabled": bool }`) |
| `GET` | `/plugins/{id}/ui/{path}` | user | serve prebuilt plugin UI assets (`ui/dist/…`) |
| `DELETE` | `/plugins/{id}` | admin (`plugins`) | uninstall plugin |

## Usage & admin

The six `/usage/` views accept `agent_id` for a visible expert or a deleted
expert with retained usage in the current account. An administrator can use
`as_user` to select another account. Unknown IDs and deleted experts with
usage only in other accounts return HTTP 404. An empty date range for a
known expert returns an empty result.

The overview keeps the expert dropdown stable while filtering the figures
by `agent_id`. Historical options follow the account, date window and model.
The ledger keeps the expert name recorded at the time of use.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`    | `/usage/summary` | user | token usage summary for the current user |
| `GET`    | `/usage/overview` | user | totals, trends and filter options |
| `GET`    | `/usage/ledger` | user | paginated usage records |
| `GET`    | `/usage/sessions` | user | usage by session |
| `GET`    | `/usage/context` | user | context usage by expert |
| `GET`    | `/usage/export.xlsx` | user | usage workbook for the selected scope |
| `GET`    | `/admin/usage/summary` | admin | global token usage summary |
| `GET`    | `/admin/overview` | admin | `{user_count, agent_count, ...}` |
| `GET`    | `/admin/audit-log` | admin | recent audit rows |
| `GET`    | `/admin/metrics` | admin | `{messages_total, stream_errors_total, cron_runs_total, cron_errors_total, agent_active, ...}` |

## Envs

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET`/`PUT` | `/agents/{aid}/envs` | owner | env-var preset for an agent's tool calls |
| `GET`/`POST`/`DELETE` | `/envs/presets` | user | reusable presets |

## Error envelope

Every non-2xx JSON response uses:

```json
{ "error": { "code": "AGENT_NOT_FOUND", "message": "...", "details": { } } }
```

`code` matches the `ErrorCode` enum in `octop.infra.errors`; the
server-localized `message` is rendered by `OctopError.to_envelope`
with the locale from `Accept-Language` (falling back to `en`). The
dashboard mirrors every code under `apiErrors.*` in
`dashboard/src/locales/{en,zh}.json`.

| Code | HTTP | Meaning |
|------|------|---------|
| `AUTH_FAILED` | 401 | Session token rejected |
| `INVALID_CREDENTIALS` | 401 | Username or password rejected. The same response is used when the account does not exist. |
| `TOKEN_EXPIRED` | 401 | JWT past its TTL |
| `LOGIN_LOCKED` | 423 | Too many failed attempts — wait `login_lockout_seconds` or call `/users/{id}/unlock-login` |
| `SETUP_REQUIRED` | 409 | Initial admin not yet created (or wizard not finished) |
| `FORBIDDEN` | 403 | Authenticated but not allowed |
| `NOT_FOUND` | 404 | No such row / route |
| `USER_DISABLED` | 403 | Account flag flipped off |
| `USERNAME_TAKEN` | 409 | Conflict on `users.username` |
| `AGENT_NOT_FOUND` | 404 | Agent row missing or owned by another user |
| `AGENT_FAILED` | 500 | Runtime errored during a call |
| `AGENT_BUSY` | 409 | Operation refused while another is in flight |
| `PROVIDER_NAME_TAKEN` | 409 | Conflict on `providers.name` |
| `PROVIDER_NOT_VISIBLE` | 400 | Agent config references a provider the user can't see |
| `PROVIDER_REFERENCED` | 409 | Delete blocked because agents still reference the row |
| `PROVIDER_TEST_FAILED` | 400 | `/providers/{id}/test` failed |
| `CHANNEL_KIND_UNSUPPORTED` | 400 | `kind` not in registered builders |
| `CHANNEL_INVALID_CREDENTIALS` | 400 | Channel config rejected by the platform |
| `CHANNEL_PROBE_INCOMPLETE` | 400 | Probe couldn't reach the platform |
| `CRON_TRIGGER_INVALID` | 400 | Trigger string did not parse |
| `CRON_PROMPT_INVALID` | 400 | Empty or too-long prompt |
| `SLASH_UNKNOWN` | 400 | `/<cmd>` is not a registered handler |
| `SLASH_BAD_ARGS` | 400 | Slash handler rejected its arguments |
| `ATTACHMENT_UNSUPPORTED_TYPE` | 400 | Chat / inbound attachment rejected (media type not allowed) |
| `ATTACHMENT_TOO_LARGE` | 413 | Chat / inbound attachment exceeds the configured size limit (`max_mb` in details) |
| `WORKSPACE_PATH_INVALID` | 400 | Path outside the agent's workspace |
| `STORAGE_BACKEND_UNREACHABLE` | 502 | Remote backend connect / list failed |
| `CONNECTOR_OAUTH_FAILED` | 400 | OAuth flow could not complete |
| `INTERNAL_ERROR` | 500 | Unhandled exception (logged with traceback) |
