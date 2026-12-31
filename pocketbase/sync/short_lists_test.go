package sync

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// pagedCampMinder answers each path's list page by page, with its number of rows as the count. From the
// list at short a row is missing: CampMinder counts one more than it sends.
type pagedCampMinder struct {
	lists  map[string][]map[string]any
	short  string
	status string // the staff status whose list is short; a path?status=n has that status's rows
}

func (f pagedCampMinder) RoundTrip(req *http.Request) (*http.Response, error) {
	q := req.URL.Query()
	path := strings.TrimPrefix(req.URL.Path, "/")
	var body any = map[string]any{"Token": "test-token"}
	if path != "auth/apikey" {
		rows, ok := f.lists[path+"?status="+q.Get("status")]
		if !ok {
			rows, ok = f.lists[path]
		}
		if !ok {
			return nil, fmt.Errorf("unexpected CampMinder request: %s", req.URL)
		}
		page, _ := strconv.Atoi(q.Get("pagenumber"))
		size, _ := strconv.Atoi(q.Get("pagesize"))
		from := min((page-1)*size, len(rows))
		sent := append([]map[string]any{}, rows[from:min(from+size, len(rows))]...)
		count := len(rows)
		if path == f.short && q.Get("status") == f.status {
			count++
		}
		next := ""
		if len(sent) == size {
			next = "https://campminder.test/next"
		}
		body = map[string]any{"TotalCount": count, "Next": next, "Results": sent}
		if strings.HasSuffix(path, "/custom-fields") || strings.HasSuffix(path, "/financialcategories") {
			body = map[string]any{"totalCount": count, "next": next, "result": sent}
		}
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("encoding the reply to %s: %w", path, err)
	}
	return &http.Response{
		StatusCode: http.StatusOK, Header: http.Header{}, Request: req,
		Body: io.NopCloser(strings.NewReader(string(encoded))),
	}, nil
}

// serve points every request at f for the test's duration: the caller MUST NOT be parallel.
func (f pagedCampMinder) serve(t *testing.T) {
	t.Helper()
	prev := http.DefaultTransport
	http.DefaultTransport = f
	t.Cleanup(func() { http.DefaultTransport = prev })
}

// numberedRows is rows first to last of a list.
func numberedRows(first, last int, row func(i int) map[string]any) []map[string]any {
	var rows []map[string]any
	for i := first; i <= last; i++ {
		rows = append(rows, row(i))
	}
	return rows
}

// storedNumbers is a field of every row of a table, sorted.
func storedNumbers(t *testing.T, app core.App, collection, field string) []int {
	t.Helper()
	records, err := app.FindRecordsByFilter(collection, "id != ''", "", 0, 0)
	if err != nil {
		t.Fatalf("read %s: %v", collection, err)
	}
	out := make([]int, 0, len(records))
	for _, r := range records {
		out = append(out, r.GetInt(field))
	}
	slices.Sort(out)
	return out
}

// A list that ends before CampMinder's count is reached stops its job before the first write: the row left
// out of it is still stored afterwards, and none of the new ones is.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestAShortListWritesAndSweepsNothing(t *testing.T) {
	const year = quietTestYear
	enrollment := func(i int) map[string]any {
		return map[string]any{"PersonID": i, "SessionProgramStatus": []map[string]any{{"SessionID": 5601, "StatusID": 2}}}
	}
	plan := func(i int) map[string]any {
		return map[string]any{"ID": i, "Name": "Plan", "BunkIDs": []int{7101}, "SessionIDs": []int{5601}, "IsActive": true}
	}
	member := func(i int) map[string]any { return map[string]any{"PersonID": i, "StatusID": 1} }

	for _, tc := range []struct {
		collection, field, path string
		row                     func(i int) map[string]any
		rows                    int // more than one page
		app                     func(t *testing.T) core.App
		service                 func(app core.App, t *testing.T) quietSync
	}{
		{attendeesCollection, "person_id", "sessions/attendees", enrollment, LargePageSize + 1,
			func(t *testing.T) core.App {
				app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
				t.Cleanup(app.Cleanup)
				saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": year})
				return app
			},
			func(app core.App, t *testing.T) quietSync {
				return NewAttendeesSync(app, newTestCampMinderClient(t, year))
			}},
		{"bunk_plans", "cm_id", "bunks/plans", plan, SmallPageSize + 1,
			func(t *testing.T) core.App {
				app := testapp.FromTemplate(t, "setupBunkAssignmentGrainCollections", setupBunkAssignmentGrainCollections)
				t.Cleanup(app.Cleanup)
				saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 5601, "year": year})
				saveRecord(t, app, "bunks", map[string]any{"cm_id": 7101, "name": "Cabin 1", "year": year})
				return app
			},
			func(app core.App, t *testing.T) quietSync {
				return NewBunkPlansSync(app, newTestCampMinderClient(t, year))
			}},
		{"staff", "status_id", "staff?status=1", member, LargePageSize + 1,
			func(t *testing.T) core.App {
				app := newUnreadableReadsApp(t)
				for i := 1; i <= LargePageSize+4; i++ {
					saveRecord(t, app, "persons", map[string]any{"cm_id": i, "year": year})
				}
				return app
			},
			func(app core.App, t *testing.T) quietSync {
				return NewStaffSync(app, newTestCampMinderClient(t, year))
			}},
	} {
		t.Run(tc.collection, func(t *testing.T) {
			app := tc.app(t)
			campMinder := pagedCampMinder{lists: map[string][]map[string]any{"staff": {}, tc.path: numberedRows(1, 3, tc.row)}}
			campMinder.serve(t)
			service := tc.service(app, t)
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}
			stored := storedNumbers(t, app, tc.collection, tc.field)
			if len(stored) != 3 {
				t.Fatalf("the first run stored %v, want three rows", stored)
			}

			// The first row is left out, and there are many new ones.
			campMinder.lists[tc.path] = numberedRows(2, tc.rows+1, tc.row)
			campMinder.short, campMinder.status, _ = strings.Cut(tc.path, "?status=")
			campMinder.serve(t)
			status := quietVerdict(service)

			want := fmt.Sprintf("%d rows read, CampMinder counts %d", tc.rows, tc.rows+1)
			if status.Status != statusFailed || !strings.Contains(status.Error, want) {
				t.Errorf("status = %q, error = %q; want %q and an error that says %q",
					status.Status, status.Error, statusFailed, want)
			}
			if got := storedNumbers(t, app, tc.collection, tc.field); !slices.Equal(got, stored) {
				t.Errorf("%d rows stored after the short list, want the three from before it", len(got))
			}
		})
	}
}

// The lists that fit on one page have the same check. Bunks are not among them: CampMinder's count is not
// their number. Payment methods and tags come as a bare list, without a count.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestAShortSmallListWritesAndSweepsNothing(t *testing.T) {
	for _, list := range smallLists() {
		if slices.Contains([]string{"bunks", "payment_methods", "person_tag_defs"}, list.collection) {
			continue
		}
		t.Run(list.collection, func(t *testing.T) {
			app := newQuietLookupsApp(t)
			service := list.service(app, t)
			campMinder := pagedCampMinder{lists: list.answer(3)}
			campMinder.serve(t)
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}

			campMinder.lists, campMinder.short = list.answer(4), list.path
			campMinder.lists[list.path] = campMinder.lists[list.path][1:]
			campMinder.serve(t)
			status := quietVerdict(service)

			if want := "3 rows read, CampMinder counts 4"; status.Status != statusFailed ||
				!strings.Contains(status.Error, want) {
				t.Errorf("status = %q, error = %q; want %q and an error that says %q",
					status.Status, status.Error, statusFailed, want)
			}
			if got := storedNumbers(t, app, list.collection, "cm_id"); !slices.Equal(got, []int{1, 2, 3}) {
				t.Errorf("stored %v after the short list, want the three from before it", got)
			}
		})
	}
}

// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestMoreBunksThanOnePageAreAllStored(t *testing.T) {
	list := smallLists()[len(smallLists())-1]
	if list.collection != "bunks" {
		t.Fatalf("the last small list is %s, want the bunks", list.collection)
	}
	app := newQuietLookupsApp(t)
	pagedCampMinder{lists: list.answer(501)}.serve(t)

	if status := quietVerdict(list.service(app, t)); status.Status != statusSuccess {
		t.Errorf("status = %q, error = %q; want %q", status.Status, status.Error, statusSuccess)
	}
	if n := countRows(t, app, "bunks", "id != ''"); n != 501 {
		t.Errorf("%d bunks stored, want all 501", n)
	}
}

// One person or household whose answers end too soon fails the run. None of the new answers is written,
// and the stored one that was left out stays.
//
// Not parallel: t.Setenv for the client, and serve swaps a global.
func TestAShortListOfAnswersWritesAndSweepsNothingOfTheirOwner(t *testing.T) {
	for collection, paths := range map[string][2]string{
		"person_custom_values":    {"persons/1001/custom-fields", "persons/1002/custom-fields"},
		"household_custom_values": {"persons/households/5001/custom-fields", "persons/households/5002/custom-fields"},
	} {
		t.Run(collection, func(t *testing.T) {
			f := newUncollectedFixture(t)
			owner, other := f.owners[collection][0], f.owners[collection][1]
			saveRecord(t, f.app, collection, map[string]any{
				strings.TrimSuffix(collection, "_custom_values"): owner, "field_definition": f.old, "value": "stored",
				"last_updated": "2026-01-01T00:00:00Z", "year": uncollectedTestYear,
			})
			answers := []map[string]any{{"id": otherFieldCMID, "value": "Large", "lastUpdated": "2026-05-01T00:00:00Z"}}
			pagedCampMinder{
				lists: map[string][]map[string]any{paths[0]: answers, paths[1]: answers}, short: paths[0],
			}.serve(t)
			client := newTestCampMinderClient(t, uncollectedTestYear)
			var service quietSync = NewPersonCustomFieldValuesSync(f.app, client)
			if collection == "household_custom_values" {
				service = NewHouseholdCustomFieldValuesSync(f.app, client)
			}

			status := quietVerdict(service)

			if status.Status != statusFailed {
				t.Errorf("status = %q, want %q", status.Status, statusFailed)
			}
			if got := f.values(t, collection, owner, f.old); len(got) != 1 {
				t.Errorf("the stored answer missing from the short list: %q, want it kept", got)
			}
			if got := f.values(t, collection, owner, f.other); len(got) != 0 {
				t.Errorf("%q written from the short list, want nothing", got)
			}
			if got := f.values(t, collection, other, f.other); len(got) != 1 {
				t.Errorf("the other owner's whole list stored %q, want one answer", got)
			}
		})
	}
}
