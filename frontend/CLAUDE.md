# frontend/

React + TypeScript + Vite. Dev server on `:3000` (HMR); prod served via Caddy at `:8080`. Tests: **Vitest, not Jest.**

## Layout

| Dir | Purpose |
|-----|---------|
| `src/components/` | Reusable React components |
| `src/components/graph/` | Social network graph modules (styles, interactions, layout, UI) |
| `src/pages/` | Route-level components |
| `src/hooks/` | Custom React hooks (data fetching, state) |
| `src/services/` | API clients, business logic |
| `src/types/` | TypeScript type definitions |
| `src/lib/` | Third-party integrations |
| `src/contexts/` | React context providers |
| `src/tours/definitions/` | Onboarding tour scripts |
| `src/utils/queryKeys.ts` | Centralized React Query keys — use these, don't inline strings |

## Component patterns

- **Modular extraction** — large components (e.g. `SocialNetworkGraph.tsx`) decompose into utility modules
- **Custom hooks** — extract data fetching once a query has **2+ consumers** (`useBunkNames`, `useSessionHierarchy`, `useLodgingAreas`, `useLodgingUnits`). A query with a single consumer is fine inline — don't extract pre-emptively.
- **Barrel exports** — directories use `index.ts` for clean imports
- **Visual effects** — read `docs/reference/ui-uplift.md` first: its ground rules (no new dependency, nothing idles, pointer work bounded to a frame) and the house effects to reuse, starting with the glow card (`.glow-card` + `kit/useGlowGroup.ts`)

## Design language

- **One design language for the whole app.** `docs/reference/design-language.md` maps each rule to the kit export in `src/kit/` that implements it (`src/kit/CLAUDE.md`). Every module builds from the kit: same parts and same look (owner, 2026-12-10).
- **A module that needs something different gets a named variant in `src/kit/`**, never a module kit and never a near-copy on a page.
- **The kit ratchet** (`src/kit/kitRatchet.guard.test.ts`) holds every file to its count of raw selects, Listboxes, tables, CSV downloads and light palette colours with no `dark:` partner; a cleanup lowers `kit-ratchet-baseline.json` in the same PR.
- **No common folders in any module** (owner 2026-12-17). A look goes into `src/kit/`, with module values as props or a small map in the module; logic stays in its module, in a folder named for what it is. `kit/kitBoundary.guard.test.ts` fails on any file under a folder named `common`.
- **Weekend / Family Camp model summer's behaviour** — data, caching, RBAC, URLs (root `CLAUDE.md` §4); the look comes from the kit.

## Accessibility — deliberately minimal

**Read this before adding any ARIA attribute, `sr-only` text, or keyboard handler. This project has opted out of accessibility work, on purpose.**

The user base is **about ten staff** (a few per area), on laptops and desktop monitors, with a mouse and keyboard. There are no assistive-technology users and none planned. Mobile is rare and read-only — pulling up a camper detail or roster page. There is no legal requirement here. A default WCAG posture costs real work and buys this codebase nothing, which is how five days once went to an a11y sweep nobody asked for.

**DO add `aria-label` / `role` when it is the only handle a test can query a control by.** This is a *test-infrastructure* decision, not an accessibility one, and it is why the four `jsx-a11y` rules in `eslint.config.js` are still on: the suite addresses the UI through the accessibility tree (~5,800 `*ByRole` and ~960 `*ByLabelText` calls across ~315 test files), so a malformed role breaks the query layer far from the edit. An icon-only button needs a name — give it one.

**DO NOT add:**

- `sr-only` text — no one here reads it
- `aria-live` regions or `role="status"` announcements
- `aria-hidden` on lucide icons — lucide already emits it when you pass no a11y prop
- `role=` that merely restates the tag (`role="list"` on a `<ul>`, `role="img"` on an `<svg>`)
- keyboard handlers on non-controls, or roving-tabindex / arrow-key navigation. Exception: Camperships' `/` jump box, ↑/↓ row highlight and `[`/`]` (D13, D31), and the session lineage book's ←/→ page turn (approved with its design), are product features, not accessibility work, so add no other page keys on their strength.

**DO prefer** converting `<div role="button" tabIndex={0} onKeyDown={…}>` into a plain `<button>`. That deletes three things and is the shape we want. Never go the other way.

### Traps, so a future sweep doesn't re-derive them

- **`sr-only` on an `<input>` or `<legend>` is a visually-hidden native control, not AT scaffolding.** The friend-group colour swatches are real radios hidden behind styled spans — delete the class and a raw grey radio button appears next to every swatch. Exclude these by hand; a classname sweep will eat them.
- **`aria-hidden` and `sr-only` both feed testing-library's accessible-name computation.** Removing either can change what `getByRole(…, { name })` matches in a file you did not touch. Change in batches, run the suite between them.
- **`kit/modalStack.ts` is overlay-ordering correctness, not accessibility**, despite the neighbourhood. `isTopOverlay()` is what stops one Escape closing two stacked overlays; `acquireBackgroundInert()` sets `inert`, which blocks **mouse clicks** through an open dialog. Escape-to-close and focus *restore* serve everyone. Do not remove any of it.
- **`kit/SortableColumnHeader.tsx`'s `aria-hidden` on the sort arrow is load-bearing.** The arrow is an svg without a name today; the attribute keeps a title or text put in it later out of the accessible name of every sortable column in the app.
- **`components/weekend/AccessibilityFlagList.tsx` has nothing to do with screen readers.** It renders families' *housing* needs — wheelchair access, CPAP power, bathroom proximity — on the weekend board. It matches every grep for "accessib".

## Error handling — non-negotiable

- **Page-level `<ErrorBoundary>`** — every lazy-loaded route in `App.tsx` is wrapped with `<ErrorBoundary>` around `<Suspense>`. Isolates crashes to the affected page. New routes MUST follow this pattern.
- **`<QueryGuard>`** (`kit/QueryGuard.tsx`) — render-prop component for loading/error/empty/success states on React Query data. Use it in new data-fetching pages. Existing pages use inline patterns — don't refactor unless already touching them. Pass the read's own `error` and an `onRetry`: with `data` in hand a failed refresh keeps the page, under one line (`FailedLine`, which an inline page draws itself). A page that compares two years takes its `error`, `failedWords` and `onRetry` from `utils/failedReads.ts`.
- **All 4 states must be handled** — loading, error, empty, success. Never render a data-dependent component without checking query state first.
- **One retry rule, `utils/queryRetry.ts`** — a failed read shows its error right away, with one quiet second try only when the connection drops or the server is briefly away (502, 503, 504). Never set `retry` on a read. One read goes on asking, by a poll: the season (`useSyncStatusAPI`), because every page waits for it behind `components/SeasonGate.tsx`. On a failed response throw `new ApiError(message, response.status)` (`services/apiError.ts`), never a plain `Error`: without the status the read loses that second try.

## Auth — easy to get wrong

- **`useAuth().isLoading` first.** Always check `isLoading` before making authenticated API calls.
- **PB JWT lives in `localStorage`, not cookies.** Calling `fetch` with `credentials: 'include'` silently 401s on protected endpoints. Obtain `fetchWithAuth` from the `useApiWithAuth()` hook (`hooks/useApiWithAuth.ts`) and pass it into service functions — services take it as a parameter, they don't export it.
- **Bypass-auth mode** grants admin via `usePermissions().isAdmin`, NOT `useAuth().user.is_admin`.
- **Gate on `usePermissions()`'s `isAdmin` / `hasPermission`, never on `realIsAdmin` / `viewAs`.** Those two exist only for the View-as switcher (`components/ViewAsSwitcher.tsx`); anything else reading them makes an admin's persona preview lie.

## React Query keys

Use the centralized keys from `src/utils/queryKeys.ts`. Inlining string keys causes cache collisions and silent bugs when invalidation misses the right query.

## Caching — the tiers are opt-ins, and the default is a real choice

`utils/queryClient.ts` holds the app defaults (30 min stale, 60 min gc, no refetch on focus). `syncDataOptions` and `userDataOptions` in `queryKeys.ts` are the two named tiers; **inheriting the defaults is a third, legitimate option and is what the bunking board's primary read path does** (`hooks/session/useSessionData.ts` overrides nothing). About 30 files use `userDataOptions` and are not thereby wrong — pick deliberately rather than reaching for a tier because one exists.

Two rules that are not negotiable:

- **Opting *down* to a short `staleTime` to catch external edits is the trap.** It re-pays the whole fetch on every window focus and evicts the cache minutes after you navigate away. Freshness after a write is bought with **explicit invalidation in the mutation**.
- **If you lengthen a `staleTime`, find every writer first.** The weekend roster's move to the app defaults left the lodging admin panels invalidating only their own registry keys, so a cabin confirmation stayed invisible on the roster for 30 minutes. `invalidateLodgingRegistryQueries` (`utils/queryKeys.ts`) is the fix and the pattern: one shared helper, invalidating by **prefix** where the writer cannot know the full key.

Background: `CLAUDE.md` §4 "Family Camp Models Summer".

## Derived values in page components

Anything that builds a model to read a number belongs in `useMemo`. `WeekendRosterPage` built the full board index *and* the full map model on every render — for two tab-badge counts, on every tab, whether or not the board or map was mounted. Memoize on the payload, and put `?? []` fallbacks **inside** the memo: a bare `?? []` mints a new array each render and defeats every dependency list below it.

## Tour maintenance

When modifying page layout, features, or `data-tour` attributes on a toured page, review the corresponding tour in `src/tours/definitions/`:

- [ ] `data-tour` attributes still reference correct elements
- [ ] `isReady()` still checks the right element
- [ ] Step/hint descriptions match current behavior
- [ ] Bump `version` if steps changed (triggers re-play for returning users)

## Build & test

```bash
cd frontend && npm run dev                            # dev server (HMR)
cd frontend && npm run build                          # production bundle
cd frontend && npm run lint
cd frontend && npm run type-check
cd frontend && npx vitest run                         # one-shot tests
cd frontend && npx vitest run src/path/file.test.ts   # single test
```

Pre-push runs `npm run type-check` (both `tsconfig.json` and `tsconfig.node.json`). Prettier runs at commit time; eslint and vitest run in CI only. Failing pre-push blocks push.

**Two TypeScripts.** `npm run type-check` and `npm run build` check types with native TypeScript 7 (`@typescript/native`, an alias of `typescript@7.x`). `typescript` itself stays on 6.x because typescript-eslint and openapi-ts need its JS API. Both ship a `tsc` bin, so **never run a bare `tsc` or `npx tsc`**: use the npm script or the full path in it. The alias is pinned exactly and nothing bumps it: Dependabot skips npm aliases, so raise it by hand.

**Vitest pools.** The `unit` project runs on `pool: 'vmForks'` with `vmMemoryLimit: '512MB'`: worker processes are reused across files, and each file still gets a fresh jsdom and vm context. A new test file that cannot run under vmForks (it redefines `window.location`, runs a bundler in-test, or otherwise fails only under vm) goes in the `vmIncompatible` list in `vitest.config.ts`, which feeds the `unit-forks` project, with a one-line reason. **Never use `vmThreads` or `threads`:** worker threads ignore `process.env.TZ` assignment, so the DrillDownModal date regressions would silently run in UTC and pass with the bug present (`src/test/processEnvTz.test.ts` fails if that ever happens). Under vmForks `process.env` persists across files in one worker, so any test that edits it must restore it in `afterEach` (`vi.unstubAllEnvs()` after `vi.stubEnv`).

`npm run test:coverage` and `npm run test:ui` are **local-only** — CI runs the suite sharded
(`--shard=N/2`) with no `--coverage`, so a coverage-config change is never exercised by a green
build. That is how vitest 5's stricter glob matching silently stopped honouring the `src/test/`
exclude: bare directory prefixes no longer match, and the excludes need real globs
(`src/test/**`). Under `@vitest/ui` 5 the UI is served on an authenticated URL rather than a
plain localhost one; use the link the command prints.

## Worktree-specific notes

In a fresh worktree, hit the **Vite dev port printed by `new.sh`** (the port offset is hashed from the feature name — Vite lands in 3110–3199, e.g. `localhost:3142`), not the Caddy port. Caddy serves the stale built bundle from `pocketbase/pb_public/`.

## Private config

`frontend/vite.config.local.ts` is symlinked from `~/kindred-local/`. Don't commit it. The build falls back to defaults if missing.

## Tech versions

React 19, TypeScript (native 7.x type-check, 6.x for lint tooling)/ES2024, Vite, Tailwind CSS, @tanstack/react-query, @dnd-kit, Cytoscape.js. Node 22+.
