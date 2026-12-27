"""Who counts as an applicant, and the day they applied: the one rule Day 1 and Velocity share (owner, 2026-12-22).

"I thought that was applicants, period?": everyone who sent an application in counts, whatever happened next.
The day is the day the family signed up, not the day the office got to it.
"""

from datetime import date
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.applications import applied_on, is_applicant, synced_live


def _record(
    applied: str = "", *, created: str = "2026-02-05 19:45:18.389Z", status_id: int = 2, posted: str = ""
) -> Any:
    return SimpleNamespace(
        person_id=1, status_id=status_id, effective_date=applied, enrollment_date=posted, created=created
    )


@pytest.mark.parametrize("status_id", [1, 2, 4, 8, 16, 32, 64, 128, 256])
def test_everyone_who_applied_is_an_applicant_whatever_happened_next(status_id: int) -> None:
    assert is_applicant(_record(status_id=status_id))


def test_an_unfinished_registration_was_never_sent_in() -> None:
    assert not is_applicant(_record(status_id=512))


class TestAFormClearedInCampMinder:
    """Started, never sent in, then cleared: "if people are not actually applied, they aren't applicants" (owner,
    2026-12-23). The sync sees it go from unfinished straight to none."""

    STARTED = "2025-11-05 02:00:03.000Z"  # 5pm on Nov 4 at camp, seen an hour later

    def _cleared(self, dated: str, *, cleared: str = "2025-11-17 22:23:44.000Z", status_id: int = 1) -> Any:
        return _record(dated, created=self.STARTED, status_id=status_id, posted=cleared)

    def test_it_is_not_an_application(self) -> None:
        assert not is_applicant(self._cleared("2025-11-04"), form_cleared=True)

    def test_it_was_sent_in_when_campminder_moved_its_date_to_the_day_it_was_cleared(self) -> None:
        """CampMinder moves its date when a form is sent in, and the office can clear it before the next sync."""
        assert is_applicant(self._cleared("2025-11-17 00:00:00.000Z"), form_cleared=True)

    def test_cleared_the_day_it_was_started_the_date_never_moved(self) -> None:
        record = self._cleared("2025-11-04", cleared="2025-11-05 05:39:35.000Z")  # 9:39pm on Nov 4 at camp
        assert not is_applicant(record, form_cleared=True)

    @pytest.mark.parametrize("dated", ["2025-11-10", "2025-11-20", ""])
    def test_a_date_that_is_not_the_day_it_was_cleared_says_nothing(self, dated: str) -> None:
        assert not is_applicant(self._cleared(dated), form_cleared=True)

    def test_one_with_another_status_since_was_sent_in(self) -> None:
        assert is_applicant(self._cleared("2025-11-04", status_id=4), form_cleared=True)


class TestSyncedLive:
    def test_the_sync_was_running_when_its_first_record_is_from_before_the_opening(self) -> None:
        records = [_record(created="2025-11-12 07:30:00.000Z"), _record(created="2025-12-01 10:00:00.000Z")]
        assert synced_live(records, date(2025, 11, 12))

    def test_a_first_import_on_the_opening_day_is_not_live(self) -> None:
        assert not synced_live([_record(created="2025-11-12 08:30:00.000Z")], date(2025, 11, 12))

    def test_no_records_is_not_live(self) -> None:
        assert not synced_live([], date(2025, 11, 12))


class TestAnOlderSeason:
    """Kindred was not syncing it, so the registration form says when the family signed up."""

    def test_the_form_undoes_the_office_approving_a_batch_the_next_day(self) -> None:
        forms = ["2025-11-12T18:05:00.1234567+00:00", "2025-11-13T22:00:00+00:00"]
        assert applied_on(_record("2025-11-13"), live=False, form_times=forms) == date(2025, 11, 12)

    def test_the_form_time_is_read_in_pacific_time(self) -> None:
        """5am UTC is still the evening before at camp."""
        assert applied_on(_record("2025-11-13"), live=False, form_times=["2025-11-13T05:00:00+00:00"]) == date(
            2025, 11, 12
        )

    @pytest.mark.parametrize("form", ["2025-11-08T20:00:00+00:00", "2025-11-14T20:00:00+00:00", "soon", ""])
    def test_a_form_saved_at_another_time_leaves_the_application_date(self, form: str) -> None:
        assert applied_on(_record("2025-11-13"), live=False, form_times=[form]) == date(2025, 11, 13)

    def test_no_form_leaves_the_application_date(self) -> None:
        assert applied_on(_record("2025-11-13 00:00:00.000Z"), live=False, form_times=[]) == date(2025, 11, 13)


class TestASeasonTheSyncWasRunningFor:
    def test_the_day_the_sync_first_saw_it_when_that_is_earlier(self) -> None:
        record = _record("2025-11-14", created="2025-11-12 20:00:03.000Z")
        assert applied_on(record, live=True, form_times=[]) == date(2025, 11, 12)

    def test_what_the_midnight_sync_first_sees_was_sent_in_the_day_before(self) -> None:
        record = _record("2025-11-13", created="2025-11-13 08:00:03.000Z")
        assert applied_on(record, live=True, form_times=[]) == date(2025, 11, 12)

    def test_the_application_date_when_the_sync_saw_it_later(self) -> None:
        record = _record("2025-11-12", created="2025-11-15 20:00:03.000Z")
        assert applied_on(record, live=True, form_times=[]) == date(2025, 11, 12)

    def test_the_form_is_not_asked(self) -> None:
        record = _record("2025-11-13", created="2025-11-13 20:00:03.000Z")
        assert applied_on(record, live=True, form_times=["2025-11-11T20:00:00+00:00"]) == date(2025, 11, 13)


class TestAnApplicationTheSyncSawUnfinished:
    """It counts from when the family sent it in, not from when they started the form (owner, 2026-12-23: "yes")."""

    STARTED = "2025-11-12 20:00:03.000Z"

    @pytest.mark.parametrize("dated", ["2025-11-28", "2025-11-12", ""])
    def test_the_day_it_was_sent_in_whichever_day_campminder_kept(self, dated: str) -> None:
        """CampMinder usually moves its date to the day the form was sent in; some rows keep the day it was started."""
        record = _record(dated, created=self.STARTED)
        day = applied_on(record, live=True, form_times=[], sent_in="2025-11-28 20:00:03.000Z")
        assert day == date(2025, 11, 28)

    def test_what_the_midnight_sync_first_sees_sent_in_was_sent_in_the_day_before(self) -> None:
        record = _record("2025-11-12", created=self.STARTED)
        assert applied_on(record, live=True, form_times=[], sent_in="2025-11-28 08:00:03.000Z") == date(2025, 11, 27)

    def test_never_later_than_the_first_charge(self) -> None:
        record = _record("2025-11-12", created=self.STARTED)
        charge, seen = "2025-11-20 20:00:00.000Z", "2025-11-28 20:00:03.000Z"
        assert applied_on(record, live=True, form_times=[], first_charge=charge, sent_in=seen) == date(2025, 11, 20)

    def test_a_season_imported_later_still_reads_its_own_date(self) -> None:
        """There the sync ran too late to say when registration-week forms were started or sent."""
        record = _record("2025-11-28", created="2026-02-05 19:45:18.389Z")
        assert applied_on(record, live=False, form_times=[], sent_in="2026-02-20 20:00:03.000Z") == date(2025, 11, 28)


def test_a_record_with_no_application_date_falls_back_to_its_status_date() -> None:
    assert applied_on(_record(posted="2025-11-20 17:00:00.000Z"), live=False, form_times=[]) == date(2025, 11, 20)


def test_a_record_with_no_date_at_all_has_no_day() -> None:
    assert applied_on(_record(created=""), live=True, form_times=[]) is None


class TestTheFirstCharge:
    """The camp fee posts when a camper is given a spot, so nobody applied after it. CampMinder's bulk cancellations
    wrote their own day over the application date, and no form is near that one."""

    @pytest.mark.parametrize("live", [True, False])
    def test_an_application_dated_after_it_is_moved_back_to_it(self, live: bool) -> None:
        record = _record("2026-04-10", created="2026-04-11 20:00:03.000Z")
        day = applied_on(record, live=live, form_times=[], first_charge="2025-11-13 05:00:00.000Z")
        assert day == date(2025, 11, 12)  # 5am UTC is still the evening before at camp

    def test_an_application_dated_before_it_keeps_its_day(self) -> None:
        charge = "2025-11-20 20:00:00.000Z"
        assert applied_on(_record("2025-11-13"), live=False, form_times=[], first_charge=charge) == date(2025, 11, 13)
