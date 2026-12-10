#!/usr/bin/env python3
"""Did an edit to ci.yml change a section the Go jobs depend on?

`.github/workflows/ci.yml` used to sit in the `go` paths-filter whole. That
entry exists for one guarantee: a PR that edits a Go job's own definition --
the -race shard matrix, the flags, the gate, the migrations smoke test -- must
run that job, because a job that skips is counted as OK by CI Gate, and the new
definition would ship having never run (kindred#2680 is that failure, for
go-lint). But "any ci.yml edit" also meant a hadolint bump in docker-lint or a
zizmor pin ran three -race shards and the migrations job for nothing.

This compares the base and head ci.yml after YAML-parsing (so comments and
layout are not changes) and prints `<output>=true` when any of these differ:

- a top-level key other than `jobs` (on, permissions, concurrency, env, ...);
- any job whose job-level or step-level `if:` reads one of the `--gates`
  detect-changes outputs (or `--output` itself), dotted or bracketed, and every
  job such a job `needs`, transitively. The list is DERIVED from each side's
  file, never hand-kept: a Go job added later is covered the moment its gate is
  written, and a job gaining or losing such a gate is a change;
- the detect-changes outputs those jobs read, and the steps computing them
  (the go_minor step, this script's own step) and the steps those read, but not
  the paths-filter step:
  the filter strings are policed by tests/unit/scripts/test_ci_path_filters.py.

It fails OPEN -- prints true -- whenever it cannot compare: a workflow_dispatch
or unknown event, a missing or all-zero base SHA, an unreadable or unparseable
base file, a workflow shape the comparison raises on, or no YAML library. A
wrong `true` costs one Go run; a wrong `false` ships an untested Go job.

Tests: tests/unit/scripts/test_workflow_section_changed.py.
"""

from __future__ import annotations

import argparse
import re
import sys
from collections.abc import Iterable
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:  # pragma: no cover - exercised by monkeypatching `yaml` to None
    yaml = None  # type: ignore[assignment]

COMPARED_EVENTS = ("pull_request", "push")
PATHS_FILTER_ACTION = "dorny/paths-filter@"
_STEP_OUTPUT = re.compile(r"steps\.([A-Za-z0-9_-]+)\.outputs\.")
# `needs.detect-changes.outputs.X` or the bracket form `needs['detect-changes'].outputs['X']`.
_DETECT = r"needs(?:\.detect-changes|\[\s*['\"]detect-changes['\"]\s*\])\s*"


def _output_pattern(alt: str) -> re.Pattern[str]:
    # Right-hand boundary: `go` is a strict prefix of `goLint`.
    return re.compile(rf"{_DETECT}(?:\.outputs\.({alt})(?![A-Za-z0-9_-])|\.outputs\s*\[\s*['\"]({alt})['\"]\s*\])")


def _gate_pattern(names: Iterable[str]) -> re.Pattern[str]:
    return _output_pattern("|".join(re.escape(n) for n in names))


_ANY_OUTPUT = _output_pattern(r"[A-Za-z0-9_-]+")


def _needs(job: dict[str, Any]) -> list[str]:
    needs = job.get("needs") or []
    return [needs] if isinstance(needs, str) else [str(n) for n in needs]


def _ifs(job: dict[str, Any]) -> list[str]:
    steps = job.get("steps") or []
    return [str(job.get("if") or "")] + [str(st.get("if") or "") for st in steps if isinstance(st, dict)]


def gated_jobs(wf: dict[str, Any], gates: Iterable[str], output: str) -> list[str]:
    """Every job whose own `if:` or a step's `if:` reads a gate output."""
    pattern = _gate_pattern([*gates, output])
    jobs = wf.get("jobs") or {}
    return [jid for jid, job in jobs.items() if isinstance(job, dict) and any(pattern.search(e) for e in _ifs(job))]


def sections(wf: dict[str, Any], gates: Iterable[str], output: str) -> dict[str, Any]:
    """The parts of the workflow a gated job's behaviour depends on, by name."""
    gates = tuple(gates)
    out: dict[str, Any] = {f"top-level:{key}": value for key, value in wf.items() if key != "jobs"}
    jobs = wf.get("jobs") or {}
    gated = gated_jobs(wf, gates, output)
    # Plus every job a gated job needs, transitively: its outputs or artifacts
    # are the gated job's inputs. detect-changes is handled below, piece by piece.
    todo, seen = list(gated), set()
    while todo:
        jid = todo.pop()
        if jid in seen or jid == "detect-changes" or not isinstance(jobs.get(jid), dict):
            continue
        seen.add(jid)
        out[f"jobs.{jid}"] = jobs[jid]
        todo.extend(_needs(jobs[jid]))

    detect = jobs.get("detect-changes") or {}
    outputs = detect.get("outputs") or {}
    steps = {st.get("id"): st for st in detect.get("steps") or [] if isinstance(st, dict) and st.get("id")}
    read = {output}
    for jid in gated:
        read.update(a or b for a, b in _ANY_OUTPUT.findall(str(jobs[jid])))
    for name in sorted(read):
        if name not in outputs:
            continue
        out[f"detect-changes.outputs.{name}"] = outputs[name]
        # The steps computing it, and the steps THEY read, transitively.
        pending = _STEP_OUTPUT.findall(str(outputs[name]))
        while pending:
            step_id = pending.pop()
            step = steps.get(step_id)
            key = f"detect-changes.steps.{step_id}"
            if step is None or key in out or str(step.get("uses") or "").startswith(PATHS_FILTER_ACTION):
                continue
            out[key] = step
            pending.extend(_STEP_OUTPUT.findall(str(step)))
    return out


def _parse(text: str) -> dict[str, Any] | None:
    try:
        wf = yaml.safe_load(text)
    except yaml.YAMLError:
        return None
    if not isinstance(wf, dict) or not isinstance(wf.get("jobs"), dict):
        return None
    return wf


def decide(
    *,
    event: str,
    base_sha: str,
    base_text: str | None,
    head_text: str,
    gates: Iterable[str],
    output: str,
) -> tuple[bool, str]:
    """(changed, why). Anything this cannot compare is `True`."""
    if yaml is None:
        return True, "no YAML library on this runner"
    if event not in COMPARED_EVENTS:
        return True, f"event {event!r} has no base to compare against"
    sha = base_sha.strip()
    if not sha or set(sha) == {"0"}:
        return True, f"no base commit (base SHA {base_sha!r})"
    if base_text is None:
        return True, f"the base ci.yml at {sha} could not be read"
    base = _parse(base_text)
    if base is None:
        return True, f"the base ci.yml at {sha} did not parse as a workflow"
    head = _parse(head_text)
    if head is None:
        return True, "the head ci.yml did not parse as a workflow"

    gates = tuple(gates)
    try:
        before, after = sections(base, gates, output), sections(head, gates, output)
    # A workflow that parses but has a shape this did not plan for (a string
    # where a job belongs, a list as a step id) is one it cannot compare.
    # Crashing would fail detect-changes and with it all of CI.
    except Exception as exc:
        return True, f"could not compare the base and head ci.yml: {exc!r}"
    missing = object()
    changed = sorted(k for k in before.keys() | after.keys() if before.get(k, missing) != after.get(k, missing))
    if changed:
        return True, "changed: " + ", ".join(changed)
    return False, f"no Go job section changed since {sha} ({len(after)} sections compared)"


def _read(path: str) -> str | None:
    try:
        return Path(path).read_text()
    # Two clauses, not `except (A, B):`, which ruff (formatting for 3.14)
    # would rewrite to a form the runner's older system python3 cannot parse.
    except OSError:
        return None
    except UnicodeDecodeError:
        return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--event", required=True, help="github.event_name")
    parser.add_argument("--base-sha", required=True, help="the commit the base file was read from ('' if none)")
    parser.add_argument("--base-file", required=True, help="the base ci.yml; missing means unreadable")
    parser.add_argument("--head-file", required=True, help="the head ci.yml")
    parser.add_argument("--gates", required=True, help="comma-separated detect-changes outputs, e.g. go,migrations")
    parser.add_argument("--output", required=True, help="the GITHUB_OUTPUT key to print, e.g. goJobDef")
    args = parser.parse_args(argv)

    head_text = _read(args.head_file)
    if head_text is None:
        changed, why = True, f"the head file {args.head_file} could not be read"
    else:
        changed, why = decide(
            event=args.event,
            base_sha=args.base_sha,
            base_text=_read(args.base_file),
            head_text=head_text,
            gates=[g for g in args.gates.split(",") if g],
            output=args.output,
        )
    print(f"{args.output}: {str(changed).lower()} -- {why}", file=sys.stderr)
    print(f"{args.output}={str(changed).lower()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
