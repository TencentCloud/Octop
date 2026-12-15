# dashboard/AGENTS.md

UI conventions for the React dashboard. Root rules (layering, i18n, timezone, run commands) live in [`../AGENTS.md`](../AGENTS.md).

Verify UI work with `npx tsc -b`, `npm run lint` and `npm test` from this folder, then `make build-frontend` from the repo root. ESLint is not in CI or `make all` yet, so run it yourself.

## Source layout

| Path                          | Owns                                             | Keep elsewhere                              |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------- |
| `src/api/`                    | Typed fetch wrappers (`request.ts`, `modules/*`) | UI components, page state                   |
| `src/pages/`                  | Route-level screens and page-local hooks         | Reusable widgets (they go in `components/`) |
| `src/components/`             | Shared UI building blocks                        | Network calls (go through `src/api/`)       |
| `src/hooks/`                  | Reusable React hooks                             | Page-specific one-off logic                 |
| `src/context/`                | App-wide React context (agent, auth, …)          | API calls outside `src/api/`                |
| `src/layouts/`, `src/routes/` | Shell, sidebar, route table                      | Business logic                              |
| `src/locales/`                | i18n strings                                     | —                                           |
| `src/utils/`                  | Pure frontend helpers                            | API or server knowledge                     |

The dashboard reaches Octop only through `/api` HTTP; it knows nothing about the Python module layout.

## Catalog cards (`OctopCard`)

Resource and catalog cards (Experts, Skills, Channels, ACP, Plugins, Storage, Users/Roles, Skill Packages, Subagents, …) follow the Experts `agentCard2` look, built from `src/components/OctopCard/`:

1. **Header**: a 44×44 icon on the left; on the right, the title (plus an optional status pill) above a copyable ID. With no ID, use a single title row centred against the icon (`OctopCardHeader centered`).
2. **Status**: runtime / enabled / installed / configured pills sit beside the name, the same footprint as Experts「运行中」.
3. **Enable switch**: in `OctopCardHeaderActions` at the header's top right, as on Experts, Channels and ACP.
4. **Footer actions**: the left side holds secondary chips and hints. Destructive or multi-action controls (delete, uninstall, start chat, install/update, …) go in `OctopCardFooterRight`, which stays right-aligned through `margin-left: auto` even when the left slot is empty.
5. **Single soft CTA**: when the footer's only prompt is a soft one like「点击配置 / 点击连接 / 点击编辑」(the whole card is clickable), render it as `OctopCardHint` on the left, matching Admin Storage「点击配置此后端」, and use a slightly longer phrase so the footer looks full.
6. **Dense body**: cards with extra mid-body rows (Users / Bridge / Groups) use `OctopCardDesc compact` and tight section gaps (about 4–6px, margins `8px 20px 12px`).
7. **Width and grid**: `minmax(320px, 1fr)` grids, card `min-width: 320px` (collapses on mobile), header padding `19px 20px 0`, description `16px 20px 0` with a 2-line clamp, footer 48px tall with the secondary background and a top border.
8. **Icons**: container 44px, portrait 42px, glyph 22px.
9. **Reuse**: build from the `OctopCard*` primitives (`OctopCardId`, `OctopCardState`, `OctopCardGrid`, …). Page-local styles may mirror the same tokens when a full migration is impractical.

## Page tabs

Page-level tabs (Experts「我的专家 / 我的团队 / 发现专家」, Connectors, Tools, Memory, Admin Users, Settings, Skill Packages, …) are text-only `TabLabel` / `TabBar` items. `TabBar` relies on Ant Design Tabs' own nav line, so a page shows exactly one bottom border under the tabs. Panel headers and empty-state CTAs may use icons.

## Timestamps

Format every user-visible timestamp in the server timezone: `useServerTimezone()` plus `formatServerDateTime` / `formatServerIsoDateTime` / `formatMessageTime(..., timeZone)` from `src/utils/formatMessageTime.ts`. A bare `toLocaleString()` / `toLocaleDateString()` / `toLocaleTimeString()` uses the browser's timezone and is wrong for timestamps; `Number#toLocaleString()` for digit grouping is fine.
