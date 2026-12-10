"""Tests for the aid mutation gate (scripts/ci/mutation_gate.py).

The gate's contract, chosen by the owner on 2026-12-07: every mutant on a line a
PR adds or edits in `bunking/financial_aid/` must be killed by a test, or the line
must carry `# pragma: no mutate` with a reason. Old gaps in untouched code are not
the PR's problem; touching a line makes it the PR's problem.

The two ways this can go wrong are both silent passes, so they get the most tests:

- a changed line that maps to no mutant name, so mutmut never mutates it
  (wrong mangled name, a method mistaken for a function, a deletion that marks
  no line); and
- a mutant that did not run, or ran without a verdict, being read as a pass.
"""

import importlib.util
import json
import os
import re
import subprocess
import sys
import textwrap
import tomllib
from pathlib import Path
from types import ModuleType

import pytest
import yaml

REPO_ROOT = Path(__file__).parents[3]
SCRIPT_PATH = REPO_ROOT / "scripts" / "ci" / "mutation_gate.py"


def _load_module() -> ModuleType:
    spec = importlib.util.spec_from_file_location("mutation_gate", SCRIPT_PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["mutation_gate"] = module
    spec.loader.exec_module(module)
    return module


gate = _load_module()


# --------------------------- changed_lines ---------------------------


def test_changed_lines_reads_the_new_side_of_each_hunk() -> None:
    diff = textwrap.dedent(
        """\
        diff --git a/bunking/financial_aid/calculator/engine.py b/bunking/financial_aid/calculator/engine.py
        --- a/bunking/financial_aid/calculator/engine.py
        +++ b/bunking/financial_aid/calculator/engine.py
        @@ -10 +10 @@ def calculate(
        -    old
        +    new
        @@ -40,0 +41,3 @@ def _round1(
        +    a
        +    b
        +    c
        """
    )
    assert gate.changed_lines(diff) == {"bunking/financial_aid/calculator/engine.py": {10, 41, 42, 43}}


def test_a_pure_deletion_marks_the_lines_either_side_of_the_cut() -> None:
    """Deleting a guard changes behaviour but leaves no new line; without this the
    deletion would map to nothing and the gate would pass a PR it never checked."""
    diff = textwrap.dedent(
        """\
        --- a/bunking/financial_aid/rules/validation.py
        +++ b/bunking/financial_aid/rules/validation.py
        @@ -185,2 +184,0 @@ def _check_income(
        -    if income.per_dependent_reduction > 0:
        -        issues.warn("income", "x", "y", "z")
        """
    )
    assert gate.changed_lines(diff) == {"bunking/financial_aid/rules/validation.py": {184, 185}}


def test_a_deleted_file_contributes_no_lines() -> None:
    diff = textwrap.dedent(
        """\
        --- a/bunking/financial_aid/old.py
        +++ /dev/null
        @@ -1,3 +0,0 @@
        -x = 1
        """
    )
    assert gate.changed_lines(diff) == {}


def test_several_files_are_kept_apart() -> None:
    diff = textwrap.dedent(
        """\
        --- a/bunking/financial_aid/a.py
        +++ b/bunking/financial_aid/a.py
        @@ -1 +1 @@
        -x
        +y
        --- a/bunking/financial_aid/b.py
        +++ b/bunking/financial_aid/b.py
        @@ -5 +5,2 @@
        -x
        +y
        +z
        """
    )
    assert gate.changed_lines(diff) == {"bunking/financial_aid/a.py": {1}, "bunking/financial_aid/b.py": {5, 6}}


# --------------------------- in_scope ---------------------------


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("bunking/financial_aid/calculator/engine.py", True),
        ("bunking/financial_aid/rules/validation.py", True),
        ("bunking/financial_aid/__init__.py", True),
        ("bunking/solver/direct_solver.py", False),
        ("tests/unit/bunking/financial_aid/test_income.py", False),
        ("bunking/financial_aid/README.md", False),
    ],
)
def test_only_aid_python_source_is_in_scope(path: str, expected: bool) -> None:
    assert gate.in_scope(path) is expected


# --------------------------- module_name ---------------------------


def test_module_name_is_the_dotted_import_path() -> None:
    assert gate.module_name("bunking/financial_aid/calculator/engine.py") == "bunking.financial_aid.calculator.engine"


def test_a_package_init_is_named_for_the_package() -> None:
    assert gate.module_name("bunking/financial_aid/rules/__init__.py") == "bunking.financial_aid.rules"


# --------------------------- touched_functions ---------------------------

SOURCE = textwrap.dedent(
    """\
    LIMIT = 3


    def top(a):
        if a > LIMIT:
            return a

        def inner(b):
            return b + 1

        return inner(a)


    class Report:
        size = 1

        def errors_in(self, section):
            return [section]

        @property
        def total(self):
            return self.size * 2


    async def fetch(x):
        return x
    """
)


def test_a_line_inside_a_module_function_names_it_the_mutmut_way() -> None:
    assert gate.touched_functions(SOURCE, {5}) == {"x_top"}


def test_a_line_inside_a_nested_function_names_the_outer_function() -> None:
    """mutmut trampolines only top-level functions and methods; a nested def is
    mutated as part of the function around it."""
    assert gate.touched_functions(SOURCE, {9}) == {"x_top"}


def test_a_line_inside_a_method_uses_the_class_separator() -> None:
    assert gate.touched_functions(SOURCE, {17}) == {"xǁReportǁerrors_in"}


def test_a_decorated_method_is_not_a_mutation_target() -> None:
    """mutmut never mutates a decorated function (bar a lone @staticmethod or
    @classmethod), so naming one would pass a PR whose change was never checked."""
    assert gate.touched_functions(SOURCE, {20}) == set()  # @property
    assert gate.touched_functions(SOURCE, {22}) == set()  # body


def test_a_changed_decorated_function_is_reported_as_unchecked() -> None:
    assert gate.unmutated_functions(SOURCE, {22}) == [(20, "Report.total")]
    assert gate.unmutated_functions(SOURCE, {20}) == [(20, "Report.total")]  # the decorator line
    assert gate.unmutated_functions(SOURCE, {19}) == []  # the blank line above it
    assert gate.unmutated_functions(SOURCE, {5, 17}) == []  # mutated functions are not unchecked


UNMUTATED_SOURCE = textwrap.dedent(
    """\
    from typing import Protocol


    class Shape(Protocol):
        def area(self) -> int:
            return 1 + 1


    class Money:
        def __new__(cls, x):
            return super().__new__(cls) if x + 1 else None

        @staticmethod
        def plain(x):
            return x + 1

        @classmethod
        def build(cls, x):
            return x + 1

        @staticmethod
        @cache
        def stacked(x):
            return x + 1
    """
)


def test_lone_staticmethod_and_classmethod_are_mutation_targets() -> None:
    assert gate.touched_functions(UNMUTATED_SOURCE, {15, 19}) == {"xǁMoneyǁplain", "xǁMoneyǁbuild"}


@pytest.mark.parametrize(
    ("line", "name"),
    [(6, "Shape.area"), (11, "Money.__new__"), (24, "Money.stacked")],
)
def test_functions_mutmut_skips_are_unchecked_not_targets(line: int, name: str) -> None:
    """A Protocol's methods, the dunders mutmut never mutates, and a function with
    any decorator beyond one bare @staticmethod/@classmethod."""
    assert gate.touched_functions(UNMUTATED_SOURCE, {line}) == set()
    [(_start, found)] = gate.unmutated_functions(UNMUTATED_SOURCE, {line})
    assert found == name


def test_the_gates_names_match_the_installed_mutmut() -> None:
    """The gate re-derives mutmut's naming and skip rules. If a mutmut bump changes
    either, every pattern would stop matching and every aid PR would pass vacuously;
    this compares the gate with what mutmut really generates."""
    file_mutation = pytest.importorskip("mutmut.mutation.file_mutation")
    source = SOURCE.replace("return x\n", "return x + 1\n").replace("return [section]", "return [section + 1]")
    every_line = set(range(1, source.count("\n") + 2))
    mutated = file_mutation.mutate_file_contents("m.py", source)
    assert {name.rsplit("__mutmut_", 1)[0] for name in mutated.mutant_names} == gate.touched_functions(
        source, every_line
    )
    mutated = file_mutation.mutate_file_contents("m.py", UNMUTATED_SOURCE)
    assert {name.rsplit("__mutmut_", 1)[0] for name in mutated.mutant_names} == gate.touched_functions(
        UNMUTATED_SOURCE, set(range(1, 30))
    )


def test_an_async_function_is_a_function() -> None:
    assert gate.touched_functions(SOURCE, {25}) == {"x_fetch"}


def test_module_and_class_level_lines_name_no_function() -> None:
    """mutmut does not mutate module- or class-level statements, so there is
    nothing to run for them."""
    assert gate.touched_functions(SOURCE, {1, 14}) == set()


# --------------------------- failures ---------------------------

KEY = "bunking.financial_aid.rules.validation.x__check_income__mutmut_{n}"


def _meta(**mutants: tuple[int | None, int]) -> dict[str, dict[str, object]]:
    """mutants: n -> (exit_code, line)."""
    return {
        "exit_code_by_key": {KEY.format(n=n[1:]): code for n, (code, _line) in mutants.items()},
        "source_span_by_key": {KEY.format(n=n[1:]): [line, 4, line, 60] for n, (_code, line) in mutants.items()},
    }


def test_a_killed_mutant_on_a_changed_line_passes() -> None:
    assert gate.failures(_meta(m1=(1, 185)), {185}) == []


def test_a_surviving_mutant_on_a_changed_line_fails() -> None:
    [failure] = gate.failures(_meta(m1=(0, 185)), {185})
    assert failure.key == KEY.format(n=1)
    assert failure.status == "survived"
    assert failure.line == 185


def test_a_surviving_mutant_on_an_untouched_line_is_not_this_prs_problem() -> None:
    assert gate.failures(_meta(m1=(0, 190)), {185}) == []


@pytest.mark.parametrize(
    ("exit_code", "status"),
    [(0, "survived"), (5, "no tests"), (33, "no tests"), (None, "not checked"), (36, "timeout"), (-11, "suspicious")],
)
def test_anything_but_a_verdict_of_killed_fails(exit_code: int | None, status: str) -> None:
    """A mutant that never ran is not a pass: reading it as one is the silent green
    this gate exists to prevent."""
    [failure] = gate.failures(_meta(m1=(exit_code, 185)), {185})
    assert failure.status == status


@pytest.mark.parametrize("exit_code", [1, 3, 37])
def test_killed_and_type_check_verdicts_pass(exit_code: int) -> None:
    assert gate.failures(_meta(m1=(exit_code, 185)), {185}) == []


def test_a_multi_line_mutant_counts_if_any_of_its_lines_changed() -> None:
    meta = {
        "exit_code_by_key": {KEY.format(n=1): 0},
        "source_span_by_key": {KEY.format(n=1): [180, 4, 186, 10]},
    }
    assert [f.line for f in gate.failures(meta, {183})] == [180]


def test_failures_are_reported_in_line_order() -> None:
    lines = [f.line for f in gate.failures(_meta(m1=(0, 190), m2=(0, 185), m3=(0, 188)), {185, 188, 190})]
    assert lines == [185, 188, 190]


# --------------------------- annotation ---------------------------


def test_annotation_points_at_the_file_and_line_and_says_how_to_fix_it() -> None:
    [failure] = gate.failures(_meta(m1=(0, 185)), {185})
    text = gate.annotation("bunking/financial_aid/rules/validation.py", failure)
    assert text.startswith("::error file=bunking/financial_aid/rules/validation.py,line=185::")
    assert "survived" in text
    assert f"mutmut show {KEY.format(n=1)}" in text
    assert "pragma: no mutate" in text


# --------------------------- main ---------------------------


def test_the_diff_forces_its_path_prefixes(monkeypatch: pytest.MonkeyPatch) -> None:
    """A local `diff.dstPrefix` or `diff.noprefix` would otherwise move every path out
    of scope, and the gate would report nothing to mutate."""
    seen: list[list[str]] = []

    class _Done:
        stdout = ""

    def fake_run(args: list[str], **_kwargs: object) -> _Done:
        seen.append(args)
        return _Done()

    monkeypatch.setattr(gate.subprocess, "run", fake_run)
    gate._git_diff("origin/main")
    assert "--src-prefix=a/" in seen[0]
    assert "--dst-prefix=b/" in seen[0]


def test_a_changed_decorated_function_fails_the_gate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    path = "bunking/financial_aid/report.py"
    (tmp_path / "bunking" / "financial_aid").mkdir(parents=True)
    (tmp_path / path).write_text(SOURCE, encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    monkeypatch.setattr(gate, "_git_diff", lambda _base: f"+++ b/{path}\n@@ -22 +22 @@\n")
    # Owner 2026-12-07: "fail on decorated, we're going to make helper functions as required."
    # mutmut cannot mutate a decorated function, so a change to one is unchecked; the fix is to
    # move its logic into a plain helper the gate can mutate.
    assert gate.main([]) == 1
    out = capsys.readouterr().out
    assert f"::error file={path},line=20::" in out
    assert "Report.total" in out
    assert "helper" in out


# --------------------------- select_mutants (F1) ---------------------------
#
# The gate used to ask mutmut for every mutant of each touched function and then
# throw away the verdicts off the changed lines: on one 40-function PR, 2,754 mutants
# ran and 946 counted. It now reads each mutant's span from mutmut's own generation
# and runs only the ones that can affect the verdict.


def test_select_mutants_keeps_only_mutants_on_changed_lines() -> None:
    meta = _meta(m1=(None, 184), m2=(None, 185), m3=(None, 185), m4=(None, 190))
    assert gate.select_mutants(meta, {185}) == [KEY.format(n=2), KEY.format(n=3)]


def test_select_mutants_uses_the_same_overlap_rule_as_failures() -> None:
    """A mutant selected here is exactly a mutant `failures` would judge, so a mutant
    the gate skips can never be one whose verdict counts."""
    meta = {
        "exit_code_by_key": {KEY.format(n=1): 0, KEY.format(n=2): 0},
        "source_span_by_key": {KEY.format(n=1): [180, 4, 186, 10], KEY.format(n=2): [190, 4, 190, 9]},
    }
    for lines in ({180}, {183}, {186}, {187}, {190}, {179, 191}):
        assert gate.select_mutants(meta, lines) == [f.key for f in gate.failures(meta, lines)]


def test_select_mutants_of_a_file_with_no_mutants_is_empty() -> None:
    assert gate.select_mutants({"exit_code_by_key": {}, "source_span_by_key": {}}, {1}) == []


# --------------------------- main: the F1 flow ---------------------------

PRICE_PATH = "bunking/financial_aid/price.py"
PRICE_MODULE = "bunking.financial_aid.price"
PRICE_SOURCE = textwrap.dedent(
    """\
    def price(a, b):
        total = a + b
        if total > 10:
            # a comment mutmut has nothing to mutate on
            return total - 1
        return total
    """
)
# name -> (start line, end line) of what mutmut would generate for PRICE_SOURCE
PRICE_MUTANTS = {
    f"{PRICE_MODULE}.x_price__mutmut_1": (2, 2),
    f"{PRICE_MODULE}.x_price__mutmut_2": (3, 3),
    f"{PRICE_MODULE}.x_price__mutmut_3": (3, 3),
    f"{PRICE_MODULE}.x_price__mutmut_4": (5, 5),
}


class FakeMutmut:
    """Stands in for mutmut: generation writes the `.meta` mutmut writes, and a run
    fills in a verdict for each mutant it was given."""

    def __init__(self, root: Path) -> None:
        self.meta_path = root / "mutants" / f"{PRICE_PATH}.meta"
        self.generate_exit = 0
        self.write_meta = True
        self.run_exit = 0
        self.run_output = ""
        self.verdict = 1
        self.drop_from_meta: set[str] = set()
        self.delete_meta_on_run = False
        self.generated_with: list[int] = []
        self.ran: list[tuple[list[str], int]] = []

    def generate(self, max_children: int) -> int:
        self.generated_with.append(max_children)
        if self.write_meta:
            self.meta_path.parent.mkdir(parents=True, exist_ok=True)
            meta = {
                "exit_code_by_key": dict.fromkeys(PRICE_MUTANTS),
                "source_span_by_key": {k: [s, 4, e, 20] for k, (s, e) in PRICE_MUTANTS.items()},
            }
            self.meta_path.write_text(json.dumps(meta), encoding="utf-8")
        return self.generate_exit

    def run(self, names: list[str], max_children: int) -> tuple[int, str]:
        self.ran.append((list(names), max_children))
        if self.delete_meta_on_run:
            self.meta_path.unlink()
        elif self.meta_path.exists():
            meta = json.loads(self.meta_path.read_text(encoding="utf-8"))
            for name in names:
                meta["exit_code_by_key"][name] = self.verdict
            for name in self.drop_from_meta:
                meta["exit_code_by_key"].pop(name, None)
                meta["source_span_by_key"].pop(name, None)
            self.meta_path.write_text(json.dumps(meta), encoding="utf-8")
        return self.run_exit, self.run_output


@pytest.fixture
def fake(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FakeMutmut:
    (tmp_path / "bunking" / "financial_aid").mkdir(parents=True)
    (tmp_path / PRICE_PATH).write_text(PRICE_SOURCE, encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    fake = FakeMutmut(tmp_path)
    monkeypatch.setattr(gate, "generate_mutants", fake.generate)
    monkeypatch.setattr(gate, "run_mutmut", fake.run)
    monkeypatch.setattr(gate, "available_cpus", lambda: 6)
    return fake


def _change(monkeypatch: pytest.MonkeyPatch, *lines: int) -> None:
    hunks = "".join(f"@@ -{n} +{n} @@\n" for n in lines)
    monkeypatch.setattr(gate, "_git_diff", lambda _base: f"+++ b/{PRICE_PATH}\n{hunks}")


def test_main_runs_the_exact_mutants_on_changed_lines_not_wildcards(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch
) -> None:
    _change(monkeypatch, 3)
    assert gate.main(["--max-children", "3"]) == 0
    [(names, max_children)] = fake.ran
    assert names == [f"{PRICE_MODULE}.x_price__mutmut_2", f"{PRICE_MODULE}.x_price__mutmut_3"]
    assert not any(ch in name for name in names for ch in "*?[")
    assert max_children == 3
    assert fake.generated_with == [3]


def test_main_passes_without_calling_mutmut_when_no_mutant_is_on_a_changed_line(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """`mutmut run` with no names runs every mutant in the package (11,588 on 2026-12-09), which
    would time the job out. A change that lands on no mutant has nothing to check."""
    _change(monkeypatch, 4)  # the comment line inside price()
    assert gate.main([]) == 0
    assert fake.generated_with == [6]
    assert fake.ran == []
    assert "no mutant" in capsys.readouterr().out


def test_main_skips_generation_when_no_changed_line_is_in_a_mutated_function(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(gate, "_git_diff", lambda _base: f"+++ b/{PRICE_PATH}\n@@ -0,0 +7 @@\n")
    (Path(PRICE_PATH)).write_text(PRICE_SOURCE + "LIMIT = 3\n", encoding="utf-8")
    assert gate.main([]) == 0
    assert fake.generated_with == []
    assert fake.ran == []


def test_main_fails_when_a_targeted_mutant_is_missing_after_the_run(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The run must report on every name the pre-pass chose. A name mutmut no longer
    knows is a mutant that never ran, not a pass."""
    _change(monkeypatch, 3)
    fake.drop_from_meta = {f"{PRICE_MODULE}.x_price__mutmut_3"}
    assert gate.main([]) == 1
    out = capsys.readouterr().out
    assert "::error" in out
    assert f"{PRICE_MODULE}.x_price__mutmut_3" in out


def test_main_fails_when_mutant_generation_fails(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    fake.generate_exit = 1
    assert gate.main([]) == 1
    assert fake.ran == []
    assert "::error" in capsys.readouterr().out


def test_main_fails_when_generation_writes_no_verdict_file(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    fake.write_meta = False
    assert gate.main([]) == 1
    assert fake.ran == []
    assert f"::error file={PRICE_PATH}::" in capsys.readouterr().out


def test_main_fails_when_mutmut_exits_nonzero(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    fake.run_exit = 1
    assert gate.main([]) == 1
    assert "mutmut itself failed" in capsys.readouterr().out


def test_main_fails_when_mutmut_matches_none_of_the_generated_names(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Before F1 "nothing matches" meant the touched functions had no mutants, and
    passed. Now the names come from mutmut's own generation, so mutmut not finding
    them means the run and the pre-pass disagree: nothing was checked."""
    _change(monkeypatch, 3)
    fake.run_exit = 1
    fake.run_output = "AssertionError: Filtered for specific mutants, but nothing matches\n"
    assert gate.main([]) == 1
    assert "::error" in capsys.readouterr().out


def test_main_fails_when_the_verdict_file_is_gone_after_the_run(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    fake.delete_meta_on_run = True
    assert gate.main([]) == 1
    assert f"::error file={PRICE_PATH}::" in capsys.readouterr().out


def test_main_fails_on_a_survivor_on_a_changed_line(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    fake.verdict = 0
    assert gate.main([]) == 1
    assert f"::error file={PRICE_PATH},line=3::Mutant survived" in capsys.readouterr().out


def test_main_fails_a_changed_file_mutmut_cannot_parse(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """mutmut copies a file libcst cannot parse unmutated, with an empty `.meta`, and only
    warns. Its changed lines would then land on no mutant and pass unchecked."""
    _change(monkeypatch, 3)
    monkeypatch.setattr(gate, "_mutmut_can_parse", lambda _source: False)
    assert gate.main([]) == 1
    assert fake.generated_with == []
    assert f"::error file={PRICE_PATH}::" in capsys.readouterr().out


def test_mutmut_can_parse_uses_libcst() -> None:
    pytest.importorskip("libcst")
    assert gate._mutmut_can_parse(PRICE_SOURCE)
    assert not gate._mutmut_can_parse("def broken(:\n")


def test_run_mutmut_runs_the_mutmut_installed_beside_this_python(monkeypatch: pytest.MonkeyPatch) -> None:
    """The same install that generated the mutants must run them. Not `python -m mutmut`,
    which mutmut warns re-executes its __main__ module."""
    seen: list[list[str]] = []

    def fake_stream(cmd: list[str]) -> tuple[int, str]:
        seen.append(cmd)
        return 0, ""

    monkeypatch.setattr(gate, "stream", fake_stream)
    gate.run_mutmut(["a.x_f__mutmut_1"], 2)
    assert seen == [[str(Path(sys.executable).parent / "mutmut"), "run", "--max-children", "2", "a.x_f__mutmut_1"]]


def test_main_prints_the_cpus_it_uses(
    fake: FakeMutmut, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    _change(monkeypatch, 3)
    assert gate.main([]) == 0
    out = capsys.readouterr().out
    assert "6 worker" in out
    assert fake.ran[0][1] == 6


# --------------------------- worker_count (F4) ---------------------------


@pytest.mark.parametrize(
    ("affinity", "cpu_max", "cap", "expected"),
    [
        (4, "max 100000", None, 4),  # a GitHub runner: no quota
        (4, None, None, 4),  # no cgroup v2 file
        (28, "800000 100000", None, 8),  # a container given 8 CPUs of a 28-thread box
        (28, "250000 100000", None, 3),  # a fractional quota rounds up
        (2, "50000 100000", None, 1),  # never below one
        (28, "max 100000", "12", 12),  # kheavy caps a heavy run's workers
        (4, "max 100000", "12", 4),  # the cap only lowers
        (28, "max 100000", "auto", 28),  # a cap that is not a number is ignored
        (28, "garbage", None, 28),
    ],
)
def test_worker_count_is_the_cpus_this_process_may_really_use(
    affinity: int, cpu_max: str | None, cap: str | None, expected: int
) -> None:
    """os.cpu_count() reports the host's 28 threads inside a container or LXC that may
    use far fewer; mutmut's own default is os.cpu_count()."""
    assert gate.worker_count(affinity=affinity, cpu_max=cpu_max, cap=cap) == expected


# --------------------------- ProgressFilter (F4) ---------------------------
#
# mutmut redraws a status line with `\r` up to ten times a second. Streamed raw into a
# CI log that is ~1-2 MB for a long run; dropped entirely, a cancelled run shows nothing.


class _Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def test_progress_filter_passes_whole_lines_through() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    assert f.feed("one\ntwo\n") == ["one", "two"]


def test_progress_filter_joins_a_line_split_across_reads() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    assert f.feed("    don") == []
    assert f.feed("e\n") == ["    done"]


def test_progress_filter_keeps_only_the_last_redraw_of_a_line() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    assert f.feed("\r⠋ Running stats\r⠙ Running stats   \r⠹ Running stats\n") == ["Running stats"]


def test_progress_filter_reports_a_long_redraw_at_most_once_per_interval() -> None:
    clock = _Clock()
    f = gate.ProgressFilter(clock=clock, interval=30.0)
    assert f.feed("\r⠋ 1/946\r⠙ 2/946") == []
    clock.now = 31.0
    assert f.feed("\r⠹ 5/946\r") == ["5/946"]
    clock.now = 40.0
    assert f.feed("\r⠸ 6/946\r") == []
    clock.now = 62.0
    assert f.feed("\r⠼ 9/946\r") == ["9/946"]


def test_progress_filter_does_not_repeat_an_unchanged_status() -> None:
    clock = _Clock()
    f = gate.ProgressFilter(clock=clock, interval=30.0)
    clock.now = 31.0
    assert f.feed("\r⠋ Running stats\r") == ["Running stats"]
    clock.now = 70.0
    assert f.feed("\r⠙ Running stats\r") == []


def test_progress_filter_bounds_the_log_of_a_long_run() -> None:
    clock = _Clock()
    f = gate.ProgressFilter(clock=clock, interval=30.0)
    lines: list[str] = []
    for i in range(12_000):  # 20 minutes of redraws at ten a second
        clock.now = i / 10
        lines += f.feed(f"\r⠋ {i}/12000 killed {i}")
    lines += f.feed("\n")
    assert 35 <= len(lines) <= 45
    assert lines[-1] == "11999/12000 killed 11999"


def test_progress_filter_close_flushes_an_unfinished_line() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    f.feed("Traceback (most recent call last)")
    assert f.close() == ["Traceback (most recent call last)"]


def test_progress_filter_close_keeps_the_last_redraw_when_output_ends_on_a_carriage_return() -> None:
    # mutmut's status printer writes "\r<status>", so a child that dies mid-run leaves
    # output ending in a redraw: the last one is how far it got, not an empty line.
    f = gate.ProgressFilter(clock=_Clock())
    f.feed("\r⠋ 1/8 killed\r⠙ 2/8 killed\r")
    assert f.close() == ["2/8 killed"]


def test_progress_filter_keeps_a_line_that_ends_in_crlf() -> None:
    # A child that writes CRLF line endings: the "\r" ends the text, it is not a redraw.
    f = gate.ProgressFilter(clock=_Clock())
    assert f.feed("error line one\r\nnext\n") == ["error line one", "next"]


def test_progress_filter_keeps_the_last_redraw_of_a_line_that_ends_in_crlf() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    assert f.feed("\r⠋ a\r⠙ b\r\n") == ["b"]


def test_progress_filter_close_of_a_bare_carriage_return_is_nothing() -> None:
    f = gate.ProgressFilter(clock=_Clock())
    f.feed("done\n\r")
    assert f.close() == []


# --------------------------- streaming a child (F4) ---------------------------


def test_stream_prints_a_childs_output_as_it_runs_and_returns_its_exit_code(
    capsys: pytest.CaptureFixture[str],
) -> None:
    code = "import sys; print('to stdout'); print('to stderr', file=sys.stderr); sys.exit(3)"
    returncode, tail = gate.stream([sys.executable, "-c", code])
    assert returncode == 3
    out = capsys.readouterr().out
    assert "to stdout" in out
    assert "to stderr" in out  # stderr is merged, not lost
    assert "to stderr" in tail


def test_stream_makes_the_child_unbuffered(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    """A child writing to a pipe buffers its prints until it exits, so a local run
    showed the generation step's lines only when it ended. CI sets this on the step;
    the gate sets it for its children so a local run streams too."""
    monkeypatch.delenv("PYTHONUNBUFFERED", raising=False)
    code = "import os; print(os.environ.get('PYTHONUNBUFFERED'))"
    returncode, tail = gate.stream([sys.executable, "-c", code])
    assert returncode == 0
    assert tail.strip() == "1"


def test_stream_stamps_lines_with_the_time_since_the_gate_started(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """One clock for the whole gate, so the stamps of the generation step and of the
    mutmut run read as one timeline."""
    monkeypatch.setattr(gate, "_STARTED", gate.time.monotonic() - 125)
    gate.stream([sys.executable, "-c", "print('hello')"])
    assert "[ 2:05] hello" in capsys.readouterr().out


# --------------------------- [tool.mutmut] (F2, F3) ---------------------------


def _mutmut_config() -> dict[str, object]:
    with (REPO_ROOT / "pyproject.toml").open("rb") as fh:
        config = tomllib.load(fh)["tool"]["mutmut"]
    assert isinstance(config, dict)
    return config


def _deselected() -> list[str]:
    args = _mutmut_config()["pytest_add_cli_args"]
    assert isinstance(args, list)
    return [args[i + 1] for i, arg in enumerate(args) if arg == "--deselect"]


@pytest.mark.parametrize(
    "node",
    [
        "tests/unit/api/services/test_aid_writes_single_path.py::test_no_aid_write_bypasses_commit_aid_writes",
        "tests/unit/api/services/test_financial_aid_says_the_dashboard.py::test_no_camperships_server_string_names_kindred",
        "tests/unit/api/services/test_financial_aid_says_the_dashboard.py::test_no_camperships_server_string_says_tick",
    ],
)
def test_repo_scanning_tests_are_kept_out_of_mutmuts_runs(node: str) -> None:
    """They scan mutmut's inflated copy of the tree (~53 s together) and are linked to
    no aid function, so no mutant ever runs them. tests-python still runs them."""
    assert node in _deselected()


def test_every_deselected_test_still_exists() -> None:
    """A renamed test silently stops matching its --deselect, and mutmut goes back to
    paying for it on every run."""
    for node in _deselected():
        path, *names = node.split("::")
        source = (REPO_ROOT / path).read_text(encoding="utf-8")
        for name in names:
            assert re.search(rf"^\s*(?:class|def) {re.escape(name)}\b", source, re.MULTILINE), node


def test_the_stats_pass_runs_under_xdist_and_the_clean_run_does_not() -> None:
    """`auto`, not a number: it follows the cores the run is given (and kheavy's cap).
    The clean run is ~10 s of tests, which xdist start-up would eat."""
    config = _mutmut_config()
    assert config["pytest_add_cli_args_stats_run"] == ["-n", "auto"]
    assert "-n" not in config.get("pytest_add_cli_args_clean_run", [])  # type: ignore[operator]
    assert "-n" not in config["pytest_add_cli_args"]  # type: ignore[operator]


# --------------------------- the CI job (F4) ---------------------------


def _gate_job() -> dict[str, object]:
    workflow = yaml.safe_load((REPO_ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
    job = workflow["jobs"]["mutation-aid"]
    assert isinstance(job, dict)
    return job


def _gate_step(name: str) -> dict[str, object]:
    steps = _gate_job()["steps"]
    assert isinstance(steps, list)
    for step in steps:
        if step.get("name") == name:
            assert isinstance(step, dict)
            return step
    raise AssertionError(f"mutation-aid has no step named {name!r}")


def test_the_gate_step_is_unbuffered() -> None:
    """Buffered, even the gate's own header appeared only when the step ended, and a
    cancelled run printed nothing at all."""
    env = _gate_step("Run the mutation gate")["env"]
    assert isinstance(env, dict)
    assert env["PYTHONUNBUFFERED"] == "1"


def test_the_gates_verdicts_are_uploaded_even_when_it_fails_or_is_cancelled() -> None:
    export = _gate_step("Export mutmut stats")
    assert export["if"] == "always()"
    assert "mutmut export-cicd-stats" in str(export["run"])
    upload = _gate_step("Upload mutmut verdicts")
    assert upload["if"] == "always()"
    assert re.fullmatch(r"actions/upload-artifact@[0-9a-f]{40}", str(upload["uses"]))
    with_ = upload["with"]
    assert isinstance(with_, dict)
    paths = str(with_["path"]).split()
    assert "mutants/**/*.meta" in paths
    assert "mutants/mutmut-cicd-stats.json" in paths
    assert with_["if-no-files-found"] == "ignore"


def test_the_gates_diagnostic_steps_cannot_fail_the_job() -> None:
    """They only keep evidence. If exporting or uploading it fails, the job (which CI
    Gate requires) must still carry the gate's own verdict."""
    for name in ("Export mutmut stats", "Upload mutmut verdicts"):
        assert _gate_step(name)["continue-on-error"] is True, name


# --------------------------- against the real mutmut (F1 c) ---------------------------

_FIXTURE_SOURCE = textwrap.dedent(
    """\
    def price(a, b):
        total = a + b
        if total > 10:
            return total - 1
        return total


    class Fees:
        def add(self, a):
            return a + 2
    """
)
_FIXTURE_TEST = textwrap.dedent(
    """\
    from bunking.financial_aid.price import Fees, price


    def test_price():
        assert price(1, 2) == 3
        assert price(10, 5) == 14
        assert price(5, 5) == 10


    def test_fees():
        assert Fees().add(1) == 3
    """
)
_FIXTURE_CONFIG = textwrap.dedent(
    """\
    [tool.mutmut]
    source_paths = ["bunking/"]
    only_mutate = ["bunking/financial_aid/*"]
    pytest_add_cli_args = ["-p", "no:cacheprovider", "-q"]
    pytest_add_cli_args_test_selection = ["tests/"]
    """
)


def _clean_env() -> dict[str, str]:
    """The outer pytest's own variables (xdist worker ids, the current test) must not
    leak into the inner mutmut, which runs pytest itself."""
    return {
        k: v for k, v in os.environ.items() if not k.startswith(("PYTEST_", "COV_CORE_")) and k != "MUTANT_UNDER_TEST"
    }


def test_the_pre_pass_names_are_exactly_the_mutants_mutmut_then_runs(tmp_path: Path) -> None:
    """The pre-pass reads names out of mutmut's generation; the run is given those names
    and judges them. If mutmut keyed them differently (a module path, an `__init__`, the
    class separator), the run would match nothing or something else, so pin it against
    the installed mutmut on a real project."""
    pytest.importorskip("mutmut")
    aid = tmp_path / "bunking" / "financial_aid"
    aid.mkdir(parents=True)
    (tmp_path / "bunking" / "__init__.py").write_text("", encoding="utf-8")
    (aid / "__init__.py").write_text("", encoding="utf-8")
    (aid / "price.py").write_text(_FIXTURE_SOURCE, encoding="utf-8")
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "test_price.py").write_text(_FIXTURE_TEST, encoding="utf-8")
    (tmp_path / "pyproject.toml").write_text(_FIXTURE_CONFIG, encoding="utf-8")
    env = _clean_env()

    generated = subprocess.run(
        [sys.executable, str(SCRIPT_PATH), "--generate-only", "--max-children", "2"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert generated.returncode == 0, generated.stdout + generated.stderr
    meta_path = tmp_path / "mutants" / "bunking" / "financial_aid" / "price.py.meta"
    before = json.loads(meta_path.read_text(encoding="utf-8"))
    names = gate.select_mutants(before, {3, 10})
    assert names, "the fixture's changed lines must carry mutants"
    assert any("ǁFeesǁadd" in name for name in names)
    assert len(names) < len(before["source_span_by_key"])

    ran = subprocess.run(
        [str(Path(sys.executable).parent / "mutmut"), "run", "--max-children", "2", *names],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert ran.returncode == 0, ran.stdout[-3000:] + ran.stderr[-3000:]
    after = json.loads(meta_path.read_text(encoding="utf-8"))
    judged = {key for key, code in after["exit_code_by_key"].items() if code is not None}
    assert judged == set(names)
    assert set(after["source_span_by_key"]) == set(before["source_span_by_key"])
