"""The who-pays proof and speed check for PR 2, the readers switch (who-pays spec §5a, §6 "The proof", §8).

Run against two stacks on the SAME production copy: one on main (before) and one on the PR 2 branch (after).

    uv run python scripts/financial_aid/who_pays_proof.py snapshot --base http://localhost:<caddy port> \\
        --out <before.json> [--sync] [--years 2017-2027] [--time-years 2026,2027] [--label before]
    uv run python scripts/financial_aid/who_pays_proof.py diff <before.json> <after.json> \\
        --allow old-incentive-type,undecided-in-needs-attention,... [--summary]

`snapshot` reads, for every season with aid postings: the Requests grid (each request's priced award), Rounds &
budget and the Remaining line (Posted / Remaining per pool), the Ledger summary (old family cells and fund cells),
net totals, Money › Ledger (both columns and the lines behind each), Reports › Development (need/incentive split,
summer-age lines, per-funder rows), Reports › Funding sources, Money › Sources, the grantor directory, the Grants
register (offsets per request, Needs attention, Expected, sole-camper ties), the household page of every household
with a grant, To place, Today, This week and Season › History's chip counts; and from PocketBase, every posting's
attribution (person, session, request, level, method), the who-pays tables (aid_sources, aid_fund_terms) and each
posting's stamped funder type (kept as `ref_funder_type`, read by the allow rules and never compared). Then it times
the Requests grid, Money › Ledger, Money › Sources, Funding sources, the register and Development: warm (one priming
read, then --warm-runs timed reads) and then cold (--cold-runs times: clear the API's season caches, then one read).

`--sync` first runs the aid_postings sync for each season (POST /api/custom/sync/aid-postings?year=Y, the job's own
route) and waits for each to finish, so the posting attribution is the code under test's own. It reads
financial_transactions from the running PocketBase only: no CampMinder call and no CampMinder credentials. It writes the
local copy's aid_postings (and the automatic Posted ticks a finished aid sync makes), as a nightly run would.

A read that answers an error stops the snapshot, unless `--allow-missing <section>` names it: then it is kept as a
failed read, which `diff` always reports UNEXPLAINED (even the same error on both sides). A timed read that fails fails
its timing. `--base` must be this machine (localhost / 127.0.0.1) unless `--i-know-this-is-not-local`.

`diff` prints every difference with the rule that explains it, or UNEXPLAINED, and the timing check. It exits 1 on
any unexplained difference or a timing past §5a (a warm read slower by more than max(10%, 50 ms) of its median; a cold
build slower by more than 20% of its median), 2 on bad arguments, 0 otherwise. Each `--allow` rule (RULES below) names
the snapshot paths it may touch and why; rows a rule scopes to (an old-incentive-type line, a not-aid description, ...)
are found from the snapshots' own PocketBase data, never by a name. A posting's person_cm_id on one side only (a
snapshot taken before the script read it) is shown as person-cm-id-read, not as a move.

Login. FastAPI refuses a PocketBase superuser token, so the script needs a staff user's token. It logs in as the
PocketBase superuser (POCKETBASE_ADMIN_EMAIL / POCKETBASE_ADMIN_PASSWORD from the environment or the working
directory's .env, the dev defaults otherwise, as scripts/utils/auth.py) for the PocketBase reads, then, unless WHO_PAYS_PROOF_TOKEN (or --token) gives a users token,
impersonates a users record (PocketBase's superuser-only impersonate route; it writes one audit row on the local copy):
the one whose email is WHO_PAYS_PROOF_USER (or --as-user), else the earliest-created admin. Use the same user for both
snapshots: Today and This week follow the reader's permissions. Never AUTH_MODE=bypass.

A snapshot holds real names and CampMinder ids: write it outside the repository (docs/plans/ is gitignored) and paste
only `diff --summary` into a PR.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys
import time
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final, Protocol
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # the repo root, so `api` imports when run as a script

from api.utils.pb_filters import pb_escape

# --------------------------------------------------------------------------------------------- the diff


class _Missing:
    """A path present on one side only."""

    def __repr__(self) -> str:
        return "(absent)"


MISSING: Final = _Missing()

# Never compared: when a row was logged or recorded differs between two runs on the same copy, and the copies stamped
# on a posting (ref_*) are read by the rules only. The sections below `seasons` and the top-level who-pays tables are
# compared; meta and timings are not.
IGNORED_KEYS: Final = frozenset({"at", "created", "updated", "operation_id", "figures_on"})
IGNORED_PREFIX: Final = "ref_"
COMPARED_TOP: Final = ("sources", "fund_terms", "seasons")

# How a list's rows are keyed, tried in order: the first field set every row on both sides carries, unique on each
# side, names the rows (values joined by "|"). A list of scalars is keyed by value (order-free) when unique. Any other
# list falls back to its position ("#3"), which reports a reorder as a change rather than hiding one.
LIST_KEYS: Final[tuple[tuple[str, ...], ...]] = (
    ("kind", "transaction_cm_id", "commitment_id"),  # register rows, household-page grants
    ("grant.kind", "grant.transaction_cm_id", "grant.commitment_id"),  # Needs a camper, Waiting
    ("section", "kind", "grantor_key", "name"),  # Funding sources rows
    ("row.request_id",),  # household-page request cards
    (
        "posting_household_cm_id",
        "effective_source_key",
        "program",
        "attributed_person_cm_id",
        "attributed_session_cm_id",
    ),  # net totals
    ("request_id",),
    ("transaction_cm_id",),
    ("household_cm_id", "kind"),  # Expected
    ("household_cm_id",),
    ("description_key",),
    ("source_key", "group"),  # Development sources
    ("source_id",),
    ("key", "group"),  # Development rows
    ("key",),
    ("pool",),
    ("round",),
    ("season", "basis"),  # Development columns
    ("program", "source_family"),
    ("program", "fund_key"),
    ("reason",),  # To place groups
    ("kind",),
    ("code",),
    ("entity", "action"),
    ("id",),
    ("week_of",),
    ("name",),
    ("label",),
)


@dataclass(frozen=True)
class PathRule:
    """One path a rule may touch: a regex matched against the whole path. Its named groups other than `season` must
    each hold a value in the rule's scope for that season. `after_in`: the new value must be one of these. `added_only`:
    the path must be absent before (a new field or row), never a changed value. `removed_only`: the reverse.
    `decrease_only` / `increase_only`: both sides numbers, the after one smaller / larger. `before_in`: the old value
    must be one of these. `cap`: both sides numbers, moved by no more than the cap table's figure for the season and the
    value of regex group `cap_key` ("*" with none): the most the old-incentive lines in that scope could move it, read
    from the BEFORE snapshot (see _caps). `after_tied` (group, scope): "<group value>|<new value>" must be in the
    scope."""

    pattern: str
    after_in: tuple[Any, ...] | None = None
    added_only: bool = False
    removed_only: bool = False  # present before, absent after: a row or list entry may only go
    decrease_only: bool = False  # a number may only fall
    increase_only: bool = False  # a number may only rise
    before_in: tuple[Any, ...] | None = None
    cap: str | None = None
    cap_key: str | None = None
    after_tied: tuple[str, str] | None = None


@dataclass(frozen=True)
class AllowRule:
    name: str
    why: str
    paths: tuple[PathRule, ...]
    # regex group -> scope name (see _scopes)
    groups: Mapping[str, str] = field(default_factory=dict)
    # the rule applies in a season only when this scope is non-empty there
    needs_scope: str | None = None
    # at most this many distinct values of `subject` group may differ across the whole diff
    subject: str | None = None
    max_subjects: int | None = None


_S: Final = r"seasons/(?P<season>\d{4})"
_ROW_KEY_LINE: Final = r"\[[^|\]]*\|(?P<{g}>\d+)\|[^\]]*\]"  # a register-row key "kind|<transaction>|<commitment>"
# An old-incentive line's row may change only in the fields §8's type switch itself moves, each named here; the row
# itself, its amount, its person, household, session, grantor, counts and request ids never. The fields:
# - funder_type, and only to "outside": the type switch itself (the register shows the sync's stamped copy, which PR 2
#   is not expected to move; if a re-stamp moves it, the only allowed value is the one §8 names);
# - a share's offsets / round / round_amount (the register's grants, Needs a camper and Waiting copies, `/grant`): the
#   words saying which round the grant now lowers. A share's `amount` is how the grant is split across its requests
#   (api/schemas/financial_aid_grants.py RequestShareOut), which §8 does not move. Only on a share named by a request
#   the line's BEFORE register row sat on (never positional `#n`), so a share joining, leaving or moving stays
#   UNEXPLAINED;
# - in_band on the household page, and only to True: the band now counts the grant (counts_as_outside reads side).
# Round 5: `offsets` may only leave "incentive", for another word of the schema (ShareOffsetOut); `round` may only
# appear (1 or 2); `round_amount` may only appear, as one of the decided amounts the BEFORE grid shows for that
# request's rounds (RoundOut.decided is RoundView.decided, the value share_offset reads, and no award moves). It is tied
# to the request, not to the share's own round number, which the diff of one path cannot see.
_LINE_TYPE: Final = r"(/grant)?/funder_type"
_SHARE: Final = r"(/grant)?/requests\[(?P<share>[^#\]][^\]]*)\]"
_OFFSET_WORDS: Final = (
    "round",
    "after_offer",
    "not_offset_program",
    "not_received",
    "pays_after_camp_aid",
    "not_priced",
)
_HH: Final = r"/households/(?P<household>\d+)"
_ATTRIBUTION: Final = (
    r"(attributed_session_cm_id|attributed_person_cm_id|attribution_level|attribution_method|program_family|request_id"
    r"|candidate_program_families(\[[^\]]*\])?)"
)

RULES: Final[dict[str, AllowRule]] = {
    rule.name: rule
    for rule in (
        AllowRule(
            name="old-incentive-type",
            why=(
                "§8: lines whose fund had the old 'incentive' funder type now read as outside grants, so their register "
                "rows' type (to outside only) and their shares' offset words (never a share's amount: how a grant is "
                "split across its requests does not move), the household page's in_band for them (on only), their "
                "requests' cards and their households' Family Camp shares and grants (grants up, the share down, by no more "
                "than those lines' money), "
                "the below-the-line outside grants of the pools their requests sit in, This week's 'Outside grants in' "
                "and the late full-coverage line (for their requests only) move, each up only and by no more than those "
                "lines' money or count. Not the Ledger's Outside grants: main already counted incentive lines there. No award moves: not the grid, not the "
                "camp award's below-the-line part (outside_budget), not held money, not Remaining, not the season's "
                "award count, not a Development total."
            ),
            paths=(
                PathRule(
                    _S + r"/register/(grants|needs_camper|waiting)" + _ROW_KEY_LINE.format(g="line") + _LINE_TYPE,
                    after_in=("outside",),
                ),
                PathRule(
                    _S
                    + r"/register/(grants|needs_camper|waiting)"
                    + _ROW_KEY_LINE.format(g="line")
                    + _SHARE
                    + "/offsets",
                    before_in=("incentive",),
                    after_in=_OFFSET_WORDS,
                ),
                PathRule(
                    _S
                    + r"/register/(grants|needs_camper|waiting)"
                    + _ROW_KEY_LINE.format(g="line")
                    + _SHARE
                    + "/round",
                    before_in=(None, MISSING),
                    after_in=(1, 2),
                ),
                PathRule(
                    _S
                    + r"/register/(grants|needs_camper|waiting)"
                    + _ROW_KEY_LINE.format(g="line")
                    + _SHARE
                    + "/round_amount",
                    before_in=(None, MISSING),
                    after_tied=("share", "incentive_round_amount"),
                ),
                PathRule(
                    _S + r"/households/(?P<household>\d+)/grants" + _ROW_KEY_LINE.format(g="line") + r"/funder_type",
                    after_in=("outside",),
                ),
                PathRule(
                    _S + r"/households/(?P<household>\d+)/grants" + _ROW_KEY_LINE.format(g="line") + r"/in_band",
                    after_in=(True,),
                ),
                PathRule(
                    _S
                    + r"/households/(?P<household>\d+)/postings\[(?P<line>\d+)\]"
                    + r"/(funder_type|counts_toward_budget|source_family|source_family_label)"
                ),
                # Round 5: the grant is added to the family's price, so grants rise and the family share falls, each
                # by no more than the old-incentive money on the page's own request cards (the band's requests).
                PathRule(
                    _S + _HH + r"/totals/(grants|grants_applied|grants_beyond_owed)",
                    increase_only=True,
                    cap="page_money",
                    cap_key="household",
                ),
                PathRule(_S + _HH + r"/totals/family_share", decrease_only=True, cap="page_money", cap_key="household"),
                PathRule(
                    _S + _HH + r"/requests\[(?P<request>[^\]]+)\]/(grants|grants_applied|grants_beyond_owed)",
                    increase_only=True,
                    cap="request_money",
                    cap_key="request",
                ),
                PathRule(
                    _S + r"/budget/pools\[(?P<pool>[^\]]+)\]/below/outside_grants",
                    increase_only=True,
                    cap="pool_money",
                    cap_key="pool",
                ),
                PathRule(
                    _S + r"/budget/pools\[(?P<pool>[^\]]+)\]/below/outside_grants_requests/requests",
                    increase_only=True,
                    cap="pool_requests",
                    cap_key="pool",
                ),
                PathRule(
                    _S + r"/budget/pools\[(?P<pool>[^\]]+)\]/below/outside_grants_requests/families",
                    increase_only=True,
                    cap="pool_families",
                    cap_key="pool",
                ),
                PathRule(_S + r"/budget/total/below/outside_grants", increase_only=True, cap="request_money_all"),
                PathRule(
                    _S + r"/budget/total/below/outside_grants_requests/requests", increase_only=True, cap="requests"
                ),
                PathRule(
                    _S + r"/budget/total/below/outside_grants_requests/families", increase_only=True, cap="families"
                ),
                PathRule(_S + r"/budget/outside_grants_off_requests", increase_only=True, cap="off_request_money"),
                # net totals rows are keyed household|description|…: only the old-incentive description's own row
                PathRule(
                    _S + r"/net_totals/rows\[(?P<household>\d+)\|(?P<description>[^|\]]*)\|[^\]]*\]/funder_type",
                    after_in=("outside",),
                ),
                PathRule(
                    _S
                    + r"/net_totals/rows\[(?P<household>\d+)\|(?P<description>[^|\]]*)\|[^\]]*\]/counts_toward_budget",
                    after_in=(False,),
                ),
                PathRule(
                    _S + r"/today/casework\[late_full_coverage\]/request_ids\[(?P<request>[^\]]+)\]", added_only=True
                ),
                PathRule(_S + r"/today/casework\[late_full_coverage\]/items", increase_only=True, cap="requests"),
                PathRule(_S + r"/today/casework\[late_full_coverage\]/families", increase_only=True, cap="families"),
                PathRule(_S + r"/today/casework\[late_full_coverage\]/next_up\[(?P<household>\d+)\](/.*)?"),
                PathRule(_S + r"/week/development\[outside_in\]/(value|previous)", increase_only=True, cap="all_money"),
            ),
            groups={
                "line": "incentive_line",
                "household": "incentive_household",
                "request": "incentive_request",
                "pool": "incentive_pool",
                "share": "incentive_request",
                "description": "incentive_description",
            },
            needs_scope="incentive_line",
        ),
        AllowRule(
            name="undecided-in-needs-attention",
            why=(
                "§7: Grants › Needs attention's 'unmapped' list now lists the lines nobody has decided who pays. A list "
                "only: no total, no Today count moves."
            ),
            paths=(PathRule(_S + r"/register/unmapped(\[[^\]]*\](/.*)?)?"),),
        ),
        AllowRule(
            name="not-aid-description-words",
            why=(
                "§5: a not-aid description has no 'who paid' (None, never another value), and an outside description "
                "that does not count as aid no longer 'needs a group' (False), on Money › Sources, Funding sources and "
                "the Funders 'Needs a group' line on Today, which may only fall, by not-aid funders and descriptions, "
                "and by no more than the not-aid descriptions whose own needs_group turns off."
            ),
            paths=(
                PathRule(_S + r"/sources/sources\[(?P<description>[^\]]+)\]/who_paid", after_in=(None,)),
                PathRule(_S + r"/sources/sources\[(?P<description>[^\]]+)\]/needs_group", after_in=(False,)),
                PathRule(_S + r"/funding_sources/sources\[(?P<description>[^\]]+)\]/needs_group", after_in=(False,)),
                PathRule(
                    _S + r"/funding_sources/rows\[[^|\]]*\|funder\|(?P<funder>[^|\]]*)\|[^\]]*\]/needs_group",
                    after_in=(False,),
                ),
                PathRule(
                    _S + r"/funding_sources/rows\[[^\]]*\]/descriptions\[(?P<description>[^\]]+)\]/needs_group",
                    after_in=(False,),
                ),
                # By no more than the not-aid descriptions whose own needs_group (Money › Sources) flips true ->
                # false between the snapshots, never by any amount.
                PathRule(
                    _S + r"/today/development\[needs_group\]/(items|families)",
                    decrease_only=True,
                    cap="needs_group_flips",
                ),
                PathRule(
                    _S + r"/today/development\[needs_group\]/names\[(?P<name>[^\]]+)\]",
                    removed_only=True,
                ),
                PathRule(
                    _S + r"/today/development\[needs_group\]/links\[(?P<link>[^\]]+)\]",
                    removed_only=True,
                ),
            ),
            groups={
                "description": "not_aid_description",
                "funder": "not_aid_funder",
                "name": "not_aid_name",
                "link": "not_aid_link",
            },
        ),
        AllowRule(
            name="camp-description-no-group",
            why=(
                "§5: the camp's own aid is paid by request, with no program list, so its description shows no families "
                "or group on Funding sources."
            ),
            paths=tuple(
                path
                for prefix in (
                    _S + r"/funding_sources/sources\[(?P<description>[^\]]+)\]",
                    _S + r"/funding_sources/rows\[(?P<row>[^\]]+)\]",
                    _S + r"/funding_sources/rows\[(?P<row>[^\]]+)\]/descriptions\[(?P<description>[^\]]+)\]",
                )
                for path in (
                    PathRule(prefix + r"/group", after_in=(None,)),
                    PathRule(prefix + r"/group_label", after_in=("",)),
                    PathRule(prefix + r"/families", after_in=(None, [])),
                    PathRule(prefix + r"/families\[[^\]]*\]", removed_only=True),
                )
            ),
            groups={"description": "camp_description", "row": "camp_row"},
        ),
        AllowRule(
            name="one-household-line-joins-fund",
            why=(
                "§8: at most one old posting whose household-level line had no family list joins its fund's families "
                "at the next sync, so its attributed session (and what follows from it on its register row and "
                "household page) may change. One posting only."
            ),
            paths=(
                PathRule(_S + r"/postings/(?P<posting>\d+)/" + _ATTRIBUTION),
                PathRule(
                    _S
                    + r"/register/grants"
                    + _ROW_KEY_LINE.format(g="posting")
                    + r"/(session_cm_id|session_name|session_type|program_family|program_label|person_cm_id"
                    + r"|camper_name|camper_basis)"
                ),
                PathRule(_S + r"/households/\d+/postings\[(?P<posting>\d+)\]/" + _ATTRIBUTION),
            ),
            groups={"posting": "orphan_posting"},
            subject="posting",
            max_subjects=1,
        ),
        AllowRule(
            name="fund-fields-added",
            why=(
                "§7: the Ledger summary gains fund cells and the fund list, and net totals and ledger lines a fund_key. "
                "New fields only, whole: a field present before (even as a list) may not change or gain a row."
            ),
            paths=(
                PathRule(_S + r"/summary/(funds|fund_cells)", added_only=True),
                PathRule(_S + r"/net_totals/rows\[[^\]]*\]/fund_key", added_only=True),
                PathRule(_S + r"/money_ledger_lines/[^/\[]+/lines\[[^\]]*\]/fund_key", added_only=True),
            ),
        ),
        AllowRule(
            name="not-aid-lines-synced",
            why=(
                "§5: the sync now keeps every line of the two primary aid categories whatever its payer, so a not-aid "
                "description's lines are added to aid_postings (readers drop them by the rule). New postings only."
            ),
            paths=(PathRule(_S + r"/postings/(?P<posting>\d+)", added_only=True),),
            groups={"posting": "added_not_aid_posting"},
        ),
    )
}


@dataclass(frozen=True)
class Difference:
    path: str
    before: Any
    after: Any
    rule: str | None = None
    note: str = ""
    unexplainable: bool = False  # a failed read: no rule may explain it


@dataclass
class DiffReport:
    differences: list[Difference]
    timing_failures: list[str]
    timing_lines: list[str]

    @property
    def unexplained(self) -> list[Difference]:
        return [d for d in self.differences if d.rule is None]

    @property
    def passed(self) -> bool:
        return not self.unexplained and not self.timing_failures


def _get(item: Mapping[str, Any], dotted: str) -> Any:
    value: Any = item
    for part in dotted.split("."):
        if not isinstance(value, Mapping) or part not in value:
            return MISSING
        value = value[part]
    return value


def _key_text(value: Any) -> str:
    return "" if value is None else str(value)


def _list_keyer(sides: Sequence[Sequence[Any]]) -> Callable[[int, Any], str] | None:
    """How both sides' rows are named; None: by position."""
    items = [item for side in sides for item in side]
    if not items:
        return None
    if all(not isinstance(i, Mapping | list) for i in items):
        return _unique_or_none(sides, _scalar_key)
    if not all(isinstance(i, Mapping) for i in items):
        return None
    for fields in LIST_KEYS:
        if any(_get(i, f) is MISSING for i in items for f in fields):
            continue
        keyer = _unique_or_none(sides, _fields_keyer(fields))
        if keyer is not None:
            return keyer
    return None


def _unique_or_none(
    sides: Sequence[Sequence[Any]], keyer: Callable[[int, Any], str]
) -> Callable[[int, Any], str] | None:
    """The keyer when the names it makes (the very strings used as keys) are unique on each side."""
    for side in sides:
        names = [keyer(i, item) for i, item in enumerate(side)]
        if len(set(names)) != len(names):
            return None
    return keyer


def _scalar_key(_i: int, item: Any) -> str:
    return _key_text(item)


def _fields_keyer(fields: tuple[str, ...]) -> Callable[[int, Any], str]:
    def key(_i: int, item: Any) -> str:
        return "|".join(_key_text(_get(item, f)) for f in fields)

    return key


def _keyed(items: Sequence[Any], keyer: Callable[[int, Any], str] | None) -> dict[str, Any]:
    if keyer is None:
        return {f"#{i}": item for i, item in enumerate(items)}
    out: dict[str, Any] = {}
    for i, item in enumerate(items):
        name = keyer(i, item)
        if name in out:
            raise ValueError(f"two rows share the key {name!r}")  # never expected: _list_keyer checked the names
        out[name] = item
    return out


def _failed(node: Any) -> bool:
    return isinstance(node, Mapping) and "_status" in node


def _walk(path: str, before: Any, after: Any, out: list[Difference]) -> None:
    if _failed(before) or _failed(after):
        # A read that failed on either side compared nothing, even when both sides failed the same way.
        out.append(Difference(path, before, after, note="a read failed: nothing was compared", unexplainable=True))
        return
    if isinstance(before, Mapping) and isinstance(after, Mapping):
        for key in sorted(set(before) | set(after), key=str):
            if key in IGNORED_KEYS or str(key).startswith(IGNORED_PREFIX):
                continue
            _walk(f"{path}/{key}" if path else str(key), before.get(key, MISSING), after.get(key, MISSING), out)
        return
    if isinstance(before, list) and isinstance(after, list):
        keyer = _list_keyer((before, after))
        b, a = _keyed(before, keyer), _keyed(after, keyer)
        for key in sorted(set(b) | set(a)):
            _walk(f"{path}[{key}]", b.get(key, MISSING), a.get(key, MISSING), out)
        return
    if before is MISSING and after is MISSING:
        return
    if before != after or (type(before) is not type(after) and not _same_number(before, after)):
        out.append(Difference(path, before, after))


def _number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _same_number(a: Any, b: Any) -> bool:
    numbers = (int, float)
    return (
        isinstance(a, numbers)
        and isinstance(b, numbers)
        and not isinstance(a, bool)
        and not isinstance(b, bool)
        and a == b
    )


# --------------------------------------------------------------------------------------------- scopes

Scopes = dict[str, dict[str, frozenset[str]]]  # scope name -> season ("*" for every season) -> values
Caps = dict[str, dict[str, dict[str, float]]]  # cap table -> season -> key ("*" season-wide) -> the most it may move
_CENT: Final = 0.005


def _effective_key(posting: Mapping[str, Any]) -> str:
    return str(posting.get("effective_source_key") or posting.get("source_key") or "")


def _scopes(before: Mapping[str, Any], after: Mapping[str, Any]) -> tuple[Scopes, Caps]:
    """Every row set a rule scopes to, read from the BEFORE snapshot only (the code under test never chooses its own
    scope), except the one rule about postings the after sync added, which names them from after's postings and
    before's descriptions. No name is read anywhere."""
    sources: Mapping[str, Mapping[str, Any]] = before.get("sources", {})
    terms: Mapping[str, Sequence[Mapping[str, Any]]] = before.get("fund_terms", {})
    incentive_desc = {k for k, s in sources.items() if s.get("funder_type") == "incentive"}
    not_aid_desc = {k for k, s in sources.items() if s.get("payer") == "not_aid"}
    by_funder: dict[str, set[str]] = {}
    for k, s in sources.items():
        if s.get("grantor_key"):
            by_funder.setdefault(str(s["grantor_key"]), set()).add(k)
    not_aid_funders = {f for f, descs in by_funder.items() if descs <= not_aid_desc}  # every description not-aid
    scopes: Scopes = {
        "not_aid_description": {"*": frozenset(not_aid_desc)},
        "not_aid_funder": {"*": frozenset(not_aid_funders)},
    }
    caps: Caps = {}
    for name in (
        "camp_description",
        "incentive_line",
        "incentive_household",
        "incentive_request",
        "incentive_pool",
        "incentive_description",
        "incentive_round_amount",
        "orphan_posting",
        "added_not_aid_posting",
        "not_aid_name",
        "not_aid_link",
        "camp_row",
    ):
        scopes[name] = {}
    after_seasons: Mapping[str, Any] = after.get("seasons", {})
    for year, season in before.get("seasons", {}).items():
        postings: Mapping[str, Mapping[str, Any]] = season.get("postings", {})
        # What each fund is IN THIS SEASON: its own terms row, else the latest earlier season's (payer.terms_for),
        # never a later season's.
        season_terms = {fund: row for fund in terms if (row := _terms_in(terms, fund, int(year))) is not None}
        camp_funds = {fund for fund, row in season_terms.items() if row.get("side") == "camp"}
        camp_desc = {
            k
            for k, s in sources.items()
            if s.get("payer") in camp_funds or (s.get("funder_type") == "camp" and s.get("payer") != "not_aid")
        }
        funds_with_families = {fund for fund, row in season_terms.items() if row.get("program_families")}
        orphan_desc = {
            k
            for k, s in sources.items()
            if not s.get("implied_program_families") and s.get("payer") in funds_with_families
        }
        scopes["camp_description"][year] = frozenset(camp_desc)
        lines = {
            t
            for t, p in postings.items()
            if p.get("ref_funder_type") == "incentive" or _effective_key(p) in incentive_desc
        }
        households = {str(postings[t].get("household_cm_id")) for t in lines}
        # Only the requests those lines' BEFORE register rows sit on, never every request of the household and never
        # the after side's (the code under test must not widen its own scope). A line the before register does not
        # list falls back to its before posting's request.
        requests: set[str] = set()
        registered: set[str] = set()
        for grant in _rows(season, "register", "grants"):
            if grant.get("kind", "ledger") == "ledger" and str(grant.get("transaction_cm_id")) in lines:
                registered.add(str(grant.get("transaction_cm_id")))
                requests |= {str(r.get("request_id")) for r in grant.get("requests", []) if isinstance(r, Mapping)}
        requests |= {str(postings[t]["request_id"]) for t in lines - registered if postings[t].get("request_id")}
        grid_rows = _rows(season, "grid", "rows")
        pools = {str(r.get("pool")) for r in grid_rows if str(r.get("request_id")) in requests}
        scopes["incentive_line"][year] = frozenset(lines)
        scopes["incentive_household"][year] = frozenset(households)
        scopes["incentive_request"][year] = frozenset(requests)
        scopes["incentive_pool"][year] = frozenset(pools)
        scopes["incentive_description"][year] = frozenset(_effective_key(postings[t]) for t in lines)
        scopes["incentive_round_amount"][year] = frozenset(
            f"{row.get('request_id')}|{_amount_key(r.get('decided'))}"
            for row in grid_rows
            if str(row.get("request_id")) in requests
            for r in row.get("rounds", [])
            if isinstance(r, Mapping) and _number(r.get("decided"))
        )
        for table, by_key in _caps(season, postings, lines).items():
            caps.setdefault(table, {})[year] = by_key
        after_postings: Mapping[str, Mapping[str, Any]] = after_seasons.get(year, {}).get("postings", {})
        # Household-level lines only: §8's join is of a line CampMinder posted with no person of its own
        # (person_cm_id 0, as pocketbase/sync/aid_attribution.go reads it), never one posted on a person. The schema
        # has no "household" attribution level, and rule 5 may give such a line an attributed person, so neither is
        # the test.
        scopes["orphan_posting"][year] = frozenset(
            t
            for t, p in postings.items()
            if _effective_key(p) in orphan_desc and not _own_person(p, after_postings.get(t, {}))
        )
        scopes["added_not_aid_posting"][year] = frozenset(
            t for t, p in after_postings.items() if t not in postings and _effective_key(p) in not_aid_desc
        )
        names, links = _not_aid_names(season, not_aid_funders, not_aid_desc)
        scopes["not_aid_name"][year] = names
        scopes["not_aid_link"][year] = links
        scopes["camp_row"][year] = _camp_rows(season, after_seasons.get(year, {}), camp_desc)
        caps.setdefault("needs_group_flips", {})[year] = {
            "*": float(_needs_group_flips(season, after_seasons.get(year, {}), not_aid_desc))
        }
    return scopes, caps


def _own_person(before: Mapping[str, Any], after: Mapping[str, Any]) -> Any:
    """The person CampMinder posted the line on. A snapshot taken before the script read person_cm_id lacks it; the
    other side's value stands in (a CampMinder fact the code under test never writes). Absent on both: a person,
    so the line stays out of scope."""
    for side in (before, after):
        if PERSON_FIELD in side:
            return side[PERSON_FIELD]
    return True


def _terms_in(terms: Mapping[str, Sequence[Mapping[str, Any]]], fund: str, year: int) -> Mapping[str, Any] | None:
    """The terms row `fund` has in `year`: its own, else the latest earlier season's; None before its first."""
    rows = [r for r in terms.get(fund, ()) if isinstance(r, Mapping) and _number(r.get("year")) and r["year"] <= year]
    return max(rows, key=lambda r: r["year"]) if rows else None


def _needs_group_flips(before: Mapping[str, Any], after: Mapping[str, Any], descriptions: set[str]) -> int:
    """How many of `descriptions` show needs_group on Money › Sources before and not after (their own rows)."""

    def needs(season: Mapping[str, Any]) -> dict[str, Any]:
        return {str(r.get("description_key")): r.get("needs_group") for r in _rows(season, "sources", "sources")}

    was, now = needs(before), needs(after)
    return sum(1 for key in descriptions if was.get(key) is True and now.get(key) is False)


def _amount_key(value: Any) -> str:
    return f"{float(value):.2f}"


def _caps(
    season: Mapping[str, Any], postings: Mapping[str, Mapping[str, Any]], lines: set[str]
) -> dict[str, dict[str, float]]:
    """The most §8 can move each old-incentive figure in a season, from the BEFORE snapshot alone: the live old-incentive
    lines' money (and counts) in each scope. A request's: the shares those lines' before register rows hold on it (a
    line the register does not list: its posting's amount on its posting's request). A household page's: its own before
    request cards'. A pool's: its before grid requests'. Money off requests: the live lines on no request."""
    request_money: dict[str, float] = defaultdict(float)
    off_request = 0.0
    registered: set[str] = set()
    for grant in _rows(season, "register", "grants"):
        line = str(grant.get("transaction_cm_id"))
        if grant.get("kind", "ledger") != "ledger" or line not in lines:
            continue
        registered.add(line)
        if grant.get("is_reversed"):
            continue
        shares = [r for r in grant.get("requests", []) if isinstance(r, Mapping)]
        for share in shares:
            request_money[str(share.get("request_id"))] += _money(share.get("amount"))
        if not shares:
            off_request += _money(grant.get("amount"))
    for line in lines - registered:
        posting = postings[line]
        if posting.get("is_reversed"):
            continue
        if posting.get("request_id"):
            request_money[str(posting["request_id"])] += _money(posting.get("amount"))
        else:
            off_request += _money(posting.get("amount"))
    pool_of = {str(r.get("request_id")): str(r.get("pool")) for r in _rows(season, "grid", "rows")}
    household_of = {str(r.get("request_id")): str(r.get("household_cm_id")) for r in _rows(season, "grid", "rows")}
    pool_money: dict[str, float] = defaultdict(float)
    pool_requests: dict[str, float] = defaultdict(float)
    pool_households: dict[str, set[str]] = defaultdict(set)
    for request, money in request_money.items():
        if request in pool_of:
            pool_money[pool_of[request]] += money
            pool_requests[pool_of[request]] += 1
            pool_households[pool_of[request]].add(household_of[request])
    page_money: dict[str, float] = {}
    pages = season.get("households", {})
    for household, page in pages.items() if isinstance(pages, Mapping) else ():
        cards = page.get("requests", []) if isinstance(page, Mapping) else []
        ids = {str(_get(c, "row.request_id")) for c in cards if isinstance(c, Mapping)}
        page_money[str(household)] = sum(request_money.get(i, 0.0) for i in ids)
    request_total = sum(request_money.values())
    return {
        "request_money": dict(request_money),
        "page_money": page_money,
        "pool_money": dict(pool_money),
        "pool_requests": dict(pool_requests),
        "pool_families": {pool: float(len(h)) for pool, h in pool_households.items()},
        "request_money_all": {"*": request_total},
        "off_request_money": {"*": off_request},
        "all_money": {"*": request_total + off_request},
        "requests": {"*": float(len(request_money))},
        "families": {"*": float(len({str(postings[t].get("household_cm_id")) for t in lines}))},
    }


def _money(value: Any) -> float:
    return float(value) if _number(value) else 0.0


def _rows(season: Mapping[str, Any], section: str, field_name: str) -> list[Mapping[str, Any]]:
    node = season.get(section, {})
    rows = node.get(field_name, []) if isinstance(node, Mapping) else []
    return [r for r in rows if isinstance(r, Mapping)]


def _not_aid_names(
    season: Mapping[str, Any], funders: set[str], descriptions: set[str]
) -> tuple[frozenset[str], frozenset[str]]:
    """What Today's development lines name a not-aid funder or description by (`names`), and where they open
    (`links`: "funder:<key>", "row:<aid_sources id>"), from the before snapshot's own reads: a not-aid funder's name
    and every not-aid description's exact text (with or without a funder). A text that a counting description or
    another funder also carries is left out, so removing it is never explained by a name it merely shares."""
    names: set[str] = set()
    taken: set[str] = set()
    links = {f"funder:{f}" for f in funders}
    for grantor in _rows(season, "grantors", "grantors"):
        (names if grantor.get("key") in funders else taken).add(str(grantor.get("name") or ""))
    for row in _rows(season, "funding_sources", "rows"):
        if row.get("kind") == "funder":
            (names if row.get("grantor_key") in funders else taken).add(str(row.get("name") or ""))
    for source in _rows(season, "sources", "sources"):
        texts = {str(source.get(f) or "") for f in ("source_name", "description")}
        if source.get("description_key") in descriptions:
            names |= texts
            if source.get("id"):
                links.add(f"row:{source['id']}")
        else:
            taken |= texts
    return frozenset(n for n in names - taken if n), frozenset(links)


def _camp_rows(before: Mapping[str, Any], after: Mapping[str, Any], camp_desc: set[str]) -> frozenset[str]:
    """The Funding sources rows (by the key the diff names them with) whose descriptions are all the camp's own."""
    sides = (_rows(before, "funding_sources", "rows"), _rows(after, "funding_sources", "rows"))
    keyer = _list_keyer(sides)
    if keyer is None:
        return frozenset()
    out: set[str] = set()
    for i, row in enumerate(sides[0]):
        keys = {d.get("description_key") for d in row.get("descriptions", []) if isinstance(d, Mapping)}
        if keys and keys <= camp_desc:
            out.add(keyer(i, row))
    return frozenset(out)


def _in_scope(scopes: Scopes, scope: str, season: str | None, value: str) -> bool:
    by_season = scopes.get(scope, {})
    return value in by_season.get("*", frozenset()) or (season is not None and value in by_season.get(season, ()))


def _match(rule: AllowRule, diff: Difference, scopes: Scopes, caps: Caps) -> tuple[str, str] | None:
    """(season, subject) when the rule covers the difference; None otherwise."""
    for path_rule in rule.paths:
        m = re.fullmatch(path_rule.pattern, diff.path)
        if m is None:
            continue
        if path_rule.added_only and diff.before is not MISSING:
            continue
        if path_rule.after_in is not None and diff.after not in path_rule.after_in:
            continue
        if path_rule.removed_only and (diff.before is MISSING or diff.after is not MISSING):
            continue
        if path_rule.decrease_only and not (_number(diff.before) and _number(diff.after) and diff.after < diff.before):
            continue
        if path_rule.increase_only and not (_number(diff.before) and _number(diff.after) and diff.after > diff.before):
            continue
        if path_rule.before_in is not None and diff.before not in path_rule.before_in:
            continue
        found = m.groupdict()
        season = found.get("season")
        if path_rule.cap is not None:
            key = found.get(path_rule.cap_key) if path_rule.cap_key else "*"
            limit = caps.get(path_rule.cap, {}).get(season or "", {}).get(str(key))
            if limit is None or not (_number(diff.before) and _number(diff.after)):
                continue
            if abs(diff.after - diff.before) > limit + _CENT:
                continue
        if path_rule.after_tied is not None:
            group, scope = path_rule.after_tied
            if not _number(diff.after) or not _in_scope(
                scopes, scope, season, f"{found.get(group)}|{_amount_key(diff.after)}"
            ):
                continue
        if rule.needs_scope and not (season and scopes.get(rule.needs_scope, {}).get(season)):
            continue
        if all(
            _in_scope(scopes, rule.groups[g], season, v)
            for g, v in found.items()
            if g != "season" and v is not None and g in rule.groups
        ):
            subject = found.get(rule.subject) if rule.subject else None
            return (season or "", subject or "")
    return None


def _explain(diffs: list[Difference], allow: Sequence[str], scopes: Scopes, caps: Caps) -> list[Difference]:
    claims: dict[int, tuple[str, str, str]] = {}  # diff index -> (rule, season, subject)
    for i, diff in enumerate(diffs):
        if diff.unexplainable:
            continue
        for name in allow:
            hit = _match(RULES[name], diff, scopes, caps)
            if hit is not None:
                claims[i] = (name, *hit)
                break
    over: dict[str, int] = {}
    for name in allow:
        rule = RULES[name]
        if rule.max_subjects is None:
            continue
        subjects = {(s, subj) for r, s, subj in claims.values() if r == name}
        if len(subjects) > rule.max_subjects:
            over[name] = len(subjects)
    out: list[Difference] = []
    for i, diff in enumerate(diffs):
        claim = claims.get(i)
        if claim is None:
            out.append(diff)
        elif claim[0] in over:
            note = f"{claim[0]} allows at most {RULES[claim[0]].max_subjects}; {over[claim[0]]} moved"
            out.append(Difference(diff.path, diff.before, diff.after, None, note))
        else:
            out.append(Difference(diff.path, diff.before, diff.after, claim[0]))
    return out


# --------------------------------------------------------------------------------------------- timings

WARM_MIN_MS: Final = 50.0
REQUIRED_READS: Final = ("requests", "ledger", "sources", "funding_sources", "register", "development")
WARM_FRACTION: Final = 0.10
COLD_FRACTION: Final = 0.20


def _timings(before: Mapping[str, Any], after: Mapping[str, Any]) -> tuple[list[str], list[str]]:
    failures: list[str] = []
    lines: list[str] = []
    b_all: Mapping[str, Any] = before.get("timings", {})
    a_all: Mapping[str, Any] = after.get("timings", {})
    for side, timed in (("before", b_all), ("after", a_all)):
        if not timed:
            failures.append(f"no timings on the {side} side: §5a needs every required read measured")
    for year in sorted(set(b_all) | set(a_all)):
        for read in REQUIRED_READS:
            for side, timed in (("before", b_all), ("after", a_all)):
                entry = timed.get(year, {}).get(read, {})
                if not (entry.get("warm_ms") and entry.get("cold_ms")):
                    failures.append(f"{year} {read}: not measured warm and cold on the {side} side")
    for year in sorted(set(b_all) | set(a_all)):
        b_year, a_year = b_all.get(year, {}), a_all.get(year, {})
        for read in sorted(set(b_year) | set(a_year)):
            b, a = b_year.get(read, {}), a_year.get(read, {})
            for side, entry in (("before", b), ("after", a)):
                if (entry.get("warm_ms") or entry.get("cold_ms")) and not isinstance(entry.get("bad_status"), list):
                    failures.append(f"{year} {read}: no read statuses recorded on the {side} side")
                elif entry.get("bad_status"):
                    failures.append(f"{year} {read}: a timed read failed on the {side} side ({entry['bad_status']})")
            for kind in ("warm_ms", "cold_ms"):
                label = f"{year} {read} {kind[:4]}"
                if not b.get(kind) or not a.get(kind):
                    if b.get(kind) or a.get(kind):
                        failures.append(f"{label}: measured on one side only")
                    continue
                b_med, a_med = statistics.median(b[kind]), statistics.median(a[kind])
                if kind == "warm_ms":
                    limit = b_med + max(WARM_FRACTION * b_med, WARM_MIN_MS)
                else:
                    limit = b_med * (1 + COLD_FRACTION)
                line = f"{label}: median {b_med:.0f} ms -> {a_med:.0f} ms (limit {limit:.0f} ms)"
                lines.append(line)
                if a_med > limit:
                    failures.append(line)
    return failures, lines


def _by_column(top: str, node: Any) -> Any:
    """Reports › Development's rows hold one value per column, in `columns` order: a list of scalars, which the diff
    would key by value (order-free), so two columns trading figures would compare equal. Each row's values are keyed
    by their column (season|basis) instead, or by position where a side lists no matching columns. Copies; the
    snapshot is left as read."""
    if top != "seasons" or not isinstance(node, Mapping):
        return node
    out = dict(node)
    for year, season in node.items():
        dev = season.get("development") if isinstance(season, Mapping) else None
        if not isinstance(dev, Mapping) or _failed(dev) or not isinstance(dev.get("rows"), list):
            continue
        columns = dev.get("columns")
        names = [
            f"{_key_text(c.get('season'))}|{_key_text(c.get('basis'))}" if isinstance(c, Mapping) else f"#{i}"
            for i, c in enumerate(columns if isinstance(columns, list) else [])
        ]
        rows = [
            {**row, "values": _values_by_column(row["values"], names)}
            if isinstance(row, Mapping) and isinstance(row.get("values"), list)
            else row
            for row in dev["rows"]
        ]
        out[year] = {**season, "development": {**dev, "rows": rows}}
    return out


def _values_by_column(values: list[Any], names: list[str]) -> dict[str, Any]:
    if len(names) == len(values) and len(set(names)) == len(names):
        return dict(zip(names, values, strict=True))
    return {f"#{i}": value for i, value in enumerate(values)}


def diff_snapshots(before: Mapping[str, Any], after: Mapping[str, Any], allow: Iterable[str]) -> DiffReport:
    allowed = list(dict.fromkeys(allow))
    unknown = [name for name in allowed if name not in RULES]
    if unknown:
        raise ValueError(f"unknown rule(s): {', '.join(unknown)}; known: {', '.join(RULES)}")
    raw: list[Difference] = []
    for top in COMPARED_TOP:
        _walk(top, _by_column(top, before.get(top, MISSING)), _by_column(top, after.get(top, MISSING)), raw)
    failures, lines = _timings(before, after)
    scopes, caps = _scopes(before, after)
    read_on_one_side = [
        Difference(d.path, d.before, d.after, PERSON_READ_RULE) for d in raw if _person_read_on_one_side(d)
    ]
    explained = _explain([d for d in raw if not _person_read_on_one_side(d)], allowed, scopes, caps)
    return DiffReport(explained + read_on_one_side, failures, lines)


def _person_read_on_one_side(diff: Difference) -> bool:
    """A posting's person_cm_id present on one side only: one snapshot predates the script reading it. Its being
    read is not a move, so it is explained by PERSON_READ_RULE without an --allow; a value present on both sides
    is compared as any other."""
    if not re.fullmatch(_S + r"/postings/\d+\+*/" + PERSON_FIELD, diff.path):
        return False
    return (diff.before is MISSING) != (diff.after is MISSING)


def _fmt(value: Any) -> str:
    if value is MISSING:
        return "(absent)"
    text = json.dumps(value, sort_keys=True, default=str)
    return text if len(text) <= 300 else text[:297] + "..."


def _section(path: str) -> str:
    parts = re.split(r"[/\[]", path)
    return "/".join(parts[:3]) if parts[0] == "seasons" else parts[0]


def print_report(report: DiffReport, *, summary: bool) -> None:
    if summary:
        counts: dict[tuple[str, str], int] = {}
        for d in report.differences:
            key = (_section(d.path), d.rule or "UNEXPLAINED")
            counts[key] = counts.get(key, 0) + 1
        for (section, rule), n in sorted(counts.items()):
            print(f"{section}: {n} {rule}")
    else:
        for d in report.differences:
            note = f"  ({d.note})" if d.note else ""
            print(f"[{d.rule or 'UNEXPLAINED'}] {d.path}: {_fmt(d.before)} -> {_fmt(d.after)}{note}")
    print(f"differences: {len(report.differences)}, unexplained: {len(report.unexplained)}")
    print("timings (median, before -> after):")
    for line in report.timing_lines:
        print(f"  {line}")
    for failure in report.timing_failures:
        print(f"TIMING FAIL {failure}")
    print("PASS" if report.passed else "FAIL")


# --------------------------------------------------------------------------------------------- the snapshot

API: Final = "/api/financial-aid"
DEFAULT_ADMIN_EMAIL: Final = "admin@camp.local"  # the dev superuser, as scripts/utils/auth.py
DEFAULT_ADMIN_PASSWORD: Final = "campbunking123"  # the dev default, public in scripts/utils/auth.py
CACHE_CLEAR: Final = "/api/metrics/cache/invalidate"
HISTORY_KEYS: Final = ("total", "kind_counts")  # Season › History's chip counts: a read without them failed
LOCAL_HOSTS: Final = frozenset({"localhost", "127.0.0.1", "::1"})
BUSY: Final = frozenset({"running", "pending"})  # pocketbase/sync/orchestrator.go's status words
DONE: Final = frozenset({"success", "completed"})
PERSON_FIELD: Final = "person_cm_id"  # the person CampMinder posted the line on; 0 on a household-level line
PERSON_READ_RULE: Final = "person-cm-id-read"
POSTING_FIELDS: Final = (
    "transaction_cm_id",
    "year",
    "household_cm_id",
    "amount",
    "source_key",
    "effective_source_key",
    "is_reversed",
    "attribution_level",
    "attribution_method",
    "program_family",
    "attributed_person_cm_id",
    "attributed_session_cm_id",
    "request_id",
    "candidate_program_families",
    "funder_type",
    PERSON_FIELD,
)
SOURCE_FIELDS: Final = (
    "description_key",
    "funder_type",
    "payer",
    "grantor_key",
    "counts_as_aid",
    "implied_program_families",
    "incentive",
    "source_family",
)
TERMS_FIELDS: Final = (
    "fund_key",
    "year",
    "side",
    "by_request",
    "program_families",
    "incentive",
    "pays_after_camp_aid",
    "aid_form_question",
)


def season_reads(year: int) -> dict[str, tuple[str, dict[str, Any]]]:
    """Each compared read of one season: section -> (path, query)."""
    y = str(year)
    return {
        "grid": (f"{API}/decisions/{y}/grid", {}),
        "budget": (f"{API}/decisions/{y}/budget", {}),
        "remaining": (f"{API}/decisions/{y}/remaining", {}),
        "summary": (f"{API}/summary", {"year": y}),
        "net_totals": (f"{API}/net-totals", {"year": y}),
        "money_ledger": (f"{API}/money/{y}/ledger", {}),
        "development": (f"{API}/reports/{y}/development", {}),
        "funding_sources": (f"{API}/reports/{y}/funding-sources", {}),
        "sources": (f"{API}/sources", {"year": y}),
        "grantors": (f"{API}/grantors", {"year": y, "include_retired": "true"}),
        "register": (f"{API}/grants/{y}", {}),
        "to_place": (f"{API}/money/{y}/to-place", {}),
        "today": (f"{API}/today/{y}", {}),
        "week": (f"{API}/today/{y}/week", {}),
        "history": (f"{API}/history/{y}", {"per_page": "1"}),
    }


def timed_reads(year: int) -> dict[str, tuple[str, dict[str, Any]]]:
    """§5a's five screens (Funders as both Money › Sources and Funding sources)."""
    reads = season_reads(year)
    return {
        "requests": reads["grid"],
        "ledger": reads["money_ledger"],
        "sources": reads["sources"],
        "funding_sources": reads["funding_sources"],
        "register": reads["register"],
        "development": reads["development"],
    }


class Http:
    """A thin client over the stack's Caddy: FastAPI under /api, PocketBase under /api/collections and /api/custom."""

    def __init__(self, base: str, *, timeout: float) -> None:
        self._client = httpx.Client(base_url=base.rstrip("/"), timeout=timeout)
        self.user_token = ""
        self.pb_token = ""

    def request(
        self, method: str, path: str, *, params: Mapping[str, Any] | None = None, body: Any = None, pb: bool = False
    ) -> tuple[int, Any, float]:
        token = self.pb_token if pb else self.user_token
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        start = time.perf_counter()
        resp = self._client.request(method, path, params=params, json=body, headers=headers)
        elapsed = (time.perf_counter() - start) * 1000
        try:
            data = resp.json()
        except ValueError:
            data = resp.text[:500]
        return resp.status_code, data, elapsed

    def ok(self, method: str, path: str, **kw: Any) -> Any:
        status, data, _ = self.request(method, path, **kw)
        if status >= 300:
            raise SystemExit(f"{method} {path} answered {status}: {_fmt(data)}")
        return data

    def pb_records(self, collection: str, fields: Sequence[str], filter_: str = "") -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        page = 1
        while True:
            params: dict[str, Any] = {"page": page, "perPage": 500, "fields": ",".join(fields), "skipTotal": "true"}
            if filter_:
                params["filter"] = filter_
            data = self.ok("GET", f"/api/collections/{collection}/records", params=params, pb=True)
            items = data.get("items", [])
            out.extend(items)
            if len(items) < 500:
                return out
            page += 1


def login(http: Http, *, token: str, as_user: str) -> str:
    """Superuser for PocketBase; a users token for FastAPI (given, or impersonated). Returns how the user came in."""
    http.pb_token = http.ok(
        "POST",
        "/api/collections/_superusers/auth-with-password",
        body={
            "identity": os.getenv("POCKETBASE_ADMIN_EMAIL", DEFAULT_ADMIN_EMAIL),
            "password": os.getenv("POCKETBASE_ADMIN_PASSWORD", DEFAULT_ADMIN_PASSWORD),
        },
    )["token"]
    if token:
        http.user_token = token
        return "token"
    filter_ = f'email = "{pb_escape(as_user)}"' if as_user else "is_admin = true"
    data = http.ok(
        "GET",
        "/api/collections/users/records",
        params={"filter": filter_, "sort": "created", "perPage": 1, "fields": "id"},
        pb=True,
    )
    if not data.get("items"):
        raise SystemExit(
            f"no users record matches {filter_!r}: sign in once through the stack's login (or pass --as-user / "
            "WHO_PAYS_PROOF_TOKEN), then run again"
        )
    user_id = data["items"][0]["id"]
    http.user_token = http.ok(
        "POST", f"/api/collections/users/impersonate/{user_id}", body={"duration": 6 * 3600}, pb=True
    )["token"]
    return f"impersonated users record {user_id}"


def run_aid_sync(http: Http, year: int, *, timeout_s: float = 1800) -> None:
    """POST the aid_postings job's own route for one season and wait for that run to finish."""

    def slot() -> Mapping[str, Any]:
        # The season's own slot: without `year` the route shows the configured season's (statusYearParam).
        status = http.ok("GET", "/api/custom/sync/status", params={"year": year})
        entry = status.get("aid_postings", {})
        return entry if isinstance(entry, Mapping) else {}

    previous = slot().get("run_token", "")
    deadline = time.monotonic() + timeout_s
    while True:
        code, data, _ = http.request("POST", "/api/custom/sync/aid-postings", params={"year": year})
        if code < 300:
            break
        if code != 409 or time.monotonic() > deadline:
            raise SystemExit(f"aid_postings sync for {year} answered {code}: {_fmt(data)}")
        time.sleep(5)
    # The orchestrator puts the run in the job's slot before the POST answers (RunSingleSyncWithService), so the slot
    # read right after it is the run this POST started: its token is the one waited on. Another run's result (another
    # season's, or a later run that replaced this one before it was seen to end) is never taken for it.
    started = slot()
    ours = started.get("run_token")
    if not ours or ours == previous or started.get("year") != year:
        raise SystemExit(
            f"aid_postings sync for {year}: the run it started is not in the slot "
            f"(found token {ours!r}, season {started.get('year')!r})"
        )
    entry = started
    while True:
        if entry.get("run_token") != ours:
            raise SystemExit(
                f"aid_postings sync for {year}: another run ({entry.get('run_token')!r}) replaced it before it was "
                "seen to end, so how it ended is unknown"
            )
        if entry.get("status") not in BUSY:
            if entry.get("status") not in DONE:
                raise SystemExit(f"aid_postings sync for {year} ended {entry.get('status')}: {entry.get('error', '')}")
            return
        if time.monotonic() >= deadline:
            raise SystemExit(f"aid_postings sync for {year} did not finish in {timeout_s:.0f} s")
        time.sleep(3)
        entry = slot()


def _strip_history(data: Any) -> Any:
    """Season › History: its chip counts and total. The operations list is paged and dated, so it is left out. A failed
    read is kept whole, so `diff` still sees it failed."""
    if isinstance(data, Mapping) and not _failed(data):
        return {k: data[k] for k in HISTORY_KEYS}
    return data


class Client(Protocol):
    """What `snapshot` needs from the stack (Http; a table in the tests)."""

    def request(
        self, method: str, path: str, *, params: Mapping[str, Any] | None = None, body: Any = None, pb: bool = False
    ) -> tuple[int, Any, float]: ...

    def ok(self, method: str, path: str, **kw: Any) -> Any: ...

    def pb_records(self, collection: str, fields: Sequence[str], filter_: str = "") -> list[dict[str, Any]]: ...


def _read(
    http: Client,
    section: str,
    path: str,
    params: Mapping[str, Any],
    allow_missing: frozenset[str],
    required: tuple[str, ...] = (),
) -> Any:
    """One compared read. A failed read (an error status, a body that is not JSON, or a body without the `required`
    keys) stops the snapshot unless its section is named in --allow-missing; then it is kept as {"_status": ...}, which
    `diff` reports UNEXPLAINED whatever the other side holds."""
    status, data, _ = http.request("GET", path, params=params)
    if status < 300 and _json_body(data):
        missing = [k for k in required if not isinstance(data, Mapping) or k not in data]
        if not missing:
            return data
        data = {"missing": missing, "body": data}
    if section not in allow_missing:
        raise SystemExit(f"{section}: GET {path} answered {status}: {_fmt(data)} (--allow-missing {section} to go on)")
    print(f"{section}: GET {path} answered {status}; kept as a failed read", file=sys.stderr)
    return {"_status": status, "_detail": data}


def _json_body(data: Any) -> bool:
    """Every read here answers a JSON object or list; anything else (an HTML error page behind a 200) failed."""
    return isinstance(data, Mapping | list)


def _timed(http: Client, path: str, params: Mapping[str, Any], bad: list[int | str]) -> float:
    """One timed read; a failed one (an error page is fast) is recorded in `bad`, which fails its timing in `diff`."""
    status, data, elapsed = http.request("GET", path, params=params)
    if status >= 300:
        bad.append(status)
    elif not _json_body(data):
        bad.append(f"{status} not JSON")
    return elapsed


def _by_description_key(sources: Sequence[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for s in sources:
        key = str(s["description_key"])
        if key in out:
            raise SystemExit(f"aid_sources holds description_key {key!r} twice: the snapshot cannot tell them apart")
        out[key] = {k: v for k, v in s.items() if k != "description_key"}
    return out


def snapshot(
    http: Client,
    years: Sequence[int],
    time_years: Sequence[int],
    *,
    warm_runs: int,
    cold_runs: int,
    allow_missing: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    postings = http.pb_records("aid_postings", POSTING_FIELDS)
    sources = http.pb_records("aid_sources", SOURCE_FIELDS)
    terms = http.pb_records("aid_fund_terms", TERMS_FIELDS)
    snap: dict[str, Any] = {"sources": _by_description_key(sources), "fund_terms": {}, "seasons": {}, "timings": {}}
    for row in sorted(terms, key=lambda r: (r["fund_key"], r["year"])):
        snap["fund_terms"].setdefault(row["fund_key"], []).append({k: v for k, v in row.items() if k != "fund_key"})
    for year in years:
        print(f"season {year}: reading", file=sys.stderr)
        season: dict[str, Any] = {"postings": {}}
        for p in postings:
            if p.get("year") != year:
                continue
            key = str(p["transaction_cm_id"])
            while key in season["postings"]:  # never expected: one row per CampMinder transaction
                key += "+"
            row = {k: v for k, v in p.items() if k not in ("transaction_cm_id", "year", "funder_type")}
            season["postings"][key] = {**row, "ref_funder_type": p.get("funder_type", "")}
        for section, (path, params) in season_reads(year).items():
            required = HISTORY_KEYS if section == "history" else ()
            data = _read(http, section, path, params, allow_missing, required)
            season[section] = _strip_history(data) if section == "history" else data
        for total in ("in_campminder_net", "outside_grants"):
            season.setdefault("money_ledger_lines", {})[total] = _read(
                http, "money_ledger_lines", f"{API}/money/{year}/ledger/lines", {"total": total}, allow_missing
            )
        grants = season["register"].get("grants", []) if isinstance(season["register"], Mapping) else []
        households = sorted({int(g["household_cm_id"]) for g in grants if g.get("household_cm_id")})
        print(f"season {year}: {len(households)} household pages", file=sys.stderr)
        season["households"] = {
            str(hh): _read(http, "households", f"{API}/household-page/{year}/{hh}", {}, allow_missing)
            for hh in households
        }
        snap["seasons"][str(year)] = season
    # Warm first, every season, then cold: a cold read clears every season's cache, and the API re-warms the synced
    # seasons SYNC_WARM_SETTLE_SECONDS after the last clear, which must not land inside a warm measurement. Every timed
    # read's status is kept: a failed read (an error page is fast) fails the timing in `diff`.
    for year in time_years:
        print(f"season {year}: warm timings", file=sys.stderr)
        for name, (path, params) in timed_reads(year).items():
            bad: list[int | str] = []
            _timed(http, path, params, bad)
            runs = [_timed(http, path, params, bad) for _ in range(warm_runs)]
            snap["timings"].setdefault(str(year), {})[name] = {"warm_ms": runs, "bad_status": bad}
    for year in time_years:
        print(f"season {year}: cold timings", file=sys.stderr)
        for name, (path, params) in timed_reads(year).items():
            entry = snap["timings"][str(year)][name]
            runs = []
            for _ in range(cold_runs):
                http.ok("POST", CACHE_CLEAR, params={"sync_type": "aid_postings"})
                runs.append(_timed(http, path, params, entry["bad_status"]))
            entry["cold_ms"] = runs
    return snap


def is_local_base(base: str) -> bool:
    """A stack on this machine: the proof runs on a production COPY, never against a live host."""
    return urlparse(base).hostname in LOCAL_HOSTS


def _years(text: str) -> list[int]:
    out: list[int] = []
    for part in text.split(","):
        if "-" in part:
            lo, hi = part.split("-", 1)
            out.extend(range(int(lo), int(hi) + 1))
        elif part.strip():
            out.append(int(part))
    return out


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    snap = sub.add_parser("snapshot", help="read one stack into a JSON snapshot")
    snap.add_argument("--base", required=True, help="the stack's Caddy, e.g. http://localhost:8356")
    snap.add_argument("--out", required=True, type=Path)
    snap.add_argument(
        "--years", default="", help="seasons to read (2017-2027 or 2026,2027); default: every season with aid postings"
    )
    snap.add_argument("--time-years", default="", help="seasons to time; default: the two latest read")
    snap.add_argument("--warm-runs", type=int, default=5)
    snap.add_argument("--cold-runs", type=int, default=5)
    snap.add_argument("--sync", action="store_true", help="run the aid_postings sync for each season first")
    snap.add_argument("--settle-seconds", type=float, default=60.0, help="wait after --sync for the API's re-warm")
    snap.add_argument("--token", default=os.getenv("WHO_PAYS_PROOF_TOKEN", ""), help="a users token for the API")
    snap.add_argument("--as-user", default=os.getenv("WHO_PAYS_PROOF_USER", ""), help="the users email to impersonate")
    snap.add_argument("--label", default="", help="a note kept in the snapshot's meta (e.g. before / after)")
    snap.add_argument("--timeout", type=float, default=600.0, help="per-request timeout in seconds")
    snap.add_argument(
        "--allow-missing",
        action="append",
        default=[],
        help="a section whose failed read is kept (as a failed read, which diff reports UNEXPLAINED) instead of "
        "stopping the snapshot; comma-separated, off by default",
    )
    snap.add_argument(
        "--i-know-this-is-not-local", action="store_true", help="allow a --base that is not localhost / 127.0.0.1"
    )
    diff = sub.add_parser("diff", help="compare two snapshots")
    diff.add_argument("before", type=Path)
    diff.add_argument("after", type=Path)
    diff.add_argument("--allow", action="append", default=[], help=f"rules, comma-separated: {', '.join(RULES)}")
    diff.add_argument("--summary", action="store_true", help="counts per section and rule only, no values")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.command == "diff":
        allow = [name.strip() for item in args.allow for name in item.split(",") if name.strip()]
        try:
            report = diff_snapshots(
                json.loads(args.before.read_text()), json.loads(args.after.read_text()), allow=allow
            )
        except ValueError as exc:
            print(exc, file=sys.stderr)
            return 2
        print_report(report, summary=args.summary)
        return 0 if report.passed else 1
    if not is_local_base(args.base) and not args.i_know_this_is_not_local:
        print(f"refusing {args.base}: not a local stack (--i-know-this-is-not-local to override)", file=sys.stderr)
        return 2
    load_dotenv(Path.cwd() / ".env", override=False)  # the worktree's superuser credentials, as start_dev.sh reads them
    http = Http(args.base, timeout=args.timeout)
    how = login(http, token=args.token, as_user=args.as_user)
    if args.years:
        years = _years(args.years)
    else:
        years = sorted({int(p["year"]) for p in http.pb_records("aid_postings", ("year",)) if p.get("year")})
    if args.sync:
        for year in years:
            print(f"season {year}: aid_postings sync", file=sys.stderr)
            run_aid_sync(http, year)
        time.sleep(args.settle_seconds)
    time_years = _years(args.time_years) if args.time_years else years[-2:]
    allow_missing = frozenset(n.strip() for item in args.allow_missing for n in item.split(",") if n.strip())
    snap = snapshot(
        http, years, time_years, warm_runs=args.warm_runs, cold_runs=args.cold_runs, allow_missing=allow_missing
    )
    snap["meta"] = {
        "label": args.label,
        "base": args.base,
        "taken_at": datetime.now(UTC).isoformat(),
        "user": how,
        "synced": bool(args.sync),
        "years": years,
        "time_years": time_years,
    }
    args.out.write_text(json.dumps(snap, indent=1, sort_keys=True, default=str))
    print(f"wrote {args.out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
