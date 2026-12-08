package sync

import (
	"fmt"
	"log/slog"

	"github.com/pocketbase/dbx"
)

// OD-52, owner ruling 2026-12-08 ("2 - A"): an Adult Reg adult at the SAME
// Family Camp weekend as their household's family joins the family's card
// (#3434), so the family's household placement is where they sleep. Their own
// person cabin value ("Reportable Family Camp Cabin") at that weekend is
// therefore never written as a placement -- no card reads it, and a row there
// would only disagree with the card. What the value can still say is that
// CampMinder holds something different for them than for their family:
//
//   - the same cabin as the household's placement at that weekend: nothing to
//     write and nothing to raise;
//   - a different cabin, or no household cabin there at all: a cabin_conflict
//     queue item, so staff can sort it out in CampMinder.
//
// An Adult Reg adult on their own card -- no family enrolled at that weekend --
// is untouched: their person value is placed as before.
//
// The family is the household's DIRECT Family Camp enrolment at the weekend
// (sessionIndexes.Direct), the same "people at the paired weekend" test the
// board's household join uses. Another Adult Reg member of the household is
// not a family: two Adult Reg adults alone share an own card.

// deferToFamilyCard reports whether this attributed person value belongs to an
// Adult Reg adult on their family's card at that weekend. When it does, the
// caller writes nothing for it: this function has already compared it with the
// family's placement and queued a cabin_conflict when they disagree.
//
// An unresolved string is not compared. Its unresolved_alias row is already
// queued; once staff map it, the alias replay runs this same comparison.
func (s *LodgingAssignmentsSync) deferToFamilyCard(in *ingestContext, res AliasResolution, attr Attribution) bool {
	if in.PersonCMID == 0 {
		return false
	}
	sessionCMID := attr.SessionCMID()
	householdCMID, joins, err := s.familyAtWeekend(in.PersonCMID, sessionCMID, in.Year)
	if err != nil {
		// Without the family's enrolment there is no telling whether this is a
		// lone adult (write the row) or one on the family's card (never write
		// it). Writing could create the row the ruling forbids, so nothing is
		// written, and the value is queued rather than dropped.
		slog.Error("lodging_assignments_sync: reading the family's Family Camp enrolment",
			"person_cm_id", in.PersonCMID, "session_cm_id", sessionCMID, "error", err)
		s.Stats.Errors++
		s.recordWriteFailure(in)
		return true
	}
	if !joins {
		return false
	}
	if !res.Resolved {
		return true
	}

	familyUnits, found, err := s.householdPlacementUnits(householdCMID, sessionCMID, in.Year)
	if err != nil {
		slog.Error("lodging_assignments_sync: reading the family's placement",
			"household_cm_id", householdCMID, "session_cm_id", sessionCMID, "error", err)
		s.Stats.Errors++
		s.recordWriteFailure(in)
		return true
	}
	if found && !unitsChanged(familyUnits, s.placementFor(res)) {
		return true
	}
	s.issues.Record(Issue{
		Kind:           issueCabinConflict,
		RawValue:       in.Raw,
		SourceField:    in.SourceField,
		Year:           in.Year,
		HouseholdCMID:  householdCMID,
		PersonCMID:     in.PersonCMID,
		CandidateCMIDs: []int{sessionCMID},
	})
	return true
}

// familyAtWeekend returns the person's household, and whether that household
// has a direct Family Camp enrolment at sessionCMID.
//
// The whole-year sync has the household indexes already (syncHouseholdGrain
// runs first). A replay does not, so they are built on first use, once per
// scope, through the same buildSessionIndexes the sync calls -- one derivation,
// so a click and the next sync agree.
func (s *LodgingAssignmentsSync) familyAtWeekend(personCMID, sessionCMID, year int) (int, bool, error) {
	householdCMID := s.householdOfPerson[personCMID]
	if householdCMID == 0 || sessionCMID == 0 {
		return householdCMID, false, nil
	}
	if !s.householdIndexesLoaded {
		indexes, err := buildSessionIndexes(s.App, year, []string{sessionTypeFamily}, true, allParties)
		if err != nil {
			return householdCMID, false, fmt.Errorf("building household session index: %w", err)
		}
		s.householdIndexes = indexes
		s.householdIndexesLoaded = true
	}
	return householdCMID, sessionIndexHasWindow(s.householdIndexes.Direct[householdCMID], sessionCMID), nil
}

// householdPlacementUnits returns the units of the household's placement at a
// weekend, and whether it has one.
//
// It reads lodging_assignments, which the household grain wrote earlier in
// this same run (and which a replay reads too). A dry run writes nothing, so
// the household grain's plan from this run is read first.
func (s *LodgingAssignmentsSync) householdPlacementUnits(householdCMID, sessionCMID, year int) ([]string, bool, error) {
	if s.DryRun {
		if units, ok := s.plannedHouseholdUnits[householdSessionKey{householdCMID, sessionCMID}]; ok {
			return units, true, nil
		}
	}
	rows, err := s.App.FindRecordsByFilter("lodging_assignments",
		"session_cm_id = {:session} && year = {:year} && household_cm_id = {:hh} && person_cm_id = 0",
		"", 1, 0, dbx.Params{"session": sessionCMID, "year": year, "hh": householdCMID})
	if err != nil {
		return nil, false, fmt.Errorf("looking up the household's placement: %w", err)
	}
	if len(rows) == 0 {
		return nil, false, nil
	}
	return rows[0].GetStringSlice("units"), true, nil
}

// householdSessionKey keys a dry run's planned household placements.
type householdSessionKey struct {
	HouseholdCMID int
	SessionCMID   int
}
