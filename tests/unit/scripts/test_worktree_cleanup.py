"""`cleanup.sh` must act on the branch a worktree is actually on.

The script used to derive the branch from the directory name -- `feature/$1` --
and then gate deletion on whether a PR for *that guessed name* was merged. The
two agree only when nobody names a branch after its subject rather than its
directory, and it takes exactly one such worktree in a sweep to break.

Measured 2026-09-01, cleaning up after kindred#2666: `.worktrees/goconst-campminder`
was on `feature/goconst-2665`. `--all-merged` looked for a merged PR on
`feature/goconst-campminder`, found none, and skipped it -- while the real branch's
PR was merged. Worse, `cleanup.sh goconst-campminder --force` would have deleted
the *guessed* branch (which happened to exist as an empty leftover from `new.sh`)
and left the real one behind. Three worktrees and four branches had to be removed
by hand.

These tests build a throwaway repo with a worktree whose branch deliberately
does not match its directory, stub `gh` on PATH, and assert the script resolves
the branch from git rather than from the path.

A branch name alone does not say the work is merged: names get reused, and a
second round of work on an old name used to be deleted as "merged", uncommitted
edits included. So the second half pins that a worktree goes only when it is
clean and its HEAD is inside a merged PR of that name.
"""

import json
import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
CLEANUP = REPO_ROOT / "scripts/worktree/cleanup.sh"
LEFTHOOK_CONFIG = REPO_ROOT / ".lefthook.yml"


def _clean_env(**extra: str) -> dict[str, str]:
    """os.environ with every GIT_* variable stripped.

    This is load-bearing, not hygiene. `git` prefers GIT_DIR / GIT_INDEX_FILE /
    GIT_WORK_TREE over the current directory, and a git HOOK exports them --
    so under lefthook's pre-push, every `git` call below would ignore its own
    `cwd=` and operate on the REAL repository instead.

    Measured while writing this file: the fixture's `git init` + `git add -A` +
    `git commit` ran against the developer's worktree, truncating its index from
    2,646 entries to 1 and moving the branch ref onto the fixture's "seed"
    commit. `pre-push-verify.sh` passed (no hook, no GIT_* set) while the push
    itself failed -- the divergence is the tell.
    """
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(extra)
    return env


def _git(*args: str, cwd: Path) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True, check=True, env=_clean_env()
    ).stdout.strip()


def _branches(repo: Path) -> set[str]:
    out = _git("for-each-ref", "--format=%(refname:short)", "refs/heads", cwd=repo)
    return set(out.split()) if out else set()


MergedPRs = dict[str, list[tuple[int, str]]]


def _stub_gh(bin_dir: Path, merged: MergedPRs) -> None:
    """A `gh pr list` that knows the merged PRs of each branch: (number, head commit).

    It runs the caller's own --jq over JSON shaped like gh's, newest PR first as
    gh lists them, so the stub never answers a question the script did not ask.
    """
    bin_dir.mkdir(parents=True, exist_ok=True)
    answers = bin_dir / "merged"
    shutil.rmtree(answers, ignore_errors=True)
    for branch, prs in merged.items():
        answer = answers / f"{branch}.json"
        answer.parent.mkdir(parents=True, exist_ok=True)
        rows = [{"number": number, "headRefOid": oid, "state": "MERGED"} for number, oid in prs]
        answer.write_text(json.dumps(rows))
    gh = bin_dir / "gh"
    gh.write_text(
        "#!/bin/bash\n"
        "head='' expr='.'\n"
        "while [ $# -gt 0 ]; do\n"
        '  case "$1" in\n'
        '    --head) head="$2"; shift ;;\n'
        '    --jq) expr="$2"; shift ;;\n'
        "  esac\n"
        "  shift\n"
        "done\n"
        f'answer="{answers}/$head.json"\n'
        '[ -f "$answer" ] || answer=<(echo "[]")\n'
        'jq -r "$expr" "$answer"\n'
    )
    gh.chmod(gh.stat().st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    """A repo with `.worktrees/<dir>` checked out on a differently-named branch."""
    main = tmp_path / "repo"
    main.mkdir()
    _git("init", "-q", "-b", "main", cwd=main)
    _git("config", "user.email", "test@example.com", cwd=main)
    _git("config", "user.name", "Test", cwd=main)
    (main / "README.md").write_text("seed\n")
    _git("add", "-A", cwd=main)
    _git("commit", "-qm", "seed", cwd=main)

    # The script sources scripts/colors.sh from the repo it is run against.
    (main / "scripts").mkdir(exist_ok=True)
    shutil.copy(REPO_ROOT / "scripts/colors.sh", main / "scripts/colors.sh")
    (main / "scripts/worktree").mkdir(parents=True, exist_ok=True)
    shutil.copy(CLEANUP, main / "scripts/worktree/cleanup.sh")

    # DIRECTORY name and BRANCH name deliberately disagree -- the whole point.
    _git("worktree", "add", "-q", "-b", "feature/real-name", ".worktrees/dir-name", cwd=main)
    return main


def _detach(worktree: Path) -> None:
    """Put a worktree on a detached HEAD.

    Not exotic: an interrupted rebase leaves one, and so does checking out a
    SHA inside a worktree to reproduce something.
    """
    _git("checkout", "-q", "--detach", "HEAD", cwd=worktree)


def _head(worktree: Path) -> str:
    return _git("rev-parse", "HEAD", cwd=worktree)


def _stub_env(repo: Path, merged: set[str] | MergedPRs) -> dict[str, str]:
    """An environment whose `gh` reports these merged PRs.

    A bare set of names means "each merged exactly what .worktrees/dir-name holds
    now", which is what a worktree looks like the moment its PR merges.
    """
    if isinstance(merged, set):
        head = _head(repo / ".worktrees/dir-name")
        merged = {branch: [(1, head)] for branch in merged}
    bin_dir = repo.parent / "stubbin"
    _stub_gh(bin_dir, merged)
    return _clean_env(PATH=f"{bin_dir}:{os.environ['PATH']}")


def _run_cleanup(repo: Path, *args: str, merged: set[str] | MergedPRs) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["bash", "scripts/worktree/cleanup.sh", *args],
        cwd=repo,
        capture_output=True,
        text=True,
        env=_stub_env(repo, merged),
    )


def _commit(worktree: Path, name: str) -> str:
    """Commit one new file; returns the commit."""
    (worktree / name).write_text(f"{name}\n")
    _git("add", name, cwd=worktree)
    _git("commit", "-qm", name, cwd=worktree)
    return _head(worktree)


def test_cleanup_resolves_the_branch_the_worktree_is_actually_on(repo: Path) -> None:
    """`cleanup.sh <dir>` deletes the real branch, not `feature/<dir>`.

    The merged PR is on `feature/real-name`. Nothing is merged for the guessed
    `feature/dir-name`, so a script that guesses refuses to do anything.
    """
    assert "feature/real-name" in _branches(repo)

    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name"})

    assert result.returncode == 0, f"refused to clean up:\n{result.stdout}\n{result.stderr}"
    assert not (repo / ".worktrees/dir-name").exists(), "worktree directory survived"
    assert "feature/real-name" not in _branches(repo), (
        "the worktree's actual branch was left behind -- the script deleted or "
        "looked up the directory-derived name instead"
    )


def test_cleanup_refuses_when_the_real_branch_has_no_merged_pr(repo: Path) -> None:
    """The WIP guard must key on the real branch too.

    Inverted from the test above: here `feature/dir-name` is the merged one, and
    the branch actually checked out is not. Guessing from the directory would
    make this look safe and delete unmerged work.
    """
    result = _run_cleanup(repo, "dir-name", merged={"feature/dir-name"})

    assert result.returncode != 0, "cleaned up a worktree whose real branch is unmerged"
    assert (repo / ".worktrees/dir-name").exists()
    assert "feature/real-name" in _branches(repo)


def test_all_merged_finds_a_worktree_whose_branch_differs_from_its_directory(repo: Path) -> None:
    """`--all-merged` walks directories, so it inherits the same defect."""
    result = _run_cleanup(repo, "--all-merged", merged={"feature/real-name"})

    assert not (repo / ".worktrees/dir-name").exists(), f"--all-merged skipped it:\n{result.stdout}"
    assert "feature/real-name" not in _branches(repo)


def test_a_detached_worktree_is_not_removed_without_force(repo: Path) -> None:
    """No branch means no PR to check, so the work-in-progress guard must refuse.

    A detached HEAD is the worst case for `git worktree remove --force`: a
    commit made there is reachable from nothing, and removing the worktree
    deletes its reflog along with it. The old directory-guessing script refused
    here by accident -- `feature/dir-name` had no merged PR -- and resolving the
    branch properly must not convert that accident into a silent deletion.

    Both branches are reported merged so the refusal cannot come from a failed
    lookup: there is no branch to look up at all.
    """
    _detach(repo / ".worktrees/dir-name")

    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name", "feature/dir-name"})

    assert result.returncode != 0, f"removed a detached worktree with no --force:\n{result.stdout}"
    assert (repo / ".worktrees/dir-name").exists(), "the detached worktree was removed anyway"


def test_force_removes_a_detached_worktree_and_leaves_every_branch_alone(repo: Path) -> None:
    """`--force` is the operator accepting the loss, and it must still work.

    The branch the worktree sat on before detaching has to survive: with no
    symbolic ref there is nothing to delete, and deleting `feature/dir-name`
    on a guess is the whole defect this file exists to pin.
    """
    _detach(repo / ".worktrees/dir-name")
    before = _branches(repo)

    result = _run_cleanup(repo, "dir-name", "--force", merged=set())

    assert result.returncode == 0, f"--force did not clean up:\n{result.stdout}\n{result.stderr}"
    assert not (repo / ".worktrees/dir-name").exists(), "worktree directory survived --force"
    assert _branches(repo) == before, "a branch was deleted for a worktree that was on none"


def test_all_merged_skips_a_detached_worktree(repo: Path) -> None:
    """The sweep has no branch to check either, so it must leave the worktree be."""
    _detach(repo / ".worktrees/dir-name")

    result = _run_cleanup(repo, "--all-merged", merged={"feature/real-name", "feature/dir-name"})

    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"
    assert (repo / ".worktrees/dir-name").exists(), f"swept a detached worktree:\n{result.stdout}"
    assert _branches(repo) == {"main", "feature/real-name"}


def test_the_helpers_never_touch_the_repo_named_by_the_git_environment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A git hook exports GIT_DIR; the fixture must still work on its own repo.

    `git` prefers GIT_DIR / GIT_INDEX_FILE over `cwd=`, so without scrubbing
    them this file's own fixture rewrites whichever repository the ambient
    environment points at. That is not hypothetical -- it truncated this
    worktree's index to a single entry and moved its branch ref onto the
    fixture's "seed" commit, and it only reproduced under `git push` because
    that is when a hook sets the variables.

    A decoy repo stands in for the victim so the assertion is safe to run.
    """
    decoy = tmp_path / "decoy"
    decoy.mkdir()
    _git("init", "-q", "-b", "main", cwd=decoy)
    _git("config", "user.email", "test@example.com", cwd=decoy)
    _git("config", "user.name", "Test", cwd=decoy)
    for n in range(3):
        (decoy / f"f{n}.txt").write_text(f"{n}\n")
    _git("add", "-A", cwd=decoy)
    _git("commit", "-qm", "decoy baseline", cwd=decoy)

    before_head = _git("rev-parse", "HEAD", cwd=decoy)
    before_files = _git("ls-files", cwd=decoy).split()
    assert len(before_files) == 3

    # Exactly what lefthook's pre-push leaves in the environment.
    #
    # monkeypatch, not a raw os.environ write with a `del` in a finally: under
    # that hook GIT_DIR really IS already set, so `del` would strip the hook's
    # own value from every test that runs after this one -- the same ambient-
    # environment leak this file is about, aimed at the rest of the suite.
    # pytest restores whatever was there, set or unset, at teardown.
    monkeypatch.setenv("GIT_DIR", str(decoy / ".git"))
    monkeypatch.setenv("GIT_INDEX_FILE", str(decoy / ".git/index"))

    victim = tmp_path / "other"
    victim.mkdir()
    _git("init", "-q", "-b", "main", cwd=victim)
    _git("config", "user.email", "test@example.com", cwd=victim)
    _git("config", "user.name", "Test", cwd=victim)
    (victim / "unrelated.txt").write_text("x\n")
    _git("add", "-A", cwd=victim)
    _git("commit", "-qm", "seed", cwd=victim)

    assert _git("rev-parse", "HEAD", cwd=decoy) == before_head, (
        "the helper committed into the repo named by GIT_DIR instead of its own"
    )
    assert _git("ls-files", cwd=decoy).split() == before_files, "the helper rewrote the index named by GIT_INDEX_FILE"


def _worktree_notifier_body() -> str:
    """The `post-merge` hook body that suggests worktrees for cleanup."""
    config = yaml.safe_load(LEFTHOOK_CONFIG.read_text())
    return str(config["post-merge"]["commands"]["worktree-cleanup"]["run"])


def test_the_post_merge_notifier_resolves_the_branch_the_same_way_cleanup_does() -> None:
    """`.lefthook.yml`'s notifier must not re-introduce the directory-name guess.

    The notifier and `cleanup.sh` were deliberately built to share one
    detection method (commit 9b9702db, kindred#11): the hook tells you which
    worktrees are ready, the script removes them. When only the script learned
    to resolve the branch from git, the pair drifted -- and the hook kept the
    exact #2666 defect, so a worktree whose branch is named for its subject
    rather than its directory is never suggested at all.

    That half is notification-only and destroys nothing, which is precisely why
    it would have gone unnoticed: the reminder simply stops arriving. This test
    is the thing that notices.
    """
    body = _worktree_notifier_body()

    assert "symbolic-ref" in body, (
        "the post-merge notifier must resolve each worktree's branch from git, "
        "the same way cleanup.sh's resolve_branch() does"
    )
    assert "feature/$name" not in body, (
        "the notifier is guessing the branch from the directory name again -- "
        "the kindred#2666 defect this PR removed from cleanup.sh"
    )


def test_both_worktree_branch_readers_agree() -> None:
    """Pin the *pair*, so fixing one and forgetting the other fails here.

    Asserting each side in isolation lets them drift apart while both tests
    still pass. The invariant is that they agree.
    """
    resolver = "symbolic-ref --quiet --short HEAD"
    assert resolver in CLEANUP.read_text(), "cleanup.sh stopped resolving the branch from git"
    assert resolver in _worktree_notifier_body(), "the post-merge notifier stopped agreeing with cleanup.sh"


# --- A reused branch name, and work that was never merged ---------------------


def test_a_reused_branch_name_does_not_make_new_commits_look_merged(repo: Path) -> None:
    """Round one of `feature/real-name` merged; round two has an unpushed commit."""
    worktree = repo / ".worktrees/dir-name"
    round_one = _commit(worktree, "round-one.txt")
    round_two = _commit(worktree, "round-two.txt")

    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name": [(7, round_one)]})

    assert result.returncode != 0, f"deleted work that is in no merged PR:\n{result.stdout}"
    assert _head(worktree) == round_two
    assert "feature/real-name" in _branches(repo)
    assert "not in any merged PR" in result.stdout, result.stdout


def test_any_merged_pr_of_the_name_counts_not_only_the_newest(repo: Path) -> None:
    """The worktree still holds round one; round two was built and merged elsewhere."""
    worktree = repo / ".worktrees/dir-name"
    round_one = _commit(worktree, "round-one.txt")
    _git("worktree", "add", "-q", "-b", "elsewhere", ".worktrees/other", "main", cwd=repo)
    round_two = _commit(repo / ".worktrees/other", "round-two.txt")

    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name": [(9, round_two), (7, round_one)]})

    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"
    assert not worktree.exists()


@pytest.mark.parametrize("args", [(), ("--keep-branch",)])
def test_uncommitted_work_keeps_the_worktree(repo: Path, args: tuple[str, ...]) -> None:
    """Its commits did merge, but a file nobody committed exists nowhere else."""
    draft = repo / ".worktrees/dir-name/draft.txt"
    draft.write_text("not committed\n")

    result = _run_cleanup(repo, "dir-name", *args, merged={"feature/real-name"})

    assert result.returncode != 0, f"deleted an uncommitted file:\n{result.stdout}"
    assert draft.read_text() == "not committed\n"
    assert "uncommitted" in result.stdout, result.stdout


def test_force_still_removes_a_worktree_holding_unmerged_work(repo: Path) -> None:
    worktree = repo / ".worktrees/dir-name"
    _commit(worktree, "unmerged.txt")
    (worktree / "draft.txt").write_text("not committed\n")

    result = _run_cleanup(repo, "dir-name", "--force", merged={})

    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"
    assert not worktree.exists()
    assert "feature/real-name" not in _branches(repo)


def test_all_merged_carries_on_past_the_worktrees_it_refuses(repo: Path) -> None:
    """Refusals sit first and in the middle, so a sweep that stops at one shows."""
    seed = _head(repo)
    merged: MergedPRs = {}
    for name in ("a-new-work", "b-merged", "c-dirty", "e-merged"):
        _git("worktree", "add", "-q", "-b", f"feature/{name}", f".worktrees/{name}", cwd=repo)
        merged[f"feature/{name}"] = [(1, seed)]
    _commit(repo / ".worktrees/a-new-work", "new.txt")
    (repo / ".worktrees/c-dirty/draft.txt").write_text("not committed\n")

    result = _run_cleanup(repo, "--all-merged", merged=merged)

    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"
    left = {d.name for d in (repo / ".worktrees").iterdir()}
    assert left == {"a-new-work", "c-dirty", "dir-name"}, result.stdout
    assert "Cleaned up 2 worktree(s)" in result.stdout, result.stdout
    for name in ("a-new-work", "c-dirty"):
        assert f"Left in place: {name}" in result.stdout, result.stdout


def _push_pr_head(repo: Path, tmp_path: Path, number: int) -> str:
    """A PR head only GitHub has: "Update branch" was pressed after the last push.

    Returns that commit. origin holds it as refs/pull/<number>/head and as nothing
    else, and the worktree's HEAD is its parent.
    """
    origin = tmp_path / "origin.git"
    _git("init", "-q", "--bare", str(origin), cwd=tmp_path)
    clone = tmp_path / "clone"
    _git("clone", "-q", str(repo), str(clone), cwd=tmp_path)
    _git("config", "user.email", "test@example.com", cwd=clone)
    _git("config", "user.name", "Test", cwd=clone)
    _git("checkout", "-q", "origin/feature/real-name", cwd=clone)
    head = _commit(clone, "updated-on-github.txt")
    _git("push", "-q", str(origin), f"HEAD:refs/pull/{number}/head", cwd=clone)
    _git("remote", "add", "origin", str(origin), cwd=repo)
    return head


def test_a_merged_head_this_clone_never_saw_is_fetched_from_the_pr(repo: Path, tmp_path: Path) -> None:
    _commit(repo / ".worktrees/dir-name", "work.txt")
    head = _push_pr_head(repo, tmp_path, 7)

    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name": [(7, head)]})

    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"
    assert not (repo / ".worktrees/dir-name").exists()


def test_a_merged_head_that_cannot_be_found_is_a_refusal_not_a_yes(repo: Path) -> None:
    """There is no origin to fetch from, so nothing here can say the work is in it."""
    result = _run_cleanup(repo, "dir-name", merged={"feature/real-name": [(7, "0" * 39 + "1")]})

    assert result.returncode != 0, result.stdout
    assert (repo / ".worktrees/dir-name").exists()
    assert "could not fetch" in result.stdout, result.stdout
    assert "#7" in result.stdout, result.stdout


def _run_notifier(repo: Path, merged: set[str] | MergedPRs, **env: str) -> str:
    """The post-merge hook's own script, as lefthook runs it: `sh -c`."""
    return subprocess.run(
        ["sh", "-c", _worktree_notifier_body()],
        cwd=repo,
        capture_output=True,
        text=True,
        env=_stub_env(repo, merged) | env,
        check=True,
    ).stdout


def test_the_post_merge_notifier_does_not_offer_new_work_on_a_reused_name(repo: Path) -> None:
    worktree = repo / ".worktrees/dir-name"
    round_one = _commit(worktree, "round-one.txt")
    merged = {"feature/real-name": [(7, round_one)]}
    assert "cleanup.sh dir-name" in _run_notifier(repo, merged)

    _commit(worktree, "round-two.txt")

    assert "dir-name" not in _run_notifier(repo, merged)


def test_the_post_merge_notifier_fetches_a_merged_head_it_never_saw(repo: Path, tmp_path: Path) -> None:
    _commit(repo / ".worktrees/dir-name", "work.txt")
    head = _push_pr_head(repo, tmp_path, 7)

    assert "cleanup.sh dir-name" in _run_notifier(repo, {"feature/real-name": [(7, head)]})


def test_the_post_merge_notifier_asks_each_worktree_not_the_one_git_exported(repo: Path) -> None:
    """Git exports GIT_DIR to a hook that fires in a linked worktree, and GIT_DIR beats `git -C`."""
    _git("worktree", "add", "-q", "-b", "feature/busy", ".worktrees/busy", cwd=repo)

    offered = _run_notifier(repo, {"feature/real-name"}, GIT_DIR=str(repo / ".git/worktrees/dir-name"))

    assert "cleanup.sh dir-name" in offered, offered
    assert "busy" not in offered, offered
