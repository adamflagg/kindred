# bunking/

Core Python package: solver, data processing, satisfaction policy, social graphs, RBAC, geo, config. `api/` is a thin HTTP layer over this.

## Modules

| Module | Purpose |
|--------|---------|
| `solver/` | OR-Tools CP-SAT model — see `bunking/solver/CLAUDE.md` |
| `sync/bunk_request_processor/` | CSV → AI parse → name resolution → disposition pipeline |
| `satisfaction/` | Single source of truth for "is request X satisfied?" — RequestBucket policy, predicates, aggregation |
| `metrics/` | Empty stub (`__all__ = []`). Analytics live in `api/services/` (`metrics_repository.py`, `metrics_sql_repository.py`, `historical_service.py`, `registration_service.py`, …) |
| `financial_aid/` | Camperships domain logic — calculator, decisions, rules, scenarios, reports, `change_log.py` |
| `session_order.py` | The one app-wide order sessions are listed in (summer, then quests, TLI, SCIT, …) |
| `graph/` | Social graph construction + caching — `SocialGraphBuilder` is the public API |
| `rbac/` | FastAPI permission dependencies (Go has its own `pocketbase/rbac/`) |
| `geo_normalizer/` | City/state normalization against `uscities.csv`; school and synagogue names against their lists (`names.py` decides when two answers are one place; `school_levels.py` when a school typed without its level, or by a short name, is the listed one near the camper, and which of several schools of one name the map draws; `shared_congregations.py` which "Temple Isaiah" a family means) |
| `config/` | `ConfigLoader` — reads the PocketBase `config` table |
| `models_v2.py` | `DirectSolver*` dataclasses — solver I/O contract |
| `bunking_validator.py` | Analyzes assignments; consumed by `api/routers/validation.py` |
| `auth_middleware.py` / `jwt_auth.py` | PocketBase JWT verification for FastAPI |
| `pocketbase_batch.py` | `send_batch`: several PocketBase writes in ONE transaction via `/api/batch`. Use it, not the SDK's `create_batch()`, which is broken against our server (#2865) |
| `financial_aid/change_log.py` | `commit_aid_writes`: every `aid_*` write commits with its `aid_change_log` row in one batch |

## Where business logic lives

**Here, not in `api/`.** Routers should be thin: parse input, call into `bunking/`, return shape. Logic in a router is a smell — extract.

## Python conventions

- **Python 3.14+**, invoke via `uv run <cmd>`. Verify the interpreter with `uv run python` — NOT the system `python3` (often 3.12, which can misflag valid 3.14 syntax).
- **mypy strict mode** — `pyproject.toml` runs mypy with `strict = true`. All new Python must be fully type-annotated; pre-push fails otherwise. Invoke it the way the hook and CI do: `uv run mypy . --explicit-package-bases`. **The flag is not optional** — without it mypy cannot resolve cross-package imports in this layout, so a bare `uv run mypy .` reports errors the gates do not.
- **Line length 120** — configured in `ruff.toml`, enforced by `ruff format`.

## Logging

```python
from bunking.logging_config import configure_logging, get_logger
logger = get_logger(__name__)
```

Format: `2026-01-06T14:05:52Z [bunking] LEVEL message key=value...`. `LOG_LEVEL=INFO` (default) suppresses noise; `DEBUG` for verbose.

**At INFO and above, name a person by CampMinder ID — never a name or the text a family wrote.** Production runs INFO, and container logs (plus the solver's persisted run logs under `logs/solver/`) sit outside the app's RBAC. Names belong at DEBUG or in the database. `tests/unit/test_log_pii_guard.py` enforces it, including every `ConstraintLogger` record; the uvicorn access log redacts free-text query values (`?q=`, `?search=`, …) via `AccessLogQueryRedactionFilter`. As a catch-all, every handler `configure_logging` installs redacts the values of `SENSITIVE_QUERY_PARAMS` (including PocketBase's `filter`) in the finished line, traceback included, so a failed name search's error URL is safe to log; a handler added after `configure_logging` must call `install_sensitive_query_redaction()`. Solver run logs are pruned after `SOLVER_LOG_RETENTION_DAYS` (30) each time a new one is written.

## Tests

```bash
uv run pytest tests/                                # all (CI markers respected)
uv run pytest tests/path/test_file.py::test_name    # single
uv run pytest tests/ -k "keyword"                   # by keyword
```

See `tests/CLAUDE.md` for marker semantics (some tests are skipped in CI).

## Domain references

- `docs/architecture/sync-layer.md` — read before touching sync jobs
- `docs/architecture/bunk-request-pipeline.md` — CSV upload, AI parse, name resolution
- `docs/architecture/metrics-module.md` — adding/modifying metrics
- `docs/architecture/session-types.md` — sessions, bunking, AG logic
