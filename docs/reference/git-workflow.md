# Git Workflow Reference

> Referenced from `CLAUDE.md`. The *rules* — always use a worktree, never push
> to main, branch protection, commit conventions — live in `CLAUDE.md`. This
> file is the mechanics: worktree internals, git hooks, dependabot, releases.

## Worktree Mechanics

> The *rule* — always use a worktree for feature work — is in `CLAUDE.md` →
> Critical Rules → Worktrees & Branches. This section is how worktrees work.

### Quick Start
```bash
# 1. Sync main first
git pull --rebase origin main

# 2. Create a worktree
./scripts/worktree/new.sh <descriptive-feature-name>

# 3. Move to the worktree
cd .worktrees/<feature-name>

# 4. Start development
./scripts/start_dev.sh

# 5. Work, commit, push, create PR as normal

# 6. After PR merged, cleanup
./scripts/worktree/cleanup.sh <feature-name>
```

### Where They Live
Worktrees are created at `.worktrees/<feature>/` **inside** the main repo, and
`.worktrees/` is gitignored.

They sit in-repo so a shell can hold a working directory in one. The Claude
Code harness pins the session cwd to the project root and reverts any `cd`
that lands outside it — resolving symlinks, so a symlinked `.worktrees` does
not satisfy it. While worktrees were siblings at `../<repo>-worktrees/`, no
session could `cd` into one, and the statusline (which reads the session cwd)
reported main's branch no matter which feature branch was being edited.

Two consequences worth knowing:

- **`git clean -xdff` deletes every worktree** and leaves `.git/worktrees/*`
  dangling. Single `-f` is safe — git skips nested repositories itself — and
  without `-x`/`-X` ignored files are untouched. `.claude/hooks/worktree-guard.sh`
  blocks only the lethal combination; `scripts/dev/test-worktree-guard.sh`
  pins the boundary.
- **Searches are unaffected**, but because of the `.gitignore` entry, not the
  leading dot. The `grep` shim runs with `--hidden`; `--ignore-files` reading
  that entry is what keeps worktree copies out of results. `rg -uu`, real
  `/usr/bin/grep -r` and `find .` still descend — all opt-in.

### How It Works
| Main Repo | Worktree |
|-----------|----------|
| `<repo>/` | `<repo>/.worktrees/<feature>/` |
| Ports: 3000, 8000, 8080, 8090 | Ports: Vite 3110-3199, FastAPI 8210-8299, Caddy 8310-8399, PB 8410-8499 |
| Branch: main | Branch: feature/<feature> |
| Database: production data | Database: seeded from main |

### Port Assignment
Ports are deterministically derived from the feature name (cksum hash, mod 90,
offset 10..99). Each service sits in its own dedicated band, all bands disjoint
from main's ports — so no worktree port can ever equal a main-repo port, even
across services:

| Service    | Band       | Example (offset 42) |
|------------|------------|---------------------|
| Vite       | 3110-3199  | 3142                |
| FastAPI    | 8210-8299  | 8242                |
| Caddy      | 8310-8399  | 8342                |
| PocketBase | 8410-8499  | 8442                |

Same feature name always gets the same ports on first allocation. If the
hash-derived offset is already claimed by a sibling worktree (its `.env` is
scanned at allocation time), `new.sh` deterministically walks forward through
the 90 slots to the next free one and persists the chosen offset in the new
`.env`. A final `lsof` check catches non-worktree port holders (an unrelated
dev process, leftover services from a deleted worktree).

### What Gets Isolated
- `.venv/` - Python virtual environment
- `node_modules/` - Frontend dependencies
- `pocketbase/pb_data/` - Database (seeded from main)
- `.env` - Environment with port overrides
- Build artifacts and caches

### Cleanup
After `git pull`, the `post-merge` hook detects merged worktree branches and suggests cleanup commands.

```bash
# Clean up a specific worktree
./scripts/worktree/cleanup.sh <feature-name>

# Clean up ALL merged worktrees at once
./scripts/worktree/cleanup.sh --all-merged
```

A worktree is removed only when it has no uncommitted changes and its commits are in a merged PR of its branch. A merged PR that only shares the branch name does not count. `--all-merged` leaves the others in place and says why; `--force` with a single name deletes one anyway.

## Git Hooks — Escape Hatches & Manual Runs

> The hook *stages* table (what runs when) is in `CLAUDE.md` → Daily Workflow →
> Git Hooks.

**Escape hatches:** `LEFTHOOK=0 git commit` or `git commit --no-verify`

**Run manually:**
```bash
lefthook run pre-commit    # Test formatters
lefthook run pre-push      # Test type checks + fast linters
```

## Dependabot PRs — Use `@dependabot recreate`, Not `rebase`

A GitHub Actions workflow in this repo edits dependabot PRs after open to extend
lockfiles (`uv.lock`, `frontend/package-lock.json`) so all three lockfile families
stay in sync. When GHA has modified a dependabot PR, `@dependabot rebase` can
force-push over those edits or leave the branch in an inconsistent state.

**Rule:** When interacting with a dependabot PR (asking it to update against main,
resolve lockfile conflicts, etc.), always comment `@dependabot recreate` — never
`@dependabot rebase`. Recreate closes the PR and opens a fresh one from current
main, which is safe regardless of prior GHA edits.

Exception: if you are manually pushing a lockfile fix to the dependabot branch
yourself (maintainer edit), skip the dependabot command entirely and push the
fix directly.

## Releases

### Version Tags
- Semantic versioning: `v0.1.0`, `v0.2.0`, `v1.0.0`
- Tags created by the Release workflow, not manually

### Release Workflow
Release via GitHub Actions: **Actions → Release → Run workflow**, or `gh workflow run release.yml` (add `-f version=X.Y.Z` to override). Leave version empty for auto-bump (git-cliff), or enter a version to override.

**How the auto-bump decides.** git-cliff reads the squash commits on `main`, which are the PR titles. Any `feat` since the last tag → minor; any other released type (`improve`, `fix`, `perf`, `build`, `refactor`, `revert`) → patch; a window holding only `chore`/`ci`/`docs`/`test` → nothing to release, and the workflow fails saying so. `!` and `BREAKING CHANGE:` are stripped in `cliff.toml`, so a major only happens through the version override. Type table: `docs/reference/commit-conventions.md`. The workflow waits for CI and CD to pass, promotes the existing `sha-<commit>` Docker images to version tags (e.g., `3.2.0`, `3.2`), then creates the git tag and GitHub release.

Requires `RELEASE_TOKEN` repo secret (fine-grained PAT with `contents: write`).

**The staff guide gets the same version.** Near the end, after the caddy rebuild and image promotion and right before the git tag, the workflow waits for guide lockstep to finish on the release commit, then has the guide repo tag its current `main` image `X.Y.Z` and `X.Y`. That's what a `latest` deploy would have pulled, so prod pins the app and its guide with one number. A check-only pre-flight (lockstep, main not moved, guide image built) runs before any image is pushed, so an unready guide still stops the release with nothing published. The tag itself is late on purpose: it never moves, so every step that can fail transiently runs before it and a failed release re-runs cleanly (Kindred's own image tags overwrite). **If a release fails partway:** a failure before the guide step leaves the version unspent, so just re-run Release. If it fails in or after the guide step, the guide's `X.Y.Z` tag exists with no Kindred tag; a re-run is a no-op on the guide side unless guide `main` has moved, in which case the step stops and tells you to re-run Release with the next patch version as the override. It needs the `GUIDE_WRITE_TOKEN` environment secret (`guide-lockstep`) with **Actions: Read and write** on the guide repo, and `GUIDE_REPO`. Logic: `scripts/guide/release_tag.py`.

### Rolling Back a Release
**Roll back one step only: to the build the release replaced, never further.** The build prod runs before a
release is the floor for that release's rollback. Two reasons a deeper rollback is unsafe:

- **Older images undo data protections.** Several releases exist to stop data loss: closed-season re-reads keep
  households and aid links (#3289), staff rows are kept (#3303), writes to closed seasons are refused (#3319), and
  people and sessions are retired instead of deleted (#3427). An image from before one of them quietly starts deleting
  or rewriting again.
- **Older code can't read newer data.** PocketBase migrations are one-way, and data written by newer code (a new
  rules key, a new issue kind) can be refused or misread by older code.

The second reason applies to the one-step rollback too. **Before deploying, record the floor (the replaced build's
SHA) and take a PocketBase backup.** If the release added a migration or started writing a new stored shape, a
rollback is the image *and* that backup restored together, or a roll-forward fix. The image alone is not enough. Note
both in the release's prod notes, and in the rollback section of any prod-agent prompt that writes data.

Roll the staff guide back with the app, to the floor's version, so prod keeps the two pinned to one number.

### Creating a Release
1. Create feature branch: `git checkout -b fix/something`
2. Push and create PR: `gh pr create`
3. Wait for CI to pass
4. Merge via GitHub UI (squash merge)
5. GitHub → Actions → Release → Run workflow (auto-bump or enter version)
