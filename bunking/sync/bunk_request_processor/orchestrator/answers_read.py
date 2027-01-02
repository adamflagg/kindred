"""No answer is stamped read without a request or a reason.

One line of the run's log gives the numbers. Two kinds without a request are also a warning of the run: staff's "not bunk
with", and a request form that names an enrolled camper in full. Only the camper's id and the field are said, never the
text, which names other campers.
"""

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass

from bunking.logging_config import get_logger

from ..shared.constants import SourceField

logger = get_logger(__name__)

ONLY_NA = "only N/A"
AI_FOUND_NOTHING = "the AI found nothing"
NO_NAME = "no name was given"
NOT_IN_THE_ANSWER = "the name is not in the answer"
A_UNIT = "the name is a cabin unit"
TAKEN_BACK = "a later entry takes it back"
NOT_ENROLLED = "the camper is not enrolled"
NOT_MADE = "it was read, but no request could be made"
NEXT_RUN = "left for the next run"  # the AI call or the save failed: it is not stamped read


@dataclass(frozen=True)
class AnswerRead:
    camper: int
    field: str
    without_because: str = ""  # one of the above, "" when it has a request
    names_a_camper: bool = False  # looked up only for a form without a request


def report_answers(answers: Sequence[AnswerRead]) -> list[str]:
    """Log the numbers and return the run's warnings."""
    read = [answer for answer in answers if answer.without_because != NEXT_RUN]
    without = [answer for answer in read if answer.without_because]
    reasons = Counter(answer.without_because for answer in without)
    why = ", ".join(f"{reason}: {n}" for reason, n in sorted(reasons.items(), key=lambda one: (-one[1], one[0])))
    logger.info(
        f"Answers read: {len(read)}, with a request: {len(read) - len(without)}, without: {len(without)}"
        f"{f' ({why})' if why else ''}; {NEXT_RUN}: {len(answers) - len(read)}"
    )
    warnings = []
    for answer in without:
        if answer.field == SourceField.STAFF_NOT_BUNK_WITH and answer.without_because != ONLY_NA:
            warnings.append(
                f'Staff\'s "not bunk with" answer about camper {answer.camper} made no request: {answer.without_because}'
            )
        elif answer.names_a_camper:
            warnings.append(
                f"The request form of camper {answer.camper} names an enrolled camper in full and made no request: "
                f"{answer.without_because}"
            )
    return warnings
