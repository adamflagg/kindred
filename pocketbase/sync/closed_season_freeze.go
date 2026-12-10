package sync

import (
	"log/slog"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// The closed-season freeze.
//
// CampMinder answers a past season with TODAY's household. Asked for a 2019 camper, it returns
// the household the person belongs to now, not the one they belonged to in 2019. So a re-read of
// a closed season (isClosedSeason: older than the synced pair N, N-1) used to overwrite that
// season's family structure with today's: the persons row was re-pointed at today's household,
// a household the season never had was created for it, and aid_postings re-derived the season's
// automatic household links from the result, moving where its postings were attributed. Every
// path that re-reads a closed season did it: a historical replay, a named single job for an old
// year, and the weekly all-seasons re-sync (all_seasons_resync.go), which walks 2017 to N-2
// every Saturday.
//
// For a closed season, then, a re-read:
//   - never changes an existing persons row's household pointers: the three relations
//     (household, primary_childhood_household, alternate_childhood_household) and the legacy
//     FamilyPersons household_id, which aid attribution also reads (loadPersonHouseholds);
//   - never creates a household record for a person the season already has. A person NEW to the
//     season changes no history, so it is linked to the season's household when one exists, and
//     the household is created, as CampMinder gives it, when none does (both counted);
//   - never re-derives that season's automatic aid_household_links (AidPostingsSync.seasonClosed).
//     A closed season with none stored derives them once, from its own stored persons and
//     households, never from CampMinder. Staff links were never touched and still are not;
//   - takes CampMinder's corrections on an existing persons row (names, gender, birthdate, grade
//     and grade_name: closedSeasonCorrections), and keeps every other field an existing persons
//     or households row already holds, filling one only when it is blank; a stored 0 or false is
//     a value, not a blank (owner ruling, option A). Those fields -- address, school, years at
//     camp, division, tags, parent names, the household's billing address and mailing titles --
//     describe the family as of that season, and today's answer is not that;
//   - keeps each existing camp_sessions row's stored name (keepClosedSeasonSessionName, owner
//     ruling D10c): CampMinder gives an old season the session's current name, and Family Camp
//     weekends reuse their id with a new subtitle every year.
//
// The open seasons behave exactly as before: everything overwrites.
//
// The check is made once per run, from the season the run's own instance is for: PersonsSync's
// client season and AidPostingsSync's target year. Every path builds a season's own instances
// (servicesForYear), so no caller gates it.

// closedSeasonFreeze is one persons run's freeze of a closed season. nil on PersonsSync means the
// season is open and nothing is frozen.
type closedSeasonFreeze struct {
	year int
	// existingPersons is the season's persons rows as they stood before this run (by CampMinder
	// id). A row in it is frozen; a row this run created is not.
	existingPersons map[int]*core.Record

	relationsKept         int // relation changes refused on existing rows: a re-point, or a fill of a blank
	householdIDsKept      int // legacy household_id changes refused on existing rows
	householdsNotCreated  int // households only existing persons name (today's, for someone the season has)
	newRelationsLeftBlank int // a new row's relation left blank: its household has no record

	// Existing rows' other fields (owner ruling, option A): corrections taken from CampMinder,
	// as-of-season blanks filled, and as-of-season overwrites refused.
	// pointerDisagreements counts existing rows whose household relation and legacy household_id
	// already name different households. The two are one pointer: both are kept, as they are.
	pointerDisagreements       int
	correctionsApplied         int
	blanksFilled               int
	overwritesRefused          int
	householdBlanksFilled      int
	householdOverwritesRefused int

	householdsCreatedForNewPersons int // households created because a new person needs them
	// todayHouseholdsLeftToSweep counts stored households CampMinder named only as today's household
	// of persons whose re-point was refused: not refreshed, left to the sweep.
	todayHouseholdsLeftToSweep         int
	newPersonLinksToExistingHouseholds int // a new row's relation linked to a household the season had

	// newPersonHouseholds is every household a NEW person's payload names this run: the only
	// households the freeze lets the run create (allowHouseholdsOfNewPersons). created is the ones
	// it did create, so a link to one is not counted as a link to a pre-existing household.
	newPersonHouseholds map[int]bool
	created             map[int]bool
}

// allowHouseholdsOfNewPersons records the households this run's NEW persons name, so they may be
// created: a new person changes no history, and a blank household would throw away the only
// information there is. A household named only by existing persons is today's household for
// someone the season already has, and is not created. A nil freeze records nothing.
func (f *closedSeasonFreeze) allowHouseholdsOfNewPersons(personHouseholds map[int]personHouseholdIDs) {
	if f == nil {
		return
	}
	f.newPersonHouseholds = map[int]bool{}
	for personCMID, ids := range personHouseholds {
		if f.existed(personCMID) {
			continue
		}
		for _, id := range []int{ids.PrincipalID, ids.PrimaryChildhoodID, ids.AlternateChildhoodID} {
			if id > 0 {
				f.newPersonHouseholds[id] = true
			}
		}
	}
}

// leaveTodayOnlyHouseholdsToTheSweep drops, from this run's households (payload, and the processed
// set the household sweep reads), every household the season already stores that CampMinder named
// only as TODAY's household: no new person names it and no stored persons row of the season points
// at it (a relation or the legacy household_id), so every person who carried it had that re-point
// refused (holds). Such a row is neither refreshed nor un-retired, and the sweep decides it like
// any household CampMinder did not return: retired when nothing references it, kept when something
// does. A household the season lacks is already never created (refusesNewHousehold). Call after
// allowHouseholdsOfNewPersons. A nil freeze drops nothing.
func (f *closedSeasonFreeze) leaveTodayOnlyHouseholdsToTheSweep(payload map[int]map[string]any,
	processed map[int]bool, existingHouseholds map[int]*core.Record,
) {
	if f == nil {
		return
	}
	linkedIDs, linkedCMIDs := map[string]bool{}, map[int]bool{}
	for _, person := range f.existingPersons {
		if person == nil {
			continue
		}
		for _, rel := range []string{"household", "primary_childhood_household", "alternate_childhood_household"} {
			if id := person.GetString(rel); id != "" {
				linkedIDs[id] = true
			}
		}
		if legacy := person.GetInt("household_id"); legacy > 0 {
			linkedCMIDs[legacy] = true
		}
	}
	for householdCMID := range payload {
		stored := existingHouseholds[householdCMID]
		if stored == nil || f.newPersonHouseholds[householdCMID] ||
			linkedIDs[stored.Id] || linkedCMIDs[householdCMID] {
			continue
		}
		delete(payload, householdCMID)
		delete(processed, householdCMID)
		f.todayHouseholdsLeftToSweep++
		slog.Info("Closed season: a stored household CampMinder names only as today's household "+
			"is not refreshed; the orphan sweep decides it", "year", f.year, "household_cm_id", householdCMID)
	}
}

// startClosedSeasonFreeze freezes year, a season already known to be closed.
func startClosedSeasonFreeze(year int, existing map[int]*core.Record) *closedSeasonFreeze {
	return &closedSeasonFreeze{year: year, existingPersons: existing}
}

// seasonFreeze is the freeze a persons run of year starts: nil for an open season.
func (s *PersonsSync) seasonFreeze(year int, existing map[int]*core.Record) *closedSeasonFreeze {
	if !isClosedSeason(year, nowFn()) {
		return nil
	}
	slog.Info("Closed season: this re-read keeps existing household pointers and creates households only for new persons",
		"year", year)
	return startClosedSeasonFreeze(year, existing)
}

// existed reports whether the person had a row for the season before this run.
func (f *closedSeasonFreeze) existed(personCMID int) bool {
	_, ok := f.existingPersons[personCMID]
	return ok
}

// holds reports whether the freeze decides one of a person's household relations, counting what
// it refuses. record is the household this run's payload names, nil when the season has no record
// of it. An existing row's relation never changes, and neither does one that already holds a value
// (so a row the preload missed is still safe); a new row's is filled as in an open season, and left
// blank only when the household has no record (its creation failed). A nil freeze holds nothing.
func (f *closedSeasonFreeze) holds(personCMID int, current string, record *core.Record) bool {
	if f == nil {
		return false
	}
	if f.existed(personCMID) || current != "" {
		// A refused change is any CampMinder household other than the stored one (a blank
		// included), whether or not the season has a record of it (the freeze does not create
		// it, so most do not).
		if record == nil || current != record.Id {
			f.relationsKept++
		}
		return true
	}
	if record == nil {
		f.newRelationsLeftBlank++
		return true
	}
	if !f.created[record.GetInt("cm_id")] {
		f.newPersonLinksToExistingHouseholds++
	}
	return false
}

// notePointerDisagreement counts an existing row whose household relation and legacy
// household_id already disagree. The freeze keeps both (keepLegacyHouseholdID, holds), so a
// re-read can neither fix nor create such a disagreement; it only reports it. byCMID is the
// season's households, keyed by CampMinder id. A nil freeze counts nothing.
func (f *closedSeasonFreeze) notePointerDisagreement(person *core.Record, byCMID map[int]*core.Record) {
	if f == nil || !f.existed(person.GetInt("cm_id")) {
		return
	}
	relation, legacy := person.GetString("household"), person.GetInt("household_id")
	if relation == "" || legacy <= 0 {
		return
	}
	if record := byCMID[legacy]; record == nil || record.Id != relation {
		f.pointerDisagreements++
	}
}

// refusesNewHousehold reports, and counts, whether the freeze refuses to create household
// householdCMID: it creates only the households a new person needs (allowHouseholdsOfNewPersons).
// A nil freeze refuses nothing.
func (f *closedSeasonFreeze) refusesNewHousehold(householdCMID int) bool {
	if f == nil {
		return false
	}
	if f.newPersonHouseholds[householdCMID] {
		if f.created == nil {
			f.created = map[int]bool{}
		}
		f.created[householdCMID] = true
		f.householdsCreatedForNewPersons++
		return false
	}
	f.householdsNotCreated++
	return true
}

// keepLegacyHouseholdID drops a changed household_id from an existing row's update, so the row
// keeps the one it has. A nil freeze keeps nothing.
func (f *closedSeasonFreeze) keepLegacyHouseholdID(existing *core.Record, pbData map[string]any) {
	if f == nil {
		return
	}
	value, ok := pbData["household_id"]
	if !ok {
		return
	}
	if existing.GetInt("household_id") != toInt(value) {
		f.householdIDsKept++
	}
	delete(pbData, "household_id")
}

// closedSeasonCorrections are the persons fields a closed-season re-read of an existing row always
// takes from CampMinder: they correct the person, not describe the season (owner ruling, option
// A). grade is one: since #2782 grade is CampGradeID - 1, and seasons loaded before it hold the old
// cap of 0 where CampMinder now gives -1 to -4 (Pre-K down to Infant).
var closedSeasonCorrections = map[string]bool{
	"first_name": true, "last_name": true, "preferred_name": true,
	"gender": true, "gender_identity_id": true, "gender_identity_name": true, "gender_identity_write_in": true,
	"gender_pronoun_id": true, "gender_pronoun_name": true, "gender_pronoun_write_in": true,
	"birthdate": true, "grade": true, "grade_name": true,
}

// closedSeasonIdentity names the row rather than describing it; the keep rule leaves it alone.
// retired_at is here too: it describes nothing about the season, only whether CampMinder still
// returns the row, so a closed season's re-read that returns a retired row un-retires it (OD-08).
var closedSeasonIdentity = map[string]bool{"cm_id": true, "year": true, retiredAtField: true}

// keepAsOfSeason applies the closed-season rule to an existing row's update, in place, BEFORE
// the caller compares and writes: a field in corrections is left in pbData (CampMinder's value
// wins); every other field is "as of that season", so it is dropped from pbData when the row
// already holds a value, and kept (a fill) only when the row's is blank. Because kept fields
// leave pbData, the "any field differs, write every field" update cannot write them. Returns the
// counts: corrections that change the row, blanks filled, and overwrites refused.
func keepAsOfSeason(existing *core.Record, pbData map[string]any, corrections map[string]bool,
	equal func(stored, incoming any) bool,
) (corrected, filled, refused int) {
	for field, value := range pbData {
		if closedSeasonIdentity[field] {
			continue
		}
		stored := existing.Get(field)
		if equal(stored, value) {
			continue
		}
		switch {
		case corrections[field]:
			corrected++
		case isBlankStored(stored):
			if !isBlankStored(value) {
				filled++
			}
		default:
			refused++
			delete(pbData, field)
		}
	}
	return corrected, filled, refused
}

// keepPersonFields is keepAsOfSeason for a persons row, counted on the freeze. Nil-safe.
func (f *closedSeasonFreeze) keepPersonFields(existing *core.Record, pbData map[string]any,
	equal func(stored, incoming any) bool,
) {
	if f == nil {
		return
	}
	c, fl, r := keepAsOfSeason(existing, pbData, closedSeasonCorrections, equal)
	f.correctionsApplied += c
	f.blanksFilled += fl
	f.overwritesRefused += r
}

// keepHouseholdFields is keepAsOfSeason for a households row: every household field is as of that
// season, so none is a correction. Nil-safe.
func (f *closedSeasonFreeze) keepHouseholdFields(existing *core.Record, pbData map[string]any,
	equal func(stored, incoming any) bool,
) {
	if f == nil {
		return
	}
	_, fl, r := keepAsOfSeason(existing, pbData, nil, equal)
	f.householdBlanksFilled += fl
	f.householdOverwritesRefused += r
}

// isBlankStored reports whether a field value holds nothing. Numbers and booleans are never
// blank: PocketBase stores an unset number as 0 and an unset bool as false, so a stored 0 or
// false cannot be told from a real one, and the rule keeps it.
func isBlankStored(v any) bool {
	switch x := v.(type) {
	case nil:
		return true
	case string:
		return blankText(x)
	case []string:
		return len(x) == 0
	case []any:
		return len(x) == 0
	case []map[string]any:
		return len(x) == 0
	case types.JSONRaw:
		return blankText(string(x))
	case types.DateTime:
		return x.IsZero()
	}
	return false
}

// blankText treats an empty string, and an empty JSON value carried as text, as blank.
func blankText(s string) bool {
	switch strings.TrimSpace(s) {
	case "", "null", "[]", "{}", `""`:
		return true
	}
	return false
}

// log reports the run's counts: ids and counts only. Nothing for a nil freeze.
func (f *closedSeasonFreeze) log() {
	if f == nil {
		return
	}
	slog.Info("Closed season: family structure kept",
		"year", f.year,
		"relation_repoints_refused", f.relationsKept,
		"household_relation_vs_household_id_disagreements", f.pointerDisagreements,
		"household_id_changes_refused", f.householdIDsKept,
		"households_not_created", f.householdsNotCreated,
		"households_created_for_new_persons", f.householdsCreatedForNewPersons,
		"today_households_left_to_sweep", f.todayHouseholdsLeftToSweep,
		"new_person_links_to_existing_households", f.newPersonLinksToExistingHouseholds,
		"new_person_relations_left_blank", f.newRelationsLeftBlank,
		"person_corrections_applied", f.correctionsApplied,
		"person_blanks_filled", f.blanksFilled,
		"person_overwrites_refused", f.overwritesRefused,
		"household_blanks_filled", f.householdBlanksFilled,
		"household_overwrites_refused", f.householdOverwritesRefused)
}

// toInt reads a number the way pbData carries it (int from the transform, float64 from JSON).
func toInt(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case float64:
		return int(n)
	}
	return 0
}

// seasonClosed reports whether year is a closed season for this run, whose automatic household
// links must not be re-derived. Season, when a test pins it, stands in for the primary, as it does
// for targetYears.
func (s *AidPostingsSync) seasonClosed(year int) bool {
	if s.Season != 0 {
		return isClosedSeasonFor(year, s.Season)
	}
	return isClosedSeason(year, nowFn())
}

// logHouseholdLinksKept reports what re-deriving a closed season's auto links would have done:
// the rows it would have created and the stored rows it would have swept. Counts only.
func logHouseholdLinksKept(year int, derived []aidHouseholdLink, stored map[string]*core.Record,
	staffKeys map[string]bool,
) {
	wanted := map[string]bool{}
	notCreated := 0
	for _, l := range derived {
		key := aidLinkKey(l.HouseholdCMID, l.FamilyKey)
		if staffKeys[key] {
			continue
		}
		wanted[key] = true
		if stored[key] == nil {
			notCreated++
		}
	}
	notSwept := 0
	for key := range stored {
		if !wanted[key] {
			notSwept++
		}
	}
	slog.Info("Closed season: automatic household links kept, not re-derived",
		"year", year, "stored_auto_links", len(stored),
		"links_not_created", notCreated, "links_not_swept", notSwept)
}
