# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Kindred

Kindred finds campers who belong together and places them in the right cabins. A constraint satisfaction solver for summer camp cabin assignments (Google OR-Tools) with a full CampMinder data integration system.

**Key data principle:** all cross-table relationships use CampMinder IDs, never PocketBase IDs. This is what keeps data intact across syncs.

---

## 1. Architecture

| Container | Port | Technology | Purpose |
|-----------|------|------------|---------|
| **kindred-caddy** | 8080 | Caddy + static frontend | Reverse proxy, routing, frontend |
| **kindred-pocketbase** | 8090 | Go + SQLite | Database, auth, CampMinder sync |
| **kindred-api** | 8000 | Python + FastAPI | Solver, social graphs, scenarios |
| **kindred-init** | — | Go + shell | One-shot admin/OIDC setup |
| **React Frontend** | 3000 | TypeScript + Vite | Dev server with HMR (development only) |

Caddy uses an **inverse routing pattern** — new FastAPI endpoints work without touching the Caddyfile. Details: `api/CLAUDE.md`.

### Codebase Map

Subdir `CLAUDE.md` files load automatically when you work in that area — they hold the conventions, gotchas, and commands for each surface. This root file covers only what spans surfaces.

| Surface | Where | Subdir context |
|---------|-------|----------------|
| Python core (sync pipeline, satisfaction policy, social graph, RBAC, geo, config) | `bunking/` | `bunking/CLAUDE.md` |
| Solver (OR-Tools CP-SAT, constraints, feasibility) | `bunking/solver/` | `bunking/solver/CLAUDE.md` |
| FastAPI HTTP layer | `api/` | `api/CLAUDE.md` |
| PocketBase (Go, SQLite, CampMinder sync, migrations) | `pocketbase/` | `pocketbase/CLAUDE.md` |
| React UI | `frontend/src/` | `frontend/CLAUDE.md` |
| Design kit (app-wide; one look for every module) | `frontend/src/kit/` | `frontend/src/kit/CLAUDE.md` |
| Tests (pytest + Vitest) | `tests/`, `frontend/src/**/*.test.ts` | `tests/CLAUDE.md` |

**Two footguns worth reading up front, because you hit them before you'd open the subdir file:**

- **Writing a PocketBase migration?** `pocketbase/CLAUDE.md` + `docs/reference/pocketbase-migrations.md` are mandatory. Both the file-numbering rule and the v0.23 field syntax fail *silently* if you guess.
- **Touching CampMinder data tables?** Every one carries a required `year` field — CampMinder reuses session IDs across years. See `pocketbase/CLAUDE.md`.

### Full Documentation

See `/docs`:
- `architecture/` — sync-layer, bunk-request-pipeline, session-types, metrics-module, analytics-counting-rules, data-model, solver-internals, request-classification, lodging-occupancy, campminder-date-fields
- `guides/` — solver-configuration, csv-preparation, dev-database-seeding, troubleshooting, docker-deployment
- `api/` — solver-api
- `reference/` — cli-commands, configuration, tables, commit-conventions, git-workflow, oauth2-setup, pocketbase-migrations, go-sync-patterns, sync-id-conventions, family-camp-field-provenance, family-camp-grain-collapse, issue-triage, lodging-registry, lodging-board-vs-summer, lodging-inventory-sheet, session-lineages, weekend-card-vocabulary, objective-sensitivity, weekend-go-live-sequence, ui-uplift, design-language, issue-triage-prompt, modernization-prompts

`docs/reference/` also holds large working documents that churn — read them for current
state, not as stable reference: `solver-roadmap.md`, `modernization-backlog.md`, and
`claude-harness-improvements.md` (harness roadmap) are checked in; `issue-triage.md` and
`solver-config-decisions.md` are gitignored and exist only in a local checkout (`.gitignore`),
so a fresh clone or a CI runner has neither.

---

## 2. Daily Workflow

```bash
./scripts/start_dev.sh                                    # Start all services
curl -X POST "http://localhost:8090/api/custom/sync/run?year=2026&service=all" -H "Authorization: $TOKEN" # Trigger sync (TOKEN: an administrator's user token, see README.md § Quick Start; year is required; N or N−1 runs every job, any other year is a historical replay)
uv run pytest tests/                                      # Python tests
cd pocketbase && go test ./...                            # Go tests
cd frontend && npx vitest run                             # Frontend tests (one-shot)
```

Full reference: `/docs/reference/cli-commands.md`. Per-surface test invocations live in each subdir `CLAUDE.md`.

### Commit Conventions

Format: `type(scope): description`. **The PR title is the commit on `main`**: squash merge uses it verbatim, so it picks the changelog group and the version bump, and the required `Validate PR title` check lints it with commitlint. Never write `!` or a `BREAKING CHANGE:` footer — there is no external consumer, `cliff.toml` strips both, and majors are cut by hand.

Scope is **required** (only `ci` may omit it) and enforced by commitlint, which rejects the title if you get it wrong. `commitlint.config.js` is the source of truth — read its `scope-enum` and `type-enum` rather than trusting a copy here, which is how this file previously drifted five scopes out of date. Which `type` to use: `docs/reference/commit-conventions.md`

Commit at logical checkpoints, not micro-commits. Never sweep others' changes into your commits — check `git status` first.

### Configuration Locations

| File | Purpose |
|------|---------|
| `.env` | Environment variables (API keys, credentials) |
| `bunking/.../core/constants.py` | AI thresholds, confidence scoring, name resolution |
| `.golangci.yml` | Go linting rules |
| `ruff.toml` / `pyproject.toml` | Python linting and tooling |
| `frontend/vite.config.ts` | Frontend build configuration |
| `pocketbase/pb_migrations/*.js` | Database schema (source of truth) |

Runtime config is **database-driven** — the PocketBase `config` table, not JSON files. AI settings are the exception: env vars (`AI_API_KEY`, `AI_MODEL`, `AI_PROVIDER`).

### Logging

Format: `2026-01-06T14:05:52Z [source] LEVEL message key=value...`. `LOG_LEVEL=INFO` (default) suppresses health checks; `DEBUG` for verbose. Language-specific setup: `bunking/CLAUDE.md` (Python), `pocketbase/CLAUDE.md` (Go).

### Git Hooks (Lefthook)

Managed via `.lefthook.yml`. Setup once after cloning: `./scripts/setup-git-hooks.sh`

| Stage | What runs | Speed |
|-------|-----------|-------|
| **pre-commit** | Formatters on staged files (prettier, ruff format, gofmt) | <1s |
| **commit-msg** | commitlint validation | Instant |
| **pre-push** | Type checks (mypy, tsc), go build, fast linters (ruff, shellcheck, pb-js-lint, markdownlint), api-types freshness, full mockable pytest | ~40s |
| **post-merge** | Worktree cleanup notifications | ~5s |

**`golangci-lint` and `eslint` are CI-only** — `.lefthook.yml` moved them out of pre-push for
speed, along with `hadolint` and `caddy-validate`. A clean pre-push therefore says nothing about
Go lint or frontend lint; those go red in CI after you push. `scripts/pre-push-verify.sh` runs
the full superset scoped to what you changed — use it before pushing Go or frontend work:

```bash
bash scripts/pre-push-verify.sh          # scoped to changed files
bash scripts/pre-push-verify.sh --all    # everything
```

**Don't repeat a check that just passed.** When `scripts/pre-push-verify.sh` has just passed on the exact
commit being pushed, push with `LEFTHOOK=0 git push`: the pre-push hook would run the same tests again. Any
later commit ends this, because the gate no longer covers it: run that change's scoped tests and push with the
hook on. Still verify the push by the remote ref, and a merge still needs CI Gate green on that head SHA. Pass
this rule into every subagent prompt that pushes.

Escape hatches and manual runs: `docs/reference/git-workflow.md`

### Error Handling

Surface-specific — `frontend/CLAUDE.md` (ErrorBoundary + QueryGuard) and `api/CLAUDE.md` (global FastAPI exception handler).

---

## 3. Domain Knowledge

Read the relevant doc before working in these areas:

- **`docs/architecture/sync-layer.md`** — before adding/modifying sync jobs
- **`docs/architecture/bunk-request-pipeline.md`** — CSV upload, `original_bunk_requests`, request processing, name resolution, AI parse/disambiguation
- **`docs/architecture/metrics-module.md`** — before adding/modifying metrics
- **`docs/architecture/analytics-counting-rules.md`** — before touching any Analytics number that counts sign-ups, enrolled campers or cancellations, or compares seasons. In short: timing pages count who **applied**, by day applied; Forecast, Today, Overview, Geographic, Retention, Trends > Overview and Velocity's Enrolled view count who was **enrolled**, by day enrolled; cancellations count by day cancelled; both sides of a comparison use the same rule, in every season
- **`docs/architecture/session-types.md`** — sessions, bunking, AG logic

**Attendee filtering:** the solver treats `status_id = 2` as active enrolled. Easy to miss and silently wrong if you filter differently.

**Dates and times are US West Coast (America/Los_Angeles), app-wide:** everything staff see, and every "which day did this happen" behind a number or list. Use Python `bunking/camp_time.py` (`pacific_day`, `pacific_today`), frontend `kit/dates.ts` (`campToday`, `campDay`, `formatCampDateTime`), Go `campLocation()` in `pocketbase/sync`. Never shift a plain day (`effective_date`, birthdates); the Analytics camp day (rolls at 9am, `api/services/camp_calendar.py`) is a separate thing.

### Tooling

- **Versions** — Python 3.14+, Go 1.27 (`pocketbase/go.mod` picks the minor; every build uses its latest patch — `scripts/ci/check-go-version-alignment.sh`), Node 22+, TypeScript 7 (native) for type-checking with 6.x kept for lint tooling (`frontend/CLAUDE.md` § "Two TypeScripts")
- **Use uv** — `uv sync` to install, `uv run <cmd>` to execute
- **AI model** — GPT-6 Luna via `AI_MODEL` env var (every call sends a reasoning effort, so it must be a reasoning model; a run with any answer for the AI checks the model's OpenAI shutdown date before its first AI call)
- **Token caching** — the Go sync keeps its CampMinder JWT in memory (`pocketbase/campminder/client.go`); nothing caches it on disk
- **IPv4 in production** — Caddy/Vite configs use `127.0.0.1`; scripts may use localhost

---

## 4. Critical Rules

### Worktrees & Branches

**Never commit or push to `main`.** All changes go through a feature branch and PR.

**Create worktrees with `./scripts/worktree/new.sh <feature-name>`** — never bare `git worktree add`, never `EnterWorktree`. The script handles port allocation (so parallel worktrees don't collide), branch naming, DB seed from main, and local-config symlinks. A `PreToolUse` hook blocks the bare command; if it denies a call, switch to `new.sh`.

**Worktrees live at `.worktrees/<feature>/` inside the repo**, gitignored. They are in-repo because the harness reverts any `cd` that resolves outside the project root — so a sibling directory can never hold the session's working directory, and the statusline reports main's branch while you edit another. The same hook blocks `git clean -x -ff`, which would otherwise delete every worktree and leave `.git/worktrees/*` dangling.

Working directly in the main repo folder needs the user's explicit say-so — assume a worktree otherwise, since other agents may hold uncommitted changes there.

Worktree mechanics (ports, isolation, cleanup): `docs/reference/git-workflow.md`

### Secrets, Privacy & Test Data

**Environment secrets** load from `.env` via `start_dev.sh`.

**Private files** (branding, staff lists, assets) live in the private `kindred-local` repo: `config/branding.local.json`, `config/staff_list.json`, `config/nicknames_override.json`, `config/lodging_registry.json`, `config/session_lineages.json`, `local/assets/`, `CLAUDE.local.md`, `frontend/vite.config.local.ts`, `scripts/vault.config`, `docs/camp/`, `docs/api/external/campminder/` (CampMinder's API specs, which their API terms treat as confidential). Local dev symlinks them via `scripts/setup/setup-local-config.sh`; CI/CD clones via deploy key. Without them the system falls back to generic "Kindred" branding.

**Never use real personal information** in code, tests, comments, docs, commits, issues, or PRs — real camper/family/staff names, schools, or CampMinder IDs. Use the fictional set (list and examples in `tests/CLAUDE.md`), `{camp_name}` placeholders instead of hardcoded camp names, and generic session IDs. This applies to public artifacts most of all: a name that reaches a GitHub issue or PR body is a real privacy leak.

**Never put production figures on GitHub** either: no number measured from real camp data (a production DB copy, prod itself, real season sheets, CampMinder's real data) in a PR body, commit message, PR comment or issue. That covers budget, Remaining/Posted/Committed totals, counts of real families or campers, and any real household's amounts. The PR body becomes the public squash commit on main. A number-meaning table in a PR describes the movement in words or uses the synthetic preview DB; the real before/after goes to the owner in the hand-back and in `docs/plans/` only. Editing a body afterwards leaves the old text in GitHub's edit history, which only the owner can delete in the web UI.

OAuth2 / OIDC setup: `docs/reference/oauth2-setup.md`

### Family Camp Models Summer

**Weekend / Family Camp surfaces model the summer equivalent wherever possible. A program-specific divergence must be deliberate, justified in a comment, and defensible against what summer does — not an accident of being written later by someone who did not look.**

**The look now comes from the app-wide kit** (`frontend/src/kit/`, `docs/reference/design-language.md`): the UI-primitive and styling rows below mean "the same kit parts summer uses". Summer stays the reference for behaviour — caching, RBAC, data fetching, URLs and error handling.

This is not a style preference. Summer is the mature surface; every place weekend departs from it is a place staff have to learn the product twice, and a place a fix has to be made twice. The rule covers, and is not limited to:

| Dimension | Model summer's |
|-----------|----------------|
| **UI primitives** | Same components — tabs, tables, panels, modals, popouts, chips, badges |
| **Styling** | Same Tailwind grammar and tokens. A class that does nothing (`forest-950`, #1894) propagates by imitation — check it renders |
| **URL style** | Route shape and param naming. Tab state lives in the URL, not `useState`, so a tab is linkable and survives reload |
| **Cache performance** | Default to inheriting the `utils/queryClient.ts` defaults, as the board's own `hooks/session/useSessionData.ts` does. Opting down needs a stated reason |
| **RBAC** | Same permission constants and gate placement; protected endpoints go through `fetchWithAuth` |
| **Data fetching** | Extract into custom hooks (`frontend/CLAUDE.md`), keys from `utils/queryKeys.ts` |
| **Error handling** | Page-level `ErrorBoundary` + `QueryGuard`, all four states |

**The caching row has already been got wrong once and is worth stating precisely.** The weekend hooks opted down to `userDataOptions` (30 s stale, 5 min gc, refetch on focus) to guard against staff editing in CampMinder mid-session.

Be careful with the comparison, because summer is not uniform: the bunking board's own data hooks (`hooks/session/useSessionData.ts`) override nothing, while `hooks/useCohortBunkAssignments.ts` does use `userDataOptions`. The right comparator for a weekend surface is the board's primary read path, and that one inherits. What actually settled it was the workflow: **a weekend is worked by one person at a time**, modelling scenarios for themselves, with a second staff member looking on rare and read-shaped. There was no concurrent-edit hazard to buy, and the cost was real — `build_roster` issues eleven PocketBase fetches, and an empty weekend runs about 3 seconds, re-paid every 30 seconds.

**Long staleTime plus explicit invalidation on mutation — never short staleTime plus hope.** The second half is not optional and is the part that got missed: when the weekend queries moved to a 30-minute staleTime, the lodging admin panels still invalidated only their own registry keys, leaving the roster stale for half an hour after a cabin confirmation. That is what `invalidateLodgingRegistryQueries` exists for. **If you lengthen a staleTime, find every writer first.**

When weekend genuinely must differ, say why at the divergence. `useHouseholdMedical`'s `staleTime: 0, gcTime: 0` is the model: the medical narrative must not sit in the cache after the panel closes, and the comment says so.

### Accessibility Is Opt-Out Here

**Read `frontend/CLAUDE.md` § "Accessibility — deliberately minimal" before adding any ARIA attribute, `sr-only` text, or keyboard handler.** About ten staff users, desktop, mouse and keyboard, no assistive technology and none planned. `aria-label` and `role` are added when a test needs a query handle — that is test infrastructure, not accessibility, and the distinction is the whole policy. Escape-to-close, focus restore and `kit/modalStack.ts` are *everyone's* interaction code and stay.

### A Wrong Issue Body Gets Fixed, Not Worked Around

**When you find an issue body that is wrong — a renamed symbol, a moved line number, a stale count, a proposed fix that would not compile or would cause harm — edit the issue body. Do not merely note it in a PR, a comment, or a triage doc.**

The body is what the next reader implements from. A correction that lives anywhere else does not travel: the next agent opens the issue, follows it, and reproduces the mistake. Two concrete cases from this repo: a proposed fix on #1889 would have re-introduced the class #1875 had just fixed, and a #1925-derived "delete blank rows" would have erased the records of real adults.

The failure mode is systemic, not occasional. A 2026-08-06 sweep of all 70 open issues found **40 of 69 bodies stale** — overwhelmingly not wrong *premises* but wrong *identifiers*, because issues filed from inside a PR are written against a tree a sibling PR has already moved.

**What to do:**

- Fix the body in place with `gh issue edit <N> --body-file …`, and say what changed and why in a comment so the edit is auditable.
- Keep the original reasoning when it is still sound — correct the identifiers, do not rewrite the argument.
- If the *approach* is obsolete rather than the details, say so at the top of the body rather than silently leaving a plan nobody should follow (`#1218`'s one-shot re-inventory, superseded by the per-domain `solver-config-it` walk).
  **These examples go stale too — re-verify one before citing it.** A 2026-08-30 pass found two of the three originally listed here had since been fixed: `#1766`'s routing was resolved by the issue's own in-body correction, and `#1484`'s hook signatures compile (`tsc --noEmit` exits clean).
- If an issue turns out to be already shipped, close it with the commit as evidence — `#2007` sat open through two triage passes after shipping in #2040, and was recommended as the *next thing to build*.

**Never implement a Group 84 / lodging issue from its body alone.** Verify against the tree and the data first.

### The Staff Guide Moves With Kindred

Staff documentation lives in a private guide repo. CI reads its name from the `GUIDE_REPO` secret, and that name never appears in this repo. **Every PR answers the docs question, and CI checks that it was answered:** "Docs impact" (a step inside "Validate PR title", so it gates merge through that check) fails a staff-visible change with no answer, and "Guide build" (in CI Gate) fails a PR that breaks a guide page.

- **Staff see something new or different → pair a guide PR.** Make a guide branch with **exactly** this PR's branch name and edit the pages there. Kindred CI builds the guide at that branch.
- **Never merge the paired guide PR by hand.** When the Kindred PR merges, guide lockstep writes the current facts onto it and merges it once its build is green. Until then its "Pairing" check is red ("Held"). That is expected.
- **A `feat` always pairs a guide PR.** New functionality for staff is something the guide covers, so Docs impact fails a `feat` that has only a `Docs: none` line. A failure there almost always means the type is wrong (`docs/reference/commit-conventions.md` § "`feat`, `improve` and `fix`"). The `type-override` label waives it.
- **Nothing staff-visible → put `Docs: none — <reason>` in the PR body.** A new button, column, permission, status word, route, or a number that now reads differently is docs impact, however small the diff. CI only checks that the line exists, with a dash and a non-empty reason, outside any code fence. A failing "Guide build" is not answered by it: that needs a same-named guide branch. Whether it is true is a reviewer's call: #3201 wrote `Docs: none` while a guide PR for it existed.
- **Docs-only change → a guide PR with `Pairs: none — <reason>`, merged by hand.** It reaches prod with the next release; prod pins the dashboard and the guide to one version (`docs/reference/git-workflow.md`).
- **Refer to a paired guide PR as "guide #N", never by its repo name.** The PR body becomes the squash commit on main, which is public. `Validate PR title` fails a PR whose title, body or commit messages name the guide repo, and re-runs when you edit the body. Read that fresh run: a manual "re-run failed jobs" replays the old event, so it checks the old body.
- **Docs impact re-runs by itself when you edit the PR body**, because it is a step in `Validate PR title`, which runs on `edited`. A guide branch pushed later triggers nothing here, so after pushing one, re-run whichever failed — the **latest** `Validate PR title` run (Docs impact) and CI (Guide build): `gh run rerun <id> --failed`. Re-run only the latest title run: an older one replays its old title and body, and cancels any newer run still in progress.

The check counts these as staff-visible: `.ts`, `.tsx` and `.css` under `frontend/src/` (not tests, `frontend/src/test/`, or generated types), anything under `api/routers/` or `api/services/` (the server's rules decide what staff see, with or without a screen change), `bunking/rbac/permissions.py`, `frontend/src/help/helpKeys.json`, `scripts/guide/facts.json`.

### Test-Driven Development

Write failing tests first, verify they fail, then implement. **Tests are the specification — never edit a test to match what the implementation happens to do.** Tests and implementation may land in the same commit (PRs are squash-merged); what matters is the order you write them in. Marker semantics and which tests are skipped in CI: `tests/CLAUDE.md`.

### CI/CD & Branch Protection

**CI** runs on every push (~2-3 min): linting, type checking, unit tests.
**CD** runs on merge to main (~10-15 min): Docker builds, Trivy scanning, integration tests, images tagged `latest` and `sha-<commit>`.

`main` is protected by a GitHub Ruleset: required "CI Gate" and "Validate PR title" status checks, required linear history (squash only), and no direct pushes. The one bypass actor is the Admin role in `pull_request` mode — the owner can merge a PR past a red or missing check as a deliberate emergency override. **Agents never use it:** every change needs a PR with green CI.

Release process: `docs/reference/git-workflow.md`
