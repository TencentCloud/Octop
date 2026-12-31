# Dashboard UI Layout & Conventions

Layout and visual conventions for `packages/dashboard/` and `packages/ui/`. For React Hooks, `useRef` / `useEffectEvent` / `useCommittedRef`, static `@octop/ui` feedback APIs, and `@tanstack/react-query` rules, see [frontend-react-guidelines.md](../frontend-react-guidelines.md).

## `packages/dashboard/src/` Layout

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

## Dashboard Catalog Cards (`OctopCard`)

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

## Dashboard Page Tabs

Page-level tabs (Experts「我的专家 / 我的团队 / 发现专家」, Connectors, Tools, Memory, Admin Users, Settings, Skill Packages, …) are **text-only** — do not put Lucide / brand icons in `TabLabel` / `TabBar` items. `TabBar` must not add a second bottom border on top of the `@octop/ui` `Tabs` nav line (that double line is a bug). Panel headers / empty-state CTAs may still use icons.
