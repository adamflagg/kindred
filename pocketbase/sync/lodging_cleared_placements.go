package sync

import (
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// A cabin staff clear in CampMinder leaves the live board.
//
// CampMinder does not send a blank for a cleared cabin: it stops returning the answer. So the
// clear passes through two jobs, and both halves are here.
//
//   - The custom-values jobs fetch a party, find its cabin answer gone, and their orphan sweep
//     deletes the stored value. cabinClears makes that one delete record the clear in
//     lodging_value_history in the same transaction, and stops an answer that came back
//     completely empty from counting as a clear.
//   - The assignment ingest reads values, so a party without one never comes up again.
//     sweepClearedPlacements removes its placement, at weekends that have not started.
//
// The rule for every guard below: a placement goes only when CampMinder positively answered
// without the cabin. When in doubt the row stays, which is what the board showed yesterday.

// sourceFieldCabinCleared labels a lodging_assignment_history row written when a placement was
// removed because its cabin was cleared, distinct from sourceFieldOrphanSweep's cancellations.
const sourceFieldCabinCleared = "cabin_cleared"

// PlannedRemoval is one placement a dry run would remove because its cabin was cleared. Unit is
// the placement's label, as assignment history records it.
type PlannedRemoval struct {
	SessionCMID   int
	HouseholdCMID int
	PersonCMID    int
	Unit          string
}

// cabinValueRead is what one grain's pass over the season's cabin values established.
type cabinValueRead struct {
	fieldCMID int
	// parties is every party of the season, by CampMinder id.
	parties map[int]bool
	// held have a cabin value, whether or not it resolves to a unit.
	held map[int]bool
	// heldThere are the cards a cabin value reaches, weekend by weekend. A card can take its
	// cabin from another household (lodging_two_households.go), and only at some weekends.
	heldThere map[householdSessionKey]bool
	// blank have a stored cabin answer that is empty.
	blank map[int]bool
	// unknownOwner is set when a value's owner has no CampMinder id: that owner is some party
	// missing from held, and nothing says which.
	unknownOwner bool
}

func newCabinValueRead(fieldCMID int, cmIDByPBID map[string]int) *cabinValueRead {
	r := &cabinValueRead{
		fieldCMID: fieldCMID, parties: make(map[int]bool, len(cmIDByPBID)),
		held: make(map[int]bool), heldThere: make(map[householdSessionKey]bool), blank: make(map[int]bool),
	}
	for _, cmID := range cmIDByPBID {
		if cmID != 0 {
			r.parties[cmID] = true
		}
	}
	return r
}

// holdCards records the cards one household's cabin value reaches, by weekend.
func (r *cabinValueRead) holdCards(cards map[int][]int) {
	for session, households := range cards {
		for _, card := range households {
			r.heldThere[householdSessionKey{card, session}] = true
		}
	}
}

// holds reports whether a party's placement at a weekend still has a cabin value behind it.
func (r *cabinValueRead) holds(party, sessionCMID int) bool {
	return r.held[party] || r.heldThere[householdSessionKey{party, sessionCMID}]
}

// sweepClearedPlacements removes the placements of parties whose cabin was cleared, for the
// grain read describes. Each grain calls it only after reading every one of its values: an
// unmapped field or a failed or cancelled read returns before the call.
//
// It judges the synced seasons only, like deleteLodgingOrphans, and only weekends that have not
// started: a past weekend is the record of where people slept, and the one yearly value being
// cleared later says nothing about it.
func (s *LodgingAssignmentsSync) sweepClearedPlacements(year int, read *cabinValueRead, now time.Time) error {
	if s.closedSeasonRun || !slices.Contains(s.sweepSeasons(), year) {
		return nil
	}
	byHousehold := read.fieldCMID == cmIDFamilyCampCabin
	filter := fmt.Sprintf("year = %d && household_cm_id = 0 && person_cm_id > 0", year)
	partyField := "person_cm_id"
	if byHousehold {
		filter = fmt.Sprintf("year = %d && household_cm_id > 0 && person_cm_id = 0", year)
		partyField = "household_cm_id"
	}
	rows, err := findAllRecords(s.App, "lodging_assignments", filter)
	if err != nil {
		return fmt.Errorf("querying lodging_assignments for cleared cabins: %w", err)
	}
	windows, err := LoadSessionWindows(s.App, year, []string{sessionTypeFamily, sessionTypeAdult})
	if err != nil {
		return err
	}
	upcoming := make(map[int]bool, len(windows))
	for _, w := range windows {
		// The same "has it started" attributeFromHistory reads a weekend by.
		upcoming[w.CMID] = sessionCutoff(w.Start, s.location()).After(now)
	}

	season := cabinCoverage{}
	weekends := make(map[int]*cabinCoverage)
	var cleared []*core.Record
	for _, rec := range rows {
		if rec.GetString("source") != sourceCampMinderSync {
			continue
		}
		session, party := rec.GetInt("session_cm_id"), rec.GetInt(partyField)
		if weekends[session] == nil {
			weekends[session] = &cabinCoverage{}
		}
		held := read.holds(party, session)
		season.count(held)
		weekends[session].count(held)
		if held || !upcoming[session] {
			continue
		}
		if keep := s.whyKeepUnvalued(rec, party, read, byHousehold); keep != "" {
			slog.Warn("lodging_assignments_sync: placement has no cabin value but is kept",
				"reason", keep, "year", year, "session_cm_id", session, partyField, party)
			continue
		}
		cleared = append(cleared, rec)
	}
	if len(cleared) == 0 {
		return nil
	}

	// Warnings, not errors: clearing the season's only cabin looks exactly like a read that
	// found nothing, and failing the job would keep it red every night until another is typed.
	if read.unknownOwner {
		slog.Warn("lodging_assignments_sync: cleared cabins left on the board: a cabin value's owner is unknown",
			"year", year, "field_cm_id", read.fieldCMID, "kept", len(cleared))
		return nil
	}
	if refusal := season.refusal(year, true); refusal != nil {
		slog.Warn("lodging_assignments_sync: cleared cabins left on the board",
			"year", year, "field_cm_id", read.fieldCMID, "kept", len(cleared), "reason", refusal)
		return nil
	}

	for _, rec := range cleared {
		session := rec.GetInt("session_cm_id")
		if refusal := weekends[session].refusal(year, false); refusal != nil {
			slog.Warn("lodging_assignments_sync: cleared cabin left on the board",
				"session_cm_id", session, partyField, rec.GetInt(partyField), "reason", refusal)
			continue
		}
		if s.DryRun {
			planned := PlannedRemoval{
				SessionCMID: session, HouseholdCMID: rec.GetInt("household_cm_id"),
				PersonCMID: rec.GetInt("person_cm_id"), Unit: s.labelOf(rec),
			}
			s.DryRunRemovals = append(s.DryRunRemovals, planned)
			slog.Info("Dry run - would remove a placement whose cabin was cleared", "year", year,
				"session_cm_id", session, partyField, rec.GetInt(partyField), "unit", planned.Unit)
			continue
		}
		s.removePlacement(rec, sourceFieldCabinCleared, now)
	}
	return nil
}

// whyKeepUnvalued returns why a placement whose party has no cabin value must stay, or "" when
// the cabin was cleared.
func (s *LodgingAssignmentsSync) whyKeepUnvalued(
	rec *core.Record, party int, read *cabinValueRead, byHousehold bool,
) string {
	switch {
	case rec.GetBool("staff_touched"):
		return "staff moved it"
	case !read.parties[party]:
		return "its party is not in this season's records"
	case byHousehold && s.onlyDrawnElsewhere(party, rec.GetInt("session_cm_id")):
		return "its people point at two households"
	case !s.cabinCleared(read, party, rec.GetInt("session_cm_id"), byHousehold):
		return "no recorded clear"
	}
	return ""
}

// onlyDrawnElsewhere reports whether the household has people drawn on another household's card
// (lodging_two_households.go) and no card of its own at the weekend. A row under it is then the
// orphan sweep's to replace, not this sweep's to clear.
func (s *LodgingAssignmentsSync) onlyDrawnElsewhere(householdCMID, sessionCMID int) bool {
	return s.drawnElsewhere[householdCMID] &&
		!sessionIndexHasWindow(s.householdIndexes.Attribution[householdCMID], sessionCMID)
}

// cabinCleared reports whether the party's cabin was positively cleared: its stored answer is
// blank, or the newest captured write is a clear. A value row that is merely missing proves
// nothing: a household record that is recreated takes its values with it.
//
// A card can take its cabin from another household its people at the weekend are listed in. Then
// one of the households must have cleared it, and none may have a cabin that is merely missing.
func (s *LodgingAssignmentsSync) cabinCleared(
	read *cabinValueRead, party, sessionCMID int, byHousehold bool,
) bool {
	sources := []int{party}
	if byHousehold {
		sources = append(sources, s.householdIndexes.lendersTo(party, sessionCMID)...)
	}
	cleared := false
	for _, source := range sources {
		key := valueHistoryKey{FieldCMID: read.fieldCMID, PersonCMID: source}
		if byHousehold {
			key = valueHistoryKey{FieldCMID: read.fieldCMID, HouseholdCMID: source}
		}
		writes := s.valueHistory[key]
		switch {
		case read.blank[source]:
			cleared = true
		case len(writes) == 0: // never held a cabin
		case slices.MaxFunc(writes, func(a, b valueWrite) int { return a.At.Compare(b.At) }).Value == "":
			cleared = true
		default:
			return false
		}
	}
	return cleared
}

// cabinCoverage counts CampMinder placements, and how many of their parties still have a cabin
// value.
type cabinCoverage struct{ placed, held int }

func (c *cabinCoverage) count(held bool) {
	c.placed++
	if held {
		c.held++
	}
}

// refusal is the collapse check: too few of the placed parties still have a value for this to be
// staff clearing cabins. The whole season refuses at zero. One weekend is judged only once it is
// big enough for a ratio to mean something, or clearing a small weekend's last cabin would never
// take effect.
func (c *cabinCoverage) refusal(year int, wholeSeason bool) error {
	if !wholeSeason && c.placed < OrphanSweepMinRows {
		return nil
	}
	return OrphanSweepGuard{
		Entity: "lodging_assignments", Year: year, Computed: c.held,
		Hint: "check that the custom-values sync read this season's cabins",
	}.Check(c.placed)
}

// removePlacement deletes one live placement and records it, with the units it held and the
// source label saying why. A failure is counted and logged; the next run tries again.
func (s *LodgingAssignmentsSync) removePlacement(rec *core.Record, sourceField string, now time.Time) {
	// Read before Delete, for the reason upsertAssignment snapshots before its Sets: nothing
	// guarantees a field read after the mutating call still reflects the pre-delete row. The
	// history row keeps BOTH session keys: `session` so a live row joins, `session_cm_id` so a
	// row that outlives its session can still name the weekend.
	in := historyInput{
		HouseholdCMID: rec.GetInt("household_cm_id"), PersonCMID: rec.GetInt("person_cm_id"),
		SessionID: rec.GetString("session"), SessionCMID: rec.GetInt("session_cm_id"),
		Year: rec.GetInt("year"), OldUnit: s.labelOf(rec), NewUnit: "",
		SourceField: sourceField, Now: now,
	}
	if err := s.App.Delete(rec); err != nil {
		s.Stats.Errors++
		slog.Error("lodging_assignments_sync: deleting placement", "reason", sourceField,
			"id", rec.Id, "household_cm_id", in.HouseholdCMID, "person_cm_id", in.PersonCMID, "error", err)
		return
	}
	s.Stats.Deleted++
	if err := s.writeHistory(&in); err != nil {
		s.Stats.Errors++
		slog.Error("lodging_assignments_sync: recording a removed placement", "reason", sourceField,
			"id", rec.Id, "error", err)
	}
}

// cabinClears is one custom-values run's handling of cabin answers that disappeared. Nil, which
// is what a sweep driven without Sync has, treats every value alike.
type cabinClears struct {
	// fields maps the cabin questions' definition PB ids to their CampMinder ids.
	fields map[string]int
	// unanswered owners came back with nothing at all although Kindred holds a cabin and other
	// answers of theirs. That is a short read, not a cleared cabin, so none of their answers is
	// judged: dropping the others would make the next empty answer look like a cleared cabin.
	unanswered map[string]bool
	// askedAt is when each owner's answers were asked for.
	askedAt map[string]time.Time
}

func newCabinClears(fieldDefMapping map[int]string) *cabinClears {
	c := &cabinClears{
		fields: make(map[string]int), unanswered: make(map[string]bool), askedAt: make(map[string]time.Time),
	}
	for fieldCMID := range lodgingRetainedHistoryFields {
		if def := fieldDefMapping[fieldCMID]; def != "" {
			c.fields[def] = fieldCMID
		}
	}
	return c
}

// noteAnswer records one successful fetch, asked for at askedAt: how many answers it returned for
// an owner with `stored` answers in Kindred (storedWithCabin). An owner whose cabin was their
// only stored answer is still judged: clearing it leaves CampMinder with nothing to return.
func (c *cabinClears) noteAnswer(ownerPBID string, askedAt time.Time, answers, stored int) {
	c.askedAt[ownerPBID] = askedAt
	if answers == 0 && stored > 1 {
		c.unanswered[ownerPBID] = true
		slog.Warn("Custom values kept: CampMinder returned none of the stored answers of an owner with a cabin",
			"owner", ownerPBID, "stored", stored)
	}
}

// unjudged reports whether the orphan sweep must leave this owner's values alone.
func (c *cabinClears) unjudged(ownerPBID string) bool {
	return c != nil && c.unanswered[ownerPBID]
}

// deleteRow returns the sweep's delete for a custom-values collection whose owner relation is
// ownerField, living in ownerCollection. A cabin value is deleted together with the empty entry
// that records the clear, or not at all: with the entry missing, the placement would stay on the
// board for good, and a cabin typed later for a second weekend would put the old one back on the
// first.
func (c *cabinClears) deleteRow(app core.App, ownerField, ownerCollection string) func(*core.Record) error {
	return func(record *core.Record) error {
		var fieldCMID int
		// CampMinder gives no time for an answer it stopped returning. The clear is timed by the
		// request that found it gone, not by this sweep, which runs only after every owner was
		// read: a cabin typed in between must sort after the clear.
		seenAt := time.Now()
		if c != nil {
			fieldCMID = c.fields[record.GetString("field_definition")]
			if asked, ok := c.askedAt[record.GetString(ownerField)]; ok {
				seenAt = asked
			}
		}
		oldValue := record.GetString("value")
		if fieldCMID == 0 || oldValue == "" {
			return app.Delete(record)
		}
		owner, err := app.FindRecordById(ownerCollection, record.GetString(ownerField))
		if err != nil {
			return fmt.Errorf("finding the cabin value's %s: %w", ownerField, err)
		}
		cmID := owner.GetInt("cm_id")
		if cmID <= 0 {
			return fmt.Errorf("the cabin value's %s %s has no CampMinder id", ownerField, owner.Id)
		}
		obs := lodgingValueObservation{
			Year: record.GetInt("year"), FieldCMID: fieldCMID, OldValue: oldValue,
			SourceChangedAt: seenAt.UTC().Format(time.RFC3339Nano),
		}
		if ownerField == "household" {
			obs.HouseholdCMID = cmID
		} else {
			obs.PersonCMID = cmID
		}
		return app.RunInTransaction(func(tx core.App) error {
			if err := recordLodgingValueChange(tx, &obs); err != nil {
				return err
			}
			return tx.Delete(record)
		})
	}
}

// storedWithCabin counts the stored answers a run could see again, for each owner with a cabin
// value: every preloaded row except those of questions Kindred no longer collects.
func (c *cabinClears) storedWithCabin(
	existing map[string]*core.Record, ownerField string, uncollected map[string]bool,
) map[string]int {
	out := make(map[string]int)
	for _, r := range existing {
		if c.fields[r.GetString("field_definition")] != 0 && r.GetString("value") != "" {
			out[r.GetString(ownerField)] = 0
		}
	}
	for _, r := range existing {
		owner := r.GetString(ownerField)
		if _, ok := out[owner]; ok && !uncollected[r.GetString("field_definition")] {
			out[owner]++
		}
	}
	return out
}

// withoutContradictedClears drops the captured clears CampMinder has since contradicted: a cabin
// it returns today, last changed before the clear was seen, was never cleared. Keeping such an
// entry would leave a weekend that started after it without the cabin.
func withoutContradictedClears(history []valueWrite, current valueWrite) []valueWrite {
	out := make([]valueWrite, 0, len(history))
	for _, w := range history {
		if w.Value != "" || !w.At.After(current.At) {
			out = append(out, w)
		}
	}
	return out
}
