# Configuration

Octop stores all of its state under `~/.octop/`. The directory is created
on first server start (or by `octop init` / `octop run`).

## Filesystem layout

```
~/.octop/
├── config.json              # process-level settings (host, port, CORS, DB, TLS, …)
├── env                      # optional dotenv (OCTOP_DATABASE_*, API keys, …); loaded at server start
├── octop.db                 # SQLite — users, agents, providers, sessions, audit
├── cli_state.json           # CLI token + pinned defaults (`octop user login`)
├── repl_history             # readline-style history for `octop chats repl`
├── secrets/
│   └── jwt_secret           # 32-byte random; rotate with `octop admin rotate-jwt-secret`
├── agents/<agent_id>/       # per-agent workspace (LangGraph state, attachments, …)
├── plugins/                 # installed third-party plugins
├── themes/<id>/             # custom frontends (theme.json + static entry); see docs/themes.md
├── ssl/                     # self-signed certs when `octop run --ssl` is used without --cert/--key
├── logs/                    # rotating log files (when `octop service start` writes a logfile)
└── octop.log                # default foreground log path
```

`env` is dotenv format, applied before `config.json` is loaded
(`OctopServer.start` → `apply_env_file`). Dashboard **Advanced → Environment
variables** writes this file. Saving **replaces** the file and drops removed
keys from the process environment (host/systemd keys that were never in the
file are left alone). Every running agent inherits those keys:

- **Local shell** — live process env (including this file) plus the agent's
  workspace `.env` (workspace wins on the same key; `OCTOP_*` / `HOME` / `USER`
  cannot be overridden from `.env`). New agents store that file at
  `{workspace}/.octop/.env`; existing agents keep `{workspace}/.env` when
  their stored internal system-files prefix uses the legacy layout. Remote
  object-store workspaces are not read from the host path — Octop/harness
  also reads `.env` through the agent backend on each execute. Octop also
  injects `OCTOP_AGENT_ID`, `OCTOP_AUTH_DIR` (under `{workspace}/.octop/auth`
  for new agents; legacy agents keep `{workspace}/.octop-auth`),
  and `OCTOP_HOME` into shell/sandbox env.
- **Docker sandbox** — re-reads `~/.octop/env` on execute, plus workspace `.env`
  and a minimal `PATH` (not the full host environment). Admin `PATH`/`HOME`
  cannot override the container toolchain; workspace `.env` may set `PATH`.
- **Web search tools** (Tavily, Brave, …) register at agent start from process
  env. Put search API keys in the global file, not only in an agent's `.env`.
  Changing search keys triggers a background agent reload; other keys take
  effect on the next execute without reload.

Per-agent secrets belong in `{workspace}/.env` or, for new agents,
`{workspace}/.octop/.env` (also writable via the `write_env_file` tool).
That file is excluded from published-expert snapshots.

The root can be overridden with `OCTOP_HOME` (absolute path). Most
sub-paths are exposed as properties on `PathLayout` in
`octop.infra.utils.paths`.

## Remote knowledge embeddings with Volcengine Ark

In Models, add an embedding model such as `doubao-embedding-vision-251215`
with the Ark base URL `https://ark.cn-beijing.volces.com/api/v3` and your API key.
Test the model, then select it under knowledge-base settings. For an opaque
deployment ID (`ep-*`), use the full URL ending in `/embeddings/multimodal`
and mark the model as an embedding model.

Octop uses [Ark multimodal embeddings](https://docs.volcengine.com/docs/ark/vectorization?lang=zh)
for text chunks and queries. Each request produces one dense vector, so indexing
sends a separate request for each distinct chunk in a document. Coding Plan
and other OpenAI-compatible base URLs keep standard text batching.

## Local knowledge indexing and systemd resource limits

Local ONNX embeddings process one chunk at a time with two inference threads.
Indexing, retrieval, and model probes share one cached model per process and
serialize inference. Switching the model or `OCTOP_HOME`, or deleting the cached
model, releases the resident session. Knowledge indexing processes one document
at a time; large imports continue in the background.

On Windows, Octop checks `fastembed` and reads the model catalog in a separate
Python process. A failed DLL import or a probe timeout leaves local embeddings
unavailable. The preset catalog and configured remote embeddings remain
available. Inference still runs in the server after a successful probe.

If the log reports a Windows `fastembed/onnxruntime` probe failure, check the
[ONNX Runtime requirements](https://onnxruntime.ai/docs/install/#requirements)
and the [Microsoft Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)
for your Python architecture. Restart Octop after repairing the runtime to
repeat the check. You can use a remote embedding provider in the meantime.

Knowledge search and graph extraction share one semantic plan per indexed
document. The indexer respects sections, fenced code and natural paragraphs.
It embeds distinct base chunks once per document per indexing run. The chunk
size is an upper limit of up to 1,200 characters. Long blocks prefer line and
sentence breaks. Forced splits use the configured overlap, scaled proportionally
if the configured size exceeds 1,200 characters.

Within a section, adjacent prose chunks start different groups when cosine
similarity is below 0.55 for BGE-small-zh-v1.5 or 0.25 for other models.
These cutoffs are heuristics. Groups are capped at 1,200 characters.
SQLite and pgvector save membership and source positions with each chunk.
Search ranks each group by its strongest member before the top-k cutoff.
The reranker sees the grouped text. When space is tight the chat context
prioritizes the matching chunks over neighboring text.

The graph reads the saved groups directly. Building or retrying a graph
makes no embedding requests. Entity and relation extraction still uses the
configured language model and may incur charges. Indexing costs can change
with the number and lengths of the new chunks, even without a graph.
Existing documents keep their stored chunks until reindexed. Reindexing
runs the embedding model again.

On Linux, `octop service start` and `octop service restart` install/update
`octop.service.d/15-resource-limits.conf` alongside the existing service unit.
The main unit, custom `ExecStart`, service user, and other drop-ins are preserved.
Defaults are `MemoryHigh=60%` and `MemoryMax=75%` of physical RAM,
`MemorySwapMax=512M`, `OOMPolicy=kill`, a 30-second restart delay, and at most three
starts within ten minutes. These limits cover the whole service and its children;
they are a host safeguard, not a guarantee that every model fits. Memory controls
require the corresponding systemd/cgroup support (user services need cgroup v2
with the memory controller available).

To set a machine-specific budget, use `systemctl --user edit octop.service`
(or `sudo systemctl edit octop.service` for a system service). For example:

```ini
[Service]
MemoryHigh=5G
MemoryMax=6G
MemorySwapMax=512M
```

The resulting `override.conf` sorts after the managed defaults and survives
future service updates. Restart the service to apply it. If repeated failures
hit the start limit, correct the cause before running
`systemctl --user reset-failed octop.service` and starting the service again
(omit `--user` for a system service). Foreground, Docker, and macOS launchd
deployments retain their own process/container resource policies.

## `config.json`

Generated with defaults on first run; merged with environment overrides
on each start. Schema (`OctopConfig` in `octop/config.py`):

```json
{
  "bind_host": "127.0.0.1",
  "port": 8088,
  "log_level": "info",
  "access_token_ttl_seconds": 86400,
  "login_max_attempts": 5,
  "login_lockout_seconds": 900,
  "cors_origins": [],
  "default_timezone": "Asia/Shanghai",
  "inject_current_time": true,
  "enable_dashboard": true,
  "theme": "default",
  "enable_api_docs": false,
  "require_setup_password": true,
  "max_upload_mb": 100,
  "browser_idle_timeout_minutes": 30,
  "database": {
    "driver": "sqlite",
    "sqlite_path": "octop.db",
    "host": "127.0.0.1",
    "port": 5432,
    "database": "octop",
    "user": "octop",
    "password": null,
    "url": null
  },
  "tls": {
    "enabled": false,
    "mode": "",
    "domains": [],
    "cert_file": "",
    "key_file": "",
    "issued_at": "",
    "expires_at": "",
    "acme_staging": false,
    "http_port": 80
  },
  "backup": {
    "auto_enabled": false,
    "schedule": "cron:0 4 * * *",
    "retention_count": 7,
    "include_config": true,
    "include_workspaces": true,
    "include_skill_packages": true,
    "include_plugins": true,
    "include_knowledge": true,
    "include_chats": false,
    "remote_enabled": false,
    "remote_backend_id": null
  }
}
```

Notes:

- `default_timezone` is the process default for dashboard timestamps, cron
  scheduling, and harness. Legacy `cron_timezone` in `config.json` and
  `OCTOP_CRON_TIMEZONE` are still accepted; the new key/env wins when both
  are set.
- With a Harness version supporting `inject_current_time`, regular chat requests
  include the turn start date, weekday, local time and UTC offset in the configured
  timezone. The note stays out of chat history. Set `inject_current_time` to
  `false` to disable the note while keeping the `current_time` tool available.
  Older Harness versions (including 1.0.16) ignore this setting.
- `database.password`: when the wizard configures PostgreSQL via discrete
  fields, this **may** be written into `config.json` (convenient for local
  first-run). In production, prefer using only `OCTOP_DATABASE_PASSWORD` or
  a `OCTOP_DATABASE_URL` that includes the password, and restrict
  `config.json` file permissions. Environment variables always override the
  same-named setting in the file.
- `enable_api_docs=false` keeps `/api/docs` (Scalar) off in production
  while still serving `/api/openapi.json` to the dashboard.
- `require_setup_password=true` adds the wizard password gate to the
  first-run setup flow; set `false` for unattended bootstraps via
  `OCTOP_ADMIN_USERNAME` / `OCTOP_ADMIN_PASSWORD`.
- `max_upload_mb` is the process-wide ceiling for dashboard chat
  attachments, IM inbound files, and knowledge-base documents (default
  100). Existing `config.json` files that omit the key pick up the
  default on load. Change it and restart; reverse proxies may still
  impose their own body-size limit (for example nginx
  `client_max_body_size`). Agent workspace file upload, plugin ZIPs,
  and backup archives use separate limits and are not this setting.
- `theme` selects the frontend served at `/` and by the desktop app.
  `default` is the dashboard shipped with Octop. Custom themes live in
  `~/.octop/themes/<id>/`. A missing or incompatible id is kept and `/`
  returns an error page; it does not fall back to `default`. Dashboard
  **Application Settings → Themes** is the admin UI. See [docs/themes.md](themes.md).
- `backup` drives the automatic system backup feature. `schedule` uses the
  `cron:<expr>` form and `retention_count` must be ≥ 1; `include_chats`
  defaults to `false` because transcripts are both the largest and the most
  sensitive part of an archive. Every key also has an `OCTOP_BACKUP_*`
  environment override (see below).
- `plugins.<id>.enabled` is the **global** plugin switch (Dashboard Admin →
  Plugins). Bundled plugins are copied into `~/.octop/plugins/` on init and
  server start with `enabled: false`. `bundled_plugins_seeded` lists ids
  already offered so uninstall does not come back on the next start.

## Environment overrides

Each variable, when set, takes precedence over the matching key in
`config.json`. Unset variables leave the on-disk value untouched.

| Variable | Type | Default | Effect |
|----------|------|---------|--------|
| `OCTOP_HOME` | path | `~/.octop` | Install root (DB, secrets, workspaces, plugins, themes) |
| `OCTOP_BIND_HOST` | string | `127.0.0.1` | Listen address (use `0.0.0.0` for LAN access) |
| `OCTOP_PORT` | int | `8088` | Listen port (`0`–`65535`; `0` asks the OS for a free port) |
| `OCTOP_LOG_LEVEL` | string | `info` | One of `debug` `info` `warning` `error` |
| `OCTOP_LOG_RETENTION_DAYS` | int | `14` | Keep rotated `octop.YYYY-MM-DD.log` files for this many days |
| `OCTOP_LOG_MAX_BYTES` | int | `104857600` (100 MiB) | Roll the active log when it exceeds this size (in addition to daily rotation) |
| `OCTOP_LOG_COMPRESS` | bool | `true` | logrotate-style `compress` + `delaycompress`: gzip prior rotated plains on the next cycle (`octop.YYYY-MM-DD.log.gz`); the newest rotated file stays uncompressed until then |
| `OCTOP_ACCESS_TOKEN_TTL` | int (seconds) | `86400` | JWT access-token lifetime |
| `OCTOP_LOGIN_MAX_ATTEMPTS` | int | `5` | Failed-login attempts before lockout |
| `OCTOP_LOGIN_LOCKOUT_SECONDS` | int | `900` | Lockout duration after `OCTOP_LOGIN_MAX_ATTEMPTS` failures |
| `OCTOP_CAPTCHA_PROVIDER` | slug | `slider` | Login captcha (`slider`, `turnstile`, `hcaptcha`, `recaptcha-v3`, `tencent`, `geetest-v4`; `recaptcha` v2 stays resolvable for existing configs but is unlisted). Boot snapshot; restart after change |
| `OCTOP_CAPTCHA_SITE_KEY` | string | empty | Public site key (Tencent: CaptchaAppId; required when the env snapshot is a strong provider) |
| `OCTOP_CAPTCHA_SECRET` | string | empty | Siteverify secret (Tencent: AppSecretKey; never logged; `GET /api/envs` redacts it) |
| `OCTOP_CAPTCHA_CAM_SECRET_ID` | string | empty | Tencent only: CAM API SecretId signing `DescribeCaptchaResult`; required when the env snapshot is `tencent` |
| `OCTOP_CAPTCHA_CAM_SECRET_KEY` | string | empty | Tencent only: CAM API SecretKey; never logged; `GET /api/envs` redacts it |
| `OCTOP_CAPTCHA_V3_MIN_SCORE` | float | `0.5` | Minimum `recaptcha-v3` score; admin UI is read-only |
| `OCTOP_DEFAULT_TIMEZONE` | IANA tz | `Asia/Shanghai` | Default timezone for display, scheduling, and harness (`cron_timezone` / `OCTOP_CRON_TIMEZONE` still accepted) |
| `OCTOP_INJECT_CURRENT_TIME` | bool | `true` | Include a local time reference in each chat turn on supported Harness versions |
| `OCTOP_CORS_ORIGINS` | comma-sep list | empty | Permitted CORS origins for the dashboard / external callers |
| `OCTOP_ENABLE_DASHBOARD` | bool | `true` | Serve the built React SPA at `/` |
| `OCTOP_THEME` | string | unset | Override `config.json` `theme` for this process. Unset leaves the file value |
| `OCTOP_ENABLE_API_DOCS` | bool | `false` | Expose Scalar API docs at `/api/docs` |
| `OCTOP_REQUIRE_SETUP_PASSWORD` | bool | `true` | Require wizard password during initial setup |
| `OCTOP_MAX_UPLOAD_MB` | int | `100` | Max upload size in MiB for chat attachments, IM inbound, and knowledge documents (1–1024) |
| `OCTOP_SSRF_ALLOWLIST` | comma-sep list | empty | Outbound targets that may be private / LAN addresses for voice providers, OAuth MCP discovery and token calls, and other guarded probes: host names (`whisper.corp`), `.suffix` domains (`.lan`) or CIDRs (`192.168.1.0/24`). Targets are still resolved and pinned to the checked IP. Listing a name trusts its DNS answers. Empty keeps the default public-https-only policy |
| `OCTOP_SSRF_ALLOW_HTTP` | bool | `false` | Let targets in `OCTOP_SSRF_ALLOWLIST` use plain `http`; everything else stays https-only |
| `OCTOP_BROWSER_IDLE_TIMEOUT_MINUTES` | int | `30` | Release an idle browser session after this many minutes |
| `OCTOP_ENABLE_MOBILE` | bool | `false` | Force the Remote Android capability (`capabilities.mobile`) on or off, overriding the install-time probe |
| `OCTOP_BACKUP_AUTO_ENABLED` | bool | `false` | Run scheduled automatic system backups |
| `OCTOP_BACKUP_SCHEDULE` | cron string | `cron:0 4 * * *` | Backup cadence in `cron:<expr>` form; a blank value keeps the on-disk schedule |
| `OCTOP_BACKUP_RETENTION_COUNT` | int | `7` | How many backups to keep; values `< 1` are logged and ignored |
| `OCTOP_BACKUP_INCLUDE_CONFIG` | bool | `true` | Include `config.json` in the archive |
| `OCTOP_BACKUP_INCLUDE_WORKSPACES` | bool | `true` | Include agent workspaces |
| `OCTOP_BACKUP_INCLUDE_SKILL_PACKAGES` | bool | `true` | Include installed skill packages |
| `OCTOP_BACKUP_INCLUDE_PLUGINS` | bool | `true` | Include installed plugins |
| `OCTOP_BACKUP_INCLUDE_KNOWLEDGE` | bool | `true` | Include knowledge-base documents |
| `OCTOP_BACKUP_INCLUDE_CHATS` | bool | `false` | Include chat transcripts |
| `OCTOP_BACKUP_REMOTE_ENABLED` | bool | `false` | Enable remote backups. Requires a remote backend ID |
| `OCTOP_BACKUP_REMOTE_BACKEND_ID` | int | unset | Storage backend ID for remote backups. Must be at least 1 when set |
| `OCTOP_CLOUD_KEY_FILE` | absolute path | unset | Read-only [Tencent Cloud login key](#tencent-cloud-logins) shared by PostgreSQL replicas |
| `OCTOP_DATABASE_URL` | string | empty | Full DSN — overrides the `OCTOP_DATABASE_*` fields below |
| `OCTOP_DATABASE_DRIVER` | `sqlite` \| `postgresql` | `sqlite` | Storage backend |
| `OCTOP_DATABASE_SQLITE_PATH` | path | `octop.db` | SQLite file path (relative to `OCTOP_HOME` unless absolute) |
| `OCTOP_DATABASE_HOST` | string | `127.0.0.1` | PostgreSQL host (when `driver=postgresql`) |
| `OCTOP_DATABASE_PORT` | int | `5432` | PostgreSQL port |
| `OCTOP_DATABASE_NAME` | string | `octop` | PostgreSQL database name |
| `OCTOP_DATABASE_USER` | string | `octop` | PostgreSQL user |
| `OCTOP_DATABASE_PASSWORD` | string | empty | PostgreSQL password (overrides file; prefer env in production) |
| `OCTOP_ADMIN_USERNAME` | string | empty | Pre-fills the first-admin username in `octop init` |
| `OCTOP_ADMIN_PASSWORD` | string | empty | Pre-fills the first-admin password in `octop init` |
| `OCTOP_ADMIN_DISPLAY_NAME` | string | empty | Pre-fills the admin display name |
| `OCTOP_USER` | string | empty | Default `--user` for CLI subcommands |
| `OCTOP_AGENT` | string | empty | Default `--agent` for CLI subcommands |
| `OCTOP_SERVICE_MODE` | `systemd` \| `launchd` | auto | Override the service backend (used by `octop service`) |
| `OCTOP_SERVICE_SCOPE` | `user` \| `system` | auto | systemd `--user` vs system unit (Linux only) |
| `OCTOP_PORTAL_ORIGIN` | origin | `https://octop.cloud` | Plugin and expert catalog origin. No path. Empty disables the remote catalog. See [private market](private-market.md) |
| `OCTOP_MARKET_REMOTE_ORIGIN` | origin | `https://download.octop.cloud` | Origin allowed for market archive `download_url` values. Any path on that origin is accepted. The variable itself has no path. See [private market](private-market.md) |
| `SKILL_MARKET_ORIGIN` | origin | `https://api.skillhub.cn` | Skill search, rankings, and per-skill zip download. No path. Empty keeps the default. See [skill market](skill-market.md) |
| `SKILLSET_ORIGIN` | origin | `https://api.skillhub.cn` | Skillset detail and skillset package used when importing a skill package. No path. Empty keeps the default. See [skill market](skill-market.md) |

Invalid integer values are logged and ignored — the on-disk default
remains in effect. `database_env_configured()` returns `True` when any
`OCTOP_DATABASE_*` is set, which lets `OctopServer.start()` pick the
configured backend at boot.

**Docker Compose:** put `OCTOP_DATABASE_*` in `deploy/docker/.env` *and* ensure
they are listed under `environment:` in `deploy/docker/docker-compose.yml`
(Compose uses `.env` for interpolation only; unset keys do not enter the
container). Writing the same keys to the mounted `~/.octop/env` also works.

When `database.driver` is `postgresql`, skill-package sources and knowledge-base
originals are stored in that same database (`public.skill_package_files` and
`public.knowledge_files`), and knowledge vectors use pgvector
(`public.knowledge_chunks`). Names sit next to `skill_packages` and
`knowledge_bases`. SQLite keeps the local `skill-packages/` and
`knowledge/` directories. The `vector` extension is not created by Octop
migrations; enable it with `deploy/docker/postgres/init-vector.sql` or
`CREATE EXTENSION vector` before indexing knowledge. The offline
[SQLite to PostgreSQL transfer](cli.md#sqlite-to-postgresql) moves the control
plane only. It refuses installations with knowledge bases or global skill packages
because their local files and indexes need a separate transfer.

### Agent memory vs control plane

Control-plane `database` and agent memory are separate layers. Defaults:

- Control plane SQLite → agent memory stays `{workspace}/memory.sqlite`
  (or `{workspace}/.octop/memory.sqlite` for new agents).
- Control plane PostgreSQL → agent memory **defaults to the same DSN**
  (octop-memory per-agent PG schema `agent_<id>`). Runtime also needs
  ``langgraph-checkpoint-postgres`` (pulled in via
  ``octop-memory[langgraph-postgres]``) so LangGraph checkpoints work.
  To keep file memory while the control plane is PG, set on the agent:

```json
"memory": { "backend": { "type": "sqlite" } }
```

Or point at another DSN with `"type": "postgres", "dsn": "…"`. There is
no automatic SQLite→PG memory data migration.

PostgreSQL **extensions** (e.g. `vector`) are instance-level ops, not
control-plane migrations. Local compose enables `vector` via
`deploy/docker/postgres/init-vector.sql`; managed databases need a DBA /
provider toggle. See [ADR 002](./adr/002-database-backends.md).

### Scheduled SQLite checkpoint backups

These settings require a Harness build with the scheduled backup policy below.

Harness attempts a whole-database backup before the first scheduled cleanup
with eligible checkpoints. The default `OCTOP_CHECKPOINT_BACKUP_BEFORE_PRUNE=first`
writes `memory.sqlite.pre-prune.bak` alongside the database. If free space is
less than the database plus WAL and 10% headroom, or if the backup fails,
cleanup continues and a warning is logged. The adjacent
`memory.sqlite.pre-prune.done` marker records when the attempt completed and
its result. Remove the marker to allow another attempt the next time there are
eligible checkpoints.

Set `OCTOP_CHECKPOINT_BACKUP_BEFORE_PRUNE=always` (or `1`, `true`, `on`, or
`yes`) to replace the backup before each cleanup and defer checkpoint pruning
if it cannot be written. Set it to `off` (or `0`, `false`, or `no`) to
disable backup creation. Unrecognized values fall back to `first` with a warning.
`OCTOP_CHECKPOINT_BACKUP_KEEP_DAYS` defaults to 7. Set it to 0 to disable
automatic expiration. Expiration leaves the marker in place.

## First-boot wizard

The first request to a fresh install lands on the setup page. Greenfield
SQLite installs **defer** opening the control-plane DB until the database
step; password verification works without a pool. The modern flow uses
`/api/setup/*`:

1. `POST /api/setup/begin` (or `POST /api/setup/verify-password` when
   `require_setup_password=true`) — issues a short-lived wizard token.
2. `POST /api/setup/test-database` / `POST /api/setup/database` — choose
   SQLite or PostgreSQL, probe, persist `config.json`, bind pool + migrate.
3. `POST /api/setup/initial-admin` — creates the seed admin (requires DB).
4. `POST /api/setup/test-provider` — pings an optional provider draft.
5. `POST /api/setup/finish` — bootstraps default `main` agent and unlocks
   the rest of the API.

`GET /api/setup/status` returns `setup_required`, wizard password fields,
plus `database_bound` / `database_driver`. `setup_lockdown` middleware
blocks non-setup routes until the wizard completes.

With `OCTOP_REQUIRE_SETUP_PASSWORD=false` there is no CLI password; the
dashboard learns this from `wizard_password_required` and skips both that
step and the password fields of the admin step. `POST /api/setup/initial-admin`
then accepts a body without `password` and mints an unguessable one, so the
row keeps a real hash while the JWT returned by the same call is the actual
credential. The desktop shell pins that variable for the sidecar it owns, and
neither `~/.octop/env` nor `PUT /api/envs` can override it while it runs.

Because nobody knows that password, the shell also holds a device credential
(encrypted per-install secret at `<OCTOP_HOME>/desktop-device.json`) and
exchanges it for a fresh JWT at `POST /api/auth/device/token` when the session
expires, so `OCTOP_ACCESS_TOKEN_TTL` stays at its default `86400` instead of
being stretched. See `desktop/README.md` → *Accounts (no sign-in wall)*.

For unattended installs, use `octop init --yes` with
`OCTOP_ADMIN_USERNAME` / `OCTOP_ADMIN_PASSWORD` (and
`OCTOP_REQUIRE_SETUP_PASSWORD=false` if the env-var path is used). This
runs the same migrations + admin creation without the HTTP wizard.

## Secrets

The JWT secret is generated on first start and stored in
`~/.octop/secrets/jwt_secret`. Rotate it with:

```bash
octop admin rotate-jwt-secret
```

Rotation invalidates every outstanding access token immediately. The
old secret is overwritten in place — no zero-downtime rotation today.

Per-agent provider credentials (e.g. API keys) live in the SQLite
`providers` table and are surfaced through
`infra/connectors/credential_crypto.py` for connector OAuth flows.

### Tencent Cloud logins

When several Octop processes share PostgreSQL, provide the **same Fernet key**
to every server and `octop cloud import-tccli` process. Set
`OCTOP_CLOUD_KEY_FILE` to the absolute path of a private, read-only file outside
`OCTOP_HOME`. The [Helm chart](../deploy/helm/octop/README.md#tencent-cloud-logins)
mounts this file when `secrets.cloud` names an existing Secret. Keep a separate
backup of the key. A missing or malformed configured file blocks Cloud access.

To retain existing logins, use the original `OCTOP_HOME/secrets/cloud.key` from
the instance that saved them. For a new installation, generate a key once on a
trusted host in a protected directory using the Octop Python environment.

```sh
(umask 077 && python -c 'from cryptography.fernet import Fernet; open("cloud.key", "xb").write(Fernet.generate_key())')
```

Update all replicas together before accepting new authorizations. Old logins
sealed with a different or lost key need reauthorization. During import, an
unreadable database row wins over a conflicting local login. Octop keeps the
local ciphertext under `secrets/cloud/tencent-<id>.enc.<uuid>.bak` outside
the automatic import path so it cannot restore a login after logout.

If the variable is unset, a single PostgreSQL instance continues to use its
local `cloud.key`. SQLite always keeps its own key and encrypted local files.

## Retired segmented history archive

Octop ignores the former `history_v2_enabled` and `OCTOP_HISTORY_V2_ENABLED` settings.
At startup, Octop migrates existing archive messages and supported trajectory events into the
control-plane database before starting agents. Successful migrations retain the original
`history_v2.sqlite` and `history_v2.required` with a `.migrated-<timestamp>` suffix.
If a message or checkpoint anchor cannot be read, startup reports the affected thread and
leaves the source archive in place so the data can be recovered and migration retried.
Stop the old server before upgrading an installation with a v2 archive. Keep checkpoint
retention disabled if the old server must run with the new Harness before migration.
Restore a system backup containing a v2 archive with the offline backup CLI, then start Octop.
