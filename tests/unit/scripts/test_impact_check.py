import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from scripts.guide.impact_check import decide, has_docs_none, main, needs_docs

REPO = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("frontend/src/pages/camperships/AidTodayPage.tsx", True),
        ("frontend/src/pages/camperships/AidTodayPage.test.tsx", False),
        ("frontend/src/pages/camperships/AidTodayPage.spec.tsx", False),
        ("frontend/src/types/api-generated/types.gen.ts", False),
        ("frontend/src/lib/pocketbase-types.ts", False),
        ("frontend/src/test/setup.ts", False),
        ("frontend/src/test/test-utils.tsx", False),
        ("bunking/rbac/permissions.py", True),
        ("scripts/guide/facts.json", True),
        ("frontend/src/help/helpKeys.json", True),
        ("api/routers/financial_aid.py", True),
        ("api/services/financial_aid_today.py", True),
        ("api/schemas/financial_aid.py", False),
        ("tests/unit/api/services/test_drilldown_service.py", False),
        ("tests/unit/test_x.py", False),
        (".github/workflows/ci.yml", False),
        ("bunking/solver/direct_solver.py", False),
    ],
)
def test_needs_docs(path, expected):
    assert needs_docs([path]) is expected


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ("Docs: none — internal refactor", True),
        ("Docs: none - internal refactor", True),
        ("Docs: none – internal refactor", True),
        ("Docs: none —", False),
        ("Docs: none —    ", False),
        ("```\nDocs: none — inside a fence\n```", False),
        ("~~~\nDocs: none — inside a tilde fence\n~~~", False),
        ("~~~\n```\n~~~\nDocs: none — after a tilde fence holding backticks", True),
        # A fence closes only on the same character, at least as long, and bare.
        ("````\n```\nDocs: none — inside a four-backtick fence\n````", False),
        ("~~~~\n~~~\nDocs: none — inside a four-tilde fence\n~~~~", False),
        ("```\n````\nDocs: none — after a longer closing fence", True),
        ("```\n```js\nDocs: none — a fence line with an info string does not close\n```", False),
        ("```python\ncode\n```\nDocs: none — after a fence with an info string", True),
        ("docs: none — lower case", False),
        ("Some text\nDocs: none — tooling only\nmore", True),
    ],
)
def test_has_docs_none(body, expected):
    assert has_docs_none(body) is expected


def test_decide():
    ui = ["frontend/src/pages/X.tsx"]
    assert decide(["tests/unit/a.py"], "", False) == (True, "no staff-visible files changed")
    assert decide(ui, "", True)[0] is True
    assert decide(ui, "Docs: none — tooling only", False)[0] is True
    ok, why = decide(ui, "", False)
    assert ok is False
    assert "Docs: none" in why


# --- a feat pairs a guide branch (owner, 2026-12-17) ----------------------------
#
# A feat gives staff a new page, chart, report or area of the app: the guide has
# something to say about it by definition. December's audit found 5 of 19 `feat`
# titles whose own body said `Docs: none — nothing staff see changes` (CI guards,
# dark first phases), each cutting a minor release. So for a feat, `Docs: none`
# is no answer; the `type-override` label waives it when the type is right.

UI = ["frontend/src/pages/X.tsx"]
BACKEND = ["pocketbase/pb_migrations/x.js"]


@pytest.mark.parametrize(
    ("title", "changed", "body", "paired", "labels", "ok"),
    [
        ("feat(frontend): a new page", UI, "", True, [], True),
        ("feat(api,frontend): a new page", UI, "Docs: none — nothing staff see changes", False, [], False),
        ("feat(pb,api): a table nothing reads yet", BACKEND, "Docs: none — dark phase", False, [], False),
        ("feat(pb,api): a table nothing reads yet", BACKEND, "", False, [], False),
        ("feat(api): a new export", UI, "Docs: none — x", False, ["type-override"], True),
        ("feat: no scope", UI, "Docs: none — x", False, [], False),
        ("improve(frontend): a clearer label", UI, "Docs: none — wording only", False, [], True),
        ("refactor(pb,api): a table nothing reads yet", BACKEND, "", False, [], True),
        ("feature(frontend): not a type", BACKEND, "", False, [], True),
    ],
)
def test_a_feat_must_pair_a_guide_branch(title, changed, body, paired, labels, ok):
    assert decide(changed, body, paired, title=title, labels=labels)[0] is ok


def test_a_feat_failure_says_how_to_answer_it():
    ok, why = decide(UI, "Docs: none — x", False, title="feat(frontend): a new page", labels=[])
    assert ok is False
    assert "guide" in why
    assert "type-override" in why, "the failure must name the escape hatch"
    assert "commit-conventions.md" in why


def test_cli_fails_a_feat_with_its_own_exit_code_and_annotation(tmp_path, monkeypatch, capsys):
    changed = tmp_path / "changed.txt"
    changed.write_text("pocketbase/pb_migrations/x.js\n")
    body = tmp_path / "body.md"
    body.write_text("Docs: none — dark phase\n")
    argv = [
        "impact_check",
        "--changed-file",
        str(changed),
        "--body-file",
        str(body),
        "--paired-has-commits",
        "false",
        "--title=feat(pb,api): a table nothing reads yet",
        '--labels-json=["dependencies"]',
    ]
    monkeypatch.setattr(sys, "argv", argv)
    assert main() == 3
    out = capsys.readouterr().out
    assert out.startswith("::error title=A feat pairs a guide branch::"), out


def test_cli_without_a_title_keeps_the_docs_only_verdict(tmp_path, monkeypatch):
    changed = tmp_path / "changed.txt"
    changed.write_text("pocketbase/pb_migrations/x.js\n")
    body = tmp_path / "body.md"
    body.write_text("")
    argv = ["impact_check", "--changed-file", str(changed), "--body-file", str(body), "--paired-has-commits", "false"]
    monkeypatch.setattr(sys, "argv", argv)
    assert main() == 0


def test_cli_reads_one_changed_path_per_line(tmp_path, monkeypatch, capsys):
    changed = tmp_path / "changed.txt"
    changed.write_text("frontend/src/pages/My Page.tsx\n")
    body = tmp_path / "body.md"
    body.write_text("")
    argv = ["impact_check", "--changed-file", str(changed), "--body-file", str(body), "--paired-has-commits", "false"]
    monkeypatch.setattr(sys, "argv", argv)
    assert main() == 1
    assert capsys.readouterr().out.startswith("docs impact: FAIL")


# --- the Docs impact step: gates merge, body read at run time, silent about the guide

_CI = yaml.safe_load((REPO / ".github/workflows/ci.yml").read_text())
_TITLE = yaml.safe_load((REPO / ".github/workflows/semantic-pr.yml").read_text())
_TITLE_JOB = _TITLE["jobs"]["lint-title"]
_JOB = {"steps": [s for s in _TITLE_JOB["steps"] if s.get("name") == "Docs impact"]}


def test_docs_impact_lives_in_the_title_job_not_ci():
    """It moved out of ci.yml so it re-runs by itself when the PR body is
    edited (semantic-pr.yml runs on `edited`; ci.yml does not). The required
    check is now `Validate PR title`, so CI Gate no longer lists it."""
    assert "guide-impact" not in _CI["jobs"]
    assert "guide-impact" not in _CI["jobs"]["summary"]["needs"]
    gate = _CI["jobs"]["summary"]
    assert "GUIDE_IMPACT" not in gate["steps"][0]["env"]
    assert "GUIDE_IMPACT" not in gate["steps"][0]["run"]
    assert len(_JOB["steps"]) == 1


def test_docs_impact_step_runs_even_when_an_earlier_step_failed():
    """A failing title must not hide the docs verdict: the step is
    `!cancelled()`, so a failure in either still fails the job, each under
    its own step name."""
    step = _JOB["steps"][0]
    assert "!cancelled()" in step["if"]
    assert "head.repo.full_name == github.repository" in step["if"]
    assert "continue-on-error" not in step
    assert step["shell"] == "bash"
    assert step["name"] == "Docs impact"


def test_title_workflow_reruns_on_body_edit_and_push():
    types = _TITLE[True]["pull_request"]["types"]
    assert {"edited", "synchronize", "opened", "reopened"} <= set(types)


def test_the_body_is_read_from_the_api_not_the_event_payload():
    step = _JOB["steps"][0]
    assert "github.event.pull_request.body" not in step["run"]
    assert "pull_request.body" not in str(step.get("env"))
    assert 'gh pr view "$PR_NUMBER"' in step["run"]


def test_title_workflow_cancels_superseded_runs_per_pr():
    conc = _TITLE["concurrency"]
    assert conc["cancel-in-progress"] is True
    assert "github.event.pull_request.number" in conc["group"]


def test_title_workflow_does_not_cache_npm():
    for step in _TITLE_JOB["steps"]:
        assert "cache" not in (step.get("with") or {}), step.get("name")
        assert "cache-dependency-path" not in (step.get("with") or {}), step.get("name")


def test_docs_check_pushes_only_on_main():
    docs = yaml.safe_load((REPO / ".github/workflows/docs-check.yml").read_text())
    assert docs[True]["push"]["branches"] == ["main"]
    assert "pull_request" in docs[True]


@pytest.mark.parametrize("var", ["GUIDE_BUILD"])
@pytest.mark.parametrize(
    ("result", "passes"),
    [("success", True), ("skipped", True), ("failure", False), ("cancelled", False)],
)
def test_ci_gate_verdict_on_the_guide_jobs(var: str, result: str, passes: bool) -> None:
    """Run the gate's real shell with every other job green. Skipped is fine:
    the job runs only on same-repo PRs (a push or a fork PR skips it)."""
    step = _CI["jobs"]["summary"]["steps"][0]
    needs = {"GUIDE_BUILD": "guide-build"}[var]
    assert step["env"][var] == "${{ needs." + needs + ".result }}"
    env = dict.fromkeys(step["env"], "success")
    env |= {var: result, "EVENT_NAME": "pull_request", "PATH": "/usr/bin:/bin"}
    proc = subprocess.run(["bash", "-c", step["run"]], env=env, capture_output=True, text=True, check=False)
    assert (proc.returncode == 0) is passes, proc.stdout + proc.stderr


def test_guide_impact_never_interpolates_expressions_in_run():
    for step in _JOB["steps"]:
        assert "${{" not in step.get("run", ""), step.get("name")


def test_pr_body_and_branch_never_pass_through_step_env():
    # The runner prints every step `env:` entry in the public log header, so the
    # body (and the branch name) would be echoed there verbatim. Read both at run
    # time instead; that also lets a re-run see a body edited after the push.
    for steps in (_JOB["steps"], _CI["jobs"]["guide-build"]["steps"]):
        for step in steps:
            for value in (step.get("env") or {}).values():
                assert "pull_request.body" not in str(value)
                assert "head_ref" not in str(value)
    run = next(s["run"] for s in _JOB["steps"] if "run" in s)
    assert 'gh pr view "$PR_NUMBER"' in run
    assert "--json body" in run
    assert 'BRANCH="$GITHUB_HEAD_REF"' in run


def test_impact_script_runs_without_the_guide_secrets():
    run = next(s["run"] for s in _JOB["steps"] if "run" in s)
    assert "env -u GUIDE_READ_TOKEN -u GUIDE_REPO python3 -m scripts.guide.impact_check" in run


def test_guide_impact_does_not_name_the_guide_or_branch_in_output():
    run = next(s["run"] for s in _JOB["steps"] if "run" in s)
    for line in run.splitlines():
        if line.lstrip().startswith("echo"):
            assert "$GUIDE_REPO" not in line, line
            assert "$BRANCH" not in line, line
    assert "docs impact: could not list changed files" in run
    assert "docs impact: skipped (no guide access configured)" in run


# --- the job's real shell, with gh stubbed ----------------------------------

_FILES_CALL = 'gh api --paginate "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER/files"'


def _run_impact(
    tmp_path: Path,
    *,
    secrets: bool,
    body: str = "",
    files: str = "",
    fail: str = "",
    title: str = "fix(frontend): x",
    labels: str = "[]",
    compare: str = "0",
    repo: str = "ok",
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    """Run the Docs impact step's run script with a fake gh. `fail` names the gh call
    ("view", "files") that exits non-zero; every call is logged."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "gh.log"
    (tmp_path / "body.txt").write_text(body)
    (tmp_path / "files.txt").write_text(files)
    gh = bin_dir / "gh"
    gh.write_text(
        "#!/bin/bash\n"
        f'echo "$*" >> "{log}"\n'
        'case "$1 $2" in\n'
        f'  "pr view") [ "{fail}" = view ] && exit 1; cat "{tmp_path}/body.txt" ;;\n'
        f'  "api --paginate") [ "{fail}" = files ] && exit 1; cat "{tmp_path}/files.txt" ;;\n'
        # The guide compare call. A number is the branch's ahead_by; "404" and
        # "502" mimic gh's failure shape: the JSON error body on stdout, the
        # status on stderr, exit 1.
        # The repo probe (no /compare/ in the path): "ok" or a 404, which is what a
        # token that cannot see the private guide repo gets.
        f'  "api repos/owner/guide") [ "{repo}" = ok ] && echo 1 && exit 0; echo \'{{"message":"Not Found","status":"404"}}\'; echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;\n'
        f'  api*) case "{compare}" in\n'
        '    404) echo \'{"message":"Not Found","status":"404"}\'; echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;\n'
        '    502) echo \'{"message":"Bad Gateway","status":"502"}\'; echo "gh: Bad Gateway (HTTP 502) repos/owner/guide/compare/main...x" >&2; exit 1 ;;\n'
        f'    *) echo "{compare}" ;;\n'
        "  esac ;;\n"
        "esac\n"
    )
    gh.chmod(0o755)
    env = {
        "PATH": f"{bin_dir}:/usr/bin:/bin",
        "RUNNER_TEMP": str(tmp_path),
        "GITHUB_HEAD_REF": "feature/x",
        "GITHUB_REPOSITORY": "owner/kindred",
        "PR_NUMBER": "7",
        "GH_TOKEN": "t",
        "PR_TITLE": title,
        "PR_LABELS": labels,
    }
    if secrets:
        env |= {"GUIDE_REPO": "owner/guide", "GUIDE_READ_TOKEN": "g"}
    run = next(s["run"] for s in _JOB["steps"] if "run" in s)
    proc = subprocess.run(["bash", "-c", run], cwd=REPO, env=env, capture_output=True, text=True, check=False)
    calls = log.read_text().splitlines() if log.exists() else []
    return proc, calls


def test_no_guide_access_skips_before_reading_anything(tmp_path):
    """Dependabot gets no Actions secrets and cannot add a Docs: none line."""
    proc, calls = _run_impact(tmp_path, secrets=False, files="frontend/src/App.tsx\n")
    assert proc.returncode == 0, proc.stdout
    assert "docs impact: skipped (no guide access configured)" in proc.stdout
    assert calls == []


def test_an_unreadable_body_fails_closed(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, fail="view")
    assert proc.returncode == 1
    assert "docs impact: could not read the PR body" in proc.stdout


def test_an_unlistable_diff_fails_closed(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, body="x", fail="files")
    assert proc.returncode == 1
    assert "docs impact: could not list changed files" in proc.stdout


def test_changed_files_come_from_the_paginated_files_api(tmp_path):
    """`gh pr diff` gives up on very large PRs; the files API pages to 3,000."""
    run = next(s["run"] for s in _JOB["steps"] if "run" in s)
    assert _FILES_CALL in run
    assert "gh pr diff" not in run


def test_a_staff_visible_change_with_a_docs_none_line_passes(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, body="Docs: none — refactor only\n", files="frontend/src/App.tsx\n")
    assert proc.returncode == 0, proc.stdout
    assert "docs impact: pass" in proc.stdout


def test_a_staff_visible_change_with_no_answer_fails(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, body="no line\n", files="frontend/src/App.tsx\n")
    assert proc.returncode == 1
    assert "docs impact: FAIL" in proc.stdout


def test_a_docs_failure_annotates_how_to_fix_it(tmp_path):
    """The failing required check is now `Validate PR title`, so the step must
    say plainly that the docs answer, not the title, is what is missing. It
    replaces the annotation CI Gate printed before the move."""
    proc, _ = _run_impact(tmp_path, secrets=True, body="no line\n", files="frontend/src/App.tsx\n")
    assert proc.returncode == 1
    assert "::error::Docs impact failed" in proc.stdout
    assert "Docs: none — <reason>" in proc.stdout


def test_a_docs_pass_prints_no_error_annotation(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, body="Docs: none — refactor only\n", files="frontend/src/App.tsx\n")
    assert proc.returncode == 0, proc.stdout
    assert "::error::" not in proc.stdout


def test_the_step_reads_the_title_and_labels_from_the_event():
    """Both are public and re-run the job when they change (`edited`, `labeled`,
    `unlabeled`), so the event payload is current. The title reaches the script
    through env, never interpolated into `run:`."""
    env = _JOB["steps"][0]["env"]
    assert env["PR_TITLE"] == "${{ github.event.pull_request.title }}"
    assert env["PR_LABELS"] == "${{ toJSON(github.event.pull_request.labels.*.name) }}"
    types = _TITLE[True]["pull_request"]["types"]
    assert {"labeled", "unlabeled"} <= set(types)


def test_a_feat_with_docs_none_fails_the_step_under_its_own_annotation(tmp_path):
    proc, _ = _run_impact(
        tmp_path,
        secrets=True,
        body="Docs: none — CI guard only\n",
        files="frontend/src/kit/kitRatchet.ts\n",
        title="feat(frontend): a kit ratchet",
    )
    assert proc.returncode == 3, proc.stdout
    assert "::error title=A feat pairs a guide branch::" in proc.stdout
    assert "Docs impact failed" not in proc.stdout, "the docs answer is not what is missing"


def test_a_feat_title_starting_with_a_dash_is_not_read_as_an_option(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, body="Docs: none — x\n", files="api/x.py\n", title="--help")
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_the_override_label_passes_a_feat_in_the_step(tmp_path):
    proc, _ = _run_impact(
        tmp_path,
        secrets=True,
        body="Docs: none — x\n",
        files="frontend/src/App.tsx\n",
        title="feat(frontend): x",
        labels='["type-override"]',
    )
    assert proc.returncode == 0, proc.stdout


def test_the_feat_exit_code_is_not_argparses_usage_error_code():
    """argparse exits 2 on a bad flag; a feat verdict must not share that code."""
    from scripts.guide.impact_check import FEAT_EXIT

    assert FEAT_EXIT not in (0, 1, 2)


# --- the guide-branch lookup: no branch is a 404; anything else fails closed --
#
# It used to read every failure of the compare call as "no guide branch". A rate
# limit or an expired token then told a paired `feat` to retype itself, and a
# paired staff-visible change to add a `Docs: none` line it did not need.

FEAT_PAIRED_UI = {"body": "", "files": "frontend/src/App.tsx\n", "title": "feat(frontend): a new page"}


def test_a_guide_branch_with_commits_pairs_the_change(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, compare="2", **FEAT_PAIRED_UI)
    assert proc.returncode == 0, proc.stdout
    assert "paired guide branch has changes" in proc.stdout


def test_a_missing_guide_branch_reads_as_unpaired(tmp_path):
    """GitHub answers 404 when the branch does not exist: that is the ordinary
    unpaired case, not an error."""
    proc, _ = _run_impact(
        tmp_path, secrets=True, compare="404", body="Docs: none — tooling only\n", files="frontend/src/App.tsx\n"
    )
    assert proc.returncode == 0, proc.stdout
    assert "docs impact: pass (Docs: none line present)" in proc.stdout


def test_a_missing_guide_branch_still_fails_a_feat(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, compare="404", **FEAT_PAIRED_UI)
    assert proc.returncode == 3, proc.stdout
    assert "A feat pairs a guide branch" in proc.stdout


@pytest.mark.parametrize("files", ["frontend/src/App.tsx\n", "tests/unit/a.py\n"])
def test_an_unreadable_guide_branch_fails_closed(tmp_path, files):
    proc, _ = _run_impact(tmp_path, secrets=True, compare="502", body="", files=files, title="feat(frontend): x")
    assert proc.returncode == 1, proc.stdout
    assert "docs impact: could not read the guide branch; re-run the failed jobs" in proc.stdout
    assert "A feat pairs a guide branch" not in proc.stdout, "an API failure is not a verdict on the type"
    assert "Docs impact failed" not in proc.stdout


def test_an_unreadable_guide_branch_prints_nothing_gh_said(tmp_path):
    """gh's error text can carry the private guide repo's path; none of it is echoed."""
    proc, _ = _run_impact(tmp_path, secrets=True, compare="502", files="frontend/src/App.tsx\n")
    assert "Bad Gateway" not in proc.stdout + proc.stderr
    assert "owner/guide" not in proc.stdout + proc.stderr


def test_a_404_for_a_repo_the_token_cannot_see_fails_closed(tmp_path):
    """GitHub answers 404 for a private repo the token cannot read, the same as for a
    missing branch. Only a readable repo makes the 404 mean "no guide branch"."""
    proc, _ = _run_impact(tmp_path, secrets=True, compare="404", repo="404", **FEAT_PAIRED_UI)
    assert proc.returncode == 1, proc.stdout
    assert "docs impact: could not read the guide branch; re-run the failed jobs" in proc.stdout
    assert "A feat pairs a guide branch" not in proc.stdout


def test_a_compare_answer_that_is_not_a_number_fails_closed(tmp_path):
    proc, _ = _run_impact(tmp_path, secrets=True, compare="null", **FEAT_PAIRED_UI)
    assert proc.returncode == 1, proc.stdout
    assert "docs impact: could not read the guide branch; re-run the failed jobs" in proc.stdout
