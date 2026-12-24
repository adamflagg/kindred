"""Camper router -- the camper journey's one server read (kindred#2776), and
the synagogue answer the camper page prints under the tidied name.

Thin by design: parse input, call the service, return the model. The journey's
merge lives in `api/services/camper_journey_service.py` (see api/CLAUDE.md).

Caddy needs no configuration change: its inverse routing sends everything
under /api/* that is not an explicit PocketBase path to FastAPI.
"""

from fastapi import APIRouter, Depends, Query

from api.schemas.camper_congregation import TypedCongregationResponse
from api.schemas.camper_journey import CamperJourneyResponse
from api.services.camper_congregation_service import typed_congregation
from api.services.camper_journey_service import CamperJourneyService
from api.services.lodging_repository import LodgingRepository
from bunking.auth_middleware import AuthUser, get_current_user

from ..dependencies import pb

router = APIRouter(prefix="/api/campers", tags=["campers"])


@router.get("/{person_cm_id}/journey", response_model=CamperJourneyResponse)
async def get_camper_journey(
    person_cm_id: int,
    year: int = Query(..., description="The viewed year. Rows are the years before it."),
    user: AuthUser = Depends(get_current_user),
) -> CamperJourneyResponse:
    """A person's camper journey as of one viewed year: the prior-year rows,
    the header counts, a 21+ person's current-year family weekends as a parent,
    and the TLI/SCIT and adult cabins a current-year row looks itself up by
    (the client builds the rest of the current year from live attendees,
    kindred#2812).

    THE YEAR IS REQUIRED, unlike the household journey and person-housing
    reads this one composes, because the answer depends on it: rows stop
    before it, the counts and the summers cap run through it, and adulthood
    and the household are read off the person's row for it.

    Open to any authenticated user, exactly like those two reads: cabin names,
    session names and dates, and no narrative. `persons` itself requires auth
    in PocketBase, and so does this.
    """
    return await CamperJourneyService(LodgingRepository(pb)).build_camper_journey(person_cm_id, year)


@router.get("/{person_cm_id}/congregation", response_model=TypedCongregationResponse)
async def get_typed_congregation(
    person_cm_id: int,
    year: int = Query(..., description="The viewed year. A family can answer differently each year."),
    user: AuthUser = Depends(get_current_user),
) -> TypedCongregationResponse:
    """What the family typed for their synagogue.

    Open to any authenticated user, like the camper page that shows it: the
    answer was already on `persons` for everyone wherever no listed name was
    found in it. The table it is read from needs `metrics.geo`, hence this read.
    """
    return TypedCongregationResponse(typed=await typed_congregation(pb, person_cm_id, year))
