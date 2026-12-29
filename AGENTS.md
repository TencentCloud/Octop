# AGENTS.md

Navigation guide for AI coding agents working in this repository.

## 1. Collaboration principles

> Favor caution over speed; trivial tasks may relax these rules. These principles complement [§10 Change workflow](#10-change-workflow) and [§11 Communication](#11-communication).

### Think before writing

- State assumptions up front; ask when unsure — do not guess.
- When multiple interpretations exist, list them and let the user choose — do not pick silently.
- Suggest simpler approaches when they exist; push back when appropriate.
- Stop when blocked; name exactly what is unclear.
- Name the owning repository before editing (see [Runtime libraries](#runtime-libraries)).

### Simplicity first

- Write the minimum code that solves the problem; no unrequested features, abstractions, or config knobs.
- Do not add defensive error handling for scenarios that cannot realistically happen.
- Trim the diff when it grows unnecessarily large.

### Surgical edits

- Touch only lines directly related to the task; do not opportunistically "clean up" nearby code, comments, or formatting.
- Do not refactor working code or unify style just because it differs from yours.
- Unrelated dead code: mention it, do not delete it proactively.
- Remove orphan imports, variables, and functions **you** introduced.

### Verifiable outcomes

- Turn tasks into verifiable goals (what to test, which command proves success).
- For multi-step work, sketch a short plan: `step → verify: …`
- Before saying "done", provide verification evidence; the default ship bar is **`make all` green** (see [§6 Run commands](#6-run-commands), [§10 Change workflow](#10-change-workflow)).

## 2. What this is

**Octop** — self-hosted AI assistant platform (multi-user, multi-agent).
One Python wheel: FastAPI backend + React dashboard + Click CLI.
No external queue. No required services beyond an LLM provider.

### Runtime libraries

Octop hosts four libraries. Put the change in the library that owns the behavior. This repo only wires users, the control-plane database, HTTP, CLI, dashboard, and cron.

| Change | Repository |
|--------|------------|
| Agent loop, tools, skills, backends, middleware; turn wiring for memory and `browser_use` | [octop-harness](https://github.com/TencentCloud/octop-harness) |
| IM platform protocol, media upload, group activation | [octop-gateway](https://github.com/TencentCloud/octop-gateway) |
| Memory capture, recall, ranking, schema, storage | [octop-memory](https://github.com/TencentCloud/octop-memory) |
| Chrome CDP, profiles, DOM, `browser_tool` | [octop-browser](https://github.com/TencentCloud/octop-browser) |
| Users, auth, threads, cron, experts, dashboard | this repo |

Do not copy that behavior into `src/octop/`. Follow the library's `AGENTS.md`. When the library releases, bump its pin in `pyproject.toml`.

## 3. Tech stack

| Layer | Technology |
|-------|-----------|
| Language | Python 3.12+ |
| Web framework | FastAPI + uvicorn |
| Async runtime | asyncio (no threads except `run_in_executor`) |
| Database | SQLite via sync `sqlite3` (WAL) **or** PostgreSQL via `psycopg` / `psycopg_pool` |
| Agent runtime | `octop-harness` |
| IM channels | `octop-gateway` |
| Memory | `octop-memory` |
| Browser | `octop-browser` |
| Frontend | React 19 + TypeScript + Vite |
| Package manager | uv — always `uv run pytest`, never bare `pytest` |
| API docs UI | Scalar (`scalar-fastapi`) at `/api/docs` |

## 4. Package layout

High-level tree — see [§5 Module boundaries](#5-module-boundaries) for what each folder owns and what it may import.

```
Octop (`octop/` workspace directory)     Python package root (`src/octop/`)
  config.py
  launch.py                   composition root: OctopServer + FastAPI + uvicorn
  i18n/                       locale JSON bundles + tr() + domain helpers
  infra/                      domain core (agents, DB, gateway, …)
  api/                        HTTP adapters (FastAPI)
  cli/                        Click commands
  code/                       `octop code` coding TUI; CLI only registers the subcommand
  dashboard/                  built SPA artifact — do NOT edit

packages/dashboard/          frontend source (Vite) — edit here
packages/ui/                 shared UI package (`@octop/ui`)
docs/                         human-written reference (e.g. `api.md`)
tests/                        pytest (`unit/`, `integration/`)
```

## 5. Module boundaries

**Rule of thumb:** dependencies flow **inward** — transport layers call domain; domain never calls HTTP/CLI. Within `infra/`, leaf modules (`utils/`, `db/repos/`, `errors.py`) stay free of higher-level orchestration. Library behavior stays in that library (see [Runtime libraries](#runtime-libraries)).

### Layer overview

```
packages/dashboard/ ──HTTP──► api/ ──► infra/ ──► infra/utils/, octop.config
cli/ ──► launch.py ──► api/ + infra/
cli/ ──register──► code/
code/ ──► infra/ + octop.config + octop.i18n
```

| Layer | Role | May import | Must NOT import |
|-------|------|------------|-----------------|
| `octop.config` | Env-based `OctopConfig` | stdlib, pydantic | `infra/`, `api/`, `cli/`, `code/`, `launch.py` |
| `octop.i18n` | Locale JSON + `tr()` + per-namespace helpers | `infra/utils/locale`, stdlib | `api/`, `cli/`, `code/`, `packages/dashboard/` |
| `octop.launch` | Wire `OctopServer`, `build_app`, uvicorn for `octop run` | `infra/`, `api/` | business logic; must not be imported by `infra/` |
| `infra/utils/` | Pure helpers (paths, ulid, env files, Ollama) | stdlib, third-party | any other `infra/*` domain code |
| `infra/db/repos/` | One repo per table — SQL only | `infra/db/_base`, `infra/utils/` | `agents/`, `gateway/`, `api/`, orchestration |
| `infra/` (domain) | Business logic & orchestration | `infra/utils/`, `infra/db/`, `octop.config`, peer `infra/*` subpackages, `infra/errors`, `infra/metrics` | `api/`, `cli/`, `code/`, `launch.py`, `packages/dashboard/` |
| `api/` | HTTP: routing, auth, SSE, OpenAPI | `infra/`, `octop.config`, sibling `api/*` | `cli/`, `code/`, `launch.py`; no business rules that belong in `infra/` |
| `cli/` | Terminal UX | `infra/`, `octop.config`, `launch.py`, sibling `cli/*`; `octop.code.command` only to register `octop code` | `api/`; domain logic duplicated from `infra/` |
| `code/` | `octop code` coding TUI | `infra/`, `octop.config`, `octop.i18n`, sibling `code/*` | `cli/`, `api/`, `launch.py` |
| `packages/dashboard/` | React UI | `packages/dashboard/src/api` → backend over HTTP | Python packages; no direct DB or `infra/` access |
| `packages/ui/` | Shared UI library (`@octop/ui`) | React, Tailwind tokens, Base UI, TanStack Table, react-hook-form | app business logic or API calls |

**Hard bans**

- `infra/` → `api/`, `cli/`, `code/`, or `launch.py`.
- `api/` → `cli/`, `code/`, or `launch.py`.
- `cli/` → `api/` (use `launch.py` for `octop run` instead).
- `code/` → `cli/`, `api/`, or `launch.py`.
- `infra/db/repos/` → any non-DB `infra` package.
- `infra/utils/` → any non-utils `infra` package.
- Routers/helpers in `api/routers/` must stay thin: validate HTTP, call `infra/`, map errors — not new domain rules.

### `infra/` subpackages

| Path | Owns | Typical importers |
|------|------|-------------------|
| `infra/agents/` | Agent registry (`manager.py`), harness runtime, providers, settings (`settings/`), workspace paths (`workspace/`), threads helpers (`threads/`), security, persona/MBTI, experts, plugins, teams, memory | `server.py`, `gateway/`, `api/routers/agents.py` |
| `infra/backend/` | Workspace storage adapter, resolver, remote probe (COS/S3/…) | `agents/`, `api/routers/workspace*.py` |
| `infra/connectors/` | Connector catalog, OAuth, MCP gateway, credential crypto | `api/routers/connectors.py`, `internal_mcp.py`, `agents/manager.py` (MCP assembly) |
| `infra/control/` | Host control surfaces: `browser/`, `desktop/`, `mobile/` | `api/routers/browser/`, `desktop/`, `mobile/` |
| `infra/cron/` | Cron jobs, triggers, agent tool hooks | `server.py`, `api/routers/cron.py` |
| `infra/db/` | `SqlitePool`, migrations, `RepoBundle` / `SharedServices` in `services.py` | all domain code needing persistence |
| `infra/gateway/` | IM ingress (`process/processor.py`), threads, slash commands (`slash/`), bot setup (`bot_creators/`) | `server.py`, `api/routers/chat.py`, `channels.py` |
| `infra/history/` | Versioned message archive, trajectory, turn projection (`projection.py`) | `gateway/`, `api/routers/chat`, `cron/`, `agents/teams` |
| `infra/setup/` | First-run wizard, system service install, TLS / Let's Encrypt | `server.py`, `launch.py`, `api/routers/setup.py`, `api/routers/tls.py` |
| `infra/skills/` | Skill packages, SkillHub HTTP client (`skillhub_market`, `skillhub_common`) | `api/routers/skills.py`, `agents/experts` |
| `infra/tailscale/` | Instance Tailscale node: binary download, supervised `tailscaled`, login, single-owner lease | `server.py`, `api/routers/tailscale.py`, `api/routers/plugins.py` |
| `infra/users/` | Users, roles, password hashing, `UserManager` | `server.py`, `api/routers/auth.py`, `users.py` |
| `infra/errors.py` | `OctopError`, `ErrorCode` — shared exception types | everywhere in `infra/` and `api/` |
| `infra/metrics.py` | In-process counters (`METRICS`) | lazy-import inside hot paths |
| `infra/server.py` | `OctopServer.start()` — wires infra singletons | `launch.py`, `api/app.py` |

### `launch.py`

| Path | Owns | Must NOT |
|------|------|----------|
| `launch.py` | `run_foreground` / `run_foreground_blocking` — boot `OctopServer`, serve via uvicorn + `build_app`, clean shutdown | HTTP routes, SQL, CLI argument parsing |

Only `launch.py` may import both `infra/server` and `api/app` in the same module.

### `api/` layout

| Path | Owns | Must NOT own |
|------|------|--------------|
| `api/app.py` | FastAPI factory, router registration, static dashboard mount | domain rules, SQL |
| `api/deps.py` | JWT extraction, `current_user`, `get_server` | agent lifecycle, cron logic |
| `api/middleware/` | JWT gate, setup lockdown | business validation beyond auth/setup |
| `api/openapi_meta.py` | Scalar tags, API intro text | route handlers |
| `api/errors.py` | Map `OctopError` → HTTP status + JSON | new error semantics (add to `infra/errors.py`) |
| `api/routers/` | One resource per module; Pydantic request/response models | persistence, harness calls — delegate to `infra/` |
| `api/routers/browser/` | Browser session/stream HTTP surface | CDP, profiles, and DOM stay in `octop-browser`; this router is glue |

### `cli/` layout

| Path | Owns |
|------|------|
| `cli/main.py` | Click entry, command registration |
| `cli/*_cmd.py` | User-facing subcommands |
| `cli/support/db.py` | Offline DB (`open_cli_services`) |
| `cli/support/offline_ops.py` | Local CRUD via repos (thin wrappers) |
| `cli/support/embedded_ops.py` | Short-lived `OctopServer` for runtime ops |
| `cli/support/acting.py` | Resolve `--user` / pinned defaults / agent owner |
| `cli/support/ctx.py` | Root `--user` / `--agent` / `--json` resolution |
| `cli/support/state.py` | Pinned `default_user` / `default_agent` in `cli_state.json` |
| `cli/run_cmd.py` | `octop run` — delegates to `launch.run_foreground_blocking` |
| `cli/init_cmd.py`, `cli/backup_cmd.py` | Local DB bootstrap / backup via `infra/db` |

**CLI transport layers** (pick one per command; domain rules live in `infra/`, not duplicated in `cli/`):

| Layer | When | Examples |
|-------|------|----------|
| **Offline** | Read/write local `~/.octop` SQLite only | `user *`, `provider *`, `cron` list/create/delete, `agent list/delete`, `chats` CRUD, `models` presets/list/active, `channel` CRUD, `admin`, `skills` enable/disable, `bridge` list/get |
| **Embedded** | Needs harness/gateway runtime; boots in-process `OctopServer` | `chats send/repl`, `chats get` (history), `cron run-now`, `agent` create/start/stop/reload, `provider test`, `channel test`, `skills list`, `acp` |
| **Embedded (bridge)** | In-process `BridgeManager` (no full server); CLI cannot keep Bridge WS after exit | `bridge` probe/create/patch/delete/connect/disconnect/agents |
| **External** | Talks to OS/daemon directly, no Octop HTTP | `models ollama-*`, channel QR bind (WeCom/WeChat), Feishu bot-creator subprocess |

No `octop user login` — CLI trusts local filesystem access to `~/.octop`. Pin acting user with `octop config set-user` or root `--user`; pin agent with `octop agent use` or root `--agent`. If `octop run` is already running, config CLI writes take effect after server restart (cron, channels loaded at boot).

### `packages/dashboard/src/` layout

| Path | Owns | Must NOT |
|------|------|----------|
| `api/` | Typed fetch wrappers (`request.ts`, `modules/*`) | UI components, page state |
| `pages/` | Route-level screens and page-local hooks | generic reusable widgets (move to `components/`) |
| `components/` | Shared UI building blocks | direct `fetch` (use `api/` modules) |
| `hooks/` | Reusable React hooks | page-specific one-off logic |
| `context/` | App-wide React context (agent, auth, …) | API calls without going through `api/` |
| `layouts/`, `routes/` | Shell, sidebar, route table | business logic |
| `locales/` | i18n strings | — |
| `utils/` | Frontend pure helpers | API or server knowledge |

Frontend talks to Octop **only** via `/api` HTTP — never import or assume Python module layout.

### Dashboard catalog cards (`OctopCard`)

Resource / catalog cards (Experts, Skills, Channels, ACP, Plugins, Storage, Users/Roles, Skill Packages, Subagents, …) follow the Experts `agentCard2` language via `packages/dashboard/src/components/OctopCard/`:

1. **Header** — 44×44 icon on the left; title (+ optional status pill) and copyable ID on the right, two rows. If there is no ID, keep a single title row and vertically center it with the icon (`OctopCardHeader centered`).
2. **Status** — runtime / enabled / installed / configured pills sit **beside the name** (same footprint as Experts「运行中」), not in a separate meta chip row under the title.
3. **Enable switch** — when a card has an on/off switch, put it in **`OctopCardHeaderActions`** (header top-right), same as Experts / Channels / ACP — not in the footer.
4. **Footer actions** — left side is for secondary chips / hints; **destructive or multi-action controls** (delete, uninstall, start chat, install/update, …) go in **`OctopCardFooterRight`** and must stay right-aligned (`margin-left: auto` on the primitive). Do not leave edit/delete only in `OctopCardFooterStart`, and do not rely on `justify-content: space-between` alone when the left slot is empty.
5. **Single soft CTA** — when the footer’s only call-to-action is a soft prompt like「点击配置 / 点击连接 / 点击编辑」(card itself is clickable), render **`OctopCardHint`** on the left — same style as Admin Storage「点击配置此后端」. Do **not** use `OctopCardOutlineBtn` / chip / bordered button for that solitary prompt; prefer a slightly longer phrase so the footer does not look empty.
6. **Dense body** — cards with extra mid-body rows (Users / Bridge / Groups) should use **`OctopCardDesc compact`** (no reserved 44px blank line) and keep body section gaps tight (`~4–6px`, margins `8px 20px 12px`). Do not leave a full two-line desc spacer above a one-line facts/meta block.
7. **Width / grid** — `minmax(320px, 1fr)` grids, card `min-width: 320px` (collapse on mobile), header padding `19px 20px 0`, desc `16px 20px 0` with 2-line clamp, footer height `48px` with secondary background + top border.
8. **Icons** — container 44px / portrait 42px / glyph 22px.
9. **Reuse** — prefer `OctopCard*` primitives (including `OctopCardId`, `OctopCardState`, `OctopCardGrid`) over one-off card stylesheets; page-local styles may mirror the same tokens when a full migration is not practical.

### Dashboard page tabs

Page-level tabs (Experts「我的专家 / 我的团队 / 发现专家」, Connectors, Tools, Memory, Admin Users, Settings, Skill Packages, …) are **text-only** — do not put Lucide / brand icons in `TabLabel` / `TabBar` items. `TabBar` must not add a second bottom border on top of the `@octop/ui` `Tabs` nav line (that double line is a bug). Panel headers / empty-state CTAs may still use icons.

## 6. Run commands

```bash
make install-hooks                      # once per clone: enable .githooks pre-commit
make all                                # format-all + lint + lint-frontend + typecheck + test (ship bar)
make format-all                         # backend Ruff + dashboard Oxfmt write
make lint                               # ruff check + format check
make typecheck                          # mypy --strict src/octop
make format                             # ruff auto-fix + format (backend only)
make format-frontend                    # oxfmt write (dashboard and ui)
uv run pytest -m "not live"            # full test suite (no LLM calls)
uv run pytest tests/unit -x -q        # unit tests only, stop on first fail
uv run pytest tests/integration -x -q # integration tests only
pnpm run typecheck                      # frontend typecheck (after UI changes)
make build-frontend                     # packages/dashboard/ → src/octop/dashboard/
```

**Git hooks (required for local commits):** after cloning, run **`make install-hooks`** once. That sets `core.hooksPath=.githooks` so every `git commit` runs **`make precommit`** (format-all, then backend Ruff, then Oxlint + Oxfmt check, then typecheck and testmon-scoped tests) and **`pnpm --filter octop-dashboard build`**. Formatted files that were already staged are re-added so the commit includes the formatted content. Bypass only in emergencies: `SKIP_PRECOMMIT=1 git commit …` or `git commit --no-verify`. Do **not** skip hooks to land red tests — fix the suite first (CI runs on Linux **and** Windows).

## 7. Key patterns

**DI:** Routers receive `server: OctopServer = Depends(get_server)`; core services live on `server.services` (`SharedServices` from `infra/db/services.py`). Never import repos at module level outside `SharedServices` / `RepoBundle`.

**Agent scope:** Most agent routes use `/api/agents/{agent_id}/…` in the URL. A few legacy endpoints (e.g. MBTI) still take `X-Octop-Agent-Id`. Always validate ownership: load the agent row → `_assert_agent_owner(row, user)` (or admin bypass).

**Agent workspace I/O:** All reads/writes of agent workspace **content files** go through `HarnessAgent.workspace` (`BackendWorkspace` from `octop-harness`). Do **not** use `agent.backend` directly, `resolve_harness_backend`, or `Path.write_text` / `read_text` on `~/.octop/agents/<id>/` for workspace content. Do **not** branch on backend type or `virtual_mode` in Octop — path rules live in `BackendWorkspace`.

New agents additionally keep system-scoped files under `{workspace}/.octop/` (e.g. sessions/sqlite, skills/agents system trees, auth tokens under `.octop/auth`). `system_files_path` is internal and not user-configurable; the `.octop` directory is created on first harness workspace init. Legacy agents keep auth at `{workspace}/.octop-auth`.

| Context | Entry |
|---------|--------|
| HTTP (agent must be running) | `require_running_workspace()` in `api/common/workspace.py` |
| Gateway / IM / media | `harness_workspace_for_agent()` in `infra/gateway/process/agent_resolve.py` |
| Agent startup seed (SOUL, expert, plugins) | `agent.workspace` after `_start_agent` |

**Path conventions:** Pass workspace-relative paths to `BackendWorkspace` (`SOUL.md`, `skills/foo/SKILL.md`). Directory listing defaults to `"."` (current workspace directory). `"/"` is a distinct backend-root path inside `BackendWorkspace` — do **not** conflate it with `"."` there. The dashboard may send leading-`/` paths; HTTP adapters normalize those in `workspace_api_path()` before calling `BackendWorkspace`.

**Chat attachments:** Dashboard uploads go to `{workspace}/inbound/` via `api/common/attachments.py` + `api/routers/uploads.py`, not a separate `~/.octop/uploads/` store.

**Database:** SQLite and PostgreSQL share one schema. Add or change tables via a numbered pair
`infra/db/migrations/00N_description.sql` **and** `00N_description.pg.sql`, then bump the
version assertion in `tests/unit/db/test_db_pool.py` (currently `v == 29`). Rebuilds that SQLite
cannot express as `ALTER` live in `infra/db/migrate.py` helpers and must stay idempotent.

Unreleased schema work on `develop` **folds into the current unreleased `00N`**, not a new
`00N+1`. Only cut a new number after that version has shipped (or after a local DB at `N` would
otherwise skip the change). `_schema_version` is an applied-migration watermark, not a changelog
of every edit. The numbered SQL pair is the canonical v(N-1)→vN DDL (including table rebuilds);
`migrate.py` helpers must stay equivalent and idempotent for SQLite `ADD COLUMN` and for
databases whose recorded version skipped the file. Do not re-apply a RENAME rebuild just to
clamp `_schema_version`.

Resource tables (API-visible entities: `agents`, `channels`, `threads`, `cron_jobs`,
`knowledge_bases`, `knowledge_documents`, `skill_packages`, `published_experts`, …) use:

| Column | Role |
|--------|------|
| `id` | Integer surrogate PK (`AUTOINCREMENT` / `GENERATED BY DEFAULT AS IDENTITY`) |
| `{entity}_id` | Public string UNIQUE (ULID / short id). APIs, paths, and other tables use this |

Child rows store the **string** id (`knowledge_base_id` or a short alias such as `kb_id`,
`agent_id`, `thread_id`) and `REFERENCES parent({entity}_id)`. Never FK the integer `id`.
Repos map `row.id` to the public string; keep the integer as `row.pk` when both are needed.

Do **not** force this onto: `users` (integer `user_id` FKs; login identity is `username`);
name-keyed config (`providers`, `voice_providers`, `storage_backends`); append-only logs
(`usage_log`, `audit_log`, `care_push_records`); KV (`settings`, `secrets`); 1:1 extensions
(`proactive_care_config` keyed by `agent_id`); ephemeral rows (`sso_login_states`).

**Slash commands:** `infra/gateway/slash/dispatcher.py` routes; `handlers/` implements; catalog in `catalog.py`.

**Internationalization (i18n):** Supported locales are **`zh`** and **`en`** (`en` is the fallback). User-facing text produced by the **server** (slash replies, IM/channel status, API error messages, tool display names, CLI output) must come from backend bundles — not hard-coded English in `infra/` when the string is shown to end users.

Backend layout (`src/octop/i18n/`):

```
i18n/
  loader.py            load JSON, lookup(), tr() — dot-path resolve + format
  en.json, zh.json     canonical bundles; keep key trees identical across locales
  domains/             one module per top-level JSON namespace
    errors.py          errors.* → error_message()
    tools.py           tools.* → tool_display_name(), all_tool_labels()
    channel.py         channel.* → channel_tool_hint_start/end()
    slash.py           slash.* → tr() with short keys, field_label, localized_rows
```

**Lookup rules**

- Use full paths with `from octop.i18n import tr`, e.g. `tr("slash.catalog.help.label", locale)`.
- Prefer `octop.i18n.domains.<ns>` (or re-exports on `octop.i18n`) for repeated namespaces — e.g. `tool_display_name()`, `error_message()`.
- Slash handlers use `from octop.i18n.domains.slash import tr` (short keys like `"help.title"`).
- Interpolation uses Python `str.format` placeholders (`{name}`, `{tool_name}`).

**Locale resolution** (`infra/utils/locale.py`): stored user preference wins, then `Accept-Language` (dashboard sends this on API calls), then channel-type hints (IM platforms default `zh`, `telegram` → `en`). Use `resolve_user_locale()` in gateway/IM paths; `resolve_request_locale()` in HTTP handlers.

**API errors:** `ErrorCode` values map to `errors.<CODE>` in JSON. `OctopError.to_envelope(locale=…)` and the global exception handler localize `message`. Dashboard mirrors codes under `apiErrors.*` in `packages/dashboard/src/locales/{en,zh}.json` — tests require backend and frontend keys to match.

**IM channels:** Tool names and hint lines must be localized in `stream_project.py` — pass localized `tool_name` and pre-formatted `tool_hint_text` on `MessageEvent.tool_start/end` (octop-gateway reads `tool_hint_text` when present). Do not rely on English `ChannelConstraints.tool_hint_template` alone.

**Frontend split**

- **Dashboard chrome** (nav, forms, buttons): `packages/dashboard/src/locales/{en,zh}.json` via i18next.
- **Server-owned copy** (tools, apiErrors): canonical in `src/octop/i18n/*.json`; dashboard keeps copies synced (see `tests/unit/i18n/`) and may hydrate tools from `GET /api/i18n/tools`.

**Adding strings (checklist)**

1. Add the same key to `en.json` and `zh.json` under the right namespace (`slash`, `errors`, `tools`, `channel`, …).
2. Add or extend a `domains/*.py` helper when the namespace is used in multiple call sites.
3. If the key is an `ErrorCode` or `apiErrors` entry, update both backend `errors` and dashboard `apiErrors`.
4. Run `uv run pytest tests/unit/i18n -q` (key parity + domain helpers).

Do **not** use gettext (`.po` files). Do **not** embed user-visible English in `infra/` when a backend i18n key exists. Expert catalog (`infra/agents/experts/`) still uses embedded `label_zh`/`label_en` in source data — out of scope unless explicitly migrating that catalog.

**Timezone (config.json):**

User-facing datetime display and cron/scheduling defaults MUST use the server timezone from `config.json` → `default_timezone` (env override `OCTOP_DEFAULT_TIMEZONE`; legacy `cron_timezone` / `OCTOP_CRON_TIMEZONE` still accepted) — not the browser's local timezone.

| Layer | Entry |
|-------|--------|
| Config | `OctopConfig.default_timezone` in `config.py` |
| API | `GET /api/settings/timezone` → `{ "timezone": "…" }` (`GET /api/cron/settings` remains a compat alias) |
| Dashboard | `useServerTimezone()`; format with `formatServerDateTime` / `formatServerIsoDateTime` / `formatMessageTime(..., timeZone)` in `packages/dashboard/src/utils/formatMessageTime.ts` |

**Do not** use bare `toLocaleString()` / `toLocaleDateString()` / `toLocaleTimeString()` for timestamps users see without passing the server `timeZone`. Number grouping via `Number#toLocaleString()` (e.g. download counts) is fine.

**Language:** Keep the existing locale resolution (user preference → `Accept-Language` / dashboard i18n → channel hints → `DEFAULT_LOCALE`). Language is **not** a `config.json` key — do not add one unless explicitly requested.

**Workspace storage:** `infra/backend/resolver.py` resolves harness `BackendProtocol` from agent config; remote backends use `probe.py` for fast tree listing. Docker sandbox (`type: "docker"` / storage `kind=docker`) uses `sandbox_scope` + `sandbox_prefix` (Octop default `octop_sandbox`) — see `docs/agent-backend-file-io.md` §13.

**Connectors:** `infra/connectors/catalog.json` is the only catalog source; `docs/connectors.md` must match it. Credentials are Fernet-encrypted with `secrets.connector_fernet` into `credential_blob`. Remote connectors and blob-only gateway connectors do not touch local files. CLI kinds (`feishu-cli`, `wecom-cli`, `dingtalk-cli`, `agently-cli`) keep login state under `OCTOP_HOME/connector-cli/<kind>/<cli_config_key|instance_id>/`. That directory is node-local: do not NFS-share `OCTOP_HOME` across writers. Feishu user-device tokens and Agently login sessions stay on the node that logged in until they are copied into `credential_blob`. WeCom can rebuild `bot.enc` from the bot id and secret already stored in the blob. In-process asyncio locks and login sessions are not cluster locks. OAuth `state` rows live in `connector_oauth_states`. An internal MCP URL is loopback on the process running the turn, which matches cookie affinity.

**Single-owner leases:** Channel runtime, cron runs, and connector credential rotation share `infra/db/lease.py` (`claim_lease_sql`, `renew_lease_sql`, `release_lease_sql`). One row, the database clock, a token fence, and a 90-second crash timeout (`LEASE_SECONDS`). Release when the work finishes. Renew every 30 seconds only for a long owner (an open channel connection or a cron run). Credential refresh claims, performs the provider call outside the transaction, writes the blob, then releases. A lost claim re-reads the stored credentials and does not call the provider. Do not add a second lock scheme for these rows.

**HITL approval & session policy:**

- IM channels and managed experts (ACP) share one four-choice `ApprovalPrompt` (`approve`, `allow_tools`, `allow_all`, `reject`) built in `infra/gateway/hitl/approval_prompt.py` and rendered natively by `octop-gateway` (`request_approval`). Text fallbacks show numbered options `1..4` without `/approve` or `/reject` command lines; slash commands remain accepted on ingress.
- `ask_user_question` and security-guard interrupts are **never** bypassed by `allow_tools` or `allow_all`. Session-level `allow_all` lives in `HitlSessionPolicyStore` (`threads.hitl_policy`), not by mutating persistent ACP runner modes.
- A team member thread (`{room}~{agent}`) with no saved choice inherits the room thread's policy at read time. Do not copy that policy onto the member row. An explicit choice on the member thread wins; clearing the room applies on the next member tool.
- Background / scheduled runs (`infra/cron/delivery.py`, `infra/cron/live_run.py`, `infra/gateway/install_welcome.py`) must scope their approval mode explicitly via `ephemeral_hitl_policy(store, thread_id, ...)` (`allow_all` when the job flag is on, `ask` otherwise) so they neither inherit nor overwrite the conversation's saved policy.

**Channel lifecycle & thread titles:**

- Product-level channel flows (first-DM self-introduction in `infra/gateway/install_welcome.py`, QR scan watchers, DM binding) belong in `Octop` (`infra/gateway/`), never in `octop-gateway`.
- Reuse the single first-message auto-title pipeline (`_schedule_auto_thread_title` in `infra/gateway/process/processor.py`) for initial greetings and user turns alike — do not stamp channel names or build a parallel title path.
- Never call `gateway.run_in_session` from inside an inbound `MessageProcessor` turn that already holds the session worker lock; yield events on the active turn instead.

**Scheduled runs & multi-instance (cluster) safety:**

- `channels` and `cron_jobs` coordinate ownership across replicas via same-row DB leases (`infra/db/lease.py`: `claim_runtime_lease`, `claim_run`). Keep lease claims and renewals idempotent across SQLite and PostgreSQL (`unix_now_sql`).
- Persisted shared settings (`threads.hitl_policy`, `settings`, `channels`) must be read from the DB rather than cached indefinitely in process memory when a repo is attached, so changes on one replica take effect on peers; keep `ephemeral_hitl_policy` strictly scoped to the active coroutine.
- Non-terminal execution history rows (`cron_runs` in `queued` / `running` / `waiting_approval`) must reconcile against live `cron_jobs` leases (`CronRunRepo.finish_orphaned`) so a crashed replica does not leave permanent running rows. Scope local temp/state files by `agent_id` or PID (`tempfile.gettempdir()`), never a single global `/tmp/...` filename.
- Pending approval cards live in `hitl_pending` (`HitlPendingStore` with `HitlPendingRepo`). A restart or another replica can read the card. The paused agent graph and its waiter stay on the process that created the pause.
- Live channel sockets, `SessionExecutionRegistry`, and QR registration sessions are process-local to the replica holding the channel/turn; multi-replica deployments either route sticky sessions / single active gateway worker or forward cross-replica actions through the lease owner.

**Metrics:** `from octop.infra.metrics import METRICS` — lazy-import inside functions to avoid circular imports.

**API docs:** Interactive docs live at `/api/docs` (Scalar, backed by `/api/openapi.json`). When adding or changing API routes, keep the generated docs readable for humans:

- Use existing `tags` from `api/openapi_meta.py`; add a tag description there when introducing a new group.
- Give every route a short `summary`; use `description` for non-obvious behavior (auth, streaming, side effects).
- Prefer typed `response_model` and Pydantic request bodies over raw `dict`.
- Document non-obvious fields with `Field(..., description="…")`; name models clearly.
- Spot-check `/api/docs` after API changes — a route that renders as an empty card or untyped blob is unfinished.

**Cross-platform tests:** Octop CI runs on both Linux and Windows, so tests must not assume a single platform:

- Guard POSIX-only behavior with the repo convention `@pytest.mark.skipif(os.name != "posix", reason="…")`; prefer a module-level `posix_only = pytest.mark.skipif(os.name != "posix", reason="…")` alias. Use `pytest.mark.skipif(os.name == "nt", reason="…")` when a case is Linux/macOS-only for a different reason (e.g. forbidden path characters).
- Do not hard-code POSIX paths (`/`, `/proc`, `/etc`, `/root`, `/usr/bin/…`, `~` → HOME) in assertions that run on every platform — they resolve differently on Windows (e.g. `/` → `D:\`). Prefer opaque mock tokens via `tests.support.fakes.fake_bin_path("tool")` (uses `pathlib` / `os.sep`) when stubbing `shutil.which` / `resolve_binary`.
- Prefer `tmp_path` / `tmp_path_factory` and `pathlib.Path` over OS-specific literals; compare paths with `Path` equality (`tmp_path / "a" / "b"`), not string prefixes with `/`. Use `Path.as_posix()` / `os.sep` only when a serialized path string is part of the contract under test.
- Do not assert `chmod` mode bits, symlink semantics, or Unix-only subprocess shells unless the test is marked `posix_only` (and production code short-circuits on non-POSIX the same way).
- When a feature's semantics are inherently POSIX-only (e.g. the host root_dir denied prefixes in `infra/utils/host_dirs.py`), keep the source guards (`os.name != "posix"` short-circuit) and mirror them in the tests.
- New connector/CLI/gateway tests that materialize files under `OCTOP_HOME` must set `monkeypatch.setenv("OCTOP_HOME", str(tmp_path))` and assert dirs with `Path` joins — never assume `~/.octop/...` string shape.

## 8. Do not

Boundary rules are in [§5](#5-module-boundaries). Additionally:

- Do not reimplement `octop-harness`, `octop-gateway`, `octop-memory`, or `octop-browser` under `src/octop/` (see [Runtime libraries](#runtime-libraries)).
- Do not import legacy top-level modules — use current paths:
  - `octop.agents.*` → `octop.infra.agents.*`
  - `octop.channels.*` → `octop.infra.gateway.*`
  - `octop.db.*` → `octop.infra.db.*`
  - `octop.users.*` → `octop.infra.users.*`
  - `octop.utils.*` → `octop.infra.utils.*` (or `octop.infra.metrics` for metrics)
  - `octop.errors` / `octop.server` / `octop.shared` → `octop.infra.errors` / `octop.infra.server` / `octop.infra.db.services`
- Do not import `api/` from `infra/` or `cli/` — use `launch.py` to wire HTTP serving.
- Do not put domain logic in `api/routers/` or `cli/*_cmd.py` when it belongs in `infra/`.
- Do not import `infra/db/repos/*` from routers — use `server.services.*_repo` via `infra/` services or managers.
- Do not write bare `pytest` — always `uv run pytest`.
- Do not edit `src/octop/dashboard/` directly — build artifact; source is `packages/dashboard/`.
- Do not add blocking I/O in async functions — use `run_in_executor`.

## 9. Where to look

| Question | Location |
|----------|----------|
| How does auth work? | `api/deps.py`, `api/middleware/jwt_auth.py`, `api/routers/auth.py` |
| LDAP (directory) login | `infra/auth/ldap/`, `api/routers/auth_ldap.py`; config row is `sso_providers.kind='ldap'`; guide: `docs/ldap.md` |
| Setup wizard (password file, tokens) | `infra/setup/`, `api/routers/setup.py` |
| TLS / Let's Encrypt | `infra/setup/tls/`, `api/routers/tls.py` |
| `octop run` boot sequence | `launch.py`, `cli/run_cmd.py` |
| How is a message processed? | `infra/gateway/process/processor.py` → harness agent |
| How are agents started/stopped? | `infra/agents/manager.py` |
| How does cron work? | `infra/cron/manager.py`, `infra/cron/job.py`, `infra/cron/delivery.py`, `infra/cron/live_run.py` |
| How does HITL approval work on IM? | `infra/gateway/hitl/` (`store.py`, `coordinator.py`, `approval_prompt.py`), `infra/db/repos/hitl_pending.py`, `infra/agents/security/hitl_session.py` |
| Multi-instance channel / cron leases | `infra/db/lease.py`, `gateway.py` (`reconcile_channels`), `cron/manager.py` (`reconcile_user_jobs`) |
| What DB tables exist? | `infra/db/migrations/` + `infra/db/repos/` |
| What env vars are supported? | `config.py` |
| How does the frontend call the API? | `packages/dashboard/src/api/request.ts` |
| Internationalization (backend) | `src/octop/i18n/`, `infra/utils/locale.py`, `api/routers/i18n.py` |
| Internationalization (dashboard) | `packages/dashboard/src/locales/`, `packages/dashboard/src/i18n.ts`, `packages/dashboard/src/utils/apiError.ts` |
| Server timezone (config.json) | `default_timezone` in `config.py`; `GET /api/settings/timezone`; `packages/dashboard/src/hooks/useServerTimezone.ts`; `packages/dashboard/src/utils/formatMessageTime.ts` |
| Test layout & shared helpers | `tests/support/` (`fakes`, `auth`, `http`, `scenarios`, `app`), `tests/integration/conftest.py`, `tests/unit/{db,cron,gateway,agents,api,cli,code}/` |
| Pre-commit hooks | `make install-hooks` → `.githooks/pre-commit` (`make all` incl. `format-all` + dashboard build) |
| What is a Thread? | `infra/gateway/threads.py`, `infra/db/repos/threads.py` |
| Workspace backend resolution | `infra/backend/resolver.py`, `infra/backend/adapter.py` |
| Connectors & OAuth | `infra/connectors/catalog.json` (built-in metadata + i18n), `infra/connectors/`, `api/routers/connectors.py`; human list: `docs/connectors.md` |
| Instance Tailscale (built-in plugin) | `infra/tailscale/`, `api/routers/tailscale.py`, `infra/agents/plugins/bundled/tailscale/`; guide: `docs/tailscale-plugin.md` |
| OpenAPI tags and API intro | `api/openapi_meta.py` |
| Human-readable API reference | `docs/api.md` |
| SharedServices / RepoBundle | `infra/db/services.py` |
| Branching & release | [§10](#10-change-workflow) Branching & release; `CONTRIBUTING.md`; `.cursor/skills/publish` |

## 10. Change workflow

1. **Clarify scope** — read relevant code/docs; confirm assumptions and ambiguities with the user (see [§1](#1-collaboration-principles)). If the behavior belongs to a runtime library, change that repo (see [Runtime libraries](#runtime-libraries)).
2. **Hooks** — if this clone has not run `make install-hooks` yet, do it before committing (see [§6](#6-run-commands)). Pre-commit must stay green (`make precommit` + `pnpm --filter octop-dashboard build`).
3. **Minimal implementation** — change only task-related files; dashboard source is in `packages/dashboard/`, shared UI in `packages/ui/`, build output in `src/octop/dashboard/` (run `make build-frontend` after UI changes).
4. **Verify** — ship bar: `make all` (`format-all` + `lint` + `lint-frontend` + `typecheck` + `test`). `lint-frontend` is Oxlint plus Oxfmt check. After dashboard changes, also run `pnpm run typecheck`. After API route changes, glance at `/api/docs` for readable summaries and schemas. After i18n JSON changes, run `uv run pytest tests/unit/i18n -q`. Treat Windows CI as part of the bar: follow [§7 Cross-platform tests](#7-key-patterns).
5. **Wrap up** — remove orphan symbols introduced in this change; do not commit or push unless asked.

### Branching & release

```
feature/* ──PR──► develop ──► release/x.y.z ──PR──► main ──tag v*──► publish
hotfix/* ──PR──► main (+ tag) and ──PR──► develop
```

| Branch | Role |
|--------|------|
| `main` | Production source of truth; **default branch**; only release / hotfix merges; **only `v*` tags on `main` are production** |
| `develop` | Daily integration; **base for feature PRs** |
| `release/x.y.z` | Temporary freeze (version bump / CHANGELOG / bugfixes); **delete after ship** |

**Rules**

- Never push `develop` directly onto `main` — ship via `release/*` → `main` (or hotfix → `main`) only. Do **not** bulk-merge `develop` → `main`; it forks history and breaks post-release sync.
- Merge `release/*` → `main` with a **merge commit** (not squash) so `main` stays reconcilable with `develop`.
- Release sequence: cut `release/*` from latest `develop` → PR into `main` → **tag `v*` on main tip only after merge** → delete `release/*` → Actions syncs `main` → `develop` (`sync-main-to-develop.yml`; opens `chore/sync-develop-after-*` on conflict / branch protection).
- Keep **`main` an ancestor of `develop`** after every release. Do not use legacy `head=main` → `develop` sync PRs.
- Do **not** push a production tag from a release/feature branch before it is on `main`.
- Hotfix: branch from `main`, PR to `main` (and tag if shipping), then PR into `develop`.
- Day-to-day feature work: branch from `develop`, open PR **into `develop`** (not `main`).
- Human detail: `CONTRIBUTING.md`. Agent publish flow: `.cursor/skills/publish`.

## 11. Communication

- Default to **Chinese** when talking to the user; cite code with `` `path:line` ``.
- Lead with the conclusion, then details; write complete sentences, not telegraphic fragments.
- When marking work done, include verification commands and results (or explain why they were not run).
- Do not pile on unrelated follow-ups; mention out-of-scope issues briefly, do not expand scope unilaterally.
