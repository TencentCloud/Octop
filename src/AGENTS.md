# Backend Rules (`src/octop/`)

Scoped rules for Python backend code. Supplements root [AGENTS.md](../AGENTS.md).

## Key Invariants

- **DI & ownership:** Routers receive `server: OctopServer = Depends(get_server)` and access repos via `server.services` (`SharedServices`). Validate agent ownership with `_assert_agent_owner(row, user)` (or admin bypass). Never import `infra/db/repos/*` directly in routers.
- **Workspace I/O:** All agent workspace content goes through `HarnessAgent.workspace` (`BackendWorkspace`). Never touch `agent.backend` or `~/.octop/agents/<id>/` directly for workspace content.
- **Database:** SQLite and PostgreSQL share one schema via numbered `00N_*.sql` + `00N_*.pg.sql` pairs; fold unreleased changes into the current `00N` on `develop`. Resource tables use integer PK `id` and public string UNIQUE `{entity}_id` for FKs.
- **Async:** No blocking I/O in `async` functions — use `run_in_executor`.
- **i18n & timezone:** Server-facing copy lives in `src/octop/i18n/{en,zh}.json` (no gettext, no hard-coded English in `infra/`). Update both backend `errors` and dashboard `apiErrors` when changing `ErrorCode`. Scheduling/datetime defaults use `OctopConfig.default_timezone`.
- **OpenAPI (`/api/docs`):** Keep `tags` from `api/openapi_meta.py`, short `summary`, typed `response_model` / Pydantic bodies, and `Field(..., description=...)` for non-obvious fields.
- **Leases & cluster safety:** Channel runtime, cron runs, and connector credential rotation share `infra/db/lease.py` (90s timeout, 30s renew). Do not add a second lock scheme.
- **Do not edit `src/octop/dashboard/`:** Generated SPA build artifact; edit `packages/dashboard/` or `packages/ui/` and run `make build-frontend`.

## Deep-Dive References

- Layer matrix, `infra/` subpackages, `launch.py`, `api/`, `cli/` transports, legacy imports: [backend-architecture.md](../docs/dev/backend-architecture.md)
- DI, workspace I/O, DB migrations, slash commands, connectors, leases, HITL, cluster safety, metrics, OpenAPI: [database-and-runtime.md](../docs/dev/database-and-runtime.md)
- i18n bundles, locale resolution, API error parity, server timezone: [i18n-and-timezone.md](../docs/dev/i18n-and-timezone.md)

## Where to Look

| Question | Location |
|----------|----------|
| Auth / JWT | `api/deps.py`, `api/middleware/jwt_auth.py`, `api/routers/auth.py` |
| LDAP login | `infra/auth/ldap/`, `api/routers/auth_ldap.py`, `docs/ldap.md` |
| Setup wizard / TLS | `infra/setup/`, `api/routers/setup.py`, `infra/setup/tls/`, `api/routers/tls.py` |
| `octop run` boot sequence | `launch.py`, `cli/run_cmd.py` |
| Message processing | `infra/gateway/process/processor.py` → harness agent |
| Agent start/stop | `infra/agents/manager.py` |
| Cron jobs | `infra/cron/{manager,job,delivery,live_run}.py` |
| HITL approval on IM | `infra/gateway/hitl/{store,coordinator,approval_prompt}.py`, `infra/db/repos/hitl_pending.py`, `infra/agents/security/hitl_session.py` |
| Multi-instance leases | `infra/db/lease.py`, `gateway.py`, `cron/manager.py` |
| DB tables / migrations | `infra/db/migrations/`, `infra/db/repos/`, `infra/db/services.py` |
| Threads | `infra/gateway/threads.py`, `infra/db/repos/threads.py` |
| Workspace backend resolver | `infra/backend/resolver.py`, `infra/backend/adapter.py` |
| Connectors & OAuth | `infra/connectors/catalog.json`, `infra/connectors/`, `api/routers/connectors.py`, `docs/connectors.md` |
| Tailscale plugin | `infra/tailscale/`, `api/routers/tailscale.py`, `docs/tailscale-plugin.md` |
| Env vars | `config.py` |
| OpenAPI tags & docs | `api/openapi_meta.py`, `docs/api.md` |
