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
mutant that never ran being counted as killed.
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


def touched_functions(source: str, lines: set[int]) -> set[str]:
    """mutmut-mangled names of the top-level functions and methods containing `lines`.

    mutmut trampolines only module-level functions (`x_<name>`) and methods
    (`xǁ<Class>ǁ<name>`); a nested def is mutated as part of the function around
    it, and module- or class-level statements are not mutated at all.
    """
    functions = (ast.FunctionDef, ast.AsyncFunctionDef)
    names: set[str] = set()
    for node in ast.parse(source).body:
        if isinstance(node, functions) and lines & set(_span(node)):
            names.add(f"x_{node.name}")
        elif isinstance(node, ast.ClassDef):
            for item in node.body:
                if isinstance(item, functions) and lines & set(_span(item)):
                    names.add(f"x{CLASS_SEP}{node.name}{CLASS_SEP}{item.name}")
    return names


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


def _git_diff(base: str) -> str:
    return subprocess.run(
        ["git", "diff", "-U0", "--no-color", "--no-renames", f"{base}...HEAD", "--", SCOPE],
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
    for path, lines in sorted(changed.items()):
        functions = touched_functions(Path(path).read_text(encoding="utf-8"), lines)
        if functions:
            targets[path] = lines
            patterns.extend(mutant_patterns(module_name(path), functions))

    if not patterns:
        print("mutation gate: no changed aid function bodies; nothing to mutate.")
        return 0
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
        return 0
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
    return 0


if __name__ == "__main__":
    sys.exit(main())
