# Frontend Rules (`packages/`)

Scoped rules for `packages/dashboard/` and `packages/ui/`. Supplements root [AGENTS.md](../AGENTS.md).

## Key Invariants

- **HTTP-only boundary:** Frontend talks to Octop only via `/api` (`packages/dashboard/src/api/request.ts`). Never import or assume Python module layout.
- **Shared UI boundary:** `packages/ui/` (`@octop/ui`) holds reusable primitives only — no app business logic or API calls.
- **Build artifact:** Never edit `src/octop/dashboard/` directly. Edit `packages/dashboard/` or `packages/ui/`, then run `make build-frontend`.
- **React / Hooks / State:** Follow [frontend-react-guidelines.md](../docs/frontend-react-guidelines.md):
  - `packages/.oxlintrc.json` enforces `max-lines: 800`, `react/rules-of-hooks: error`, `react/exhaustive-deps: error`, and `react-refs/no-render-write: error`.
  - No `outer: Record<string, any>` mega-bags, no `App.useApp()` (use static `message` / `Modal` / `notification` from `@octop/ui`), and no render-phase `ref.current` writes.
  - Use `@tanstack/react-query` (`packages/dashboard/src/query/`) for server-fetched HTTP resources.
  - Prefer Zustand stores for shared client/UI state (`create` or `zustand/vanilla` `createStore`). Subscribe in React with `useStore(selector)`; read from callbacks and non-React code with `store.getState()`.
- **Timezone:** Never use bare `toLocaleString()` / `toLocaleDateString()` / `toLocaleTimeString()` for user-facing timestamps. Use `useServerTimezone()` + helpers in `packages/dashboard/src/utils/formatMessageTime.ts`.
- **i18n parity:** Dashboard chrome lives in `packages/dashboard/src/locales/{en,zh}.json`. Keep `apiErrors.*` synced with backend `src/octop/i18n/*.json` `errors.*`, and run `uv run pytest tests/unit/i18n -q` after changes.
- **Catalog cards & tabs:** Follow `OctopCard` conventions and text-only `TabBar` rules in [dashboard-ui.md](../docs/dev/dashboard-ui.md).

## Frontend Commands

```bash
make dev-frontend                 # Vite dev server
make format-frontend              # oxfmt write (dashboard + ui)
make lint-frontend                # oxlint + oxfmt check
pnpm run typecheck                # tsc --noEmit / tsc -b
pnpm --filter @octop/ui test      # UI unit tests
pnpm --filter octop-dashboard test # dashboard unit tests
make build-frontend               # packages/dashboard/ → src/octop/dashboard/
```

## Deep-Dive References

- `packages/dashboard/src/` layout, `OctopCard` rules, page tabs: [dashboard-ui.md](../docs/dev/dashboard-ui.md)
- Hooks, `useRef` / `useEffectEvent` / `useCommittedRef`, React Query, static feedback APIs: [frontend-react-guidelines.md](../docs/frontend-react-guidelines.md)
- Backend/frontend i18n split and server timezone: [i18n-and-timezone.md](../docs/dev/i18n-and-timezone.md)
