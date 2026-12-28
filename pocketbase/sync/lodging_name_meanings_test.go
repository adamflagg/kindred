package sync

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// addNamedUnit is addUnit with a name of its own: the list is about names, and addUnit's name is
// its code.
func addNamedUnit(t *testing.T, app core.App, code, name string, year int) string {
	t.Helper()
	return saveRecord(t, app, "lodging_units", map[string]any{
		"code": code, "name": name, "is_active": true, "is_container": false, "year": year,
	})
}

// addHouse adds a building called name with one room per room code.
func addHouse(
	t *testing.T, app core.App, code, name string, year int, rooms ...string,
) (house string, roomIDs []string) {
	t.Helper()
	house = saveRecord(t, app, "lodging_units", map[string]any{
		"code": code, "name": name, "is_active": true, "is_container": true, "year": year,
	})
	for _, room := range rooms {
		roomIDs = append(roomIDs, addUnitWithParent(t, app, room, house, year))
	}
	return house, roomIDs
}

func previewMeanings(t *testing.T, app core.App, year int) *NameMeaningsResult {
	t.Helper()
	got, err := PreviewNameMeanings(app, year)
	if err != nil {
		t.Fatalf("PreviewNameMeanings(%d): %v", year, err)
	}
	return &got
}

func fillMeanings(t *testing.T, app core.App, year int) *NameMeaningsResult {
	t.Helper()
	got, err := FillNameMeanings(app, year)
	if err != nil {
		t.Fatalf("FillNameMeanings(%d): %v", year, err)
	}
	return &got
}

// wantLine compares the one line for key; a nil want means the name has no line.
func wantLine(t *testing.T, got *NameMeaningsResult, key string, want *NameMeaning) {
	t.Helper()
	var line *NameMeaning
	for i := range got.Lines {
		if got.Lines[i].LookupKey == key {
			line = &got.Lines[i]
		}
	}
	switch {
	case want == nil && line != nil:
		t.Errorf("%d %q = %+v, want no line", got.Year, key, *line)
	case want == nil:
	case line == nil:
		t.Errorf("%d %q has no line, want %+v", got.Year, key, *want)
	default:
		want.LookupKey = key
		if !reflect.DeepEqual(*line, *want) {
			t.Errorf("%d %q = %+v, want %+v", got.Year, key, *line, *want)
		}
	}
}

func unitsLine(codes ...string) *NameMeaning {
	return &NameMeaning{Kind: "units", UnitCodes: codes}
}

func ambiguousLine() *NameMeaning {
	return &NameMeaning{Kind: "ambiguous", UnitCodes: []string{}}
}

// The first of the six ways the sync and the pages differ (kindred#2762): an alias says Fern meant
// Cedar until 2025, and now a new cabin is called Fern. The alias wins in the seasons it covers.
func TestNameMeaningsKeepANameThatMovedToAnotherCabin(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	cedar := addNamedUnit(t, app, "c-1", "Cedar", 2026)
	addNamedUnit(t, app, "c-2", "Fern", 2026)
	addAlias(t, app, "Fern", []string{cedar}, 0, 2025)

	wantLine(t, previewMeanings(t, app, 2024), "fern", unitsLine("c-1"))
	wantLine(t, previewMeanings(t, app, 2026), "fern", unitsLine("c-2"))
}

// The second: Birch is called Aspen from the next season's cabins on.
func TestNameMeaningsUseTheSeasonsOwnCabinNames(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addNamedUnit(t, app, "c-1", "Birch", 2026)
	addNamedUnit(t, app, "c-1", "Aspen", 2027)

	old := previewMeanings(t, app, 2026)
	wantLine(t, old, "birch", unitsLine("c-1"))
	wantLine(t, old, "c-1", unitsLine("c-1"))
	wantLine(t, old, "aspen", nil)
	next := previewMeanings(t, app, 2027)
	wantLine(t, next, "aspen", unitsLine("c-1"))
	wantLine(t, next, "birch", nil)
}

// The third: Willow is gone from the next season's cabins, and 2026 still knows it.
func TestNameMeaningsKnowACabinTheNextSeasonDropped(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	willow := addNamedUnit(t, app, "c-1", "Willow", 2026)
	addNamedUnit(t, app, "c-2", "Maple", 2027)
	addAlias(t, app, "Old Willow", []string{willow}, 0, 0)

	wantLine(t, previewMeanings(t, app, 2026), "willow", unitsLine("c-1"))
	wantLine(t, previewMeanings(t, app, 2026), "old willow", unitsLine("c-1"))
	next := previewMeanings(t, app, 2027)
	wantLine(t, next, "willow", nil)
	wantLine(t, next, "old willow", nil)
	if !slices.Equal(next.UnresolvedAliases, []string{"Old Willow"}) {
		t.Errorf("2027 UnresolvedAliases = %v, want [Old Willow]", next.UnresolvedAliases)
	}
}

// The fourth: an alias maps a house's own name to its rooms. The rooms win, in the alias's order,
// and the house's code is kept so a page can still say which house they are in.
func TestNameMeaningsGiveTheRoomsAnAliasNamesAndKeepTheHouse(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	_, rooms := addHouse(t, app, "oak", "Oak House", 2026, "oak-1", "oak-2")
	addAlias(t, app, "Oak House", []string{rooms[1], rooms[0]}, 0, 0)
	addAlias(t, app, "Oak both", []string{rooms[0], rooms[1]}, 0, 0)

	got := previewMeanings(t, app, 2026)
	wantLine(t, got, "oak house",
		&NameMeaning{Kind: "units", UnitCodes: []string{"oak-2", "oak-1"}, BuildingCode: "oak"})
	wantLine(t, got, "oak both", unitsLine("oak-1", "oak-2"))
	wantLine(t, got, "oak", &NameMeaning{Kind: "building", UnitCodes: []string{"oak"}})
}

// The house is only named when the rooms are its own: not when the alias sends the name to another
// cabin, and not when it names the house itself, whose code is already the answer.
func TestNameMeaningsNameTheHouseOnlyForItsOwnRooms(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	_, rooms := addHouse(t, app, "oak", "Oak House", 2026, "oak-1")
	elm := addNamedUnit(t, app, "elm", "Elm", 2026)
	pine, _ := addHouse(t, app, "pine", "Pine House", 2026, "pine-1")
	addAlias(t, app, "Oak House", []string{elm}, 0, 0)
	addAlias(t, app, "oak", []string{rooms[0], elm}, 0, 0)
	addAlias(t, app, "Pine House", []string{pine}, 0, 0)

	got := previewMeanings(t, app, 2026)
	wantLine(t, got, "oak house", unitsLine("elm"))
	wantLine(t, got, "oak", unitsLine("oak-1", "elm"))
	wantLine(t, got, "pine house", unitsLine("pine"))
}

// The fifth: a house without an alias. A page may show it, and the sync still places nobody there.
func TestNameMeaningsMarkAWholeBuildingThatNoAliasNames(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addHouse(t, app, "oak", "Oak House", 2026, "oak-1")

	wantLine(t, previewMeanings(t, app, 2026), "oak house",
		&NameMeaning{Kind: "building", UnitCodes: []string{"oak"}})
	r, err := NewAliasResolver(app)
	if err != nil {
		t.Fatalf("NewAliasResolver: %v", err)
	}
	if got := r.Resolve("Oak House", 2026); got.Resolved || got.Ambiguous || len(got.UnitIDs) != 0 {
		t.Errorf("Resolve placed a party on a whole building: %+v", got)
	}
}

// The sixth: a season without cabins of its own uses the next later season that has any, else the
// newest earlier one. The alias's years are still judged by the season the name was typed in.
func TestNameMeaningsBorrowCabinsForASeasonWithoutAny(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addNamedUnit(t, app, "c-1", "Oldest", 2020)
	birch := addNamedUnit(t, app, "c-1", "Birch", 2026)
	addNamedUnit(t, app, "c-1", "Aspen", 2027)
	addAlias(t, app, "Typed in 2023", []string{birch}, 2023, 2023)

	for _, tc := range []struct {
		year, cabins int
		name         string
	}{{2023, 2026, "birch"}, {2018, 2020, "oldest"}, {2030, 2027, "aspen"}, {2026, 2026, "birch"}} {
		got := previewMeanings(t, app, tc.year)
		if got.CabinsYear != tc.cabins {
			t.Errorf("%d used the cabins of %d, want %d", tc.year, got.CabinsYear, tc.cabins)
		}
		wantLine(t, got, tc.name, unitsLine("c-1"))
	}
	wantLine(t, previewMeanings(t, app, 2023), "typed in 2023", unitsLine("c-1"))
	wantLine(t, previewMeanings(t, app, 2026), "typed in 2023", nil)
}

// A name with two answers is never picked: two cabins, a cabin and a building, two buildings, or
// two aliases for the same season. A cabin whose name is its own code has one answer.
func TestNameMeaningsMarkANameWithTwoAnswers(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	one := addNamedUnit(t, app, "c-1", "Twin", 2026)
	two := addNamedUnit(t, app, "c-2", "Twin", 2026)
	addNamedUnit(t, app, "c-3", "Lodge", 2026)
	addHouse(t, app, "lodge-house", "Lodge", 2026)
	addHouse(t, app, "h-1", "Manor", 2026)
	addHouse(t, app, "h-2", "Manor", 2026)
	addUnit(t, app, "solo", 2026)
	addHouse(t, app, "barn", "barn", 2026)
	addAlias(t, app, "Clash", []string{one}, 0, 0)
	addAlias(t, app, "Clash", []string{two}, 2020, 0)

	got := previewMeanings(t, app, 2026)
	for _, key := range []string{"twin", "lodge", "manor", "clash"} {
		wantLine(t, got, key, ambiguousLine())
	}
	wantLine(t, got, "solo", unitsLine("solo"))
	wantLine(t, got, "barn", &NameMeaning{Kind: "building", UnitCodes: []string{"barn"}})
	if len(got.UnresolvedAliases) != 0 {
		t.Errorf("UnresolvedAliases = %v, want none", got.UnresolvedAliases)
	}
}

// All or nothing: an alias with a member that is gone gets no line, and must not fall through to
// the cabin that carries the typed name.
func TestNameMeaningsGiveABrokenAliasNoLine(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fern := addNamedUnit(t, app, "c-1", "Fern", 2026)
	addAliasWithDanglingMember(t, app, "Fern", []string{fern, "goneunit0000001"}, 0, 0)

	got := previewMeanings(t, app, 2026)
	wantLine(t, got, "fern", nil)
	wantLine(t, got, "c-1", unitsLine("c-1"))
	if !slices.Equal(got.UnresolvedAliases, []string{"Fern"}) {
		t.Errorf("UnresolvedAliases = %v, want [Fern]", got.UnresolvedAliases)
	}
}

// The key is AliasLookupKey's, stored as it is: outer spaces and case gone, inner spaces kept.
func TestNameMeaningsStoreTheLookupKeyUnchanged(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fern := addNamedUnit(t, app, "c-1", "Fern", 2026)
	addAlias(t, app, " Some Area  - ROOM A ", []string{fern}, 0, 0)

	fillMeanings(t, app, 2026)
	if got := storedMeanings(t, app, 2026)["some area  - room a"]; got == nil {
		t.Errorf("no stored line for the double-spaced key; have %v", storedMeanings(t, app, 2026))
	}
}

// storedMeanings is every stored line of one season, by key.
func storedMeanings(t *testing.T, app core.App, year int) map[string]*core.Record {
	t.Helper()
	rows, err := app.FindRecordsByFilter("lodging_name_meanings", "year = {:y}", "", 0, 0, map[string]any{"y": year})
	if err != nil {
		t.Fatalf("find lodging_name_meanings: %v", err)
	}
	out := make(map[string]*core.Record, len(rows))
	for _, row := range rows {
		out[row.GetString("lookup_key")] = row
	}
	return out
}

func wantCounts(t *testing.T, got *NameMeaningsResult, created, changed, deleted, same int) {
	t.Helper()
	if got.Created != created || got.Changed != changed || got.Deleted != deleted || got.Same != same {
		t.Errorf("created, changed, deleted, same = %d, %d, %d, %d; want %d, %d, %d, %d",
			got.Created, got.Changed, got.Deleted, got.Same, created, changed, deleted, same)
	}
}

// A fill writes one season whole and starts no other; a second one finds nothing to do, and a
// preview says what a fill would do without doing it.
func TestFillNameMeaningsWritesOneSeasonOnce(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fern := addNamedUnit(t, app, "c-1", "Fern", 2026)
	addAlias(t, app, "Old Fern", []string{fern}, 0, 0)

	wantCounts(t, previewMeanings(t, app, 2023), 3, 0, 0, 0)
	if n := len(storedMeanings(t, app, 2023)); n != 0 {
		t.Fatalf("a preview wrote %d lines", n)
	}
	wantCounts(t, fillMeanings(t, app, 2023), 3, 0, 0, 0)
	if n := len(storedMeanings(t, app, 2023)); n != 3 {
		t.Errorf("2023 holds %d lines, want 3", n)
	}
	wantCounts(t, fillMeanings(t, app, 2023), 0, 0, 0, 3)
	if n := len(storedMeanings(t, app, 2026)); n != 0 {
		t.Errorf("filling 2023 wrote %d lines for 2026", n)
	}
}

// After a rename the old name's line goes and the new one comes; the alias still points at the
// same code, so its line is untouched. A line whose answer moved is changed in place.
func TestFillNameMeaningsWritesOnlyWhatDiffers(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fern := addNamedUnit(t, app, "c-1", "Fern", 2026)
	elm := addNamedUnit(t, app, "c-2", "Elm", 2026)
	aliasID := addAlias(t, app, "Old Fern", []string{fern}, 0, 0)
	fillMeanings(t, app, 2026)
	oldFern := storedMeanings(t, app, 2026)["old fern"].Id

	setField(t, app, "lodging_units", fern, "name", "Cedar")
	wantCounts(t, fillMeanings(t, app, 2026), 1, 0, 1, 4)
	stored := storedMeanings(t, app, 2026)
	if stored["fern"] != nil || stored["cedar"] == nil {
		t.Errorf("after the rename: fern %v, cedar %v", stored["fern"], stored["cedar"])
	}

	setField(t, app, "lodging_unit_aliases", aliasID, "member_units", []string{elm, fern})
	wantCounts(t, fillMeanings(t, app, 2026), 0, 1, 0, 4)
	line := storedMeanings(t, app, 2026)["old fern"]
	var codes []string
	if err := line.UnmarshalJSONField("unit_codes", &codes); err != nil {
		t.Fatalf("unit_codes: %v", err)
	}
	if line.Id != oldFern || !slices.Equal(codes, []string{"c-2", "c-1"}) {
		t.Errorf("old fern = %s %v, want the same row with [c-2 c-1]", line.Id, codes)
	}

	setField(t, app, "lodging_units", elm, "is_container", true)
	wantCounts(t, fillMeanings(t, app, 2026), 0, 2, 0, 3)
	if got := storedMeanings(t, app, 2026)["elm"].GetString("kind"); got != "building" {
		t.Errorf("elm is %q after it became a building", got)
	}
}

// One season that cannot be written leaves every season as it was.
func TestRefreshNameMeaningsIsAllOrNothing(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addNamedUnit(t, app, "c-1", "Fern", 2026)
	app.OnRecordCreate("lodging_name_meanings").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetInt("year") == 2026 {
			return context.DeadlineExceeded
		}
		return e.Next()
	})

	if _, err := RefreshNameMeanings(app, []int{2027, 2026}); err == nil {
		t.Fatal("RefreshNameMeanings succeeded, want the refused line's error")
	}
	if n := len(storedMeanings(t, app, 2027)); n != 0 {
		t.Errorf("2027 kept %d lines of a refresh that failed", n)
	}
}

func syncMeanings(t *testing.T, app core.App, year int, dryRun bool) *LodgingAssignmentsSync {
	t.Helper()
	s := NewLodgingAssignmentsSync(app)
	s.Year, s.ActiveSeasonYear, s.DryRun = year, 2027, dryRun
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync(%d): %v", year, err)
	}
	return s
}

// The nightly writes the list of its own season, before the early return for a season without
// cabins, and repairs every season that already has lines. The numbers staff see do not move.
func TestLodgingAssignmentsSyncWritesTheNameList(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fern := addNamedUnit(t, app, "c-1", "Fern", 2026)
	fillMeanings(t, app, 2023)
	setField(t, app, "lodging_units", fern, "name", "Cedar")

	s := syncMeanings(t, app, 2027, false)
	for _, year := range []int{2023, 2027} {
		stored := storedMeanings(t, app, year)
		if len(stored) != 2 || stored["cedar"] == nil {
			t.Errorf("%d holds %d lines (cedar %v), want c-1 and cedar", year, len(stored), stored["cedar"])
		}
	}
	for _, year := range []int{2022, 2024, 2025, 2026} {
		if n := len(storedMeanings(t, app, year)); n != 0 {
			t.Errorf("a run for 2027 started %d with %d lines", year, n)
		}
	}
	if !reflect.DeepEqual(s.Stats, Stats{}) {
		t.Errorf("Stats = %+v, want zeros: lines are not placements", s.Stats)
	}
}

// A season without cabins of its own returns before the run's last checkpoint, so its list needs
// one: the lines must be in the database file, not only in the write-ahead log.
func TestLodgingAssignmentsSyncCheckpointsTheListOfASeasonWithoutCabins(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	// The key is lower case and the cabin's name is not, so only a stored line holds these bytes.
	addNamedUnit(t, app, "c-1", "CHECKPOINTED FERN", 2026)

	syncMeanings(t, app, 2027, false)
	onDisk, err := os.ReadFile(filepath.Join(app.DataDir(), "data.db"))
	if err != nil {
		t.Fatalf("read the database file: %v", err)
	}
	if !bytes.Contains(onDisk, []byte("checkpointed fern")) {
		t.Error("the 2027 list is only in the write-ahead log")
	}
}

// Neither a dry run nor a run for a season the nightly does not cover may write a line.
func TestLodgingAssignmentsSyncLeavesTheNameListAlone(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		year   int
		dryRun bool
	}{{"dry run", 2027, true}, {"older season", 2024, false}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newSyncTestApp(t)
			addNamedUnit(t, app, "c-1", "Fern", 2026)
			syncMeanings(t, app, tc.year, tc.dryRun)
			rows, err := app.FindAllRecords("lodging_name_meanings")
			if err != nil {
				t.Fatalf("find lines: %v", err)
			}
			if len(rows) != 0 {
				t.Errorf("wrote %d lines, want none", len(rows))
			}
		})
	}
}

// A list that cannot be written fails the run instead of staying wrong in silence, and does not
// stop the placements.
func TestLodgingAssignmentsSyncCountsAFailedNameList(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	seedOneWeekendHousehold(t, app)
	app.OnRecordCreate("lodging_name_meanings").BindFunc(func(*core.RecordEvent) error {
		return context.DeadlineExceeded
	})

	s := NewLodgingAssignmentsSync(app)
	s.Year, s.ActiveSeasonYear = 2025, 2025
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	if s.Stats.Errors != 1 || s.Stats.Created != 1 {
		t.Errorf("Errors = %d, Created = %d; want 1 and 1", s.Stats.Errors, s.Stats.Created)
	}
}
