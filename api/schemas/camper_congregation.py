"""What a family typed for their synagogue (`GET /api/campers/{person_cm_id}/congregation`)."""

from pydantic import BaseModel


class TypedCongregationResponse(BaseModel):
    """`typed` is the answer word for word; `None` when there is none for that year."""

    typed: str | None = None
