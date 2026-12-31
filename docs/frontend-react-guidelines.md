# Frontend React / Hooks / State Guidelines

This document defines Octop's conventions for React components, hooks, refs, effects, and server state under `packages/dashboard/` and `packages/ui/`, aligned with ZCode's frontend rules and `packages/.oxlintrc.json`.

## 1. No Untyped Mega-Bag Splits

- `packages/.oxlintrc.json` enforces `max-lines: 800` (skipping blank lines and comments).
- Do **not** split a large hook or component by bundling dozens of local variables into `outer: Record<string, any>` or forwarding 50+ `setState` setters through a bag object.
- Split by cohesive domain boundaries: typed hook inputs/outputs, shared sibling `types.ts` files, pure helper modules, or scoped Zustand stores (`useStore(selector)` / `store.getState()`).

## 2. Single State Owner & Derived Values

- Derive values during render (`const full = ...`, `useMemo` only when expensive or identity-sensitive). Never mirror props/state into `useState` via `useEffect`.
- Reset dialog/drawer/entity local state by conditional mounting (`{open ? <Inner /> : null}`), `key={entityId}` (for example, `MessageListInner` keyed by `sessionKey`), or inside `onOpenChange` / action handlers — not with a `useEffect` that clears 5–10 states.
- For editable inputs that display a derived value while unfocused (e.g. browser URL bar, PDF page box), use the draft-override pattern:
  ```tsx
  const [draft, setDraft] = useState<string | null>(null);
  const displayed = draft ?? derivedValue;
  ```
  Reset `draft` to `null` on blur/submit instead of maintaining an `isEditingRef` + sync `useEffect`.

## 3. Put Interaction & Transition Logic in Event Sources

- Side effects triggered by user actions (submit, click, drag, open/close) run in the event handler, not by setting a boolean flag and reacting in `useEffect`.
- Cross-module or stream transitions (e.g. `streamEnd`) subscribe to the owning event emitter/store (`chatStore.onStreamEvent`) rather than comparing `prevXxxRef` against the latest render.
- Do not add `setTimeout` delays to mask state ordering or race conditions.

## 4. `useRef`, `useEffectEvent`, and `useCommittedRef`

- Reserve `useRef` for:
  - DOM / component imperative handles (`HTMLDivElement`, `VirtuosoHandle`, etc.)
  - Transient high-frequency values that must not trigger re-renders (scroll accumulators, drag coordinates, cooldown timestamps, timer/rAF IDs, abort controllers)
- Choose among the **5 ref-optimization patterns** instead of writing `fooRef.current = foo` during render or in a single-purpose `useEffect`:
  1. **External store data → delete the ref and read `store.getState()`**: When data originates from Zustand (`useAgentStore()`, `useCurrentUserStore()`, etc.), subscribe for rendering and call `store.getState()` inside stable callbacks and async handlers.
  2. **Effect-only mirrors → React 19 `useEffectEvent`**: Inside `useEffect` / `useLayoutEffect` (WebSockets, DOM listeners, timers, observers), wrap latest callbacks or non-reactive reads with `useEffectEvent`. Never put a `useEffectEvent` return value in a dependency array, call it during render, or pass it down as a prop.
  3. **Non-effect read-only mirrors → `useCommittedRef(value)`** (exported from `@octop/ui`): Commits `ref.current = value` inside `useLayoutEffect`, staying safe under concurrent rendering.
     - *Pitfall*: Child `useLayoutEffect` hooks execute **before** parent `useLayoutEffect` hooks. If a child calls a parent callback synchronously during layout, pass the value as a prop or read it from an external store instead.
     - *Lint rule*: Because `react/exhaustive-deps` only recognizes bare `useRef(...)` as stable, include the returned ref object in hook dependency arrays where it is read (its identity never changes). If Oxlint tracks a nested read like `fooRef.current.prop`, keep a native `useRef` + `useLayoutEffect` sync directly so callbacks stay stable.
     - For refs that are *also* imperatively mutated inside event handlers (e.g. optimistic drag widths or same-tick queue writes), keep a mutable `useRef` and sync it in `useLayoutEffect` rather than `useCommittedRef`.
     - For render-time one-way latches (e.g. lazy mount flags, initial snapshot values), prefer `useState` over mutating a ref during render.
  4. **Circular / forward-declared callback refs → straighten the DAG or extract a pure TS controller**: Do not create `fooRef` placeholders to break TDZ/hook ordering cycles. Lift shared logic into a pure controller factory (`createXxxController`) or move the listener to the consumer side after both hooks have returned.
  5. **Render-phase generation counters → committed `AbortController` or immutable object identity**: Never increment `generationRef.current += 1` during render. Track staleness with a `useLayoutEffect` / `useEffect` `AbortController` (`signal.aborted`) or committed binding/object identity.
- Do **not** use third-party `useLatest` (`react/exhaustive-deps` does not recognize it as stable).

## 5. Server State Belongs in `@tanstack/react-query`

- Server-fetched HTTP resources use `@tanstack/react-query` (`useQuery` / `useMutation`) with the shared `queryClient` (`packages/dashboard/src/query/queryClient.ts`) and typed key factories (`packages/dashboard/src/query/queryKeys.ts`).
- Do **not** write new `useEffect` + `let cancelled = false` + `window.addEventListener("focus", ...)` loaders for HTTP GET requests.
- Use `queryClient.invalidateQueries(...)` after mutations (or when bridging legacy DOM custom events). Call `queryClient.clear()` on logout / user switch.
- Default `queryClient` options use `retry: false` and `refetchOnWindowFocus: false` to avoid surprise network storms; opt in per query with `refetchOnWindowFocus: true` or `refetchInterval`.
- Keep WebSockets, EventSource/SSE streams, xterm terminals, Three.js/Canvas/PDF renderers, and DOM observers as explicit `useEffect` subscriptions (not `useQuery`).

## 6. Static `@octop/ui` Feedback APIs

- `@octop/ui` exports module-level `message`, `Modal`, and `notification` singletons (`<App>` renders `<ModalProvider>` + `<ToastViewport />`).
- Import them statically: `import { message, Modal, notification } from "@octop/ui"` (or `@/utils/message` / `@/utils/confirmModal`).
- Do **not** call `App.useApp()`, and do not thread `message` / `modal` / `notification` through hook parameter bags or dependency arrays.

## 7. Hooks Lint Discipline

- `packages/.oxlintrc.json` enforces `react/rules-of-hooks`, `react/exhaustive-deps`, and `react-refs/no-render-write` (custom plugin at `packages/dashboard/oxlint/react-refs.js`) as `error`.
- Do not blindly run `lint:fix` on hook dependencies or stuff entire unstable objects into dependency arrays just to silence a warning.
- Follow the review loop: *identify values read by the closure → verify deps cover reactive inputs → verify identity & invalidation semantics → verify runtime update scope*.
- Only add `// eslint-disable-next-line react-hooks/exhaustive-deps -- <reason>` for genuinely intentional external invalidation signals (for example, a module registry version counter), and always include the reason comment.
