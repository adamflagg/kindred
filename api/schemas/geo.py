"""
Pydantic schemas for geo management API endpoints.

Defines response models for gap classification, canonical search,
source inspection, and override CRUD.
"""

from typing import Literal

from pydantic import BaseModel, Field

from api.constants.geo import GeoCategory


class GapItem(BaseModel):
    """A single gap entry (normalized value missing coordinates)."""

    name: str = Field(description="The normalized/canonical name")
    count: int = Field(description="Total camper count referencing this value")
    percentage: float = Field(description="Percentage of total gap campers")
    source_count: int = Field(default=0, description="Number of raw value variants that map to this")
    state_distribution: dict[str, int] = Field(
        default_factory=dict,
        description="Count of persons per state/country for this gap",
    )


class GapsResponse(BaseModel):
    """Three-tier gap classification response."""

    canonical_no_coords: list[GapItem] = Field(
        description="Known entries (in the static lookup, or approved by staff) missing coordinates"
    )
    non_canonical_grouped: list[GapItem] = Field(
        description="Non-canonical entries with multiple source variants (discovered by clustering)"
    )
    non_canonical_ungrouped: list[GapItem] = Field(description="Single raw values that passed through unmatched")
    total_gaps: int = Field(description="Total number of distinct gap entries")
    matched: int = Field(
        description="Distinct names nobody has to resolve: listed, approved by staff, or placed. With the two "
        "non-canonical lists it adds up to every name in scope"
    )


class CanonicalEntry(BaseModel):
    """A canonical entry with metadata."""

    canonical_name: str = Field(description="The canonical/normalized name")
    city: str = Field(default="", description="City from location data")
    state: str = Field(default="", description="State from location data")
    country: str = Field(default="", description="Country code (empty = US)")
    source: str = Field(default="", description="Data source: nces, simplemaps, curated, manual, suggested")
    has_coords: bool = Field(default=False, description="Whether coordinates are available")
    camper_count: int = Field(
        default=0, description="Campers with this value, each once; 0 when none of those counted has it"
    )


class CanonicalSearchResponse(BaseModel):
    """Response for canonical search endpoint."""

    results: list[CanonicalEntry] = Field(description="Matching canonical entries")


class SourceItem(BaseModel):
    """A raw value variant that maps to a canonical name."""

    original_value: str = Field(description="The original/raw value from source data")
    count: int = Field(description="Campers with this raw value, each once; 0 when none of those counted has it")
    confidence: float = Field(description="Normalization confidence score (0.0-1.0)")
    state_distribution: dict[str, int] = Field(
        default_factory=dict,
        description="Count of persons per state/country for this source value",
    )


class SourcesResponse(BaseModel):
    """Response for source inspection endpoint."""

    canonical_name: str = Field(description="The canonical name being inspected")
    city: str = Field(default="", description="City from location data")
    state: str = Field(default="", description="State from location data")
    country: str = Field(default="", description="Country code (empty = US)")
    sources: list[SourceItem] = Field(description="Raw value variants sorted by count descending")


class OverrideCreate(BaseModel):
    """Request body for creating a geo override."""

    category: GeoCategory = Field(description="Category: city, school, or congregation")
    override_type: Literal["alias", "canonical", "merge"] = Field(
        description="Override type: alias, canonical, or merge"
    )
    raw_value: str | None = Field(default=None, description="Original raw value (for alias type)")
    canonical_name: str = Field(description="The canonical/normalized name")
    city: str | None = Field(default=None, description="City for location context")
    state: str | None = Field(default=None, description="State for location context")
    lat: float | None = Field(default=None, description="Latitude coordinate")
    lng: float | None = Field(default=None, description="Longitude coordinate")
    merged_into: str | None = Field(default=None, description="Target canonical name (for merge type)")
    notes: str | None = Field(default=None, description="Free-form notes")
    year: int = Field(description="Year scope")


class OverrideResponse(BaseModel):
    """Response model for a geo override record."""

    id: str = Field(description="PocketBase record ID")
    category: str = Field(description="Category: city, school, or congregation")
    override_type: Literal["alias", "canonical", "merge", "rejected"] = Field(
        description="Override type: alias, canonical, merge, or rejected"
    )
    raw_value: str | None = Field(default=None, description="Original raw value (for alias type)")
    canonical_name: str = Field(description="The canonical/normalized name")
    city: str | None = Field(default=None, description="City for location context")
    state: str | None = Field(default=None, description="State for location context")
    address_country: str | None = Field(default=None, description="Country code for location context")
    lat: float | None = Field(default=None, description="Latitude coordinate")
    lng: float | None = Field(default=None, description="Longitude coordinate")
    merged_into: str | None = Field(default=None, description="Target canonical name (for merge type)")
    notes: str | None = Field(default=None, description="Free-form notes")
    year: int = Field(description="Year scope")
    nominatim_status: str | None = Field(
        default=None, description="Nominatim lookup status: resolved, no_result, ambiguous"
    )


class NameMove(BaseModel):
    """What an undo does to one name."""

    name: str = Field(description="The name families wrote, or the one it was listed under")
    now: str = Field(description="What it counts as today")
    after: str | None = Field(
        description="What it counts as once undone, through another saved choice. Null: what it was before anyone chose"
    )


class UndoChange(BaseModel):
    """What an undo does in these seasons, once their next sync has run."""

    seasons: list[int] = Field(description="Newest first")
    moves: list[NameMove] = Field(description="Empty when another saved choice decides")


class SavedNameItem(BaseModel):
    """A choice staff saved about a name, and what undoing it changes."""

    id: str = Field(description="PocketBase record ID")
    kind: Literal["merge", "mapping", "rename", "approval", "rejection"] = Field(
        description="merge: one listed name into another; mapping: a name to a listed one; rename: to a new name; "
        "approval: the name is right; rejection: it is off the page"
    )
    name: str = Field(description="The name the choice is about")
    becomes: str = Field(description="The name it was given. An approval and a rejection keep the name")
    year: int = Field(description="The season it was saved in")
    counts_from: int = Field(description="The first season it counts in, the one before `year`; it holds from then on")
    saved_at: str = Field(description="When it was last saved, ISO 8601 UTC")
    saved_by: str | None = Field(description="Who saved it last. Null when that was before saves were logged")
    replaced: bool = Field(description="A later choice about the same name counts instead")
    kept_from: int | None = Field(
        description="From this season on another saved choice approves or rejects the name too, so the undo changes "
        "nothing there. Null when none does"
    )
    changes: list[UndoChange] = Field(description="By season, newest first; seasons that change alike share an entry")
    unchanged_seasons: list[int] = Field(description="Closed seasons it was applied to, which no sync redoes")
    stays: list[str] = Field(description="Names still counted under `becomes`, or where it leads, by their own choices")
    drops_name: bool = Field(description="The undo also takes `becomes` off the known names: only this choice made it")
    drops_spot: bool = Field(description="The undo also takes `becomes` off the map, at once")


class UndoSavedNameRequest(BaseModel):
    """Request body for undoing a saved choice about a name."""

    becomes: str = Field(description="The name the undone choice gave, as the list showed it", min_length=1)


class PlaceCoords(BaseModel):
    """Where the map draws a place: its name and its spot, and nothing about who saved it or why."""

    category: GeoCategory = Field(description="Category: city, school, or congregation")
    name: str = Field(description="The canonical name the map looks up")
    lat: float = Field(description="Latitude coordinate")
    lng: float = Field(description="Longitude coordinate")


class MergeRequest(BaseModel):
    """Request body for merging one canonical into another."""

    target: str = Field(description="Target canonical name to merge into")
    category: GeoCategory = Field(description="Category: city, school, or congregation")
    year: int = Field(description="Year scope")


class MergeResponse(BaseModel):
    """Response for canonical merge operation."""

    merged_count: int = Field(description="Number of mappings reassigned")


class ApproveRequest(BaseModel):
    """Request body for approving a suggested canonical."""

    category: GeoCategory = Field(description="Category: city, school, or congregation")
    year: int = Field(description="Year scope")
    city: str = Field(default="", description="Confirmed city")
    state: str = Field(default="", description="Confirmed state")
    country: str = Field(default="", description="Confirmed country")


class RejectRequest(BaseModel):
    """Request body for rejecting a suggested canonical."""

    category: GeoCategory = Field(description="Category: city, school, or congregation")
    year: int = Field(description="Year scope")


class RejectResponse(BaseModel):
    """Response for rejecting a suggested canonical."""

    dissolved_count: int = Field(description="Number of mappings dissolved")


class BatchResolveResponse(BaseModel):
    """Response for batch coordinate resolution."""

    resolved: int
    skipped: int
    skipped_names: list[str]
    not_placed: list[str] = Field(
        description="Every known name still without a spot: the skipped ones, and those an earlier run could not place"
    )
    no_answer: list[str] = Field(
        description="Those of not_placed whose lookup got no answer this time: the next run asks for them again"
    )
    paused: bool = False
