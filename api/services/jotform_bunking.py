"""An adult-weekend guest's Jotform bunking request, for the roster (kindred#2759).

Pure: no I/O. The repository hands in rows; this builds the payload. The
change rule lives HERE rather than in the browser so the card's "changed" dot,
the panel's inline markup and the tests all read one computation.

Rules, verbatim from the issue body's 2026-09-24 rulings:
  * "no request", "no preference", "none", "n/a" and the like are NO request.
  * A request splits on , ; / & "and" and newlines.
  * "Emma and Olivia Johnson" is Emma Johnson and Olivia Johnson, where the
    surname is clearly shared (kindred#2828, owner ruling 2026-12-23).
  * Two items at Jaro-Winkler >= 0.88 are one name re-spelled, not a removal
    plus an addition.
  * A version with an item that is not name-shaped -- more than 4 words, or
    I/we/my/if/please/list/whoever/whomever, or "not sure" -- falls back to
    showing every version in full.
  * A dropped item keeps the position it had.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import Any, NamedTuple

from rapidfuzz.distance import JaroWinkler

from api.schemas.lodging import (
    BunkingRequestChange,
    BunkingRequestChangeItem,
    BunkingRequestSummary,
    BunkingRequestVersion,
    ComingWithToken,
    JotformAccommodationAnswer,
    JotformNeedAnswer,
    JotformWriteInPerson,
)
from api.services.adult_need_answers import (
    ADULT_CPAP_FIELD_CM_ID,
    HOUSING_ACCOMODATION_FIELD_CM_ID,
    classify_cpap_answer,
    parse_bool_field_value,
)

RESPELL_THRESHOLD = 0.88
MAX_NAME_WORDS = 4
# More items than any real request holds: a filing this long is not name-shaped, so it is shown as
# prose and never diffed item by item (the diff is quadratic in the item count).
MAX_NAME_ITEMS = 40

# Controller ruling D6: any case, trailing "." / "!" tolerated, plus the
# indifferent phrases. Whole-answer matches only, so a request that NAMES
# someone ("Anyone but Liam Garcia") is never read as no request.
_NO_REQUEST = re.compile(
    r"^(no|none|nope|n/?a|-+|no requests?|no preferences?|no special requests?|not applicable"
    r"|anyone|no one in particular|doesn['\u2019]t matter|does not matter)[.!]*$",
    re.IGNORECASE,
)
_SEPARATOR = re.compile(r"([,;/\n])")
_JOINER = re.compile(r"&|\band\b", re.IGNORECASE)
_PROSE_WORDS = frozenset({"i", "we", "my", "if", "please", "list", "whoever", "whomever"})
# "Emma and Olivia Johnson": one word, one joiner, then exactly two words, with
# an optional note in brackets after them.
_NAME_WORD = r"[^\W\d_]+(?:['\u2019-][^\W\d_]+)*"
_SHARED_SURNAME = re.compile(
    rf"({_NAME_WORD})(?:\s+and\s+|\s*&\s*)({_NAME_WORD})\s+({_NAME_WORD})(?:\s*\([^()]*\))?\.?",
    re.IGNORECASE,
)
# Words in that shape that are not names ("Emma and her sister", "Mom and Olivia Johnson").
_PLAIN_WORDS = """
me myself us you he him his she her they them their our your
a an the any anyone anybody someone somebody everyone everybody nobody no none not one
other others another both either near next same with without
mr mrs ms dr rabbi cantor
mom mum mama mother dad papa father parent parents sister sisters brother brothers sibling siblings
son sons daughter daughters kid kids child children baby wife husband spouse partner fiance fiancee
girlfriend boyfriend friend friends bestie buddy buddies aunt auntie uncle niece nephew cousin cousins
grandma grandmother grandpa grandfather family group crew gang roommate roommates bunkmate bunkmates
camp cabin room tent
too also only again together thanks thank maybe possibly possible etc
"""
_NOT_A_NAME = _PROSE_WORDS | frozenset(_PLAIN_WORDS.split())
# Second halves of a double first name: "Emma and Olivia Grace" may name no
# surname at all. A real surname among these is left alone too.
_SECOND_FIRST_NAMES = frozenset(
    {"ann", "anne", "belle", "beth", "claire", "ellen", "faith", "grace", "hope", "jane", "jean", "jo", "kate"}
    | {"leigh", "lou", "louise", "lynn", "lynne", "mae", "marie", "may", "paul", "rose", "sue"}
)
_NOT_SURE = re.compile(r"not sure", re.IGNORECASE)

_COMING_PATTERNS: tuple[tuple[ComingWithToken, re.Pattern[str]], ...] = (
    ("solo", re.compile(r"\bsolo\b", re.IGNORECASE)),
    ("family", re.compile(r"with family", re.IGNORECASE)),
    ("friends", re.compile(r"with friends", re.IGNORECASE)),
    ("partner", re.compile(r"partner", re.IGNORECASE)),
)


def normalize_request(text: str) -> str:
    """The bunking answer, trimmed, with "no request"-style words read as ""."""
    stripped = (text or "").strip()
    return "" if _NO_REQUEST.match(stripped) else stripped


def fold(name: str) -> str:
    """Case- and accent-folded, whitespace collapsed -- the identity of an item."""
    decomposed = unicodedata.normalize("NFKD", name)
    bare = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(bare.lower().split())


class _Item(NamedTuple):
    typed: str
    # `typed`, plus the surname a lone first name shares with the name after it.
    full: str


def _shared_surname(chunk: str) -> str:
    """The surname of "Emma and Olivia Johnson", or "" when it is not clearly
    shared. A wrong guess invents a person, so anything else is left alone: an
    initial, a double first name, a word that is not a name, or capitals that
    do not match."""
    match = _SHARED_SURNAME.fullmatch(chunk.strip())
    if match is None:
        return ""
    words = match.groups()
    surname = words[2]
    if len(surname) < 2 or fold(surname) in _SECOND_FIRST_NAMES:
        return ""
    if len({word[0].isupper() for word in words}) > 1:
        return ""
    return "" if any(fold(word) in _NOT_A_NAME for word in words) else surname


def _split_request(text: str) -> list[_Item]:
    items: list[_Item] = []
    separators = ""  # those between this chunk and the one before it
    for index, chunk in enumerate(_SEPARATOR.split(text or "")):
        if index % 2:
            separators += chunk
            continue
        if not chunk.strip():
            continue
        # A pair that ends a list ("Emma, Olivia and Riley Garcia") may share
        # nothing; one that starts the request or its own line is a couple.
        surname = "" if separators.strip() else _shared_surname(chunk)
        separators = ""
        for position, raw in enumerate(_JOINER.split(chunk)):
            typed = raw.strip().rstrip(".").strip()
            if typed:
                items.append(_Item(typed, f"{typed} {surname}" if surname and position == 0 else typed))
    return items


def request_items(text: str) -> list[str]:
    """Split a request into its name items, keeping each item's own spelling;
    a lone first name takes the surname it clearly shares."""
    return [item.full for item in _split_request(text)]


def is_name_shaped(text: str) -> bool:
    if _NOT_SURE.search(text or ""):
        return False
    items = request_items(text)
    if len(items) > MAX_NAME_ITEMS:
        return False
    for item in items:
        words = item.split()
        if len(words) > MAX_NAME_WORDS:
            return False
        # The head of a contraction is the ruled word: "I'm" is "I", "we're" is "we".
        if any(re.sub(r"[^a-z']", "", word.lower()).split("'")[0] in _PROSE_WORDS for word in words):
            return False
    return True


def _similarity(a: str, b: str) -> float:
    return float(JaroWinkler.similarity(fold(a), fold(b)))


def _respelling_score(old: str, new: str, shared: Collection[str]) -> float:
    """How alike two items are. Where either took its surname from its
    neighbour (`shared`), the first names must be alike on their own: a surname
    the guest typed once must not make Emma and Emily one person."""
    score = _similarity(old, new)
    if old in shared or new in shared:
        score = min(score, _similarity(old.rsplit(maxsplit=1)[0], new.rsplit(maxsplit=1)[0]))
    return score


def _moved_words(old: str, new: str) -> str:
    """Only the words that changed ("Johnston"), when the word counts match and
    some words did not move; the whole old name otherwise."""
    old_words, new_words = old.split(), new.split()
    if len(old_words) == len(new_words):
        same = sum(1 for a, b in zip(old_words, new_words, strict=True) if a == b)
        if 0 < same < len(old_words):
            return " ".join(a for a, b in zip(old_words, new_words, strict=True) if a != b)
    return old


def diff_items(
    before: Sequence[str], after: Sequence[str], shared: Collection[str] = ()
) -> list[BunkingRequestChangeItem]:
    """`after` in its own order, each item keep/add/respell, with every dropped
    `before` item re-inserted after its nearest surviving predecessor. `shared`
    names the items given a neighbour's surname (`_respelling_score`)."""
    before_keys = {fold(n) for n in before}
    after_keys = {fold(n) for n in after}
    removed = [n for n in before if fold(n) not in after_keys]
    added = [n for n in after if fold(n) not in before_keys]

    respelled: dict[str, str] = {}  # new spelling -> old spelling
    for gone in list(removed):
        if not added:
            break
        best, best_score = added[0], _respelling_score(gone, added[0], shared)
        for candidate in added[1:]:
            score = _respelling_score(gone, candidate, shared)
            if score > best_score:
                best, best_score = candidate, score
        if best_score >= RESPELL_THRESHOLD:
            respelled[best] = gone
            removed.remove(gone)
            added.remove(best)

    out: list[BunkingRequestChangeItem] = []
    for name in after:
        if name in respelled:
            out.append(BunkingRequestChangeItem(text=name, op="respell", was=_moved_words(respelled[name], name)))
        elif name in added:
            out.append(BunkingRequestChangeItem(text=name, op="add"))
        else:
            out.append(BunkingRequestChangeItem(text=name, op="keep"))

    renamed_to = {old: new for new, old in respelled.items()}

    def position(name: str) -> int:
        target = fold(renamed_to.get(name, name))
        for index, item in enumerate(out):
            if item.op != "remove" and fold(item.text) == target:
                return index
        return -1

    removed_set = set(removed)
    for index, name in enumerate(before):
        if name not in removed_set:
            continue
        anchor = -1
        for earlier in reversed(before[:index]):
            found = position(earlier)
            if found >= 0:
                anchor = found
                break
        at = anchor + 1
        while at < len(out) and out[at].op == "remove":
            at += 1
        out.insert(at, BunkingRequestChangeItem(text=name, op="remove"))
    return out


def _comparable_items(before: str, after: str) -> tuple[list[str], list[str]]:
    """Both filings' items, with a shared surname dropped again where the other
    filing has the first name bare: "Emma, Olivia Johnson" re-filed as "Emma
    and Olivia Johnson" asks for the same two people."""
    old, new = _split_request(before), _split_request(after)

    def read(items: list[_Item], other: list[_Item]) -> list[str]:
        there = {fold(item.full) for item in other}
        return [
            item.typed if fold(item.full) not in there and fold(item.typed) in there else item.full for item in items
        ]

    return read(old, new), read(new, old)


def _same_request(before: str, after: str) -> bool:
    """The same people asked for, order-insensitive (controller ruling D4: a
    reorder is not a change -- order carries no ruled meaning)."""
    old, new = _comparable_items(before, after)
    return sorted(map(fold, old)) == sorted(map(fold, new))


def request_changed(versions: Sequence[BunkingRequestVersion]) -> bool:
    """True when ANY two consecutive filings differ, compared as normalized
    item lists (P15, owner 2026-09-24). The card's amber dot reads this.

    Deliberately NOT derived from `resolve_change`, which is the NET change
    between the first and latest filings: a request that moved and moved back
    (A -> A+B -> A) has changed, though its net markup is all keep. Every
    filing counts, blank ones included -- a blank re-file withdraws the
    request, so it is a change.
    """
    return any(not _same_request(a.text, b.text) for a, b in pairwise(versions))


def _withdrawn_then_refiled(versions: Sequence[BunkingRequestVersion]) -> list[BunkingRequestVersion]:
    """The latest withdrawal a request came back from: the blank filing that
    withdrew it and the filing that asked again. Empty when there is none; a
    blank before the first request withdrew nothing."""
    found: list[BunkingRequestVersion] = []
    asked = False
    blank: BunkingRequestVersion | None = None
    for version in versions:
        if version.text:
            if blank is not None:
                found = [blank, version]
            asked, blank = True, None
        elif asked and blank is None:
            blank = version
    return found


def resolve_change(versions: Sequence[BunkingRequestVersion]) -> BunkingRequestChange | None:
    """How the request moved. A blank LATEST filing withdraws the request
    (owner ruling 2026-09-24): every name of the last named filing reads as
    removed. Its mirror (D5): a first request filed after blank ones reads as
    every name added. Blank filings between named ones are skipped, except that
    an `identical` request withdrawn and asked for again (kindred#2828, owner
    ruling 2026-12-23) carries those two filings in `versions`, and their dates."""
    named = [v for v in versions if v.text]
    latest = versions[-1] if versions else None
    if latest is not None and not latest.text and named:
        last_named = named[-1]
        if not is_name_shaped(last_named.text):
            return BunkingRequestChange(
                kind="prose",
                versions=[last_named, latest],
                from_date=last_named.submitted_at,
                to_date=latest.submitted_at,
            )
        return BunkingRequestChange(
            kind="list",
            items=diff_items(request_items(last_named.text), []),
            from_date=last_named.submitted_at,
            to_date=latest.submitted_at,
        )
    if latest is not None and latest.text and len(named) == 1 and len(versions) > 1:
        # Controller ruling D5, the mirror of the blank re-file: a request
        # filed after a blank one shows every name added, from that blank.
        blank = versions[-2]
        if not is_name_shaped(latest.text):
            return BunkingRequestChange(
                kind="prose",
                versions=[blank, latest],
                from_date=blank.submitted_at,
                to_date=latest.submitted_at,
            )
        return BunkingRequestChange(
            kind="list",
            items=diff_items([], request_items(latest.text)),
            from_date=blank.submitted_at,
            to_date=latest.submitted_at,
        )
    if len(named) < 2:
        return None
    first, current = named[0], named[-1]
    if not request_changed(named):
        refiled = _withdrawn_then_refiled(versions)
        start, end = refiled or (first, current)
        return BunkingRequestChange(
            kind="identical",
            count=len(named),
            versions=refiled,
            from_date=start.submitted_at,
            to_date=end.submitted_at,
        )
    if not all(is_name_shaped(v.text) for v in named):
        return BunkingRequestChange(
            kind="prose", versions=list(named), from_date=first.submitted_at, to_date=current.submitted_at
        )
    return BunkingRequestChange(
        kind="list",
        items=diff_items(
            *_comparable_items(first.text, current.text),
            shared={i.full for i in (*_split_request(first.text), *_split_request(current.text)) if i.full != i.typed},
        ),
        from_date=first.submitted_at,
        to_date=current.submitted_at,
    )


def coming_with_tokens(answer_text: str, answer_json: object) -> list[ComingWithToken]:
    """Every ticked "coming with" option, ordered solo, family, friends,
    partner. Read from the checkbox's JSON list when stored, else its text."""
    if isinstance(answer_json, list):
        raw = " ; ".join(str(value) for value in answer_json)
    else:
        raw = answer_text or ""
    return [token for token, pattern in _COMING_PATTERNS if pattern.search(raw)]


# Field-map roles the ROSTER reads for every filing. Identity and emergency
# roles are the ingest's and the admin queue's; the one the board reads is a
# write-in filer's name (`NAME_ROLES`).
ROLE_BUNKING_REQUEST = "bunking_request"
ROLE_COMING_WITH = "coming_with"
ROLE_HOUSING_ACCOMMODATION = "housing_accommodation"
ROLE_ACCOMMODATION_DETAILS = "accommodation_details"
ROLE_CPAP = "cpap"
ROLE_DIRECTOR_NOTES = "director_notes"
ROSTER_ROLES: tuple[str, ...] = (
    ROLE_BUNKING_REQUEST,
    ROLE_COMING_WITH,
    ROLE_HOUSING_ACCOMMODATION,
    ROLE_ACCOMMODATION_DETAILS,
    ROLE_CPAP,
    ROLE_DIRECTOR_NOTES,
)
# Identity roles, read for write-in filings alone (`JotformBunkingRows.names`).
ROLE_FIRST_NAME = "first_name"
ROLE_LAST_NAME = "last_name"
NAME_ROLES: tuple[str, ...] = (ROLE_FIRST_NAME, ROLE_LAST_NAME)
_LIVE_MATCHES = frozenset({"auto", "staff"})
_WRITE_IN_MATCH = "write_in"


class JotformBunkingRows(NamedTuple):
    """One year's Jotform rows for the board, as the repository reads them."""

    forms: list[Any]
    submissions: list[Any]
    answers: list[Any]
    # Filers' first- and last-name answers, read only for write-in filings and
    # only when some write-in has several (`write_ins_share_filings`).
    names: Sequence[Any] = ()


@dataclass(frozen=True)
class JotformFiling:
    """One matched submission, reduced to what the board shows."""

    submission_id: str
    submitted_at: str
    bunking_request: str = ""
    coming_with: tuple[ComingWithToken, ...] = ()
    housing_accommodation: str = ""
    accommodation_details: str = ""
    cpap: str = ""
    director_notes: str = ""
    staff_linked: bool = False
    first_name: str = ""
    last_name: str = ""


def _role_answer(by_question: Mapping[str, Any], field_map: Mapping[str, Any], role: str) -> Any | None:
    qid = str(field_map.get(role, "") or "")
    return by_question.get(qid) if qid else None


def _role_text(by_question: Mapping[str, Any], field_map: Mapping[str, Any], role: str) -> str:
    answer = _role_answer(by_question, field_map, role)
    return str(getattr(answer, "answer_text", "") or "").strip() if answer is not None else ""


def answer_part(answer: Any, part: str) -> str:
    """One part ("first", "last") of a name answer: Jotform's full-name question
    holds both in one answer, any other question is that part alone."""
    if answer is None:
        return ""
    data = getattr(answer, "answer_json", None)
    if getattr(answer, "question_type", "") == "control_fullname" and isinstance(data, dict):
        return str(data.get(part, "") or "").strip()
    return str(getattr(answer, "answer_text", "") or "").strip()


def _write_in_key(sub: Any) -> str:
    """The board write-in a filing is linked to, or "" for any other filing."""
    linked = str(getattr(sub, "match_status", "") or "") == _WRITE_IN_MATCH
    return str(getattr(sub, "write_in_key", "") or "") if linked else ""


def write_ins_share_filings(submissions: Sequence[Any]) -> bool:
    """Whether any write-in has more than one linked filing on its weekend: only
    then does the board need the filers' names, to say whose answer is whose."""
    keys = [(int(getattr(sub, "session_cm_id", 0) or 0), key) for sub in submissions if (key := _write_in_key(sub))]
    return len(set(keys)) < len(keys)


def filings_by_person(rows: JotformBunkingRows, *, session_cm_id: int) -> dict[int, list[JotformFiling]]:
    """Each guest's live, matched filings for ONE weekend, oldest first.

    Live = auto- or staff-matched, not DELETED on Jotform. Unmatched, ignored
    and cancelled submissions belong to the admin queue, not the board; a
    write-in link is keyed by its write-in (`filings_by_write_in`), not a guest.
    """
    out: dict[int, list[JotformFiling]] = defaultdict(list)
    for sub, filing in _filings(rows, session_cm_id=session_cm_id):
        status = str(getattr(sub, "match_status", "") or "")
        person_cm_id = int(getattr(sub, "person_cm_id", 0) or 0)
        if status in _LIVE_MATCHES and person_cm_id > 0:
            out[person_cm_id].append(filing)
    for filings in out.values():
        filings.sort(key=lambda filing: filing.submitted_at)
    return dict(out)


def filings_by_write_in(rows: JotformBunkingRows, *, session_cm_id: int) -> dict[str, list[JotformFiling]]:
    """Each board write-in's linked filings for ONE weekend, by the write-in's
    link key, oldest first (kindred#2759 follow-up). A write-in for a party of
    several may carry several people's filings."""
    out: dict[str, list[JotformFiling]] = defaultdict(list)
    for sub, filing in _filings(rows, session_cm_id=session_cm_id):
        if key := _write_in_key(sub):
            out[key].append(filing)
    for filings in out.values():
        filings.sort(key=lambda filing: filing.submitted_at)
    return dict(out)


def _filings(rows: JotformBunkingRows, *, session_cm_id: int) -> list[tuple[Any, JotformFiling]]:
    """Every live (not DELETED) submission of one weekend with the answers the
    board reads."""
    field_maps = {str(form.id): dict(getattr(form, "field_map", None) or {}) for form in rows.forms}
    answers: dict[str, dict[str, Any]] = defaultdict(dict)
    for answer in rows.answers:
        answers[str(answer.submission)][str(answer.question_id)] = answer
    names: dict[str, dict[str, Any]] = defaultdict(dict)
    for name in rows.names:
        names[str(name.submission)][str(name.question_id)] = name

    out: list[tuple[Any, JotformFiling]] = []
    for sub in rows.submissions:
        if int(getattr(sub, "session_cm_id", 0) or 0) != session_cm_id:
            continue
        if str(getattr(sub, "jotform_status", "") or "").upper() == "DELETED":
            continue
        status = str(getattr(sub, "match_status", "") or "")
        field_map = field_maps.get(str(sub.form), {})
        by_question = answers.get(str(sub.id), {})
        by_name_question = names.get(str(sub.id), {})
        coming = _role_answer(by_question, field_map, ROLE_COMING_WITH)
        out.append(
            (
                sub,
                JotformFiling(
                    submission_id=str(sub.submission_id),
                    submitted_at=str(getattr(sub, "submitted_at", "") or ""),
                    bunking_request=_role_text(by_question, field_map, ROLE_BUNKING_REQUEST),
                    coming_with=tuple(
                        coming_with_tokens(
                            str(getattr(coming, "answer_text", "") or "") if coming is not None else "",
                            getattr(coming, "answer_json", None) if coming is not None else None,
                        )
                    ),
                    housing_accommodation=_role_text(by_question, field_map, ROLE_HOUSING_ACCOMMODATION),
                    accommodation_details=_role_text(by_question, field_map, ROLE_ACCOMMODATION_DETAILS),
                    cpap=_role_text(by_question, field_map, ROLE_CPAP),
                    director_notes=_role_text(by_question, field_map, ROLE_DIRECTOR_NOTES),
                    staff_linked=status in ("staff", _WRITE_IN_MATCH),
                    first_name=answer_part(_role_answer(by_name_question, field_map, ROLE_FIRST_NAME), "first"),
                    last_name=answer_part(_role_answer(by_name_question, field_map, ROLE_LAST_NAME), "last"),
                ),
            )
        )
    return out


def _yes_no(answer: str) -> str:
    """A Yes/No answer as the panel says it: "Yes", "No", or "" when unanswered."""
    return ("Yes" if parse_bool_field_value(answer) else "No") if answer else ""


def _registration_label(raw: str | None, yes: bool) -> str:
    if raw is None or not raw.strip():
        return "blank"
    return "Yes" if yes else "No"


def jotform_need_disagreements(latest: JotformFiling, registration: Mapping[int, str]) -> list[JotformNeedAnswer]:
    """Where the latest filing's housing-accommodation or CPAP answer differs
    from the guest's CampMinder registration (kindred#2766's source). A blank
    registration counts as No; an unanswered Jotform question says nothing.
    """
    says: list[JotformNeedAnswer] = []
    if latest.housing_accommodation:
        jot = parse_bool_field_value(latest.housing_accommodation)
        raw = registration.get(HOUSING_ACCOMODATION_FIELD_CM_ID)
        reg = parse_bool_field_value(raw or "")
        if jot != reg:
            says.append(
                JotformNeedAnswer(
                    need="accommodation",
                    registration=_registration_label(raw, reg),
                    jotform="Yes" if jot else "No",
                    submitted_at=latest.submitted_at,
                )
            )
    if latest.cpap:
        jot = parse_bool_field_value(latest.cpap)
        raw = registration.get(ADULT_CPAP_FIELD_CM_ID)
        reg = classify_cpap_answer(raw or "").power
        if jot != reg:
            says.append(
                JotformNeedAnswer(
                    need="cpap",
                    registration=_registration_label(raw, reg),
                    jotform="Yes" if jot else "No",
                    submitted_at=latest.submitted_at,
                )
            )
    return says


def jotform_accommodation(latest: JotformFiling, registration: Mapping[int, str]) -> JotformAccommodationAnswer:
    """The latest filing's accommodation answer and comment, unconditionally:
    unlike `jotform_need_disagreements`, agreement drops nothing."""
    raw = registration.get(HOUSING_ACCOMODATION_FIELD_CM_ID)
    return JotformAccommodationAnswer(
        answer=_yes_no(latest.housing_accommodation),
        registration=_registration_label(raw, parse_bool_field_value(raw or "")),
        details=latest.accommodation_details,
        submitted_at=latest.submitted_at,
    )


def build_bunking_request(
    filings: Sequence[JotformFiling], registration: Mapping[int, str] | None = None
) -> BunkingRequestSummary:
    """One guest's `bunking_request` block. `filings` oldest first."""
    if not filings:
        return BunkingRequestSummary(state="no_form")
    versions = [
        BunkingRequestVersion(submitted_at=f.submitted_at, text=normalize_request(f.bunking_request)) for f in filings
    ]
    # Owner ruling 2026-09-24: the latest filing is current even when blank.
    current = versions[-1].text
    latest = filings[-1]
    return BunkingRequestSummary(
        state="request" if current else "none",
        current_text=current,
        versions=versions,
        change=resolve_change(versions),
        changed=request_changed(versions),
        coming_with=list(latest.coming_with),
        submitted=[f.submitted_at for f in filings],
        staff_linked=any(f.staff_linked for f in filings),
        jotform_says=jotform_need_disagreements(latest, registration or {}),
        accommodation=jotform_accommodation(latest, registration or {}),
        director_notes=latest.director_notes,
    )


def filer_key(first: str, last: str) -> tuple[str, str] | None:
    """Who filed, by folded first AND last name; None when either is missing, so
    such a filing is nobody else's. Deliberately exact: a likeness is never one person."""
    key = (fold(first), fold(last))
    return key if all(key) else None


def _people(filings: Sequence[JotformFiling]) -> list[JotformWriteInPerson]:
    """Each person's request and housing answers from their own filings, in the
    order they first filed; [] when one person filed them all. `filings` oldest first."""
    theirs: dict[object, list[JotformFiling]] = defaultdict(list)
    for index, filing in enumerate(filings):
        theirs[filer_key(filing.first_name, filing.last_name) or index].append(filing)
    if len(theirs) < 2:
        return []
    return [
        JotformWriteInPerson(
            name=f"{own[-1].first_name} {own[-1].last_name}".strip(),
            submitted_at=own[-1].submitted_at,
            accommodation=jotform_accommodation(own[-1], {}),
            cpap=_yes_no(own[-1].cpap),
            request=build_bunking_request(own),
        )
        for own in theirs.values()
    ]


def build_write_in_request(filings: Sequence[JotformFiling]) -> BunkingRequestSummary:
    """A board write-in's `bunking_request` block. It can stand for several
    people with a form each: then each one's request and housing answers travel
    by name, and two people's forms are never read as one person's change."""
    summary = build_bunking_request(filings)
    people = _people(filings)
    if not people:
        return summary
    requests = [person.request for person in people]
    ticked = {token for request in requests for token in request.coming_with}
    return summary.model_copy(
        update={
            "people": people,
            "state": "request" if any(request.state == "request" for request in requests) else "none",
            "changed": any(request.changed for request in requests),
            "coming_with": [token for token, _ in _COMING_PATTERNS if token in ticked],
            # Each of these is one person's, never the write-in's.
            "current_text": "",
            "versions": [],
            "change": None,
            "director_notes": "",
            "accommodation": None,
            "jotform_says": [],
        }
    )
