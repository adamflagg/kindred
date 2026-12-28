package sync

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// The Family Camp family-facing roster: one row per person, campers and adults,
// grouped into banded blocks per household. kindred#2433.
//
// This file is the unit-testable core -- it reads PocketBase and returns an
// ordered Roster, and makes no Google calls. Rendering lives in
// family_camp_roster_sheet.go and the Drive/Sheets orchestration in
// family_camp_roster_export.go.

// rosterAdultPlaceholders are the values registrants type into an adult-name
// field to mean "there is no second adult". Rendering one puts a row called
// "N/A" in the middle of a family's block.
var rosterAdultPlaceholders = map[string]bool{
	"na": true, "n/a": true, "none": true, "-": true, "0": true, "no": true,
}

// rosterCamper is one enrolled child, before rendering.
type rosterCamper struct {
	PersonID  string // persons PB record id
	Name      string
	Last      string
	Birthdate string // "YYYY-MM-DD", or "" when unknown
}

// rosterAdult is one accompanying adult, before rendering. Most are not
// enrolled: they come from family_camp_adults, scraped from the registration
// form. The rest are the Adult Reg adults (family_camp_roster_adult_reg.go).
type rosterAdult struct {
	Number int // the form's slot; 0 for an Adult Reg adult, who has none
	Name   string
	Email  string
}

// rosterHousehold is one family's people, before ordering and rendering.
type rosterHousehold struct {
	// ID is the households PB record id, or the person's own for an Adult Reg
	// adult CampMinder gives no household.
	ID       string
	City     string
	Campers  []rosterCamper
	AdultReg []rosterAdultReg
	Adults   []rosterAdult
}

// role is the "Adult / Camper" cell.
func (a rosterAdult) role() string {
	if a.Number == 0 {
		return "Adult"
	}
	return fmt.Sprintf("Adult %d", a.Number)
}

// rosterAgeLabel renders a birthdate as an age on a day -- the export's, or a
// past season's weekend's first day (BuildFamilyCampRoster) -- (design §Age):
// whole years from twelve months up, whole months below that, and nothing at all
// for a blank or unparseable birthdate.
//
// Sorting never goes through this -- two campers both displaying "8" must stay
// in real age order, so the sort reads the birthdate itself.
func rosterAgeLabel(birthdate string, on time.Time) string {
	born, ok := parseRosterBirthdate(birthdate)
	if !ok {
		return ""
	}

	months := (on.Year()-born.Year())*12 + int(on.Month()) - int(born.Month())
	if on.Day() < born.Day() {
		months--
	}
	// A birthdate in the future is bad data. It is never a negative age.
	months = max(months, 0)

	if months >= 12 {
		return fmt.Sprintf("%d", months/12)
	}
	if months == 1 {
		return "1 mo"
	}
	return fmt.Sprintf("%d mos", months)
}

// parseRosterBirthdate reads persons.birthdate, which is TEXT holding
// "YYYY-MM-DD" (nearly every row for 2026; the rest are blank). The prefix
// slice is defensive against a value that ever gains a time component.
func parseRosterBirthdate(birthdate string) (time.Time, bool) {
	trimmed := strings.TrimSpace(birthdate)
	if len(trimmed) < len(time.DateOnly) {
		return time.Time{}, false
	}
	born, err := time.Parse(time.DateOnly, trimmed[:len(time.DateOnly)])
	if err != nil {
		return time.Time{}, false
	}
	return born, true
}

// rosterCleanCity prefers normalized_city, which fixes casing ("berkeley" ->
// "Berkeley, CA"), and falls back to the raw address_city. It is dropped
// because the state suffix is redundant on a roster whose families are
// almost all in one state, and because today's hand-made sheet omits it.
//
// This is a thin wrapper over PersonLocationCityOnly (location_label.go),
// which owns the rule now shared with the adult per-cabin export
// (kindred#2770, kindred#2755) -- kept so existing callers and
// TestRosterCleanCity don't have to change name.
func rosterCleanCity(normalized, raw string) string {
	return PersonLocationCityOnly(normalized, raw)
}

// isRosterAdultName reports whether a coalesced adult name names a real person.
func isRosterAdultName(name string) bool {
	trimmed := strings.TrimSpace(name)
	return trimmed != "" && !rosterAdultPlaceholders[strings.ToLower(trimmed)]
}

// rosterAdultName coalesces family_camp_adults' name columns.
//
// `name` is the column of record and the split columns are the fallback, never
// the other way round: last_name is blank on every 2026 row, so reading the
// split pair first yields a first name with a trailing space.
func rosterAdultName(name, first, last string) string {
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		return trimmed
	}
	return strings.TrimSpace(strings.TrimSpace(first) + " " + strings.TrimSpace(last))
}

// rosterCamperName renders a camper as the family would say it. A nickname that
// is only the first name or the whole name again gives way to the first name.
// Some families type the last name into the nickname too; it is taken off there,
// so it prints once, unless the nickname is nothing else: staff would not know to
// call him Rook if the sheet just said Bruno Rook (owner, 2026-12-28). The twin of
// `distinct_nickname` in bunking/households/family_name.py, which names the board.
func rosterCamperName(preferred, first, last string) string {
	given := strings.Fields(strings.Trim(preferred, rosterOuterQuotes))
	family := strings.Fields(last)
	if at := len(given) - len(family); at > 0 && slices.EqualFunc(given[at:], family, strings.EqualFold) {
		given = given[:at]
	}
	name := strings.Trim(strings.Join(given, " "), rosterOuterQuotes)
	sameName := func(other string) bool {
		return strings.EqualFold(strings.Join(strings.Fields(name), ""), strings.Join(strings.Fields(other), ""))
	}
	if sameName("") || sameName(first) || sameName(first+last) {
		name = strings.TrimSpace(first)
	}
	return strings.TrimSpace(name + " " + strings.TrimSpace(last))
}

// rosterOuterQuotes are the marks families put round a nickname.
const rosterOuterQuotes = " \t\"“”'"

// rosterMonths names the months in full, matching the hand-made sheet.
var rosterMonths = [...]string{
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
}

// formatRosterDateRange renders the subtitle under the roster's title.
func formatRosterDateRange(start, end time.Time) string {
	startMonth := rosterMonths[start.Month()-1]
	endMonth := rosterMonths[end.Month()-1]

	if start.Year() != end.Year() {
		return fmt.Sprintf("%s %d, %d – %s %d, %d",
			startMonth, start.Day(), start.Year(), endMonth, end.Day(), end.Year())
	}
	if start.Month() == end.Month() {
		return fmt.Sprintf("%s %d–%d, %d", startMonth, start.Day(), end.Day(), end.Year())
	}
	return fmt.Sprintf("%s %d – %s %d, %d",
		startMonth, start.Day(), endMonth, end.Day(), end.Year())
}

// sortRosterCampers orders one household's campers youngest to oldest, with a
// missing birthdate filing last and the display name breaking ties so twins do
// not swap between two exports of unchanged data.
func sortRosterCampers(campers []rosterCamper) {
	slices.SortFunc(campers, func(a, b rosterCamper) int {
		aBorn, aOK := parseRosterBirthdate(a.Birthdate)
		bBorn, bOK := parseRosterBirthdate(b.Birthdate)
		switch {
		case aOK && !bOK:
			return -1
		case !aOK && bOK:
			return 1
		case aOK && bOK && !aBorn.Equal(bBorn):
			// Later birthdate = younger = first.
			return bBorn.Compare(aBorn)
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
}

// orderRosterHouseholds sorts blocks A->Z on the case-folded surname of the
// block's FIRST person, which is what today's hand-made sheet already does: the
// youngest camper, or the first adult of a block with no campers.
//
// Call it only after sortRosterCampers and sortRosterAdultReg.
// Both tiebreakers matter: two unrelated families sharing a surname is common,
// and without a total order two exports of unchanged data differ.
func orderRosterHouseholds(households []rosterHousehold) {
	slices.SortFunc(households, func(a, b rosterHousehold) int {
		if c := strings.Compare(rosterSortSurname(&a), rosterSortSurname(&b)); c != 0 {
			return c
		}
		if c := strings.Compare(rosterSortName(&a), rosterSortName(&b)); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
}

// rosterSortSurname and rosterSortName read the first person's keys. A household
// reaches the roster by having an enrolled camper or an Adult Reg adult.
func rosterSortSurname(h *rosterHousehold) string {
	switch {
	case len(h.Campers) > 0:
		return strings.ToLower(h.Campers[0].Last)
	case len(h.AdultReg) > 0:
		return strings.ToLower(h.AdultReg[0].Last)
	}
	return ""
}

func rosterSortName(h *rosterHousehold) string {
	switch {
	case len(h.Campers) > 0:
		return strings.ToLower(h.Campers[0].Name)
	case len(h.AdultReg) > 0:
		return strings.ToLower(h.AdultReg[0].Name)
	}
	return ""
}

// linkedHouseholdGroups returns householdID -> 1-based group number for
// households that SHARE an adult; households in no group are absent from the
// result (design §5).
//
// Two households in one weekend may share an adult -- a friend attending with
// another family, or co-parents keeping two homes. They are never merged:
// merging would fix the first case and force a single wrong city onto the
// second. The color means "these are linked, look here", never "these should
// be merged".
//
// Grouping is TRANSITIVE. If A shares an adult with B and B with C, all three
// are one group and get one color -- a household in two groups would need two
// fills and would read as two separate pairings.
//
// Group numbers follow `order`, the roster's own household order, so
// re-exporting unchanged data paints the same households the same color.
func linkedHouseholdGroups(order []string, adults map[string][]string) map[string]int {
	// A name repeated within ONE household is kindred#2483's duplicate-adult
	// defect, not a link, so each household contributes a name at most once.
	byName := make(map[string][]string)
	for _, household := range order {
		seen := make(map[string]bool)
		for _, name := range adults[household] {
			key := strings.ToLower(strings.TrimSpace(name))
			if key == "" || seen[key] {
				continue
			}
			seen[key] = true
			byName[key] = append(byName[key], household)
		}
	}

	find := newRosterUnionFind()
	for _, sharing := range byName {
		for _, household := range sharing[1:] {
			find.union(sharing[0], household)
		}
	}

	members := make(map[string]int)
	for _, household := range order {
		members[find.root(household)]++
	}

	groups := make(map[string]int)
	numbers := make(map[string]int)
	for _, household := range order {
		root := find.root(household)
		if members[root] < 2 {
			continue
		}
		if numbers[root] == 0 {
			numbers[root] = len(numbers) + 1
		}
		groups[household] = numbers[root]
	}
	return groups
}

// rosterUnionFind is a disjoint-set over household ids. Unseen ids are their own
// root, so a household naming no adult needs no initialisation.
type rosterUnionFind struct{ parent map[string]string }

func newRosterUnionFind() *rosterUnionFind {
	return &rosterUnionFind{parent: make(map[string]string)}
}

func (u *rosterUnionFind) root(id string) string {
	root := id
	for {
		parent, ok := u.parent[root]
		if !ok || parent == root {
			break
		}
		root = parent
	}
	// Compress in a second pass. Compressing during the walk would need the
	// grandparent, which is absent for a root and would store "" as a parent.
	for id != root {
		next := u.parent[id]
		u.parent[id] = root
		id = next
	}
	return root
}

func (u *rosterUnionFind) union(a, b string) {
	rootA, rootB := u.root(a), u.root(b)
	if rootA != rootB {
		u.parent[rootB] = rootA
	}
}
