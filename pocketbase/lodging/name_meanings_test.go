package lodging

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/audit/audittest"
	"github.com/camp/kindred/pocketbase/internal/testapp"
	"github.com/camp/kindred/pocketbase/sync"
)

// nameMeaningsCollection is migration 1500000298's table.
func nameMeaningsCollection() *core.Collection {
	col := core.NewBaseCollection("lodging_name_meanings")
	col.Fields.Add(&core.NumberField{
		Name: "year", Required: true, OnlyInt: true,
		Min: types.Pointer(2010.0), Max: types.Pointer(2100.0),
	})
	col.Fields.Add(&core.TextField{Name: "lookup_key", Required: true, Max: 300})
	col.Fields.Add(&core.SelectField{
		Name: "kind", Required: true, MaxSelect: 1, Values: []string{"units", "building", "ambiguous"},
	})
	col.Fields.Add(&core.JSONField{Name: "unit_codes"})
	col.Fields.Add(&core.TextField{Name: "building_code", Max: 100})
	col.AddIndex("idx_lodging_name_meanings_year_key", true, "year, lookup_key", "")
	return col
}

// syncedPair is the two seasons a staff save refreshes today.
func syncedPair(t *testing.T) (primary, prior int) {
	t.Helper()
	seasons, err := sync.SyncedSeasons(time.Now())
	if err != nil || len(seasons) != 2 {
		t.Fatalf("SyncedSeasons = %v, %v", seasons, err)
	}
	return seasons[0], seasons[1]
}

func newHookedApp(t *testing.T) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "setupCollections", setupCollections)
	t.Cleanup(app.Cleanup)
	wireHooks(app)
	return app
}

func saveNew(t *testing.T, app core.App, collection string, fields map[string]any) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("find %s: %v", collection, err)
	}
	rec := core.NewRecord(col)
	rec.Load(fields)
	if err := app.Save(rec); err != nil {
		t.Fatalf("save %s: %v", collection, err)
	}
	return rec
}

// listedNames is every season's stored names, as "year name", sorted.
func listedNames(t *testing.T, app core.App) []string {
	t.Helper()
	rows, err := app.FindAllRecords("lodging_name_meanings")
	if err != nil {
		t.Fatalf("list lodging_name_meanings: %v", err)
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, fmt.Sprintf("%d %s", row.GetInt("year"), row.GetString("lookup_key")))
	}
	slices.Sort(out)
	return out
}

// wantNames checks that exactly these names are listed, in exactly these seasons.
func wantNames(t *testing.T, app core.App, when string, years []int, names ...string) {
	t.Helper()
	want := make([]string, 0, len(years)*len(names))
	for _, year := range years {
		for _, name := range names {
			want = append(want, fmt.Sprintf("%d %s", year, name))
		}
	}
	slices.Sort(want)
	if got := listedNames(t, app); !slices.Equal(got, want) {
		t.Errorf("%s: listed %v, want %v", when, got, want)
	}
}

// Saving, changing or deleting a cabin or an alias refreshes the two synced seasons at once and
// every season that already has a list. It starts no other season.
func TestAStaffSaveRefreshesTheNameLists(t *testing.T) {
	t.Parallel()
	app := newHookedApp(t)
	primary, prior := syncedPair(t)

	unit := saveNew(t, app, "lodging_units", map[string]any{"code": "c-1", "name": "Fern", "year": prior})
	wantNames(t, app, "a new cabin", []int{primary, prior}, "c-1", "fern")

	filled := prior - 3
	if _, err := sync.FillNameMeanings(app, filled); err != nil {
		t.Fatalf("FillNameMeanings: %v", err)
	}
	years := []int{primary, prior, filled}

	alias := saveNew(t, app, "lodging_unit_aliases",
		map[string]any{"alias_string": "Old Fern", "member_units": []string{unit.Id}})
	wantNames(t, app, "a new alias", years, "c-1", "fern", "old fern")

	alias.Set("alias_string", "Older Fern")
	if err := app.Save(alias); err != nil {
		t.Fatalf("change the alias: %v", err)
	}
	wantNames(t, app, "a changed alias", years, "c-1", "fern", "older fern")

	unit.Set("name", "Cedar")
	if err := app.Save(unit); err != nil {
		t.Fatalf("rename the cabin: %v", err)
	}
	wantNames(t, app, "a renamed cabin", years, "c-1", "cedar", "older fern")

	if err := app.Delete(alias); err != nil {
		t.Fatalf("delete the alias: %v", err)
	}
	wantNames(t, app, "a deleted alias", years, "c-1", "cedar")

	if err := app.Delete(unit); err != nil {
		t.Fatalf("delete the cabin: %v", err)
	}
	wantNames(t, app, "a deleted cabin", nil)
}

// The admin audit log runs a staff save inside a transaction. The refresh waits for the commit,
// writes through the event's app, and sees what the whole transaction saved.
func TestASaveInsideATransactionRefreshesAfterTheCommit(t *testing.T) {
	t.Parallel()
	app := newHookedApp(t)
	primary, prior := syncedPair(t)

	if err := app.RunInTransaction(func(txApp core.App) error {
		saveNew(t, txApp, "lodging_units", map[string]any{"code": "c-1", "name": "Fern", "year": prior})
		if got := listedNames(t, txApp); len(got) != 0 {
			t.Errorf("refreshed before the commit: %v", got)
		}
		return nil
	}); err != nil {
		t.Fatalf("transaction: %v", err)
	}
	wantNames(t, app, "after the commit", []int{primary, prior}, "c-1", "fern")
}

// Staff's save stands when the list cannot be written.
func TestAFailedRefreshDoesNotFailTheSave(t *testing.T) {
	t.Parallel()
	app := newHookedApp(t)
	_, prior := syncedPair(t)
	refused := 0
	app.OnRecordCreate("lodging_name_meanings").BindFunc(func(*core.RecordEvent) error {
		refused++
		return errors.New("no room")
	})

	unit := saveNew(t, app, "lodging_units", map[string]any{"code": "c-1", "name": "Fern", "year": prior})
	if refused == 0 {
		t.Fatal("the save never tried to write the list")
	}
	if _, err := app.FindRecordById("lodging_units", unit.Id); err != nil {
		t.Errorf("the cabin was not saved: %v", err)
	}
	wantNames(t, app, "after the failed refresh", nil)
}

// failIfListedEarly fails when a list exists while the after-save hooks of a bulk write are still
// running: each of its rows would then have paid for a refresh of its own.
func failIfListedEarly(t *testing.T, app core.App) {
	t.Helper()
	check := func(e *core.RecordEvent) error {
		if got := listedNames(t, e.App); len(got) != 0 {
			t.Errorf("a list was written for one row of a bulk save (%s)", e.Record.Collection().Name)
		}
		return e.Next()
	}
	for _, name := range []string{"lodging_units", "lodging_unit_aliases"} {
		app.OnRecordAfterCreateSuccess(name).BindFunc(check)
		app.OnRecordAfterUpdateSuccess(name).BindFunc(check)
	}
}

func TestRollForwardRefreshesTheNameListsOnceAtTheEnd(t *testing.T) {
	t.Parallel()
	app := newRollForwardTestApp(t)
	audittest.Setup(t, app)
	primary, prior := syncedPair(t)
	seedYear(t, app, prior)
	wireHooks(app)
	failIfListedEarly(t, app)

	if _, err := applyRollForwardAudited(rollForwardRequest(t, app), prior, primary); err != nil {
		t.Fatalf("applyRollForwardAudited: %v", err)
	}
	wantNames(t, app, "after the roll-forward", []int{primary, prior},
		"test-unit-a", "test building a", "test-unit-a-room-1", "test building a, room 1",
		"test-unit-b", "test building b")
}

func TestSeedingTheRegistryRefreshesTheNameListsOnceAtTheEnd(t *testing.T) {
	t.Parallel()
	app := newRegistryTestApp(t)
	primary, prior := syncedPair(t)
	wireHooks(app)
	failIfListedEarly(t, app)

	if err := seedRegistryFromFile(app, writeRegistry(t, fixtureRegistry), primary); err != nil {
		t.Fatalf("seedRegistryFromFile: %v", err)
	}
	for _, year := range []int{primary, prior} {
		want, err := sync.PreviewNameMeanings(app, year)
		if err != nil {
			t.Fatalf("PreviewNameMeanings: %v", err)
		}
		if want.Same == 0 || want.Created+want.Changed+want.Deleted != 0 {
			t.Errorf("%d after the first load: %d created, %d changed, %d deleted, %d the same; want only the same",
				year, want.Created, want.Changed, want.Deleted, want.Same)
		}
	}
}

// callNameMeanings sends one request through the routes RegisterRoutes really registers.
func callNameMeanings(t *testing.T, app core.App, method, path, token string) *httptest.ResponseRecorder {
	t.Helper()
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("NewRouter: %v", err)
	}
	RegisterRoutes(&core.ServeEvent{App: app, Router: router})
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatalf("BuildMux: %v", err)
	}
	req := httptest.NewRequest(method, path, http.NoBody)
	req.Header.Set("Authorization", token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

// tokenWith signs in a user holding exactly these permissions.
func tokenWith(t *testing.T, app core.App, email string, permissions ...string) string {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	if users.Fields.GetByName("cached_permissions") == nil {
		users.Fields.Add(&core.JSONField{Name: "cached_permissions"}, &core.BoolField{Name: "is_admin"})
		if err = app.Save(users); err != nil {
			t.Fatalf("save users: %v", err)
		}
	}
	user := core.NewRecord(users)
	user.SetEmail(email)
	user.SetPassword("correct-horse-battery-staple")
	user.Set("cached_permissions", permissions)
	if err = app.Save(user); err != nil {
		t.Fatalf("save user: %v", err)
	}
	token, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("NewAuthToken: %v", err)
	}
	return token
}

const (
	previewPath = "/api/custom/lodging/name-meanings/preview?year="
	fillPath    = "/api/custom/lodging/name-meanings?year="
)

// The preview writes nothing, the POST writes that one season, and both answer the same shape.
func TestNameMeaningsRoutesPreviewAndFillAPastSeason(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupCollections", setupCollections)
	t.Cleanup(app.Cleanup)
	saveNew(t, app, "lodging_units", map[string]any{"code": "c-1", "name": "Fern", "year": 2026})
	token := tokenWith(t, app, "emma.johnson@example.com", "bunking.manage")

	call := func(method, path string) map[string]any {
		t.Helper()
		rec := callNameMeanings(t, app, method, path, token)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s = %d %s", method, path, rec.Code, rec.Body)
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode: %v", err)
		}
		return body
	}
	want := func(when string, body map[string]any, created, same float64) {
		t.Helper()
		lines, _ := body["lines"].([]any)
		unresolved, isList := body["unresolved_aliases"].([]any)
		if body["year"] != 2022.0 || body["cabins_year"] != 2026.0 || body["created"] != created ||
			body["changed"] != 0.0 || body["deleted"] != 0.0 || body["same"] != same ||
			len(lines) != 2 || !isList || len(unresolved) != 0 {
			t.Errorf("%s: %v", when, body)
		}
	}

	want("preview", call(http.MethodGet, previewPath+"2022"), 2, 0)
	wantNames(t, app, "after the preview", nil)
	want("fill", call(http.MethodPost, fillPath+"2022"), 2, 0)
	wantNames(t, app, "after the fill", []int{2022}, "c-1", "fern")
	want("preview again", call(http.MethodGet, previewPath+"2022"), 0, 2)
}

// Only bunking.manage may ask, and only for a season that has begun: a mistyped 2049 would start a
// list that every save then keeps up to date.
func TestNameMeaningsRoutesRefuseOthersAndOtherYears(t *testing.T) {
	t.Parallel()
	app := testapp.FromTemplate(t, "setupCollections", setupCollections)
	t.Cleanup(app.Cleanup)
	saveNew(t, app, "lodging_units", map[string]any{"code": "c-1", "name": "Fern", "year": 2026})
	manager := tokenWith(t, app, "emma.johnson@example.com", "bunking.manage")
	other := tokenWith(t, app, "liam.garcia@example.com", "metrics.view")

	for _, tc := range []struct {
		name, token, year string
		want              int
		says              string
	}{
		{"nobody signed in", "", "2022", http.StatusUnauthorized, ""},
		{"without the permission", other, "2022", http.StatusForbidden, ""},
		{"no year", manager, "", http.StatusBadRequest, "year must be a year"},
		{"before the first season", manager, "2016", http.StatusBadRequest, "2016 is not a season the sync covers"},
		{"a season that has not begun", manager, "2049", http.StatusBadRequest, "2049 has not begun"},
	} {
		for method, path := range map[string]string{http.MethodGet: previewPath, http.MethodPost: fillPath} {
			got := callNameMeanings(t, app, method, path+tc.year, tc.token)
			if got.Code != tc.want || !strings.Contains(got.Body.String(), tc.says) {
				t.Errorf("%s, %s = %d %s, want %d %q", method, tc.name, got.Code, got.Body, tc.want, tc.says)
			}
		}
	}
	wantNames(t, app, "after the refusals", nil)
}
