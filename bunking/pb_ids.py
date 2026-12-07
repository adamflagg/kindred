"""PocketBase record ids, and the types every record-id parameter uses.

A PocketBase record id is 15 characters of [a-z0-9]: the default id field, which no Kindred migration customises.

Why the type matters: the SDK builds ``/api/collections/<c>/records/`` + ``quote(id)``, and ``quote`` keeps '.'.
httpx then removes dot segments, so an id of '..' (a path segment of ``%2E%2E``, which Starlette decodes) turns
``records/..`` into the collection's own endpoint. On FastAPI's superuser client, that is a collection-schema read,
update or delete. Typing a parameter ``PBRecordId`` refuses such an id with a 422 before the route runs.
``SuperuserPocketBase`` refuses it again at the wire, so a route that forgets the type still cannot reach a
collection endpoint.

Type the parameters of a route's dependencies too. FastAPI runs a dependency before it validates the route's own
parameters, so a dependency that takes the same id as a bare ``str`` is called with '..'.
"""

import re
from typing import Annotated, Final

from pydantic import StringConstraints

PB_RECORD_ID_PATTERN: Final = r"^[a-z0-9]{15}$"
_PB_RECORD_ID: Final = re.compile(PB_RECORD_ID_PATTERN)

PBRecordId = Annotated[str, StringConstraints(pattern=PB_RECORD_ID_PATTERN)]
"""A PocketBase record id, for a path, query or body parameter."""

SolverRunKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
"""A solver run or sweep key: an id the API minted for its in-memory registry (a uuid4, ``run_<hex>``,
``sweep_<hex>``) or a ``solver_runs`` record id. Never a dot or a slash."""


def is_pb_record_id(value: object) -> bool:
    """True when ``value`` is a PocketBase record id."""
    return isinstance(value, str) and _PB_RECORD_ID.fullmatch(value) is not None
