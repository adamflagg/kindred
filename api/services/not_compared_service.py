"""The facts of the note two seasons beside each other carry when one of them cancelled a session."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Any

from api.schemas.not_compared import SeasonsNotCompared
from api.services.season_pairing import seasons_not_compared
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import Picked


async def read_not_compared(
    repo: Any, year: int, other_year: int, session_types: Sequence[str] | None, picked: Picked
) -> SeasonsNotCompared:
    """``seasons_not_compared`` from the repository. ``picked`` is of ``year``."""
    mine, theirs, lineages = await asyncio.gather(
        repo.fetch_sessions(year), repo.fetch_sessions(other_year), load_session_lineages(repo)
    )
    return seasons_not_compared({year: mine, other_year: theirs}, year, other_year, session_types, picked, lineages)
