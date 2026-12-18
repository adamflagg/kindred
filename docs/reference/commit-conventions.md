# Commit Type Selection

> Referenced from `CLAUDE.md` → Daily Workflow → Commit Conventions. The
> allowed types and scopes live in `commitlint.config.js`; this file is the
> procedure for choosing between them.

**The PR title is the commit that counts.** PRs are squash-merged, so the title
becomes the commit on `main` and branch commits are discarded. The required
`Validate PR title` check lints the title with `commitlint.config.js`, and
git-cliff reads it on `main` to group the changelog and choose the version bump.
The local commit-msg hook only checks branch commits, and skips silently when
`node_modules` is missing.

Choose the type by **what the PR does for the people using the deployed app**,
not by how much work it was. The release notes are for staff: a type that
overstates a change inflates Features, and one that understates it hides work.

## What a type does to a release

| Type | Changelog group | Bump |
|------|-----------------|------|
| `feat` | Features | minor |
| `improve` | Improvements | patch |
| `fix` | Bug Fixes | patch |
| `perf` | Performance | patch |
| `build` | Dependencies & Build | patch |
| `refactor` | Internal | patch |
| `revert` | Reverts | patch |
| `chore`, `ci`, `docs`, `test` | skipped | none |

A released type with a `security` scope lands in **Security** instead, bumping
by its type. The skipped types stay skipped even with it: `ci(security)` is
still CI work, and does not cut a release of an unchanged image. A revert
also stays in Reverts. A release
window holding only skipped types has nothing to release, and the Release
workflow says so. `tests/unit/scripts/test_commit_type_config.py`
holds this table to `cliff.toml`.

**Never write `!` or a `BREAKING CHANGE:` footer.** Kindred has no external
consumer for a breaking change to break. `cliff.toml` strips both before
git-cliff reads them, and a major is only ever cut by hand:
`gh workflow run release.yml -f version=7.0.0`.

## The types

| Type | Test — answer yes |
|------|-------------------|
| `feat` | Do staff get **new functionality** (below), and is this the first PR that lets them use it? |
| `improve` | Does something staff already have work, read or look better, without having been wrong? |
| `fix` | Was the deployed app wrong, or is a rule it already applies made more correct? |
| `perf` | Is the only observable change speed or resources, with identical output? |
| `refactor` | Would every staff screen, number, export, solver result and staff-read log line be identical? |
| `build` | Is every file a shipped dependency manifest or lockfile, a Docker file, or build/toolchain config? |
| `revert` | Does this undo a merged PR? |
| `ci` | Is every file CI or release machinery? |
| `chore` | Is every file agent or dev tooling, or a dev-only dependency bump? |
| `docs` | Is every file project documentation? |
| `test` | Is every file a test, fixture or test helper? |

### `feat`, `improve` and `fix` (owner, 2026-12-17)

This section is the one definition of `feat`. The tables above and below only
point at it.

**New functionality** is something staff could not use on `main` just before
the PR:

- a new page, area of the app, report or export;
- a new chart, trend, modal or drilldown;
- a new tool or editing ability on an existing page, such as dragging a map pin
  to set coordinates;
- an existing capability brought to a program that never had it, such as the
  solver for Family Camp.

Restoring an ability an earlier PR removed is a `feat` too. Dev tooling, infra
and dependencies never are.

**Everything else that staff can see is a patch, however much code it took.** It
is `improve` when something existing gets better, and `fix` when it gets more
correct:

| The PR… | Type |
|---------|------|
| changes copy, layout, defaults or sorting; adds a filter, toggle or extra column | `improve` |
| adds or changes a count, label, warning, hold, banner, marker or to-do on a screen staff already use | `improve` |
| tunes or extends the solver, or any other capability staff already have | `improve` |
| extends an existing screen or report to another population or season, or offers a new way to do something staff could already do | `improve` |
| removes something visible on purpose, or adds diagnostics | `improve` |
| changes the rule behind a result, even a number staff read, or tightens something to be more correct | `fix` |
| writes the same logic once instead of several times, with the same output | `refactor` |
| adds data, a table or an endpoint nothing staff use reads yet | `refactor` |
| adds a CI guard, ratchet or lint | `ci`, `chore` or `test` |

The line between `feat` and `improve` is whether staff can do or see something
new, not whether the code is new. Solver work shows the difference. Tuning
the solver, or giving it a new constraint, is `improve`. A new solver, or the
solver arriving in Family Camp, is `feat`. The same goes for filters: a filter
narrows a view staff already have, so adding one is `improve`. A new modal or
trend shows them something they could not see before, so it is `feat`.

**`fix`** is for the deployed app only. A broken workflow, hook, test or dev
script is `ci`, `chore` or `test`.

A change to what a staff-read number means still needs its own owner check,
whatever its type. The type decides where it goes in the release notes, not
whether it is safe to merge unseen.

Rulings this section replaces or keeps:

- **2026-09-25 rulings, kept:** the retention drilldown modal, velocity trends
  with a prior-year comparison and the map-pin drag are `feat`. The Assign modal
  replacing the inline picker, a flag on the family card and a sleeps-count
  warning are `improve`.
- **2026-09-25 ruling, reversed 2026-12-17:** a filter on the unplaced popout,
  once `feat`, is now `improve`.
- **Why this section was rewritten:** an audit of the 19 `feat` titles merged
  2026-12-05 to 12-17 found that five said in their own body that staff would
  see nothing (CI guards and dark first phases). Most of the rest changed a
  count, label, warning or hold on an existing screen. Every one of the 19 cut
  a minor release.

## Decision order — use the first that matches

1. Undoes a merged PR → `revert`
2. Every file is CI or release machinery → `ci`
3. Every file is a shipped dependency manifest, Dockerfile or toolchain config → `build`
4. Every file is agent or dev tooling, or a dev-only dependency bump → `chore`
5. Every file is documentation → `docs`
6. Every file is a test → `test`
7. Staff get new functionality → `feat`
8. The deployed app was wrong, or a rule it applies is made more correct → `fix`
9. Same output, faster or lighter → `perf`
10. Something existing works or reads better → `improve`
11. Nothing anyone can reach changes → `refactor`

Step 1 is a fact about the PR, and steps 2–6 are decided by the file list.
Steps 7–11 are judgment. When one PR mixes them, split it where you can. If you
can't, `feat` beats `fix`, and `fix` beats `improve`, but only when the PR
really contains new functionality. A bundle of small changes to existing
screens is `improve` or `fix`, never `feat`.

The `Validate PR title` check enforces the file-list steps it can decide: when
every changed file is CI machinery, agent tooling or tests, the title must be
`ci`, `chore` or `test` (`scripts/ci/check_title_type.py`). If a PR's files
genuinely mislead, add the `type-override` label.

## A `feat` pairs a guide PR

New functionality for staff is always something the staff guide should cover,
so a `feat` always pairs a guide branch (see "The Staff Guide Moves With
Kindred" in the root `CLAUDE.md`). `Docs: none` answers the docs question for
any other type, but never for a `feat`. The Docs impact step in `Validate PR
title` fails a `feat` that has no guide branch with commits
(`scripts/guide/impact_check.py`).

If the check fails, the type is almost always what's wrong. Retype the PR. If it
really is a feat with nothing for the guide to say, add the `type-override`
label.

## Features that land over several PRs

A feature gets exactly one `feat`: on **the first PR staff can use**. Earlier
phases that staff cannot reach yet are `refactor` (they land under Internal).
Later phases are `improve` or `fix`. Say where the PR sits in the body ("Part 2
of 3", "Stacked on #N"); a phase marker in the title is fine too, and
`cliff.toml` strips it from the release notes.

**A dark phase that adds an API endpoint, a PocketBase collection, or an API
rule says so** in a body line: `New surface: <what>`. It is still `refactor`,
because staff cannot use it yet, but `refactor` reads as "nothing changed", and
production has no auth in front of the API. PocketBase rules are the only guard,
so a reviewer needs to know there is something new to check.

## Scopes

Scope is required, except on `ci`. CI work never reaches the changelog, and
most of it has no surface to name. Use a scope when one fits (`ci(deps)`,
`ci(release)`, `ci(security)`), and plain `ci:` when none does. No scope repeats
a type name, so `fix(ci)`, `docs(docs)` and `chore(ci)` all fail the title check.

**Security is a scope, not a type.** Keep the type that says what changed and
add the scope: `fix(pb,security)`, `build(deps,security)`. On a skipped type
(`ci(security)`, `chore(harness,security)`) the scope is still worth writing,
but it puts nothing in the release notes.

## Dependency bumps

Typed by what the bump changes, never `fix`, CVE bumps included (name the CVE in
the subject, and add the `security` scope). Always the `deps` scope.
`.github/dependabot.yml` and `renovate.json` are configured to match.

| Bump | Title |
|------|-------|
| Ships in an image (Python, Go, frontend runtime deps, Docker base images) | `build(deps)` |
| Dev or test tooling only | `chore(deps)` |
| GitHub Actions and CI tool pins | `ci(deps)` |

## Common mis-types to avoid

- Anything in the patch table under "`feat`, `improve` and `fix`" → not `feat`
- A `feat` whose body says `Docs: none` → wrong type; CI fails it
- An early phase staff cannot use yet → `refactor`, not `feat`
- Removing a visible feature or toggle → `improve`, not `refactor`
- Test-only additions or fixes → `test`, not `feat`/`fix`/`fix(tests)`
- CI speedup (sharding, caching a job) → `ci`, not `perf`; `perf` is for the deployed app
- Repairing a workflow, a hook or a dev script → `ci` or `chore`, not `fix`
- Formatting sweep → `chore`; a visible restyle → `improve` (`style` is retired)
- A PR title copied from its issue. Issues use `bug(`, `decide(` and `question(`
  prefixes, which are not commit types: pick the type from the diff.

**When unsure between two types**, pick the one whose *primary effect* on the
deployed app dominates the diff — e.g. an `improve` that also tidies the code
behind it is still `improve`. A restructuring that happens to fix one minor bug
is `fix`, not `refactor`: its output changed, and `fix` comes first in the
decision order.
