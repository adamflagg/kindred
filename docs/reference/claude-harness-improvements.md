# Claude Harness Improvements

Tracking how the Claude Code setup for this repo measures against [the upstream guidance for large codebases](https://claude.com/resources/articles/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start). This is a living doc — re-audit roughly every 3–6 months, or after a major model release when behavior changes.

The harness — CLAUDE.md layering, hooks, skills, plugins, MCP, LSP, subagents, permissions — often matters more than the model. Tuning it is the work.

**Last checked against the tree: 2026-12-27.** What is left is optional. Finished rows are at the bottom.

---

## Status snapshot

| Item | State |
|------|-------|
| [Subdir CLAUDE.md layering](#subdir-claudemd-maintenance-rules) | **Done**, with maintenance rules |
| [`permissions.deny` rules](#permissionsdeny) | **Binaries and databases done**, in each machine's local settings. Noise reducers not added |
| [Stop hook that proposes CLAUDE.md updates](#stop-hook-claudemd-self-improvement) | Not started |
| [SessionStart hook with worktree and PR context](#sessionstart-hook-dynamic-context) | Not started |
| [Custom project subagents](#custom-project-subagents) | Not started, on purpose |
| [Stale and duplicate allow rules](#stale-and-duplicate-allow-rules) | Not started |
| Plugin bundling | Deferred while there is one developer. Revisit when onboarding anyone |

---

## Subdir CLAUDE.md: maintenance rules

There is one for each main surface: `api/`, `bunking/`, `bunking/solver/`, `frontend/`, `pocketbase/` and `tests/`. Two deeper ones, `frontend/src/kit/` and `frontend/src/components/camperships/`, hold rules that apply only inside that folder.

Files load opportunistically: when Claude touches a file at path `P`, it walks up loading every `CLAUDE.md` along the way. Root + subdir stack — they don't replace.

**Maintenance rule**: when adding to a subdir CLAUDE.md, *delete* the duplicate in root. Searching both files for the same phrase before a push is the cheap enforcement.

**Anti-patterns**:

- Putting tactical detail ("when you change X also update Y") — that's a code comment
- A file for a folder with no rules of its own (no `frontend/src/hooks/CLAUDE.md`)
- Stuffing reusable expertise here that belongs in a skill

---

## `permissions.deny`

The checked-in `.claude/settings.json` has an **empty** deny list, on purpose (#2781). The rules it used to hold named `pb_data/` at the repo root, but the databases live in `pocketbase/pb_data/`, so those rules never matched. Keeping large binaries out of the context is a choice per machine, so the corrected rules live in the gitignored `.claude/settings.local.json`:

```json
"Read(**/pb_data/data.db)"
"Read(**/pb_data/data.db-*)"
"Read(**/pb_data/auxiliary.db)"
"Read(**/pb_data/auxiliary.db-*)"
"Read(**/pb_data/storage/**)"
"Read(**/pocketbase/pocketbase)"
"Read(**/local/assets/*.png)"
```

plus the other image types in `local/assets/`, and `Edit(...)` rules for `pocketbase/pb_data/**` in the main checkout and in every worktree. They cover the live databases only: a copy under another name, such as `data-prod.db`, is not matched. A fresh clone has none of these until somebody adds them.

**Write the path the file really has, and test the rule once.** A deny rule that matches nothing gives no warning.

Not added (these only reduce noise in searches, so they are worth less):

```json
"Read(frontend/node_modules/**)"
"Read(frontend/dist/**)"
"Read(pocketbase/pb_public/**)"
"Read(**/__pycache__/**)"
"Read(**/.pytest_cache/**)"
"Read(**/.coverage)"
```

**A deny rule does not stop every shell command.** It covers the file tools and the plain file commands Claude Code recognizes (`cat`, `head`, `sed`), not a program that opens the file itself, such as `sqlite3` or a Python script. That is a gap, not permission: a denied file is off limits by any route. For data, ask the running app, or use the made-up database in `tests/fixtures/synthetic_pb/`.

**A `.claudeignore` file has no effect.** An earlier version of this doc planned one for lockfiles. Such entries belong in `Read` deny rules.

---

## Stop hook: CLAUDE.md self-improvement

Idea from the upstream article: at the end of a session, a hook prompts Claude to reflect and propose CLAUDE.md updates while context is fresh. The user reviews the proposals next session.

For Kindred it would catch solver, sync and PocketBase invariants that get learned in flight and then lost. The auto-memory system catches some of this, but in one person's private notes, not in the repo.

Not started. Implementation sketch:

- `.claude/hooks/stop-claude-md-suggestions.sh` writes to `docs/plans/claude-md-suggestions.md` (gitignored)
- Hook registered in `.claude/settings.json` under `Stop`

---

## SessionStart hook: dynamic context

On session start, inject current state:

- `git worktree list` — which worktree am I in, which exist
- `gh pr list --state open --limit 5` — what's in flight
- `ls docs/plans/*.md` — what's drafted or being tracked

Claude Code already gives a new session the branch, the working tree status and the last commits, so only these three are missing. The cost is a short shell script. Not started.

---

## Custom project subagents

There are none in `.claude/agents/`. Today we lean on the built-in agents, which are generic and don't know Kindred.

Candidates by leverage, all of them read-only:

| Name | Job |
|------|-----|
| `solver-investigator` | Knows `bunking/solver/` cold — `constraints/`, the `base.py` protocols, `SolverContext`, the satisfaction split. Maps the solver in one pass instead of searching |
| `pb-migration-auditor` | Knows the numbering rule, the v0.23 syntax change and the OnServe history-sync. Checks a migration before the PR. The `pocketbase-migrations` skill already gives most of this to whoever writes one |
| `kindred-frontend-pattern-checker` | Verifies that new components wrap with ErrorBoundary, use QueryGuard, use the central `queryKeys`, and use `fetchWithAuth`, not raw `fetch` |
| `solver-config-walker` | Agent form of the `solver-config-it` skill — walks CONFIG_SCHEMA, seed migration, GUI and code reads |

The win isn't "they can do something the main agent can't". It is that they:

- Come pre-loaded with Kindred's conventions
- Don't pollute the main context
- Can run in parallel

Don't create one until a specific repeated pain calls for it. Premature subagents go stale.

---

## Stale and duplicate allow rules

This concerns one machine's settings, not the repo. Both the global `~/.claude/settings.json` and the project's `.claude/settings.local.json` still hold a few allow entries for the path the repo had before it was renamed. That folder is gone, so they only clutter the list.

More than half of the project's allow entries are also in the global file. Cleaner split:

- **Global**: `gh api`, `git push`, `gh pr view`, common shell utilities
- **Project**: `./scripts/worktree/*`, `./scripts/start_dev.sh`, `./scripts/vault*`, project-specific PocketBase curl calls

An entry that names one test file from one investigation should become a broader pattern (for example `Bash(uv run pytest:*)`).

---

## Finished

- **A guard for worktrees.** `.claude/hooks/worktree-guard.sh`, a `PreToolUse` hook in the checked-in settings, blocks creating a worktree without `./scripts/worktree/new.sh`, and blocks the `git clean` flags that would delete every worktree. The old `.claude/worktrees/agent-*` leftovers are gone.
- **`rust-analyzer-lsp` is off.** There is no Rust in the tree. The TypeScript, Python (pyright) and Go (gopls) language servers stay on.
- **Compiled binaries.** `pocketbase/pocketbase` is the server that `start_dev.sh`, `new.sh` and `Dockerfile.pocketbase` build. Leave it alone. It is gitignored and was never tracked. `pocketbase/diagnose_google`, a leftover debug build, was deleted.

---

## Re-audit triggers

Don't let this go fully cold. Audit when:

- **Major model release** — old workarounds may now constrain (a rule that forces single-file refactors blocks coordinated cross-file edits on a more capable model)
- **New native feature** — retire hooks and skills the platform now covers itself (the article cites a Perforce `p4 edit` hook that became obsolete when native Perforce support landed)
- **Every 3–6 months** — drift accumulates silently
