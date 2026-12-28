package sync

import (
	"fmt"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// aliasRow is one lodging_unit_aliases record, flattened.
type aliasRow struct {
	ID            string
	AliasString   string
	MemberUnitIDs []string
	// ValidFromYear / ValidToYear are PocketBase number columns, declared
	// NUMERIC DEFAULT 0 NOT NULL. An unset bound stores as 0, never NULL --
	// and nearly every seeded row is unbounded on both sides -- so 0 means
	// "no bound" and must never be compared as a real year.
	ValidFromYear int
	ValidToYear   int
}

func (a aliasRow) covers(year int) bool {
	if a.ValidFromYear > 0 && year < a.ValidFromYear {
		return false
	}
	if a.ValidToYear > 0 && year > a.ValidToYear {
		return false
	}
	return true
}

// AliasResolution is the outcome of resolving one raw cabin string for one year.
// Resolved=false with Ambiguous=false means "no alias covers this" -- a work
// queue item, not an error.
type AliasResolution struct {
	Raw       string
	UnitIDs   []string
	UnitCodes []string
	Resolved  bool
	Ambiguous bool
}

// IsMerge reports whether the alias denotes a merge of two or more atomic rooms.
func (r AliasResolution) IsMerge() bool { return len(r.UnitIDs) >= 2 }

// codeYear keys a unit by its cross-year identity plus the season, which is
// what the composite unique index (code, year) guarantees is unique.
type codeYear struct {
	code string
	year int
}

// directKey keys the direct-name-fallback index by lookup key and year: a
// name is only a stable identifier within one season (kindred#2762).
type directKey struct {
	key  string
	year int
}

// unitRow is one lodging_units record, flattened.
type unitRow struct {
	ID          string
	Code        string
	Name        string
	Year        int
	ParentID    string
	IsContainer bool
}

// AliasResolver answers which cabin a typed name means, honoring each alias's
// year window. Built once per sync run and read many times. It is the only
// place that holds the rule: Resolve places parties by it, and the season
// lists the pages read (lodging_name_meanings.go) are written from it.
type AliasResolver struct {
	byString     map[string][]aliasRow
	units        map[string]unitRow
	idByCodeYear map[codeYear]string
	// directByKey backs the direct-name fallback (kindred#2762 Part 1): every
	// unit of a year whose own `name` or `code` is the key, each unit once.
	// Buildings are in it too. One never wins the fallback, but it has to be
	// seen: a cabin sharing its exact name with a building is two answers.
	directByKey map[directKey][]string
}

// NewAliasResolver loads the unit and alias tables into memory. Build one per
// sync run: the tables are small and Resolve is
// called once per observed cabin value.
func NewAliasResolver(app core.App) (*AliasResolver, error) {
	unitRecords, err := app.FindRecordsByFilter("lodging_units", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading lodging_units: %w", err)
	}
	units := make([]unitRow, 0, len(unitRecords))
	for _, u := range unitRecords {
		units = append(units, unitRow{
			ID:          u.Id,
			Code:        u.GetString("code"),
			Name:        u.GetString("name"),
			Year:        u.GetInt("year"),
			ParentID:    u.GetString("parent_unit"),
			IsContainer: u.GetBool("is_container"),
		})
	}

	aliasRecords, err := app.FindRecordsByFilter("lodging_unit_aliases", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading lodging_unit_aliases: %w", err)
	}
	aliases := make([]aliasRow, 0, len(aliasRecords))
	for _, a := range aliasRecords {
		aliases = append(aliases, aliasRow{
			ID:            a.Id,
			AliasString:   a.GetString("alias_string"),
			MemberUnitIDs: a.GetStringSlice("member_units"),
			ValidFromYear: a.GetInt("valid_from_year"),
			ValidToYear:   a.GetInt("valid_to_year"),
		})
	}
	return newAliasResolver(units, aliases), nil
}

// newAliasResolver indexes the two tables' rows. It reads no database.
func newAliasResolver(units []unitRow, aliases []aliasRow) *AliasResolver {
	r := &AliasResolver{
		byString:     make(map[string][]aliasRow),
		units:        make(map[string]unitRow, len(units)),
		idByCodeYear: make(map[codeYear]string, len(units)),
		directByKey:  make(map[directKey][]string),
	}
	for _, u := range units {
		r.units[u.ID] = u
		r.idByCodeYear[codeYear{code: u.Code, year: u.Year}] = u.ID
		for _, candidate := range [2]string{u.Name, u.Code} {
			key := AliasLookupKey(candidate)
			dk := directKey{key: key, year: u.Year}
			// A unit whose name is its own code is still one answer.
			if key == "" || slices.Contains(r.directByKey[dk], u.ID) {
				continue
			}
			r.directByKey[dk] = append(r.directByKey[dk], u.ID)
		}
	}
	for _, a := range aliases {
		key := AliasLookupKey(a.AliasString)
		r.byString[key] = append(r.byString[key], a)
	}
	return r
}

// HasUnitsForYear reports whether the registry holds at least one
// lodging_units row for the given year. Resolve is all-or-nothing on
// (code, year) -- a stored member id that cannot find its code's row in the
// requested year never resolves -- so Sync's year guard uses this to detect a
// season with no registry loaded before it lets every cabin string unresolve.
// See #2061.
func (r *AliasResolver) HasUnitsForYear(year int) bool {
	for key := range r.idByCodeYear {
		if key.year == year {
			return true
		}
	}
	return false
}

// HasAnyUnits reports whether the registry holds a lodging_units row for any
// year at all. Paired with HasUnitsForYear, it lets the year guard tell "no
// registry has ever been loaded" apart from "a prior season exists but this
// one has not been rolled forward yet" -- the two cases call for different
// action from whoever reads the log. See #2061.
func (r *AliasResolver) HasAnyUnits() bool {
	return len(r.idByCodeYear) > 0
}

// AliasLookupKey normalises outer whitespace and case only.
//
// Inner spacing stays significant: the seed stores strings verbatim, and one
// real alias carries a double space between its area segment and its room
// segment (e.g. "Some Area  - Room A"). Collapsing inner runs would merge it
// with a single-space variant that means the same room today but need not
// tomorrow.
func AliasLookupKey(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// The three kinds of answer a known name has, as lodging_name_meanings.kind
// stores them (1500000298).
const (
	// nameMeansUnits: one cabin, or every unit an alias names. The only kind a
	// party is ever placed by.
	nameMeansUnits = "units"
	// nameMeansBuilding: a whole building typed by its own name, with no alias.
	// Enough to show, never to place: putting a party on a whole building
	// always takes a deliberate alias.
	nameMeansBuilding = "building"
	// nameIsAmbiguous: two answers, and nobody picks one.
	nameIsAmbiguous = "ambiguous"
)

// nameAnswer is what one typed name means. The zero value is a name nobody knows.
type nameAnswer struct {
	kind    string
	unitIDs []string
	// buildingID is the house whose own name or code was typed, when an alias
	// maps that name to rooms of it.
	buildingID string
	// aliasClash: ambiguous because two aliases cover the year.
	aliasClash bool
	// brokenAlias: exactly one alias covers the name, and it cannot be carried
	// into the cabins used.
	brokenAlias bool
}

// answer is the rule, in one place: an alias first, then a unit's own name or
// code. It takes two years because a season without cabins of its own borrows
// another's: typedYear judges the alias's window, cabinsYear says whose units,
// names and codes count.
func (r *AliasResolver) answer(key string, typedYear, cabinsYear int) nameAnswer {
	var matches []aliasRow
	for _, row := range r.byString[key] {
		if row.covers(typedYear) {
			matches = append(matches, row)
		}
	}
	direct := r.directByKey[directKey{key: key, year: cabinsYear}]

	switch len(matches) {
	case 0:
		// No alias covers this string -- aliases win when they exist
		// (kindred#2762 Part 1), so only here does a unit's own name get a say.
		switch {
		case len(direct) == 0:
			return nameAnswer{}
		case len(direct) > 1:
			return nameAnswer{kind: nameIsAmbiguous}
		case r.units[direct[0]].IsContainer:
			return nameAnswer{kind: nameMeansBuilding, unitIDs: direct}
		default:
			return nameAnswer{kind: nameMeansUnits, unitIDs: direct}
		}
	case 1:
		ids, ok := r.carryMembers(matches[0].MemberUnitIDs, cabinsYear)
		if !ok {
			// Never falls through to the unit's own name: the alias says the
			// name means something else, and what that is can't be told.
			return nameAnswer{brokenAlias: true}
		}
		out := nameAnswer{kind: nameMeansUnits, unitIDs: ids}
		if len(direct) == 1 && r.units[direct[0]].IsContainer && r.allInside(ids, direct[0]) {
			out.buildingID = direct[0]
		}
		return out
	default:
		// Two rows whose windows both contain this year. The seed contains no
		// such pair, but the Plan 3 admin UI can create one: the unique index is
		// on (alias_string, valid_from_year), not on alias_string alone. Picking
		// one arbitrarily would place households in a cabin nobody chose.
		return nameAnswer{kind: nameIsAmbiguous, aliasClash: true}
	}
}

// carryMembers translates an alias's stored unit ids into cabinsYear's, in the
// alias's order.
//
// An alias stores whichever season's record ids existed when it was written,
// and it is never re-pointed: `valid_from_year` records what a building was
// CALLED from a given year, which is a rename history, not a per-year copy. So
// translate stored id -> code -> the requested year's id. `code` is the
// cross-year identity thread.
//
// ALL OR NOTHING, on both doors. A stored id with no code at all (the unit row
// is gone) and a code with no row THIS season are the same failure: a member
// that cannot be carried into the requested year. Skipping either one and
// returning the members that do exist would silently shrink a family's rooms,
// which is worse than saying the name does not resolve.
func (r *AliasResolver) carryMembers(stored []string, cabinsYear int) ([]string, bool) {
	ids := make([]string, 0, len(stored))
	for _, id := range stored {
		code := r.units[id].Code
		if code == "" {
			return nil, false
		}
		target, ok := r.idByCodeYear[codeYear{code: code, year: cabinsYear}]
		if !ok {
			return nil, false
		}
		ids = append(ids, target)
	}
	return ids, len(ids) > 0
}

// allInside reports whether every unit hangs somewhere below house. The visited
// set only bounds the walk against a parent loop already in the data.
func (r *AliasResolver) allInside(ids []string, house string) bool {
	for _, id := range ids {
		visited := map[string]bool{}
		cur := r.units[id].ParentID
		for cur != "" && cur != house && !visited[cur] {
			visited[cur] = true
			cur = r.units[cur].ParentID
		}
		if cur != house {
			return false
		}
	}
	return true
}

// Resolve maps a raw cabin string onto units for a given year. A whole
// building without an alias and a name two units share both stay unresolved
// and go to the work queue.
func (r *AliasResolver) Resolve(raw string, year int) AliasResolution {
	out := AliasResolution{Raw: raw}
	got := r.answer(AliasLookupKey(raw), year, year)
	out.Ambiguous = got.aliasClash
	if got.kind == nameMeansUnits {
		out.UnitIDs = slices.Clone(got.unitIDs)
		out.UnitCodes = r.codes(got.unitIDs)
		out.Resolved = true
	}
	return out
}

// codes is the units' stable codes, in order.
func (r *AliasResolver) codes(unitIDs []string) []string {
	out := make([]string, 0, len(unitIDs))
	for _, id := range unitIDs {
		out = append(out, r.units[id].Code)
	}
	return out
}

// UnitCode returns a unit's stable code, or "" if the id is unknown.
func (r *AliasResolver) UnitCode(unitID string) string { return r.units[unitID].Code }
