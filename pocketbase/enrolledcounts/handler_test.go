package enrolledcounts

import (
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const (
	sessionOne    = "sess1000001aaaa"
	sessionTwo    = "sess1000002aaaa"
	sessionHidden = "sess1000003aaaa"
	sessionGone   = "sess1000004aaaa" // staff marked it cancelled
	authedRule    = `@request.auth.id != ""`
)

// newCountsTestApp builds the two collections the route reads, shaped like the
// migrations' camp_sessions and attendees (year, status_id, retired_at, session),
// with the attendees list rule production has today.
func newCountsTestApp(t testing.TB) *tests.TestApp {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("new test app: %v", err)
	}

	sessions := core.NewBaseCollection("camp_sessions")
	sessions.ListRule = types.Pointer(authedRule)
	sessions.Fields.Add(
		&core.TextField{Name: "name"},
		&core.NumberField{Name: "year", OnlyInt: true},
		&core.DateField{Name: "cancelled_at"},
	)
	if err = app.Save(sessions); err != nil {
		t.Fatalf("save camp_sessions: %v", err)
	}

	attendees := core.NewBaseCollection("attendees")
	attendees.ListRule = types.Pointer(authedRule)
	attendees.Fields.Add(
		&core.NumberField{Name: "person_id", OnlyInt: true},
		&core.NumberField{Name: "year", OnlyInt: true},
		&core.NumberField{Name: "status_id", OnlyInt: true},
		&core.DateField{Name: "retired_at"},
		&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1},
	)
	if err = app.Save(attendees); err != nil {
		t.Fatalf("save attendees: %v", err)
	}

	for id, name := range map[string]string{
		sessionOne: "Session 1", sessionTwo: "Session 2", sessionHidden: "Session 3", sessionGone: "Session 4",
	} {
		r := core.NewRecord(sessions)
		r.Id = id
		r.Set("name", name)
		r.Set("year", 2026)
		if id == sessionGone {
			r.Set("cancelled_at", "2026-03-05 18:30:00.000Z")
		}
		if err = app.Save(r); err != nil {
			t.Fatalf("save session: %v", err)
		}
	}

	person := 1000001
	add := func(session string, year, statusID int, retiredAt string) {
		r := core.NewRecord(attendees)
		r.Set("person_id", person)
		person++
		r.Set("session", session)
		r.Set("year", year)
		r.Set("status_id", statusID)
		r.Set("retired_at", retiredAt)
		if err := app.Save(r); err != nil {
			t.Fatalf("save attendee: %v", err)
		}
	}
	add(sessionOne, 2026, 2, "")                         // counted
	add(sessionOne, 2026, 2, "")                         // counted
	add(sessionOne, 2026, 2, "2026-11-28 05:00:00.000Z") // retired: excluded
	add(sessionOne, 2026, 4, "")                         // not enrolled (status_id 4): excluded
	add(sessionOne, 2025, 2, "")                         // another year: excluded
	add(sessionTwo, 2026, 2, "")                         // counted
	add(sessionHidden, 2026, 2, "")                      // counted unless a rule hides it
	add(sessionGone, 2026, 2, "")                        // its session was cancelled: excluded
	return app
}

func signIn(t testing.TB, app core.App, headers map[string]string) {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	u := core.NewRecord(users)
	u.SetEmail("emma.johnson@example.com")
	u.SetPassword("correct-horse-battery-staple")
	if err = app.Save(u); err != nil {
		t.Fatalf("save user: %v", err)
	}
	token, err := u.NewAuthToken()
	if err != nil {
		t.Fatalf("auth token: %v", err)
	}
	headers["Authorization"] = token
}

type countsBody struct {
	Counts map[string]int `json:"counts"`
}

func readCounts(t testing.TB, res *http.Response) map[string]int {
	t.Helper()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	var body countsBody
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("decode %q: %v", raw, err)
	}
	return body.Counts
}

// listAPICounts counts the rows PocketBase's own list read returns for the
// filter the frontend used to page through, grouped in Go the way the frontend
// grouped them. The route must agree with it exactly.
func listAPICounts(t testing.TB, app core.App, year int) map[string]int {
	t.Helper()
	records, err := app.FindRecordsByFilter(
		"attendees", `year = {:year} && status_id = 2 && retired_at = "" && session.cancelled_at = ""`, "", 0, 0,
		dbx.Params{"year": year},
	)
	if err != nil {
		t.Fatalf("list attendees: %v", err)
	}
	out := map[string]int{}
	for _, r := range records {
		out[r.GetString("session")]++
	}
	return out
}

type scenarioOpts struct {
	url      string
	signedIn bool
	setup    func(t testing.TB, app *tests.TestApp)
	status   int
	content  []string
	notIn    []string
	after    func(t testing.TB, app *tests.TestApp, res *http.Response)
}

func run(t *testing.T, name string, o *scenarioOpts) {
	headers := map[string]string{}
	(&tests.ApiScenario{
		Name: name, Method: http.MethodGet, URL: o.url, Headers: headers,
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			clear(headers)
			return newCountsTestApp(t)
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			RegisterRoutes(e)
			if o.setup != nil {
				o.setup(t, app)
			}
			if o.signedIn {
				signIn(t, app, headers)
			}
		},
		ExpectedStatus:     o.status,
		ExpectedContent:    o.content,
		NotExpectedContent: o.notIn,
		AfterTestFunc:      o.after,
	}).Test(t)
}

func TestEnrolledCounts(t *testing.T) {
	url := Path + "?year=2026"

	t.Run("counts enrolled, live attendees of the year per session", func(t *testing.T) {
		run(t, "counts", &scenarioOpts{
			url: url, signedIn: true, status: http.StatusOK,
			content: []string{`"counts":`},
			after: func(t testing.TB, app *tests.TestApp, res *http.Response) {
				got := readCounts(t, res)
				want := map[string]int{sessionOne: 2, sessionTwo: 1, sessionHidden: 1}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("counts = %v, want %v", got, want)
				}
				if list := listAPICounts(t, app, 2026); !reflect.DeepEqual(got, list) {
					t.Fatalf("counts = %v, but the list read gives %v", got, list)
				}
			},
		})
	})

	t.Run("a year with no attendees is an empty map", func(t *testing.T) {
		run(t, "empty year", &scenarioOpts{
			url: Path + "?year=2031", signedIn: true, status: http.StatusOK,
			content: []string{`{"counts":{}}`},
		})
	})

	t.Run("anonymous request is refused", func(t *testing.T) {
		run(t, "anonymous", &scenarioOpts{
			url: url, status: http.StatusUnauthorized, notIn: []string{`"counts"`},
		})
	})

	t.Run("a missing or malformed year is a bad request", func(t *testing.T) {
		for _, u := range []string{Path, Path + "?year=", Path + "?year=twenty", Path + "?year=0"} {
			run(t, u, &scenarioOpts{
				url: u, signedIn: true, status: http.StatusBadRequest, notIn: []string{`"counts"`},
			})
		}
	})

	t.Run("a superusers-only attendees list rule refuses a user", func(t *testing.T) {
		run(t, "locked rule", &scenarioOpts{
			url: url, signedIn: true, status: http.StatusForbidden, notIn: []string{`"counts"`},
			setup: func(t testing.TB, app *tests.TestApp) {
				setListRule(t, app, nil)
			},
		})
	})

	t.Run("the attendees list rule filters the rows it counts", func(t *testing.T) {
		// A rule through a relation also proves a join cannot multiply a count.
		run(t, "rule filters", &scenarioOpts{
			url: url, signedIn: true, status: http.StatusOK, content: []string{`"counts":`},
			setup: func(t testing.TB, app *tests.TestApp) {
				setListRule(t, app, types.Pointer(`@request.auth.id != "" && session.name != "Session 3"`))
			},
			after: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
				got := readCounts(t, res)
				want := map[string]int{sessionOne: 2, sessionTwo: 1}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("counts = %v, want %v", got, want)
				}
			},
		})
	})
}

func setListRule(t testing.TB, app core.App, rule *string) {
	t.Helper()
	c, err := app.FindCollectionByNameOrId("attendees")
	if err != nil {
		t.Fatalf("find attendees: %v", err)
	}
	c.ListRule = rule
	if err := app.Save(c); err != nil {
		t.Fatalf("save attendees rule: %v", err)
	}
}
