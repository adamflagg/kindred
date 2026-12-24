package sync

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// A person has two household pointers, and they can differ:
//
//   - persons.household_id is the family CampMinder lists them in. Staff type the family's cabin
//     on that household, so the value is theirs, and with it the captured history, the weekend
//     staff confirmed, and the work-queue row.
//   - the persons.household relation is the household CampMinder names for the person. The board
//     groups a weekend's children by it, so it is the CARD, and a placement is keyed by the card.
//
// A cabin typed on one household is therefore placed on every card its people are drawn on. A
// placement under the typed household instead is a row no card reads: the family looks unplaced,
// and the stranded cleanup takes staff's own scenario placement for a cancelled household's.

// sourceFieldHouseholdMoved labels a lodging_assignment_history row written when a placement
// under the typed household was removed because the card's household holds it now.
const sourceFieldHouseholdMoved = "household_moved"

// personHouseholds is one person's two household CampMinder ids. They are equal for nearly
// everyone.
type personHouseholds struct{ Typed, Card int }

// householdsOf reads a person's two pointers. Each falls back to the other: a person with no
// relation (or one naming a household with no CampMinder id) has no card but household_id's.
func householdsOf(person *core.Record, householdCMIDs map[string]int) personHouseholds {
	out := personHouseholds{Typed: person.GetInt("household_id"), Card: householdCMIDs[person.GetString("household")]}
	if out.Card == 0 {
		out.Card = out.Typed
	}
	if out.Typed == 0 {
		out.Typed = out.Card
	}
	return out
}

// loadPersonHouseholds maps person CampMinder id -> their two households for one season.
func loadPersonHouseholds(app core.App, year int) (map[int]personHouseholds, error) {
	households, err := findAllRecords(app, householdsCollection, fmt.Sprintf("year = %d", year))
	if err != nil {
		return nil, err
	}
	cmIDs := make(map[string]int, len(households))
	for _, h := range households {
		cmIDs[h.Id] = h.GetInt("cm_id")
	}
	persons, err := findAllRecords(app, personsCollection, fmt.Sprintf("year = %d", year))
	if err != nil {
		return nil, err
	}
	out := make(map[int]personHouseholds, len(persons))
	for _, p := range persons {
		out[p.GetInt("cm_id")] = householdsOf(p, cmIDs)
	}
	return out, nil
}

// lentWindow is a weekend at which someone listed in one household is drawn on another's card,
// so the first household's cabin is that card's too.
type lentWindow struct {
	Card   int
	Window SessionWindow
}

// typedCabin is the cabin a household holds, and when it was typed.
type typedCabin struct {
	Raw string
	At  time.Time
}

// cabinReach is where one household's cabin value goes.
type cabinReach struct {
	// Windows are the weekends the value can describe, by start.
	Windows []SessionWindow
	// Cards maps a weekend's CampMinder id to the households whose cards take the cabin there.
	Cards map[int][]int
	// SameCabinElsewhere is set when a card this value would reach already has this very cabin
	// from another household, so a value with no weekend left has nothing to flag.
	SameCabinElsewhere bool
}

// cabinReachOf resolves the cards one household's cabin is placed on.
//
// Its own card always. A card it lends to only when no better cabin claims it: the card's own
// household wins, then the most recently typed of the households lending to it. One winner, so
// two values never take turns overwriting one placement.
func cabinReachOf(idx *sessionIndexes, typed map[int]typedCabin, household int) cabinReach {
	out := cabinReach{Windows: slices.Clone(idx.Attribution[household]), Cards: make(map[int][]int)}
	for _, w := range out.Windows {
		out.Cards[w.CMID] = []int{household}
	}
	for _, l := range idx.Lent[household] {
		if holder := cabinHolder(idx, typed, &l); holder != 0 && holder != household {
			if strings.TrimSpace(typed[holder].Raw) == strings.TrimSpace(typed[household].Raw) {
				out.SameCabinElsewhere = true
			}
			continue
		}
		if !sessionIndexHasWindow(out.Windows, l.Window.CMID) {
			out.Windows = append(out.Windows, l.Window)
		}
		out.Cards[l.Window.CMID] = append(out.Cards[l.Window.CMID], l.Card)
	}
	slices.SortFunc(out.Windows, func(a, b SessionWindow) int { return a.Start.Compare(b.Start) })
	return out
}

// cabinHolder returns the household whose cabin a lent card takes at a weekend, or 0 when none
// holds one.
func cabinHolder(idx *sessionIndexes, typed map[int]typedCabin, lent *lentWindow) int {
	if _, ok := typed[lent.Card]; ok {
		return lent.Card
	}
	winner := 0
	for household, lends := range idx.Lent {
		cabin, ok := typed[household]
		if !ok || !slices.ContainsFunc(lends, func(l lentWindow) bool {
			return l.Card == lent.Card && l.Window.CMID == lent.Window.CMID
		}) {
			continue
		}
		newer := cabin.At.Compare(typed[winner].At)
		if winner == 0 || newer > 0 || (newer == 0 && household < winner) {
			winner = household
		}
	}
	return winner
}

// typedCabins indexes household cabin values by household, the newest where one has two. Only
// cabinHolder reads it, so a season with nobody on two households skips the work.
func (s *LodgingAssignmentsSync) typedCabins(
	idx *sessionIndexes, values []*core.Record, householdCMIDs map[string]int, year int,
) map[int]typedCabin {
	if len(idx.Lent) == 0 {
		return nil
	}
	out := make(map[int]typedCabin, len(values))
	for _, v := range values {
		household := householdCMIDs[v.GetString("household")]
		if household == 0 || v.GetString("value") == "" {
			continue
		}
		cabin := typedCabin{Raw: v.GetString("value"), At: s.currentValueClock(v, year)}
		if stored, ok := out[household]; !ok || cabin.At.After(stored.At) {
			out[household] = cabin
		}
	}
	return out
}

// loadTypedCabins is typedCabins for a replay, which has not read the season's values.
func (s *LodgingAssignmentsSync) loadTypedCabins(idx *sessionIndexes, year int) (map[int]typedCabin, error) {
	if len(idx.Lent) == 0 {
		return nil, nil
	}
	fieldTargets, err := LodgingFieldDefIDs(s.App)
	if err != nil {
		return nil, fmt.Errorf("loading source field mappings: %w", err)
	}
	defIDs := defIDsForTarget(fieldTargets, targetCabinAssignmentHousehold)
	if len(defIDs) == 0 {
		return nil, nil
	}
	params := dbx.Params{}
	values, err := findAllRecords(s.App, serviceNameHouseholdCustomValues,
		fmt.Sprintf("year = %d && %s", year, fieldDefClause(defIDs, params)), params)
	if err != nil {
		return nil, err
	}
	householdCMIDs, err := s.cmIDsByPBID(householdsCollection, year)
	if err != nil {
		return nil, err
	}
	return s.typedCabins(idx, values, householdCMIDs, year), nil
}

// linkHouseholds records that a person is listed in one household and drawn on another's card.
func (s *LodgingAssignmentsSync) linkHouseholds(hh personHouseholds) {
	if hh.Typed == hh.Card {
		return
	}
	if !slices.Contains(s.cardsOfTyped[hh.Typed], hh.Card) {
		s.cardsOfTyped[hh.Typed] = append(s.cardsOfTyped[hh.Typed], hh.Card)
		s.typedOfCard[hh.Card] = append(s.typedOfCard[hh.Card], hh.Typed)
	}
}

// keepTypedHouseholdRow reports whether the orphan sweep must leave a household row alone
// because its people are at the weekend after all, on another household's card. The row goes only
// once that card has a placement of its own, so an unread or unresolved value never takes a
// family off the record. sourceField is the label to remove it under.
func (s *LodgingAssignmentsSync) keepTypedHouseholdRow(
	rec *core.Record, placed map[householdSessionKey]bool,
) (keep bool, sourceField string) {
	household, session := rec.GetInt("household_cm_id"), rec.GetInt("session_cm_id")
	if household == 0 || !sessionIndexHasWindow(s.householdIndexes.Enrolment[household], session) {
		return false, sourceFieldOrphanSweep
	}
	if rec.GetBool("staff_touched") {
		return true, ""
	}
	sourceField = sourceFieldOrphanSweep
	for _, l := range s.householdIndexes.Lent[household] {
		if l.Window.CMID != session {
			continue
		}
		if !placed[householdSessionKey{l.Card, session}] {
			return true, ""
		}
		sourceField = sourceFieldHouseholdMoved
	}
	return false, sourceField
}
