package sync

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// summerBook writes sessions, their sign-ups and their cabins. CampMinder uses a session's id again
// the next year, so every session here carries the same cm_id unless a test says otherwise.
type summerBook struct {
	t      *testing.T
	app    core.App
	bunkID string
}

func newSummerBook(t *testing.T) *summerBook {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(
		&core.NumberField{Name: "cm_id", Required: true}, &core.NumberField{Name: "year", Required: true},
	)
	saveCollection(t, app, persons)
	sessions := core.NewBaseCollection("camp_sessions")
	sessions.Fields.Add(
		&core.NumberField{Name: "cm_id", Required: true}, &core.NumberField{Name: "year", Required: true},
		&core.TextField{Name: "session_type"}, &core.DateField{Name: "start_date"},
		&core.DateField{Name: retiredAtField}, &core.DateField{Name: CancelledAtField},
	)
	saveCollection(t, app, sessions)
	attendees := core.NewBaseCollection("attendees")
	attendees.Fields.Add(
		&core.NumberField{Name: "person_id", Required: true}, &core.NumberField{Name: "year", Required: true},
		&core.NumberField{Name: "status_id"}, &core.DateField{Name: retiredAtField},
		&core.RelationField{Name: "person", CollectionId: persons.Id, MaxSelect: 1},
		&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1},
	)
	saveCollection(t, app, attendees)
	bunks := addBunksCollection(t, app)
	addBunkAssignmentsCollection(t, app, persons, sessions, bunks, nil)

	b := &summerBook{t: t, app: app}
	b.bunkID = b.save("bunks", map[string]any{"cm_id": 1, "name": "B-1"})
	return b
}

func (b *summerBook) save(collection string, fields map[string]any) string {
	b.t.Helper()
	col, err := b.app.FindCollectionByNameOrId(collection)
	if err != nil {
		b.t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Load(fields)
	if err := b.app.Save(rec); err != nil {
		b.t.Fatalf("save %s %v: %v", collection, fields, err)
	}
	return rec.Id
}

// session writes one session that starts on day, at midnight Pacific as CampMinder sends it.
func (b *summerBook) session(typ, day string, more ...map[string]any) string {
	b.t.Helper()
	start, err := time.ParseInLocation("2006-01-02", day, campLocation())
	if err != nil {
		b.t.Fatal(err)
	}
	fields := map[string]any{
		"cm_id": 1000001, "year": start.Year(), "session_type": typ, "start_date": start.UTC(),
	}
	for _, m := range more {
		for k, v := range m {
			fields[k] = v
		}
	}
	return b.save("camp_sessions", fields)
}

// campers signs people firstID, firstID+1, ... up for a session; the first `placed` of them have a cabin.
func (b *summerBook) campers(session string, year, firstID, enrolled, placed int, more ...map[string]any) {
	b.t.Helper()
	for i := range enrolled {
		person := b.person(year, firstID+i)
		fields := map[string]any{
			"person_id": firstID + i, "person": person, "session": session, "year": year, "status_id": 2,
		}
		for _, m := range more {
			for k, v := range m {
				fields[k] = v
			}
		}
		b.save("attendees", fields)
		if i < placed {
			b.cabin(session, year, person)
		}
	}
}

func (b *summerBook) person(year, cmID int) string {
	b.t.Helper()
	rec, err := b.app.FindFirstRecordByFilter("persons", fmt.Sprintf("cm_id = %d && year = %d", cmID, year))
	if err == nil {
		return rec.Id
	}
	return b.save("persons", map[string]any{"cm_id": cmID, "year": year})
}

func (b *summerBook) cabin(session string, year int, person string) {
	b.t.Helper()
	b.save("bunk_assignments", map[string]any{"person": person, "session": session, "bunk": b.bunkID, "year": year})
}

func (b *summerBook) want(now time.Time, want ...missingCabins) {
	b.t.Helper()
	got, err := seasonsMissingCabins(b.app, now)
	if err != nil {
		b.t.Fatal(err)
	}
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		b.t.Errorf("seasonsMissingCabins = %+v, want %+v", got, want)
	}
}

func campTime(day string, hour, minute int) time.Time {
	d, err := time.ParseInLocation("2006-01-02", day, campLocation())
	if err != nil {
		panic(err)
	}
	return time.Date(d.Year(), d.Month(), d.Day(), hour, minute, 0, 0, campLocation())
}

var longAfter = campTime("2027-01-10", 12, 0)

func TestMissingCabinsSeasonWithNone(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2022-06-12"), 2022, 100, 12, 0)
	b.campers(b.session("embedded", "2022-06-26"), 2022, 200, 5, 0)
	b.campers(b.session("ag", "2022-06-26"), 2022, 300, 3, 0)
	b.want(longAfter, missingCabins{Year: 2022, Sessions: 3, Campers: 20, WithoutCabin: 20, NonePlaced: true})
}

// Every season with something to say, newest first, and only the sessions that are short.
func TestMissingCabinsNamesHowManyHaveNone(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2019-06-16"), 2019, 100, 10, 0)
	b.campers(b.session("main", "2023-06-11"), 2023, 100, 10, 4)
	b.campers(b.session("main", "2023-07-09"), 2023, 200, 10, 10)
	b.want(longAfter,
		missingCabins{Year: 2023, Sessions: 1, Campers: 10, WithoutCabin: 6},
		missingCabins{Year: 2019, Sessions: 1, Campers: 10, WithoutCabin: 10, NonePlaced: true})
}

func TestMissingCabinsNineInTenIsEnough(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2023-06-11"), 2023, 100, 20, 18)
	b.want(longAfter)
	b.campers(b.session("main", "2024-06-09"), 2024, 100, 20, 17)
	b.want(longAfter, missingCabins{Year: 2024, Sessions: 1, Campers: 20, WithoutCabin: 3})
}

// A camper in two of the sessions is one camper.
func TestMissingCabinsCountsACamperOnce(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2022-06-12"), 2022, 100, 4, 0)
	b.campers(b.session("main", "2022-07-03"), 2022, 102, 4, 0)
	b.want(longAfter, missingCabins{Year: 2022, Sessions: 2, Campers: 6, WithoutCabin: 6, NonePlaced: true})
}

// Quest, SCIT, TLI, B*Mitzvah and the weekends often have no cabins in CampMinder at all.
func TestMissingCabinsOnlySummerSessions(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	for i, typ := range []string{"quest", "scit", "tli", "teen", "bmitzvah", "family", "family_adult", "adult", "other"} {
		b.campers(b.session(typ, "2023-06-11"), 2023, 100*(i+1), 5, 0)
	}
	b.want(longAfter)
}

func TestMissingCabinsLeavesOutWhatIsNotRunning(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	retired := map[string]any{retiredAtField: "2023-01-05 08:00:00.000Z"}
	b.campers(b.session("main", "2023-06-11", retired), 2023, 100, 5, 0)
	b.campers(b.session("main", "2023-06-25", map[string]any{CancelledAtField: markedAt}), 2023, 500, 5, 0)
	b.session("main", "2023-06-18") // nobody signed up
	session := b.session("main", "2023-07-09")
	b.campers(session, 2023, 200, 5, 0, map[string]any{"status_id": 4})
	b.campers(session, 2023, 300, 5, 0, retired)
	undated := b.save("camp_sessions", map[string]any{"cm_id": 1000009, "year": 2023, "session_type": "main"})
	b.campers(undated, 2023, 400, 5, 0)
	b.want(longAfter)
}

// A staff member's cabin has no sign-up behind it, so it never stands in for a camper's.
func TestMissingCabinsStaffAreNotCampers(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	session := b.session("main", "2023-06-11")
	b.campers(session, 2023, 100, 5, 0)
	for i := range 20 {
		b.cabin(session, 2023, b.person(2023, 900+i))
	}
	b.want(longAfter, missingCabins{Year: 2023, Sessions: 1, Campers: 5, WithoutCabin: 5, NonePlaced: true})
}

// The same session id and the same people a year later: last year's cabins are not this year's.
func TestMissingCabinsKeepsTheYearsApart(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2021-06-13"), 2021, 100, 5, 5)
	b.campers(b.session("main", "2022-06-12"), 2022, 100, 5, 0)
	b.want(longAfter, missingCabins{Year: 2022, Sessions: 1, Campers: 5, WithoutCabin: 5, NonePlaced: true})
}

// A cabin in another session of the summer is not one in this session.
func TestMissingCabinsGoesBySession(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2022-06-12"), 2022, 100, 5, 5)
	b.campers(b.session("main", "2022-07-03"), 2022, 100, 5, 0)
	b.want(longAfter, missingCabins{Year: 2022, Sessions: 1, Campers: 5, WithoutCabin: 5, NonePlaced: true})
}

// A session of this summer is quiet until the first nightly after its first day is over (04:30 the
// next morning, camp time): on the first morning staff may still be placing campers in CampMinder.
func TestMissingCabinsWaitsForTheFirstNightlyAfterTheStart(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	b.campers(b.session("main", "2026-06-14"), 2026, 100, 5, 0)
	b.want(campTime("2026-06-13", 23, 0))
	b.want(campTime("2026-06-14", 9, 0))
	b.want(campTime("2026-06-14", 23, 0)) // the 15th in UTC
	b.want(campTime("2026-06-15", 4, 29))
	b.want(campTime("2026-06-15", 4, 30),
		missingCabins{Year: 2026, Sessions: 1, Campers: 5, WithoutCabin: 5, NonePlaced: true})
}

func TestMissingCabinsEndpoint(t *testing.T) {
	t.Parallel()
	b := newSummerBook(t)
	call := func() (int, string) {
		rec := httptest.NewRecorder()
		re := &core.RequestEvent{App: b.app}
		re.Request = httptest.NewRequest(http.MethodGet, "/api/custom/sync/missing-cabins", http.NoBody)
		re.Response = rec
		if err := handleMissingCabins(re); err != nil {
			t.Fatal(err)
		}
		return rec.Code, rec.Body.String()
	}
	if code, body := call(); code != http.StatusOK || strings.TrimSpace(body) != `{"seasons":[]}` {
		t.Errorf("nothing to say = %d %q, want an empty list and not null", code, body)
	}

	b.campers(b.session("main", "2022-06-12"), 2022, 100, 10, 1)
	code, body := call()
	var got struct {
		Seasons []map[string]any `json:"seasons"`
	}
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatal(err)
	}
	want := []map[string]any{{
		"year": 2022.0, "sessions": 1.0, "campers": 10.0, "without_cabin": 9.0, "none_placed": false,
	}}
	if code != http.StatusOK || !reflect.DeepEqual(got.Seasons, want) {
		t.Errorf("one season = %d %v, want %v", code, got.Seasons, want)
	}

	cabins, err := b.app.FindCollectionByNameOrId("bunk_assignments")
	if err != nil {
		t.Fatal(err)
	}
	if err := b.app.Delete(cabins); err != nil {
		t.Fatal(err)
	}
	if code, _ := call(); code != http.StatusInternalServerError {
		t.Errorf("a failed read = %d, want 500", code)
	}
}
