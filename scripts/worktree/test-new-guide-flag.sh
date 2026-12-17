#!/bin/bash
# Tests for the optional --guide flag of new.sh.
# Run: bash scripts/worktree/test-new-guide-flag.sh
#
# new.sh finds its repo from the current directory, so every case runs it
# inside a throwaway repo. A regression that stops failing fast then builds
# its worktree there, and the trap deletes it -- never in the real checkout.
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NEW_SH="$ROOT/scripts/worktree/new.sh"
FAILED=0

SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

# A git hook exports GIT_DIR and friends, which would point every git call
# below at the real repository instead of the scratch one.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR
# And a regression must not copy private config into the scratch tree.
export KINDRED_LOCAL_PATH="$SCRATCH/no-private-config"
REPO="$SCRATCH/repo"
mkdir -p "$REPO/scripts"
cp "$ROOT/scripts/colors.sh" "$REPO/scripts/"
git -C "$REPO" init -q -b main
git -C "$REPO" add scripts/colors.sh
git -C "$REPO" -c user.name=t -c user.email=t@example.test -c commit.gpgsign=false commit -q -m seed

fail() { echo "FAIL: $1"; FAILED=1; }
pass() { echo "PASS: $1"; }

# Runs new.sh in the scratch repo; sets $out and $code.
run_new() {
    out=$(cd "$REPO" && "$@" 2>&1)
    code=$?
}

# Asserts exit 1, the message, and that no worktree or branch was made for $1.
expect_refused() {
    local name="$1" expected="$2" label="$3"
    if [ "$code" -eq 1 ]; then pass "$label: exit 1"; else fail "$label: expected exit 1, got $code"; fi
    if printf '%s' "$out" | grep -qF -- "$expected"; then pass "$label: message"; else fail "$label: message missing: $out"; fi
    if [ ! -e "$REPO/.worktrees/$name" ]; then pass "$label: no worktree"; else fail "$label: worktree was created"; fi
    if git -C "$REPO" rev-parse --verify -q "refs/heads/feature/$name" >/dev/null; then
        fail "$label: branch was created"
    else
        pass "$label: no branch"
    fi
}

# (a) --guide without KINDRED_GUIDE_DIR fails fast, before anything is created.
run_new env -u KINDRED_GUIDE_DIR bash "$NEW_SH" scratch-a --guide
expect_refused scratch-a '--guide needs KINDRED_GUIDE_DIR set to your guide checkout' "unset dir"

# (b) the guide is located only through KINDRED_GUIDE_DIR.
if [ "$(grep -c 'KINDRED_GUIDE_DIR' "$NEW_SH")" -ge 1 ]; then pass "new.sh reads KINDRED_GUIDE_DIR"; else fail "new.sh never mentions KINDRED_GUIDE_DIR"; fi

# (c) a KINDRED_GUIDE_DIR that is not a git checkout also fails fast.
mkdir -p "$SCRATCH/not-a-repo"
run_new env KINDRED_GUIDE_DIR="$SCRATCH/not-a-repo" bash "$NEW_SH" scratch-c --guide
expect_refused scratch-c 'KINDRED_GUIDE_DIR is not a git checkout' "non-git dir"

# (d) a flag where the feature name belongs is refused, not used as the name.
run_new env -u KINDRED_GUIDE_DIR bash "$NEW_SH" --guide
expect_refused --guide 'Usage:' "flag as name"

# (e) a worktree gets the private CampMinder API specs, linked from the same
# kindred-local path setup-local-config.sh uses for the main checkout, and only
# when kindred-local exists (the link sits inside the kindred-local guard).
# shellcheck disable=SC2016  # literal match, no expansion wanted
if grep -qF 'ln -sfrn "$LOCAL_REPO/docs/api-external/campminder" "$WORKTREE_DIR/docs/api/external/campminder"' "$NEW_SH"; then
    pass "new.sh links the CampMinder API specs"
else
    fail "new.sh does not link docs/api/external/campminder"
fi
if awk '/^if \[ -d "\$LOCAL_REPO" \]/{in_g=1} in_g && /api-external\/campminder/{found=1} in_g && /^fi/{in_g=0} END{exit !found}' "$NEW_SH"; then
    pass "CampMinder specs link is inside the kindred-local guard"
else
    fail "CampMinder specs link is outside the kindred-local guard"
fi

# shellcheck disable=SC2016  # literal match, no expansion wanted
if grep -qF 'if [ -d "$LOCAL_REPO/docs/api-external/campminder" ]; then' "$NEW_SH"; then
    pass "CampMinder specs link is skipped when the kindred-local source is missing"
else
    fail "CampMinder specs link is not guarded on its source existing"
fi

# --guide-only: pair a guide worktree to an existing kindred worktree.
# (f) without KINDRED_GUIDE_DIR it fails, and nothing is created.
run_new env -u KINDRED_GUIDE_DIR bash "$NEW_SH" scratch-f --guide-only
if [ "$code" -eq 1 ] && printf '%s' "$out" | grep -qF 'needs KINDRED_GUIDE_DIR'; then
    pass "guide-only: refuses without KINDRED_GUIDE_DIR"
else
    fail "guide-only: expected refusal without KINDRED_GUIDE_DIR, got $code: $out"
fi

# A scratch guide checkout with an origin, a lockfile and a tracked facts.json.
GORIGIN="$SCRATCH/guide-origin.git"
GUIDE="$SCRATCH/guide"
git init -q --bare -b main "$GORIGIN"
git clone -q "$GORIGIN" "$GUIDE" 2>/dev/null
mkdir -p "$GUIDE/src/data"
echo '{"name":"g","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"g","version":"1.0.0"}}}' > "$GUIDE/package-lock.json"
echo '{"name":"g","version":"1.0.0"}' > "$GUIDE/package.json"
echo '{}' > "$GUIDE/src/data/facts.json"
git -C "$GUIDE" add package.json package-lock.json src/data/facts.json
git -C "$GUIDE" -c user.name=t -c user.email=t@example.test -c commit.gpgsign=false commit -q -m seed
git -C "$GUIDE" push -q origin HEAD:main 2>/dev/null

# (g) kindred worktree missing: refused, and no guide worktree made.
run_new env KINDRED_GUIDE_DIR="$GUIDE" bash "$NEW_SH" scratch-g --guide-only
if [ "$code" -eq 1 ] && printf '%s' "$out" | grep -qF 'needs the kindred worktree'; then
    pass "guide-only: refuses when the kindred worktree is missing"
else
    fail "guide-only: expected refusal for a missing kindred worktree, got $code: $out"
fi
if [ ! -e "$GUIDE/.worktrees/scratch-g" ]; then pass "guide-only: no guide worktree for a missing kindred one"; else fail "guide-only: guide worktree created anyway"; fi

# (h) existing kindred worktree: only the guide worktree is created, on the
# kindred worktree's branch, with the facts.json symlink and skip-worktree.
git -C "$REPO" worktree add -q "$REPO/.worktrees/scratch-h" -b feature/scratch-h-renamed
mkdir -p "$REPO/.worktrees/scratch-h/scripts/guide"
echo '{}' > "$REPO/.worktrees/scratch-h/scripts/guide/facts.json"
before=$(git -C "$REPO" worktree list | wc -l)
run_new env KINDRED_GUIDE_DIR="$GUIDE" bash "$NEW_SH" scratch-h --guide-only
GWT="$GUIDE/.worktrees/scratch-h"
if [ "$code" -eq 0 ] && [ -d "$GWT" ]; then pass "guide-only: creates the guide worktree"; else fail "guide-only: expected a guide worktree, got $code: $out"; fi
if [ "$(git -C "$GWT" branch --show-current)" = "feature/scratch-h-renamed" ]; then pass "guide-only: guide branch matches the kindred branch"; else fail "guide-only: wrong guide branch"; fi
if [ "$(git -C "$REPO" worktree list | wc -l)" -eq "$before" ]; then pass "guide-only: no kindred worktree added"; else fail "guide-only: kindred worktrees changed"; fi
if [ -L "$GWT/src/data/facts.json" ] && [ "$(readlink "$GWT/src/data/facts.json")" = "$(cd "$REPO" && pwd -P)/.worktrees/scratch-h/scripts/guide/facts.json" ]; then
    pass "guide-only: facts.json symlinked to the kindred worktree"
else
    fail "guide-only: facts.json symlink missing or wrong"
fi
if [ -z "$(git -C "$GWT" status --porcelain)" ]; then pass "guide-only: facts.json hidden from git status"; else fail "guide-only: guide status dirty: $(git -C "$GWT" status --porcelain)"; fi

# (i) rerun when the guide worktree already exists: refused, not clobbered.
run_new env KINDRED_GUIDE_DIR="$GUIDE" bash "$NEW_SH" scratch-h --guide-only
if [ "$code" -eq 1 ] && [ -d "$GWT" ] && printf '%s' "$out" | grep -qF 'already exists'; then pass "guide-only: second run refuses and keeps the worktree"; else fail "guide-only: second run expected refusal, got $code"; fi

exit "$FAILED"
