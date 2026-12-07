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
import sys
import textwrap
from pathlib import Path
from types import ModuleType

import pytest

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


def test_a_decorated_method_is_found_from_its_decorator_line_too() -> None:
    assert gate.touched_functions(SOURCE, {20}) == {"xǁReportǁtotal"}  # @property
    assert gate.touched_functions(SOURCE, {22}) == {"xǁReportǁtotal"}  # body
    assert gate.touched_functions(SOURCE, {19}) == set()  # the blank line above it


def test_an_async_function_is_a_function() -> None:
    assert gate.touched_functions(SOURCE, {25}) == {"x_fetch"}


def test_module_and_class_level_lines_name_no_function() -> None:
    """mutmut does not mutate module- or class-level statements, so there is
    nothing to run for them."""
    assert gate.touched_functions(SOURCE, {1, 14}) == set()


def test_mutant_patterns_cover_every_mutant_of_each_touched_function() -> None:
    patterns = gate.mutant_patterns("bunking.financial_aid.rules.validation", {"x__check_income", "xǁRǁf"})
    assert patterns == [
        "bunking.financial_aid.rules.validation.x__check_income__mutmut_*",
        "bunking.financial_aid.rules.validation.xǁRǁf__mutmut_*",
    ]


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
