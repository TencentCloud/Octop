# AGENTS.md

**Octop** is a self-hosted, multi-user, multi-agent AI assistant platform packaged as one Python wheel: FastAPI backend + React 19 dashboard + Click CLI. Python 3.12+, SQLite (WAL) or PostgreSQL, managed with `uv` and `pnpm`; no external queue or required services beyond an LLM provider.

## Runtime Libraries (Ownership)

Put changes in the repository that owns the behavior. This repo wires users, the control-plane DB, HTTP, CLI, dashboard, and cron — do not copy library behavior into `src/octop/`. Follow the owning library's `AGENTS.md`, and bump its pin in `pyproject.toml` on release.

| Change | Repository |
|--------|------------|
| Agent loop, tools, skills, backends, middleware; turn wiring for memory and `browser_use` | [octop-harness](https://github.com/TencentCloud/octop-harness) |
| IM platform protocol, media upload, group activation | [octop-gateway](https://github.com/TencentCloud/octop-gateway) |
| Memory capture, recall, ranking, schema, storage | [octop-memory](https://github.com/TencentCloud/octop-memory) |
| Chrome CDP, profiles, DOM, `browser_tool` | [octop-browser](https://github.com/TencentCloud/octop-browser) |
| Users, auth, threads, cron, experts, dashboard | this repo |

## Hard Boundaries & Non-Negotiables

Dependencies flow **inward**:

```
packages/dashboard/ ──HTTP──► api/ ──► infra/ ──► infra/utils/, octop.config
cli/ ──► launch.py ──► api/ + infra/
cli/ ──register──► code/ ──► infra/ + octop.config + octop.i18n
```

- `infra/` never imports `api/`, `cli/`, or `launch.py`; `api/` never imports `cli/` or `launch.py`; `cli/` never imports `api/`.
- `infra/db/repos/` and `infra/utils/` stay leaf-only; routers stay thin and never import `infra/db/repos/*` directly (go through `server.services` / managers).
- Never import legacy top-level modules (`octop.{agents,channels,db,users,utils,errors,server,shared}`) — use `octop.infra.*`.
- Never edit `src/octop/dashboard/` directly (build artifact; edit `packages/dashboard/` or `packages/ui/`, then run `make build-frontend`).
- Always use `uv run pytest`, never bare `pytest`. No blocking I/O in `async` functions (`run_in_executor`).
- CI runs on **Linux and Windows** — follow cross-platform test rules when writing or editing tests.

## Commands & Verification

| Purpose | Command |
|---------|---------|
| Enable pre-commit hook (once per clone) | `make install-hooks` |
| Full ship bar | `make all` (`format-all` + `lint` + `lint-frontend` + `typecheck` + `test`) |
| Format (backend + frontend) | `make format-all` |
| Backend lint / typecheck | `make lint` / `make typecheck` (`mypy --strict src/octop`) |
| Frontend lint / typecheck | `make lint-frontend` / `pnpm run typecheck` |
| Backend tests | `uv run pytest tests/unit -x -q` / `uv run pytest -m "not live"` |
| Frontend build | `make build-frontend` (`packages/dashboard/` → `src/octop/dashboard/`) |

Run **`make install-hooks`** once per clone so `.githooks` runs `make precommit` and `pnpm --filter octop-dashboard build` on commit. Do **not** use `--no-verify` or `SKIP_PRECOMMIT=1` to land red tests.

## Progressive Context (Read Before Editing)

Load only the guide matching the area you are touching:

| Area / Task | Read first |
|-------------|------------|
| Backend code (`src/octop/`) | [src/AGENTS.md](src/AGENTS.md) |
| Frontend code (`packages/dashboard/`, `packages/ui/`) | [packages/AGENTS.md](packages/AGENTS.md) |
| Python tests (`tests/`) | [tests/AGENTS.md](tests/AGENTS.md) |
| Layer matrix, `infra/` / `api/` / `cli/` layout, CLI transports | [docs/dev/backend-architecture.md](docs/dev/backend-architecture.md) |
| DI, workspace I/O, DB migrations, leases, HITL, connectors, OpenAPI | [docs/dev/database-and-runtime.md](docs/dev/database-and-runtime.md) |
| Backend/frontend i18n, locale resolution, server timezone | [docs/dev/i18n-and-timezone.md](docs/dev/i18n-and-timezone.md) |
| Dashboard layout, `OctopCard` rules, page tabs | [docs/dev/dashboard-ui.md](docs/dev/dashboard-ui.md) |
| React Hooks, `useRef` / `useEffectEvent` / `useCommittedRef`, React Query | [docs/frontend-react-guidelines.md](docs/frontend-react-guidelines.md) |
| Linux + Windows CI test rules | [docs/dev/cross-platform-tests.md](docs/dev/cross-platform-tests.md) |
| Branching, PR base, tagging, release sync | [docs/dev/branching-and-release.md](docs/dev/branching-and-release.md) |
| Feature docs (architecture, API, storage, connectors, LDAP, Tailscale) | [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md), [docs/agent-backend-file-io.md](docs/agent-backend-file-io.md), [docs/connectors.md](docs/connectors.md), [docs/ldap.md](docs/ldap.md), [docs/tailscale-plugin.md](docs/tailscale-plugin.md) |

## Workflow & Communication

- **Think before writing:** State assumptions, name the owning repository before editing, and ask when unsure or when multiple interpretations exist. Push back or suggest simpler options when warranted.
- **Minimal, surgical changes:** Touch only lines needed for the task; no unrequested abstractions, cleanups, or opportunistic refactors. Remove orphan imports/symbols you introduced.
- **Verifiable outcomes:** Default ship bar is `make all` green (plus `pnpm run typecheck` for UI, `/api/docs` spot-check for API routes, `uv run pytest tests/unit/i18n -q` for i18n JSON). For multi-step work, sketch `step → verify: …`.
- **Git:** Feature PRs target `develop` — never push/merge `develop` directly into `main` (see [branching-and-release.md](docs/dev/branching-and-release.md) and [CONTRIBUTING.md](CONTRIBUTING.md)). Do not commit or push unless asked.
- **Communication:** Default to **Chinese**; lead with the conclusion and cite code as `` `path:line` ``. Write complete sentences, include verification commands and results before saying "done", and mention out-of-scope issues briefly without expanding scope.
