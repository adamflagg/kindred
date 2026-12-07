#!/usr/bin/env python3
"""Mutation gate for aid code: every mutant on a line a PR changed must die.

Owner's rule (2026-12-07): in `bunking/financial_aid/`, every mutant mutmut makes
on a line the PR adds or edits must be killed by a test, or the line must carry
`# pragma: no mutate  # <reason>`. Old gaps in untouched code are not the PR's
problem; touching a line makes it the PR's problem. String mutations are off in
`[tool.mutmut]` (they only reword messages), so this is about logic.

Running every aid mutant takes ~45 min on a CI runner, so this mutates only the
functions that contain changed lines (mutmut accepts fnmatch patterns), then
reads mutmut's own per-file `.meta` verdicts and fails on any mutant whose source
span overlaps a changed line and whose verdict is not "killed".

    python scripts/ci/mutation_gate.py --base origin/main

Read `tests/unit/scripts/test_mutation_gate.py` for the contract. The failure it
exists to prevent is a silent pass: a changed line that maps to no mutant, or a
mutant that never ran being counted as killed. Where mutmut itself makes no mutant
(a decorated function, a Protocol method), the gate cannot check the change, so it
fails it (owner, 2026-12-07): move that logic into a plain helper the gate can mutate.
"""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

SCOPE = "bunking/financial_aid/"
MUTANTS_DIR = Path("mutants")
CLASS_SEP = "ǁ"  # mutmut's CLASS_NAME_SEPARATOR

# mutmut's status_by_exit_code (mutmut/stats.py). Only these count as a kill;
# anything else -- survived, no tests, not checked, timeout, suspicious -- fails.
KILLED_EXIT_CODES = {1, 3, 37}
STATUS_BY_EXIT_CODE: dict[int | None, str] = {
    0: "survived",
    1: "killed",
    3: "killed",
    5: "no tests",
    33: "no tests",
    34: "skipped",
    36: "timeout",
    -24: "timeout",
    24: "timeout",
    152: "timeout",
    37: "caught by type check",
    None: "not checked",
}

_FILE_HEADER = re.compile(r"^\+\+\+ (?:b/)?(?P<path>.+)$")
_HUNK_HEADER = re.compile(r"^@@ -\d+(?:,\d+)? \+(?P<start>\d+)(?:,(?P<count>\d+))? @@")


@dataclass(frozen=True)
class Failure:
    key: str
    status: str
    line: int


def changed_lines(diff: str) -> dict[str, set[int]]:
    """New-side line numbers per file from `git diff -U0` output.

    A pure deletion (`+N,0`) leaves no new line, so it marks the lines either side
    of the cut (N and N+1): deleting a guard changes behaviour, and a deletion that
    marked nothing would let the gate pass a PR it never checked.
    """
    result: dict[str, set[int]] = {}
    path: str | None = None
    for line in diff.splitlines():
        header = _FILE_HEADER.match(line)
        if header:
            target = header.group("path").strip()
            path = None if target == "/dev/null" else target
            continue
        hunk = _HUNK_HEADER.match(line)
        if hunk and path is not None:
            start = int(hunk.group("start"))
            count = 1 if hunk.group("count") is None else int(hunk.group("count"))
            lines = set(range(start, start + count)) if count else {max(start, 1), start + 1}
            result.setdefault(path, set()).update(lines)
    return result


def in_scope(path: str) -> bool:
    return path.startswith(SCOPE) and path.endswith(".py")


def module_name(path: str) -> str:
    dotted = path.removesuffix(".py").replace("/", ".")
    return dotted.removesuffix(".__init__")


def _span(node: ast.AST) -> range:
    decorators = getattr(node, "decorator_list", [])
    first = min([node.lineno, *(d.lineno for d in decorators)])  # type: ignore[attr-defined]
    return range(first, node.end_lineno + 1)  # type: ignore[attr-defined]


# mutmut's own skip rules (mutmut/mutation/file_mutation.py): it never mutates a
# function with any decorator but one bare @staticmethod/@classmethod, these dunders,
# or a method of a Protocol class. A changed line in one of those has no mutant, so
# the gate cannot check it and says so rather than passing it silently.
_PLAIN_DECORATORS = {"staticmethod", "classmethod"}
_NEVER_MUTATED = {"__getattribute__", "__setattr__", "__new__"}

_Function = ast.FunctionDef | ast.AsyncFunctionDef


def _is_protocol(node: ast.ClassDef) -> bool:
    for base in node.bases:
        target = base.value if isinstance(base, ast.Subscript) else base
        if (isinstance(target, ast.Name) and target.id == "Protocol") or (
            isinstance(target, ast.Attribute) and target.attr == "Protocol"
        ):
            return True
    return False


def _mutmut_mutates(node: _Function) -> bool:
    if node.name in _NEVER_MUTATED:
        return False
    decorators = node.decorator_list
    return not decorators or (
        len(decorators) == 1 and isinstance(decorators[0], ast.Name) and decorators[0].id in _PLAIN_DECORATORS
    )


def _functions(source: str) -> list[tuple[_Function, str, str, bool]]:
    """(node, mutmut-mangled name, readable name, does mutmut mutate it) for each
    top-level function and method. A nested def is mutated as part of the function
    around it, and module- or class-level statements are not mutated at all."""
    kinds = (ast.FunctionDef, ast.AsyncFunctionDef)
    found: list[tuple[_Function, str, str, bool]] = []
    for node in ast.parse(source).body:
        if isinstance(node, kinds):
            found.append((node, f"x_{node.name}", node.name, _mutmut_mutates(node)))
        elif isinstance(node, ast.ClassDef):
            protocol = _is_protocol(node)
            for item in node.body:
                if isinstance(item, kinds):
                    mangled = f"x{CLASS_SEP}{node.name}{CLASS_SEP}{item.name}"
                    found.append((item, mangled, f"{node.name}.{item.name}", not protocol and _mutmut_mutates(item)))
    return found


def touched_functions(source: str, lines: set[int]) -> set[str]:
    """mutmut-mangled names of the functions mutmut mutates that contain `lines`:
    `x_<name>` for a module-level function, `xǁ<Class>ǁ<name>` for a method."""
    return {mangled for node, mangled, _name, mutated in _functions(source) if mutated and lines & set(_span(node))}


def unmutated_functions(source: str, lines: set[int]) -> list[tuple[int, str]]:
    """(first line, name) of each function containing `lines` that mutmut never mutates."""
    return sorted(
        (_span(node).start, name)
        for node, _mangled, name, mutated in _functions(source)
        if not mutated and lines & set(_span(node))
    )


def mutant_patterns(module: str, functions: set[str]) -> list[str]:
    return [f"{module}.{name}__mutmut_*" for name in sorted(functions)]


def failures(meta: dict[str, dict[str, object]], lines: set[int]) -> list[Failure]:
    """Mutants whose source span overlaps `lines` and whose verdict is not a kill."""
    exit_codes = meta.get("exit_code_by_key", {})
    spans = meta.get("source_span_by_key", {})
    found: list[Failure] = []
    for key, span in spans.items():
        if not isinstance(span, list) or len(span) != 4:
            continue
        start, end = int(span[0]), int(span[2])
        if not lines & set(range(start, end + 1)):
            continue
        raw = exit_codes.get(key)
        code = raw if isinstance(raw, int) else None
        if code in KILLED_EXIT_CODES:
            continue
        status = STATUS_BY_EXIT_CODE.get(code, "suspicious")
        found.append(Failure(key=key, status=status, line=start))
    return sorted(found, key=lambda f: (f.line, f.key))


def annotation(path: str, failure: Failure) -> str:
    return (
        f"::error file={path},line={failure.line}::Mutant {failure.status} on a changed line. "
        f"See it with `uv run mutmut show {failure.key}`. Add a test that kills it, or mark the line "
        "`# pragma: no mutate  # <why no test can tell>` if the mutant cannot change behaviour."
    )


def _fail_unchecked(unchecked: list[tuple[str, int, str]]) -> None:
    """Fail each changed function mutmut cannot mutate (owner, 2026-12-07: "fail on decorated,
    we're going to make helper functions as required"). A change mutmut cannot mutate is a change
    nothing checked, so its logic moves into a plain helper the gate can mutate."""
    if not unchecked:
        return
    for path, line, name in unchecked:
        print(
            f"::error file={path},line={line}::{name} changed, but mutmut never mutates it "
            "(a decorator, a Protocol, or __new__/__setattr__/__getattribute__), so the mutation "
            "gate cannot check it. Move its logic into a plain module-level helper function and "
            "call that from here; the gate mutates the helper."
        )
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("### Aid mutation gate: changed but cannot be mutated (fails)\n\n")
            for path, line, name in unchecked:
                fh.write(f"- `{path}:{line}` {name}\n")
            fh.write("\n")


def _git_diff(base: str) -> str:
    return subprocess.run(
        [
            "git",
            "diff",
            "-U0",
            "--no-color",
            "--no-renames",
            # Forced so a local diff.noprefix / diff.dstPrefix cannot move every path out of scope.
            "--src-prefix=a/",
            "--dst-prefix=b/",
            f"{base}...HEAD",
            "--",
            SCOPE,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="origin/main", help="ref the PR is compared against")
    parser.add_argument("--max-children", type=int, default=os.cpu_count() or 2)
    args = parser.parse_args(argv)

    changed = {path: lines for path, lines in changed_lines(_git_diff(args.base)).items() if in_scope(path)}
    targets: dict[str, set[int]] = {}
    patterns: list[str] = []
    unchecked: list[tuple[str, int, str]] = []
    for path, lines in sorted(changed.items()):
        source = Path(path).read_text(encoding="utf-8")
        functions = touched_functions(source, lines)
        if functions:
            targets[path] = lines
            patterns.extend(mutant_patterns(module_name(path), functions))
        unchecked.extend((path, line, name) for line, name in unmutated_functions(source, lines))
    _fail_unchecked(unchecked)
    blocked = 1 if unchecked else 0

    if not patterns:
        print("mutation gate: no changed aid function bodies; nothing to mutate.")
        return blocked
    print(f"mutation gate: {len(patterns)} function(s) in {len(targets)} file(s):")
    for pattern in patterns:
        print(f"  {pattern}")

    run = subprocess.run(
        ["mutmut", "run", "--max-children", str(args.max_children), *patterns],
        capture_output=True,
        text=True,
    )
    output = run.stdout + run.stderr
    if "Filtered for specific mutants, but nothing matches" in output:
        # Every touched function produced no mutant (all pragma'd, or nothing to mutate).
        print("mutation gate: the changed functions have no mutants; nothing to check.")
        return blocked
    if run.returncode != 0:
        print(output[-4000:])
        print("::error::mutmut itself failed (see above), so no verdict was reached.")
        return 1

    all_failures: list[tuple[str, Failure]] = []
    for path, lines in targets.items():
        meta_path = MUTANTS_DIR / f"{path}.meta"
        if not meta_path.exists():
            print(f"::error file={path}::mutmut wrote no verdicts for this file, so nothing here was checked.")
            return 1
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        all_failures.extend((path, f) for f in failures(meta, lines))

    for path, failure in all_failures:
        print(annotation(path, failure))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"### Aid mutation gate\n\n{len(all_failures)} mutant(s) not killed on changed lines.\n\n")
            for path, failure in all_failures:
                fh.write(f"- `{path}:{failure.line}` {failure.status}: `mutmut show {failure.key}`\n")
    if all_failures:
        print(f"mutation gate: {len(all_failures)} mutant(s) on changed lines were not killed.")
        return 1
    print("mutation gate: every mutant on a changed line was killed.")
    return blocked


if __name__ == "__main__":
    sys.exit(main())
