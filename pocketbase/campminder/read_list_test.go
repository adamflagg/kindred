package campminder

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// countedLists are all lists whose count CampMinder gives is the number of rows in them.
func countedLists() map[string]pagedList {
	const size = 5
	lists := pagedLists()
	maps.Copy(lists, map[string]pagedList{
		"custom field values of a person": {"/persons/101/custom-fields", size, func(c *Client) ([]map[string]any, error) {
			return c.GetPersonCustomFieldValues(context.Background(), 101, size)
		}},
		"custom field values of a household": {"/persons/households/202/custom-fields", size,
			func(c *Client) ([]map[string]any, error) {
				return c.GetHouseholdCustomFieldValues(context.Background(), 202, size)
			}},
		"divisions":            {"/divisions", 500, (*Client).GetDivisions},
		"staff program areas":  {"/staff/programareas", 500, (*Client).GetStaffProgramAreas},
		"staff org categories": {"/staff/organizationalcategories", 500, (*Client).GetStaffOrgCategories},
		"staff positions":      {"/staff/positions", 500, (*Client).GetStaffPositions},
		"financial categories": {"/financials/financialcategories", 500, func(c *Client) ([]map[string]any, error) {
			return c.GetFinancialCategories(true)
		}},
	})
	return lists
}

// sentPage is one page as CampMinder sends it: that many rows, and the count of the whole list.
type sentPage struct{ rows, count int }

// serveSentPages is a CampMinder that answers list with these pages. A page past them is empty, with the
// last one's count.
func serveSentPages(t *testing.T, list pagedList, pages ...sentPage) *Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != list.path {
			http.NotFound(w, r)
			return
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("pagenumber"))
		sent := sentPage{count: pages[len(pages)-1].count}
		if page <= len(pages) {
			sent = pages[page-1]
		}
		rows := make([]map[string]any, 0, sent.rows)
		for i := range sent.rows {
			rows = append(rows, map[string]any{"ID": page*1000 + i, "BunkPlanID": 8401, "BunkID": page*1000 + i})
		}
		next := ""
		if sent.rows == list.pageSize || page < len(pages) {
			next = "https://campminder.test/next"
		}
		body := map[string]any{"TotalCount": sent.count, "Next": next, "Results": rows}
		if strings.HasSuffix(list.path, "/custom-fields") || strings.HasSuffix(list.path, "/financialcategories") {
			body = map[string]any{"totalCount": sent.count, "next": next, "result": rows}
		}
		_ = json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(srv.Close)
	return newTestAPIClient(srv)
}

// A list that ends before CampMinder's own count is reached is a request that failed: no rows come back,
// so the ones left out can't be taken for gone. The error says how many came and how many there are.
func TestAListThatEndsTooSoonIsAFailure(t *testing.T) {
	t.Parallel()
	for name, list := range countedLists() {
		size := list.pageSize
		for _, tc := range []struct {
			what       string
			pages      []sentPage
			rows, want int
		}{
			{"a short last page", []sentPage{{size, 2 * size}, {size - 1, 2 * size}}, 2*size - 1, 2 * size},
			{"a short middle page",
				[]sentPage{{size, 2*size + 1}, {size - 1, 2*size + 1}, {1, 2*size + 1}}, 2 * size, 2*size + 1},
			{"a short only page", []sentPage{{size - 1, size}}, size - 1, size},
			{"a short last page without a count", []sentPage{{size, size + 2}, {1, 0}}, size + 1, size + 2},
		} {
			t.Run(name+", "+tc.what, func(t *testing.T) {
				t.Parallel()
				rows, err := list.read(serveSentPages(t, list, tc.pages...))

				want := fmt.Sprintf("%d rows read, CampMinder counts %d", tc.rows, tc.want)
				if err == nil || !strings.Contains(err.Error(), want) {
					t.Errorf("error = %v, want one that says %q", err, want)
				} else if first, _, _ := strings.Cut(name, " of a "); !strings.Contains(err.Error(), first) {
					t.Errorf("error = %v, want it to name the list %q", err, first)
				}
				if len(rows) != 0 {
					t.Errorf("%d rows returned, want none", len(rows))
				}
			})
		}
	}
}

// What CampMinder does on an ordinary night is never a failure: a list of any length, and one that
// changes while it is read.
func TestAWholeListIsNeverAFailure(t *testing.T) {
	t.Parallel()
	for name, list := range countedLists() {
		size := list.pageSize
		for _, tc := range []struct {
			what  string
			pages []sentPage
			want  int
		}{
			{"no rows", []sentPage{{0, 0}}, 0},
			{"exactly one full page", []sentPage{{size, size}}, size},
			{"one row more than a page", []sentPage{{size, size + 1}, {1, size + 1}}, size + 1},
			{"a row sent twice", []sentPage{{size, size + 2}, {3, size + 2}}, size + 3},
			{"a row added between two pages", []sentPage{{size, size + 1}, {2, size + 2}}, size + 2},
			{"a row removed between two pages", []sentPage{{size, size + 2}, {1, size + 1}}, size + 1},
			{"pages shorter than asked for", []sentPage{{size - 1, size + 1}, {2, size + 1}}, size + 1},
			{"no count", []sentPage{{size, 0}, {1, 0}}, size + 1},
		} {
			t.Run(name+", "+tc.what, func(t *testing.T) {
				t.Parallel()
				rows, err := list.read(serveSentPages(t, list, tc.pages...))
				if err != nil || len(rows) != tc.want {
					t.Errorf("%d rows, error %v; want %d and none", len(rows), err, tc.want)
				}
			})
		}
	}
}

// CampMinder counts a bunk once for every plan it is in, so the count of the bunks says nothing about how
// many there are: they are read until a page comes that is not full, and never refused.
func TestGetBunks_IsReadToItsEndWhateverTheCount(t *testing.T) {
	t.Parallel()
	list := pagedList{"/bunks", 500, (*Client).GetBunks}
	for name, tc := range map[string]struct {
		pages []sentPage
		want  int
	}{
		"none":                     {[]sentPage{{0, 0}}, 0},
		"fewer than the count":     {[]sentPage{{3, 8}}, 3},
		"exactly one full page":    {[]sentPage{{500, 900}}, 500},
		"one row more than a page": {[]sentPage{{500, 900}, {1, 900}}, 501},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			rows, err := list.read(serveSentPages(t, list, tc.pages...))
			if err != nil || len(rows) != tc.want {
				t.Errorf("%d rows, error %v; want %d and none", len(rows), err, tc.want)
			}
		})
	}
}

// The people asked for by id come on one page. CampMinder's count leaves out who it no longer has, so an
// answer with fewer people than that count is cut short.
func TestGetPersons_FewerPeopleThanCampMinderCountsIsAFailure(t *testing.T) {
	t.Parallel()
	people := func(asked int) pagedList {
		return pagedList{"/persons", asked, func(c *Client) ([]map[string]any, error) {
			return c.GetPersons(context.Background(), span(5001, asked))
		}}
	}
	for name, tc := range map[string]struct {
		asked int
		sent  sentPage
	}{
		"one missing of many":                          {20, sentPage{19, 20}},
		"one missing, another no longer in CampMinder": {20, sentPage{18, 19}},
		"nobody of a few":                              {3, sentPage{0, 3}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			rows, err := people(tc.asked).read(serveSentPages(t, people(tc.asked), tc.sent))

			want := fmt.Sprintf("%d rows read, CampMinder counts %d", tc.sent.rows, tc.sent.count)
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Errorf("error = %v, want one that says %q", err, want)
			}
			if len(rows) != 0 {
				t.Errorf("%d people returned, want none", len(rows))
			}
		})
	}
}
