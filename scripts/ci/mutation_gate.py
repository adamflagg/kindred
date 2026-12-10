#!/usr/bin/env python3
"""Mutation gate for aid code: every mutant on a line a PR changed must die.

Owner's rule (2026-12-07): in `bunking/financial_aid/`, every mutant mutmut makes
on a line the PR adds or edits must be killed by a test, or the line must carry
`# pragma: no mutate  # <reason>`. Old gaps in untouched code are not the PR's
problem; touching a line makes it the PR's problem. String mutations are off in
`[tool.mutmut]` (they only reword messages), so this is about logic.

The whole aid package is over 11,000 mutants, far more than a CI job can run, so the gate
runs only the mutants that can decide its verdict:

1. find the functions that contain changed lines (none: nothing to check, pass);
2. generate the mutants with mutmut's own code and config (`--generate-only`, run as a
   child process), which writes each mutant's source span to `mutants/<file>.meta`
   before any test runs;
3. pick the mutants whose span overlaps a changed line (none: pass without calling
   mutmut, because `mutmut run` given no names runs every mutant);
4. `mutmut run` exactly those names, streaming its output;
5. read mutmut's verdicts back from the same `.meta` files and fail on any mutant whose
   span overlaps a changed line and whose verdict is not "killed", or on any chosen
   name mutmut no longer knows.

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
import codecs
import contextlib
import io
import json
import math
import os
import re
import subprocess
import sys
import time
from collections import deque
from collections.abc import Callable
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


def _on_changed_lines(meta: dict[str, dict[str, object]], lines: set[int]) -> list[tuple[str, int]]:
    """(key, first line) of each mutant whose source span overlaps `lines`. The one
    overlap rule: what the gate runs (`select_mutants`) and what it judges (`failures`)."""
    found: list[tuple[str, int]] = []
    for key, span in meta.get("source_span_by_key", {}).items():
        if not isinstance(span, list) or len(span) != 4:
            continue
        start, end = int(span[0]), int(span[2])
        if lines & set(range(start, end + 1)):
            found.append((key, start))
    return found


def select_mutants(meta: dict[str, dict[str, object]], lines: set[int]) -> list[str]:
    """The mutants worth running: those on a changed line. A mutant elsewhere in a
    touched function cannot change the verdict, and a survivor there costs a full
    run of every test linked to the function (~11 s on the calculator hubs)."""
    return sorted(key for key, _line in _on_changed_lines(meta, lines))


def failures(meta: dict[str, dict[str, object]], lines: set[int]) -> list[Failure]:
    """Mutants whose source span overlaps `lines` and whose verdict is not a kill."""
    exit_codes = meta.get("exit_code_by_key", {})
    found: list[Failure] = []
    for key, start in _on_changed_lines(meta, lines):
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


def _mutmut_can_parse(source: str) -> bool:
    """Whether mutmut can mutate this file at all. mutmut parses with libcst, and a file
    libcst rejects is copied unmutated with an empty `.meta` and only a warning, so every
    changed line in it would land on no mutant and pass unchecked."""
    import libcst  # noqa: PLC0415  (mutmut's own parser; only needed when a file changed)

    try:
        libcst.parse_module(source)
    except libcst.ParserSyntaxError:
        return False
    return True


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


# --------------------------- cores ---------------------------

_CGROUP_CPU_MAX = Path("/sys/fs/cgroup/cpu.max")


def worker_count(*, affinity: int, cpu_max: str | None, cap: str | None) -> int:
    """The workers this process can really keep busy.

    `os.cpu_count()` (mutmut's own default) is the host's count: 28 inside this repo's
    LXC, or inside a container given 8 of them. Start from the CPUs the process may be
    scheduled on, lower that to a cgroup v2 CPU quota (`cpu.max`, "<quota> <period>" or
    "max <period>"), then to `PYTEST_XDIST_AUTO_NUM_WORKERS`, which kheavy sets to cap a
    heavy run's workers on a shared box.
    """
    count = affinity
    parts = (cpu_max or "").split()
    if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit() and int(parts[1]) > 0:
        count = min(count, math.ceil(int(parts[0]) / int(parts[1])))
    if cap is not None and cap.strip().isdigit():
        count = min(count, int(cap))
    return max(count, 1)


def available_cpus() -> int:
    try:
        affinity = len(os.sched_getaffinity(0))
    except AttributeError:  # not Linux
        affinity = os.cpu_count() or 2
    try:
        cpu_max: str | None = _CGROUP_CPU_MAX.read_text(encoding="utf-8")
    except OSError:
        cpu_max = None
    return worker_count(affinity=affinity, cpu_max=cpu_max, cap=os.environ.get("PYTEST_XDIST_AUTO_NUM_WORKERS"))


# --------------------------- streaming mutmut ---------------------------

_SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"


def _status_text(segment: str) -> str:
    return segment.strip().lstrip(_SPINNER).strip()


class ProgressFilter:
    """Turns a child's raw output into log lines.

    mutmut redraws one status line with `\r` up to ten times a second (the spinner while
    tests run, then "done/total killed survived ..." for the mutants). Streamed raw, a
    long run adds 1-2 MB of log; hidden, a cancelled run shows nothing. Keep each whole
    line as the terminal would show it (its last redraw), and report a redraw still in
    progress at most once per `interval` seconds, and only when it changed.
    """

    def __init__(self, *, clock: Callable[[], float] = time.monotonic, interval: float = 30.0) -> None:
        self._clock = clock
        self._interval = interval
        self._pending = ""
        self._status = ""  # the last complete redraw of the unfinished line
        self._last_emitted = ""
        self._last_emit_at = clock()

    def feed(self, text: str) -> list[str]:
        out: list[str] = []
        *lines, self._pending = (self._pending + text).split("\n")
        for line in lines:
            if "\r" in line:
                # The last non-empty redraw: a line ending "\r\n" (CRLF, or a redraw then a
                # newline) ends with an empty segment, which is not what the terminal shows.
                redraws = [_status_text(segment) for segment in line.split("\r")]
                final = next((text for text in reversed(redraws) if text), self._status)
                self._status = ""
                if final and final != self._last_emitted:
                    out.append(self._emit(final))
            else:
                self._status = ""
                out.append(line)
        if "\r" in self._pending:
            *done, self._pending = self._pending.split("\r")
            self._pending = "\r" + self._pending
            for segment in reversed(done):
                if _status_text(segment):
                    self._status = _status_text(segment)
                    break
            now = self._clock()
            if self._status and self._status != self._last_emitted and now - self._last_emit_at >= self._interval:
                out.append(self._emit(self._status))
        return out

    def close(self) -> list[str]:
        rest, self._pending = self._pending, ""
        if not rest:
            return []
        if "\r" not in rest:
            return [rest]
        # Output that ends mid-redraw (a child that died): its last redraw is how far it got.
        final = _status_text(rest.rsplit("\r", 1)[1]) or self._status
        return [final] if final and final != self._last_emitted else []

    def _emit(self, status: str) -> str:
        self._last_emitted = status
        self._last_emit_at = self._clock()
        return status


_STARTED = time.monotonic()


def stream(cmd: list[str]) -> tuple[int, str]:
    """Run `cmd` with stderr merged into stdout, printing its output as it comes, each
    line stamped with the time since the gate started. The child runs unbuffered, or its
    prints would wait in a pipe buffer until it exits. Returns the exit code and the
    last 200 lines."""
    tail: deque[str] = deque(maxlen=200)
    progress = ProgressFilter()
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")

    def emit(lines: list[str]) -> None:
        stamp = time.monotonic() - _STARTED
        for line in lines:
            tail.append(line)
            print(f"[{int(stamp // 60):2d}:{int(stamp % 60):02d}] {line}", flush=True)

    env = os.environ | {"PYTHONUNBUFFERED": "1"}
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env) as child:
        assert child.stdout is not None
        while chunk := os.read(child.stdout.fileno(), 65536):
            emit(progress.feed(decoder.decode(chunk)))
        emit(progress.feed(decoder.decode(b"", final=True)) + progress.close())
    return child.returncode, "\n".join(tail)


def generate_mutants(max_children: int) -> int:
    """Generate every mutant with mutmut's own code and config, in a child process (mutmut
    keeps global state and edits sys.path). Returns the child's exit code."""
    return stream(
        [sys.executable, str(Path(__file__).resolve()), "--generate-only", "--max-children", str(max_children)]
    )[0]


def run_mutmut(names: list[str], max_children: int) -> tuple[int, str]:
    # The mutmut installed beside this Python, the one `generate_mutants` used: a different
    # mutmut first on PATH could name the mutants differently. Not `python -m mutmut`, which
    # mutmut warns re-executes its __main__ module.
    mutmut = str(Path(sys.executable).parent / "mutmut")
    return stream([mutmut, "run", "--max-children", str(max_children), *names])


def _generate_here(max_children: int) -> int:
    """Mutant generation exactly as `mutmut run` does it (mutmut 3.10 `_run`), and nothing
    else: no stats pass, no tests. `mutmut run` afterwards finds every mutated file newer
    than its source, keeps it and its `.meta`, so both see the same mutants."""
    # Imported here: only this child needs mutmut. mutmut.__main__ also picks the fork
    # start method that mutmut's generation workers expect.
    from mutmut.__main__ import create_mutants, store_lines_covered_by_tests  # noqa: PLC0415
    from mutmut.configuration import config, get_mutants_dir  # noqa: PLC0415
    from mutmut.mutation.trampoline import set_mutant_under_test  # noqa: PLC0415
    from mutmut.utils.file_utils import copy_also_copy_files, copy_src_dir, setup_source_paths  # noqa: PLC0415

    set_mutant_under_test("mutant_generation")
    config()
    os.makedirs(get_mutants_dir(), exist_ok=True)
    copy_src_dir()
    copy_also_copy_files()
    setup_source_paths()
    store_lines_covered_by_tests()
    with contextlib.redirect_stdout(io.StringIO()):  # one line per source file; errors raise
        stats = create_mutants(max_children)
    print(f"mutation gate: generated mutants ({stats.mutated} files mutated, {stats.unmodified} unchanged).")
    return 0


# --------------------------- the gate ---------------------------


def _load_meta(path: str) -> dict[str, dict[str, object]] | None:
    meta_path = MUTANTS_DIR / f"{path}.meta"
    if not meta_path.exists():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    assert isinstance(meta, dict)
    return meta


def _say(message: str) -> None:
    print(message, flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="origin/main", help="ref the PR is compared against")
    parser.add_argument(
        "--max-children", type=int, default=None, help="mutmut workers (default: the CPUs this process may use)"
    )
    parser.add_argument("--generate-only", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    max_children: int = args.max_children or available_cpus()
    if args.generate_only:
        return _generate_here(max_children)

    changed = {path: lines for path, lines in changed_lines(_git_diff(args.base)).items() if in_scope(path)}
    targets: dict[str, set[int]] = {}
    functions_by_path: dict[str, set[str]] = {}
    unchecked: list[tuple[str, int, str]] = []
    unparsed = False
    for path, lines in sorted(changed.items()):
        source = Path(path).read_text(encoding="utf-8")
        functions = touched_functions(source, lines)
        if functions and not _mutmut_can_parse(source):
            _say(
                f"::error file={path}::mutmut's parser (libcst) cannot read this file, so mutmut makes no "
                "mutant in it and the gate cannot check its changed lines."
            )
            unparsed = True
            continue
        if functions:
            targets[path] = lines
            functions_by_path[path] = functions
        unchecked.extend((path, line, name) for line, name in unmutated_functions(source, lines))
    _fail_unchecked(unchecked)
    blocked = 1 if unchecked or unparsed else 0

    if not targets:
        _say("mutation gate: no changed aid function bodies; nothing to mutate.")
        return blocked
    _say(
        f"mutation gate: {sum(map(len, functions_by_path.values()))} function(s) in {len(targets)} file(s); "
        f"{max_children} worker(s) (os.cpu_count() says {os.cpu_count()})."
    )

    if generate_mutants(max_children) != 0:
        _say("::error::mutmut could not generate the mutants (see above), so no verdict was reached.")
        return 1
    names_by_path: dict[str, list[str]] = {}
    for path, lines in targets.items():
        meta = _load_meta(path)
        if meta is None:
            _say(
                f"::error file={path}::mutmut generated no mutants file for this changed file, so nothing here was checked."
            )
            return 1
        module = module_name(path)
        prefixes = tuple(f"{module}.{function}__mutmut_" for function in functions_by_path[path])
        in_functions = sum(1 for key in meta.get("source_span_by_key", {}) if key.startswith(prefixes))
        names_by_path[path] = select_mutants(meta, lines)
        _say(
            f"  {path}: {len(names_by_path[path])} of the {in_functions} mutants in its changed functions are on changed lines"
        )
        for function in sorted(functions_by_path[path]):
            _say(f"    {module}.{function}")

    names = [name for path in targets for name in names_by_path[path]]
    if not names:
        _say("mutation gate: no mutant lands on a changed line; nothing to check.")
        return blocked
    _say(f"mutation gate: running {len(names)} mutant(s).")

    returncode, output = run_mutmut(names, max_children)
    if "Filtered for specific mutants, but nothing matches" in output:
        _say("::error::mutmut matched none of the mutants it had just generated, so nothing was checked.")
        return 1
    if returncode != 0:
        _say("::error::mutmut itself failed (see above), so no verdict was reached.")
        return 1

    all_failures: list[tuple[str, Failure]] = []
    for path, lines in targets.items():
        meta = _load_meta(path)
        if meta is None:
            _say(f"::error file={path}::mutmut wrote no verdicts for this file, so nothing here was checked.")
            return 1
        missing = sorted(set(names_by_path[path]) - set(meta.get("exit_code_by_key", {})))
        if missing:
            _say(
                f"::error file={path}::{len(missing)} mutant(s) the gate ran are missing from mutmut's verdicts, "
                f"so they were never checked: {', '.join(missing[:10])}"
            )
            return 1
        all_failures.extend((path, f) for f in failures(meta, lines))

    for path, failure in all_failures:
        _say(annotation(path, failure))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"### Aid mutation gate\n\n{len(all_failures)} mutant(s) not killed on changed lines.\n\n")
            for path, failure in all_failures:
                fh.write(f"- `{path}:{failure.line}` {failure.status}: `mutmut show {failure.key}`\n")
    if all_failures:
        _say(f"mutation gate: {len(all_failures)} mutant(s) on changed lines were not killed.")
        return 1
    _say("mutation gate: every mutant on a changed line was killed.")
    return blocked


if __name__ == "__main__":
    sys.exit(main())
