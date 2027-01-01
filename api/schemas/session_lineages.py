"""The session lineage explorer's read and edit plan (docs/reference/session-lineages.md).

A session is named "<year>:<cm_id>" here, by the season CampMinder filed it in. Unlike `SessionLineagesResponse`
(schemas/metrics.py), which every signed-in person may read, these carry the row's note and key, so both endpoints need
registration.manage.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from bunking.session_lineage_edits import Action


class ExplorerTab(BaseModel):
    key: str
    label: str


class ExplorerRider(BaseModel):
    """A session that rides with its parent and has no history of its own."""

    name: str
    session_type: str


class ExplorerSession(BaseModel):
    id: str
    year: int  # the season CampMinder filed it in
    season: int  # the season it counts toward, which is where the page shows it
    cm_id: int
    name: str
    session_type: str
    tab: str
    start_date: str | None  # YYYY-MM-DD
    end_date: str | None
    nights: int | None
    group: str | None  # the frame it sits in with its parent or its other parts; unique within a season
    # Its place within its season: by tab, then start date and name, with sessions filed under another right after it.
    # Parts of one session need not be next to each other; `group` says they belong together.
    order: int
    riders: list[ExplorerRider]
    prev: list[str]  # what it is linked to, among the sessions served
    gap: bool  # the link skips a season
    # hand = it has a row, which a person's edit wrote, sometimes an edit of another session it became a part beside;
    # rule = the kept CampMinder id. Set only when `state` is "linked".
    link: Literal["hand", "rule", "none"]
    # For a rule link: to the same id's own last season, or to another session of the history that id belongs to.
    via: Literal["same_id", "id_lineage"] | None
    state: Literal["first", "linked", "to_link", "new", "marker"]
    marker: Literal["placeholder", "duplicate"] | None  # a placeholder carried from last season included
    # Linked to its own id's last season, with a row. Usually a person confirmed that link; the row of a part can also
    # come from an edit of another session, and it does not say which, so this alone does not mean somebody checked it.
    kept: bool
    # The page offers Unlink: a saved link to another id whose Unlink the planner takes. Always False for a kept link,
    # without asking the planner, which would take a rare few: "Not the same session" is the edit that breaks those.
    can_unlink: bool
    not_same: str | None  # marked new although its id ran last season: that session's name
    check: Literal["renamed", "inherited_offset"] | None  # linked, but nobody has looked since it changed
    role: str
    key: str
    note: str
    hint: str | None  # to link, and its id ran before a gap: that session


class SessionLineageExplorerResponse(BaseModel):
    seasons: list[int]
    first_season: int
    newest_season: int
    tabs: list[ExplorerTab]
    sessions: list[ExplorerSession]
    untracked: dict[int, dict[str, int]]  # season -> session_type -> sessions with no history and no parent here


class LineageSessionRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    year: int = Field(ge=2000, le=2100)
    cm_id: int = Field(ge=1)


class LineagePlanRequest(LineageSessionRef):
    action: Action
    target: LineageSessionRef | None = None  # for "link"
    lineage_season: int | None = None  # for "set_season"; null clears it


class LineageRowOp(BaseModel):
    """One row change, field for field the Go edit route's RowOp: the page passes it on untouched."""

    op: Literal["upsert", "delete"]
    year: int
    session_cm_id: int
    lineage_key: str
    role: str
    lineage_season: int | None
    note: str
    reviewed_name: str
    expect: str | None


class LineageMove(BaseModel):
    id: str
    before: list[str]
    after: list[str]
    joins: list[str]
    words: str


class LineagePriceMove(BaseModel):
    id: str
    listed: bool


class LineagePlanResponse(BaseModel):
    """`rows` may be empty: the edit is already true, and there is nothing to save."""

    rows: list[LineageRowOp]
    revision: str
    also_moves: list[LineageMove]
    price_moves: list[LineagePriceMove]
    also_reviewed: list[str]
    pairs: list[tuple[int, int]]
