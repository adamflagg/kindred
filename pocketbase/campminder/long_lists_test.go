package campminder

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// One season's bunk assignments were never stored: the plan and bunk numbers in the request's
// address made it so long that CampMinder answered HTTP 500. These tests run the calls that send
// a list of ids against a fake CampMinder that refuses a long address the same way.

// longestAnswered is the longest address the fake answers; a longer one gets HTTP 500.
const longestAnswered = 6500

// listServer is the fake: persons by id, and bunk assignments by plan and bunk, both paged.
type listServer struct {
	*httptest.Server
	asked []url.Values // every request's parameters, refused ones included
	// longest is the longest address asked for.
	longest int
	// refuse makes the fake answer HTTP 500 to the requests it picks.
	refuse func(url.Values) bool
	// nobody makes the fake answer the requests it picks without an error and without a row.
	nobody func(url.Values) bool
	// gone picks the people the fake leaves out, as CampMinder does with one it no longer has.
	gone func(id int) bool
	// ignoreBunks makes the fake return a plan's groups in every bunk, not only the ones asked for.
	ignoreBunks bool
	groups      []map[string]any
}

func newListServer(t *testing.T) *listServer {
	t.Helper()
	s := &listServer{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		s.asked = append(s.asked, q)
		length := len("http://" + r.Host + r.URL.RequestURI())
		s.longest = max(s.longest, length)
		if length > longestAnswered || (s.refuse != nil && s.refuse(q)) {
			http.Error(w, `{"code":500}`, http.StatusInternalServerError)
			return
		}
		var rows []map[string]any
		switch r.URL.Path {
		case "/persons":
			for _, id := range q["id"] {
				n, _ := strconv.Atoi(id)
				if s.gone == nil || !s.gone(n) {
					rows = append(rows, map[string]any{"ID": n})
				}
			}
		case "/bunks/assignments":
			for _, g := range s.groups {
				if slices.Contains(q["bunkplanids"], fmt.Sprint(g["BunkPlanID"])) &&
					(s.ignoreBunks || slices.Contains(q["bunkids"], fmt.Sprint(g["BunkID"]))) {
					rows = append(rows, g)
				}
			}
		default:
			http.NotFound(w, r)
			return
		}
		if s.nobody != nil && s.nobody(q) {
			rows = nil
		}
		page, _ := strconv.Atoi(q.Get("pagenumber"))
		size, _ := strconv.Atoi(q.Get("pagesize"))
		from := min((page-1)*size, len(rows))
		_ = json.NewEncoder(w).Encode(map[string]any{
			"TotalCount": len(rows), "Results": rows[from:min(from+size, len(rows))],
		})
	}))
	t.Cleanup(s.Close)
	return s
}

// checkAddresses fails unless every address was within the client's limit.
func (s *listServer) checkAddresses(t *testing.T) {
	t.Helper()
	if s.longest > maxAddressLength {
		t.Errorf("the longest address has %d characters, want at most %d", s.longest, maxAddressLength)
	}
}

// span is n ids counting up from first.
func span(first, n int) []int {
	ids := make([]int, n)
	for i := range ids {
		ids[i] = first + i
	}
	return ids
}

// numbers reads one numeric field of every row, sorted.
func numbers(rows []map[string]any, field string) []int {
	out := make([]int, 0, len(rows))
	for _, row := range rows {
		n, _ := row[field].(float64)
		out = append(out, int(n))
	}
	slices.Sort(out)
	return out
}

func TestGetPersons_ALongListGoesInSeveralRequests(t *testing.T) {
	t.Parallel()
	srv := newListServer(t)
	want := span(10_000_001, 1200)
	// Newest first, the first hundred named twice, and an id that is none.
	ids := append(slices.Clone(want), want[:100]...)
	ids = append(ids, 0)
	slices.Reverse(ids)

	people, err := newTestAPIClient(srv.Server).GetPersons(context.Background(), ids)
	if err != nil {
		t.Fatalf("GetPersons: %v", err)
	}

	if got := numbers(people, "ID"); !slices.Equal(got, want) {
		t.Errorf("got %d people, want each of the %d once", len(got), len(want))
	}
	srv.checkAddresses(t)
	var sent []string
	for i, q := range srv.asked {
		sent = append(sent, q["id"]...)
		if got := q.Get("pagesize"); got != strconv.Itoa(len(q["id"])) {
			t.Errorf("request %d asks for pages of %s rows and names %d people", i+1, got, len(q["id"]))
		}
	}
	wantSent := make([]string, 0, len(want))
	for _, id := range want {
		wantSent = append(wantSent, strconv.Itoa(id))
	}
	if !slices.Equal(sent, wantSent) {
		t.Errorf("sent %d ids over %d requests, want the %d once each, lowest first",
			len(sent), len(srv.asked), len(want))
	}
}

// A list that fits is one request, and its address is the one sent before long lists were split.
func TestAShortListIsTheSameSingleRequestAsBefore(t *testing.T) {
	t.Parallel()
	srv := newListServer(t)
	srv.groups = []map[string]any{{"BunkPlanID": 8401, "BunkID": 6401}}
	c := newTestAPIClient(srv.Server)

	if _, err := c.GetPersons(context.Background(), []int{5001, 5002, 5003}); err != nil {
		t.Fatalf("GetPersons: %v", err)
	}
	if _, err := c.GetBunkAssignments(context.Background(), []int{8401, 8402}, []int{6401, 6402}, 500); err != nil {
		t.Fatalf("GetBunkAssignments: %v", err)
	}

	want := []string{
		"clientid=test-client&id=5001&id=5002&id=5003&includecamperdetails=true&includecontactdetails=true" +
			"&includefamilypersons=true&includehouseholddetails=true&includerelatives=true&includetags=true" +
			"&pagenumber=1&pagesize=3&seasonid=2026",
		"bunkids=6401&bunkids=6402&bunkplanids=8401&bunkplanids=8402&clientid=test-client" +
			"&pagenumber=1&pagesize=500&seasonid=2026",
		"bunkids=6401&bunkids=6402&bunkplanids=8401&bunkplanids=8402&clientid=test-client" +
			"&pagenumber=2&pagesize=500&seasonid=2026",
	}
	got := make([]string, 0, len(srv.asked))
	for _, q := range srv.asked {
		got = append(got, q.Encode())
	}
	if !slices.Equal(got, want) {
		t.Errorf("requests:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// Each plan and bunk pair is asked for once, whichever of the two lists is the long one, and every
// request's own pages are read to the end.
func TestGetBunkAssignments_ALongListGoesInSeveralRequests(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ plans, bunks int }{
		"many plans": {plans: 600, bunks: 40},
		"many bunks": {plans: 7, bunks: 900},
		"many both":  {plans: 500, bunks: 500},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := newListServer(t)
			plans, bunks := span(1_000_001, tc.plans), span(200_001, tc.bunks)
			// One group per bunk, spread over the plans, so every request has rows of its own.
			want := make([]int, 0, len(bunks))
			for i, bunk := range bunks {
				srv.groups = append(srv.groups, map[string]any{"BunkPlanID": plans[i*7%len(plans)], "BunkID": bunk})
				want = append(want, bunk)
			}

			groups, err := newTestAPIClient(srv.Server).
				GetBunkAssignments(context.Background(), append(plans, plans...), bunks, 5)
			if err != nil {
				t.Fatalf("GetBunkAssignments: %v", err)
			}

			if got := numbers(groups, "BunkID"); !slices.Equal(got, want) {
				t.Errorf("got %d groups, want each of the %d once", len(got), len(want))
			}
			srv.checkAddresses(t)
		})
	}
}

// Requests ask for different plan and bunk pairs, so a group CampMinder sends to two of them is one
// it was not asked for twice. It is still returned once.
func TestGetBunkAssignments_ReturnsAGroupOnceWhenTwoRequestsGetIt(t *testing.T) {
	t.Parallel()
	srv := newListServer(t)
	srv.ignoreBunks = true
	bunks := span(200_001, 900)
	for _, bunk := range bunks {
		srv.groups = append(srv.groups, map[string]any{"BunkPlanID": 8401, "BunkID": bunk})
	}

	groups, err := newTestAPIClient(srv.Server).GetBunkAssignments(context.Background(), []int{8401}, bunks, 500)
	if err != nil {
		t.Fatalf("GetBunkAssignments: %v", err)
	}
	if got := numbers(groups, "BunkID"); !slices.Equal(got, bunks) {
		t.Errorf("got %d groups, want each of the %d once", len(got), len(bunks))
	}
}

// One refused request is the whole call's failure: no rows come back, so none can be stored as if
// they were all.
func TestALongListWithOneRefusedRequestReturnsNothing(t *testing.T) {
	t.Parallel()
	plans, bunks := span(1_000_001, 600), span(200_001, 40)
	calls := map[string]struct {
		last string // the id only the last request names
		call func(*Client) ([]map[string]any, error)
	}{
		"persons": {"10001200", func(c *Client) ([]map[string]any, error) {
			return c.GetPersons(context.Background(), span(10_000_001, 1200))
		}},
		"bunk assignments": {"1000600", func(c *Client) ([]map[string]any, error) {
			return c.GetBunkAssignments(context.Background(), plans, bunks, 500)
		}},
	}
	for name, tc := range calls {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := newListServer(t)
			for _, plan := range plans {
				srv.groups = append(srv.groups, map[string]any{"BunkPlanID": plan, "BunkID": bunks[0]})
			}
			srv.refuse = func(q url.Values) bool {
				return slices.Contains(q["id"], tc.last) || slices.Contains(q["bunkplanids"], tc.last)
			}

			rows, err := tc.call(newTestAPIClient(srv.Server))

			if err == nil || !strings.Contains(err.Error(), "API error 500") {
				t.Errorf("error = %v, want CampMinder's 500", err)
			}
			if len(rows) != 0 {
				t.Errorf("%d rows returned with the error, want none", len(rows))
			}
			if len(srv.asked) < 2 {
				t.Errorf("%d requests sent, want the refused one to follow an answered one", len(srv.asked))
			}
		})
	}
}

// An answer with nobody in it, to a request that names many people, is a request that failed: no
// people come back, so none can be taken for gone. The length counts per request, not per call.
func TestGetPersons_AnAnswerWithNobodyIsAFailure(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		people int
		nobody string // the id whose request brings nobody
	}{
		"the first request of several": {1200, "10000001"},
		"the last request of several":  {1200, "10001200"},
		"the only request":             {FewestPeopleNeverAllGone, "10000001"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := newListServer(t)
			srv.nobody = func(q url.Values) bool { return slices.Contains(q["id"], tc.nobody) }

			people, err := newTestAPIClient(srv.Server).
				GetPersons(context.Background(), span(10_000_001, tc.people))

			if err == nil || !strings.Contains(err.Error(), "answered with nobody") {
				t.Errorf("error = %v, want one that says CampMinder answered with nobody", err)
			}
			if len(people) != 0 {
				t.Errorf("%d people returned with the error, want none", len(people))
			}
		})
	}
}

// CampMinder leaves out a person it no longer has. A few people who are all gone, and a long list of
// which one person is left, are answers.
func TestGetPersons_PeopleCampMinderLeavesOutAreNotAFailure(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ asked, left int }{
		"two people, both gone":            {2, 0},
		"one short of a failure, all gone": {FewestPeopleNeverAllGone - 1, 0},
		"many people, one left":            {300, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := newListServer(t)
			srv.gone = func(id int) bool { return id > 10_000_000+tc.left }

			people, err := newTestAPIClient(srv.Server).
				GetPersons(context.Background(), span(10_000_001, tc.asked))

			if err != nil || len(people) != tc.left {
				t.Errorf("%d people, error %v; want %d and none", len(people), err, tc.left)
			}
		})
	}
}
