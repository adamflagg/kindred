package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// longListCampMinder answers persons by id and bunk assignments by plan and bunk, one page each,
// and like CampMinder answers HTTP 500 to an address that is too long. refuse picks more to refuse.
type longListCampMinder struct {
	groups    []map[string]any
	household int // every person's household, when set
	refuse    func(url.Values) bool
	nobody    func(url.Values) bool // the requests answered without an error and without a row
	gone      func(id int) bool     // the people left out of an answer
	count     int                   // the count in every answer, when it is not the rows in that answer
	answered  int                   // people and groups sent so far
	refused   int
}

func (f *longListCampMinder) RoundTrip(req *http.Request) (*http.Response, error) {
	q := req.URL.Query()
	status, body := http.StatusOK, any(map[string]any{"Token": "test-token"})
	path := strings.TrimPrefix(req.URL.Path, "/")
	rows := []map[string]any{}
	switch path {
	case "auth/apikey", "staff":
	case "persons":
		for _, id := range q["id"] {
			n, _ := strconv.Atoi(id)
			if f.gone != nil && f.gone(n) {
				continue
			}
			person := map[string]any{"ID": n, "CamperDetails": map[string]any{},
				"Name": map[string]any{"First": "Emma", "Last": "Johnson"}}
			if f.household > 0 {
				person["Households"] = map[string]any{"PrincipalHousehold": map[string]any{"ID": f.household}}
			}
			rows = append(rows, person)
		}
	case "bunks/assignments":
		for _, g := range f.groups {
			if slices.Contains(q["bunkplanids"], fmt.Sprint(g["BunkPlanID"])) &&
				slices.Contains(q["bunkids"], fmt.Sprint(g["BunkID"])) {
				rows = append(rows, g)
			}
		}
	default:
		return nil, fmt.Errorf("unexpected CampMinder request: %s", path)
	}
	if path != "auth/apikey" {
		if q.Get("pagenumber") != "1" || (f.nobody != nil && f.nobody(q)) {
			rows = rows[:0]
		}
		count := len(rows)
		if f.count > 0 {
			count = f.count
		}
		body = map[string]any{"TotalCount": count, "Results": rows}
		if len(req.URL.String()) > 6500 || (f.refuse != nil && f.refuse(q)) {
			status, body = http.StatusInternalServerError, map[string]any{"code": 500}
			f.refused++
		} else {
			f.answered += len(rows)
		}
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("encoding the reply to %s: %w", path, err)
	}
	return &http.Response{
		StatusCode: status, Header: http.Header{}, Request: req,
		Body: io.NopCloser(strings.NewReader(string(encoded))),
	}, nil
}

// serve points every request at f for the test's duration, as serveCampMinder does: the caller
// MUST NOT be parallel.
func (f *longListCampMinder) serve(t *testing.T) {
	t.Helper()
	prev := http.DefaultTransport
	http.DefaultTransport = f
	t.Cleanup(func() { http.DefaultTransport = prev })
}

const longListPlans = 600

// newPlansFixture is a season with that many bunk plans: three campers CampMinder has placed (in the
// first, a middle and the last plan), and one stored placement it no longer has.
func newPlansFixture(t *testing.T, plans int) (core.App, *longListCampMinder) {
	t.Helper()
	app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
	t.Cleanup(app.Cleanup)
	session := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": quietTestYear})
	bunk := saveRecord(t, app, "bunks", map[string]any{"cm_id": 7101, "name": "Cabin 1", "year": quietTestYear})
	for i := range plans {
		saveRecord(t, app, "bunk_plans", map[string]any{
			"cm_id": 1_000_001 + i, "bunk": bunk, "session": session, "year": quietTestYear})
	}
	campMinder := &longListCampMinder{}
	for i, plan := range []int{1_000_001, 1_000_000 + (plans+1)/2, 1_000_000 + plans} {
		person := 9300001 + i
		saveRecord(t, app, "persons", map[string]any{"cm_id": person, "year": quietTestYear})
		saveRecord(t, app, attendeesCollection, map[string]any{
			"person_id": person, "session": session, "status_id": 2, "year": quietTestYear})
		campMinder.groups = append(campMinder.groups, map[string]any{
			"BunkID": 7101, "BunkPlanID": plan,
			"Assignments": []map[string]any{{"ID": 8201 + i, "PersonID": person}}})
	}
	gone := saveRecord(t, app, "persons", map[string]any{"cm_id": 9300009, "year": quietTestYear})
	saveRecord(t, app, "bunk_assignments", map[string]any{
		"cm_id": 8209, "person": gone, "session": session, "bunk": bunk, "year": quietTestYear})
	return app, campMinder
}

// The same rows whether the plans fit in one request or not.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestBunkAssignmentsSync_StoresTheSameHoweverManyPlansTheSeasonHas(t *testing.T) {
	for _, plans := range []int{3, longListPlans} {
		t.Run(fmt.Sprintf("%d plans", plans), func(t *testing.T) {
			app, campMinder := newPlansFixture(t, plans)
			campMinder.serve(t)

			status := quietVerdict(NewBunkAssignmentsSync(app, newTestCampMinderClient(t, quietTestYear)))

			if status.Status != statusSuccess {
				t.Fatalf("status = %q, error = %q; want %q", status.Status, status.Error, statusSuccess)
			}
			got := assignmentCMIDsForYear(t, app, quietTestYear)
			if len(got) != 3 || !got[8201] || !got[8202] || !got[8203] {
				t.Errorf("stored placements %v, want the three CampMinder has and no other", got)
			}
		})
	}
}

// A refused request is not "CampMinder has none of these": nothing new is stored, nothing stored is
// swept, and the run is failed with CampMinder's answer.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestBunkAssignmentsSync_ARefusedRequestStoresAndSweepsNothing(t *testing.T) {
	for name, tc := range map[string]struct {
		plans  int
		refuse func(url.Values) bool
	}{
		"the last part of the list": {longListPlans, func(q url.Values) bool {
			return slices.Contains(q["bunkplanids"], strconv.Itoa(1_000_000+longListPlans))
		}},
		"the second page": {3, func(q url.Values) bool { return q.Get("pagenumber") == "2" }},
	} {
		t.Run(name, func(t *testing.T) {
			app, campMinder := newPlansFixture(t, tc.plans)
			campMinder.refuse = tc.refuse
			campMinder.serve(t)

			status := quietVerdict(NewBunkAssignmentsSync(app, newTestCampMinderClient(t, quietTestYear)))

			if campMinder.answered == 0 || campMinder.refused != 1 {
				t.Fatalf("%d groups sent and %d requests refused, want some sent and then one refused",
					campMinder.answered, campMinder.refused)
			}
			if status.Status != statusFailed || !strings.Contains(status.Error, "API error 500") {
				t.Errorf("status = %q, error = %q; want %q with CampMinder's 500",
					status.Status, status.Error, statusFailed)
			}
			if got := assignmentCMIDsForYear(t, app, quietTestYear); len(got) != 1 || !got[8209] {
				t.Errorf("stored placements %v, want only the one stored before the run", got)
			}
		})
	}
}

// A second page that comes back empty while CampMinder counts more placements than the first page can
// hold is not the end of the list: nothing new is stored, and nothing stored is swept.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestBunkAssignmentsSync_AnEmptyPageBeforeTheEndStoresAndSweepsNothing(t *testing.T) {
	app, campMinder := newPlansFixture(t, 3)
	campMinder.count = LargePageSize + 1
	campMinder.serve(t)

	status := quietVerdict(NewBunkAssignmentsSync(app, newTestCampMinderClient(t, quietTestYear)))

	if status.Status != statusFailed || !strings.Contains(status.Error, "page 2 came back empty") {
		t.Errorf("status = %q, error = %q; want %q, naming the empty page", status.Status, status.Error, statusFailed)
	}
	if got := assignmentCMIDsForYear(t, app, quietTestYear); len(got) != 1 || !got[8209] {
		t.Errorf("stored placements %v, want only the one stored before the run", got)
	}
}

// The persons job asks for a season's people in parts. With one refused it stores nobody: a person
// stored by such a run would have no household, since those are written after the last part.
//
// Not parallel: t.Setenv for the client and the season, and serve swaps a global.
func TestPersonsSync_ARefusedRequestStoresAndSweepsNobody(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear-1)) // the aid step is not run
	app := newUnreadableReadsApp(t)
	for i := range 700 {
		saveRecord(t, app, attendeesCollection,
			map[string]any{"person_id": 10_000_001 + i, "status_id": 2, "year": quietTestYear})
	}
	saveRecord(t, app, "persons", map[string]any{"cm_id": 9300009, "year": quietTestYear})
	campMinder := &longListCampMinder{}
	campMinder.refuse = func(q url.Values) bool { return len(q["id"]) > 0 && campMinder.answered >= 500 }
	campMinder.serve(t)

	status := quietVerdict(NewPersonsSync(app, newTestCampMinderClient(t, quietTestYear)))

	if campMinder.answered != 500 || campMinder.refused != 1 {
		t.Fatalf("%d people sent and %d requests refused, want 500 and then one refused",
			campMinder.answered, campMinder.refused)
	}
	if status.Status != statusFailed || !strings.Contains(status.Error, "API error 500") {
		t.Errorf("status = %q, error = %q; want %q with CampMinder's 500", status.Status, status.Error, statusFailed)
	}
	if all, before := countRows(t, app, "persons", "id != ''"),
		countRows(t, app, "persons", "cm_id = 9300009 && retired_at = ''"); all != 1 || before != 1 {
		t.Errorf("%d persons stored, %d of them from before the run; want only that one", all, before)
	}
}

// Once the first person is written the run writes everyone and links them to their households, even
// when it is stopped in between: stopping there would leave people without a household.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestPersonsSync_ARunStoppedWhileWritingStillLinksEveryone(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear-1)) // the aid step is not run
	app := newUnreadableReadsApp(t)
	const people = 501 // one more than a batch
	for i := range people {
		saveRecord(t, app, attendeesCollection,
			map[string]any{"person_id": 10_000_001 + i, "status_id": 2, "year": quietTestYear})
	}
	campMinder := &longListCampMinder{household: 7}
	campMinder.serve(t)
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	app.OnRecordAfterCreateSuccess("persons").BindFunc(func(e *core.RecordEvent) error {
		stop()
		return e.Next()
	})

	if err := NewPersonsSync(app, newTestCampMinderClient(t, quietTestYear)).Sync(ctx); err != nil {
		t.Errorf("Sync: %v", err)
	}

	if ctx.Err() == nil {
		t.Fatal("the run was never stopped")
	}
	if n := countRows(t, app, "persons", "household != ''"); n != people {
		t.Errorf("%d persons have a household, want all %d", n, people)
	}
}

// CampMinder naming nobody is not "everyone has left": neither the people nor their households are
// retired.
//
// Not parallel: t.Setenv for the client and the season, and serveCampMinder swaps a global.
func TestPersonsSync_AnAnswerWithNobodyRetiresNoHousehold(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear-1)) // the aid step is not run
	app := newUnreadableReadsApp(t)
	saveRecord(t, app, attendeesCollection, map[string]any{"person_id": 1, "status_id": 2, "year": quietTestYear})
	saveRecord(t, app, "persons", map[string]any{"cm_id": 1, "year": quietTestYear})
	saveRecord(t, app, "households", map[string]any{"cm_id": 7, "year": quietTestYear})
	serveCampMinder(t, fakeCampMinder{"staff": {}, "persons": {}})

	quietVerdict(NewPersonsSync(app, newTestCampMinderClient(t, quietTestYear)))

	for _, collection := range []string{"persons", "households"} {
		if n := countRows(t, app, collection, "retired_at = ''"); n != 1 {
			t.Errorf("%d live rows in %s, want the one stored before the run", n, collection)
		}
	}
}

// newStoredSeason is a season whose people are all stored, one stored household, 8, that nobody is
// linked to, and a fake CampMinder that has everyone in household 7.
func newStoredSeason(t *testing.T, people int) (core.App, *longListCampMinder) {
	t.Helper()
	t.Setenv("CAMPMINDER_SEASON_ID", fmt.Sprint(quietTestYear-1)) // the aid step is not run
	app := newUnreadableReadsApp(t)
	for i := range people {
		id := 10_000_001 + i
		saveRecord(t, app, attendeesCollection, map[string]any{"person_id": id, "status_id": 2, "year": quietTestYear})
		saveRecord(t, app, "persons", map[string]any{"cm_id": id, "first_name": "Olivia", "year": quietTestYear})
	}
	saveRecord(t, app, "households", map[string]any{"cm_id": 8, "year": quietTestYear})
	campMinder := &longListCampMinder{household: 7}
	campMinder.serve(t)
	return app, campMinder
}

// A part of the people that comes back with nobody is a failed request, wherever it is in the list,
// also when most of the season did come: nobody is stored, and no person or household is retired. The
// last case is a list that is a few people longer than a whole number of batches.
//
// Not parallel: t.Setenv for the client and the season, and serve swaps a global.
func TestPersonsSync_APartWithNobodyStoresAndRetiresNobody(t *testing.T) {
	for name, tc := range map[string]struct{ people, nobody int }{
		"the first part":           {700, 10_000_001},
		"the last part":            {700, 10_000_700},
		"a few past a whole batch": {503, 10_000_503},
	} {
		t.Run(name, func(t *testing.T) {
			app, campMinder := newStoredSeason(t, tc.people)
			campMinder.nobody = func(q url.Values) bool { return slices.Contains(q["id"], strconv.Itoa(tc.nobody)) }

			status := quietVerdict(NewPersonsSync(app, newTestCampMinderClient(t, quietTestYear)))

			if status.Status != statusFailed || !strings.Contains(status.Error, "answered with nobody") {
				t.Errorf("status = %q, error = %q; want %q, saying CampMinder answered with nobody",
					status.Status, status.Error, statusFailed)
			}
			if n := countRows(t, app, "persons", "first_name = 'Olivia' && retired_at = ''"); n != tc.people {
				t.Errorf("%d people are live and as they were before the run, want all %d", n, tc.people)
			}
			if all, live := countRows(t, app, "households", "id != ''"),
				countRows(t, app, "households", "cm_id = 8 && retired_at = ''"); all != 1 || live != 1 {
				t.Errorf("%d households stored, %d of them live from before the run; want only that one", all, live)
			}
		})
	}
}

// People CampMinder really no longer has are retired as before, also when they are the last of the
// list, alone past a whole batch.
//
// Not parallel: t.Setenv for the client and the season, and serve swaps a global.
func TestPersonsSync_TheLastTwoPeopleOfALongListCanBeGone(t *testing.T) {
	app, campMinder := newStoredSeason(t, 502)
	campMinder.gone = func(id int) bool { return id > 10_000_500 }

	status := quietVerdict(NewPersonsSync(app, newTestCampMinderClient(t, quietTestYear)))

	if status.Status != statusSuccess {
		t.Errorf("status = %q, error = %q; want %q", status.Status, status.Error, statusSuccess)
	}
	if live, retired := countRows(t, app, "persons", "first_name = 'Emma' && retired_at = ''"),
		countRows(t, app, "persons", "cm_id > 10000500 && retired_at != ''"); live != 500 || retired != 2 {
		t.Errorf("%d people live and %d retired, want 500 and 2", live, retired)
	}
}

// People a few past a whole batch are asked for with the batch before them: on their own they would
// be too few for an answer with nobody to count as a failure.
func TestPersonBatches_AFewPastAWholeBatchJoinTheOneBefore(t *testing.T) {
	t.Parallel()
	for people, want := range map[int][]int{
		0:    nil,
		3:    {3},
		500:  {500},
		509:  {509},
		510:  {500, 10},
		1003: {500, 503},
	} {
		var sizes, all []int
		ids := make([]int, people)
		for i := range ids {
			ids[i] = i + 1
		}
		for _, batch := range personBatches(ids) {
			sizes = append(sizes, len(batch))
			all = append(all, batch...)
		}
		if !slices.Equal(sizes, want) || !slices.Equal(all, ids) {
			t.Errorf("%d people: batches of %v with %d people in all, want batches of %v", people, sizes, len(all), want)
		}
	}
}
