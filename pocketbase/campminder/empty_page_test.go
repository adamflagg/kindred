package campminder

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// pagedList is one list this client reads page by page, read to its end the way the sync does.
type pagedList struct {
	path     string
	pageSize int
	read     func(*Client) ([]map[string]any, error)
}

// pagedLists are the lists whose count CampMinder gives is the number of rows in them.
func pagedLists() map[string]pagedList {
	const size = 5
	follow := func(get func(c *Client, page int) ([]map[string]any, bool, error)) func(*Client) ([]map[string]any, error) {
		return func(c *Client) ([]map[string]any, error) {
			var all []map[string]any
			for page := 1; ; page++ {
				rows, hasMore, err := get(c, page)
				if err != nil {
					return nil, err
				}
				all = append(all, rows...)
				if !hasMore || len(rows) == 0 {
					return all, nil
				}
			}
		}
	}
	return map[string]pagedList{
		"bunk assignments": {"/bunks/assignments", size, func(c *Client) ([]map[string]any, error) {
			return c.GetBunkAssignments(context.Background(), []int{8401}, []int{6401}, size)
		}},
		"sessions":       {"/sessions", sessionsPageSize, (*Client).GetSessions},
		"session groups": {"/sessions/groups", sessionsPageSize, (*Client).GetSessionGroups},
		"attendees": {"/sessions/attendees", size, follow(func(c *Client, page int) ([]map[string]any, bool, error) {
			return c.GetAttendeesPage(page, size)
		})},
		"bunk plans": {"/bunks/plans", size, follow(func(c *Client, page int) ([]map[string]any, bool, error) {
			return c.GetBunkPlansPage(page, size)
		})},
		"custom field definitions": {"/persons/custom-fields", size,
			follow(func(c *Client, page int) ([]map[string]any, bool, error) {
				return c.GetCustomFieldDefinitionsPage(page, size)
			})},
		"staff": {"/staff", size, follow(func(c *Client, page int) ([]map[string]any, bool, error) {
			return c.GetStaffPage(1, page, size)
		})},
	}
}

// servePages is a CampMinder whose list has that many rows. Like the real one it gives the list's count
// on every page, also on one past the end, and names a next page after every full page, also after a
// full page that is the last. The page numbered empty comes back without its rows, and with a count of
// zero when noCount is set.
func servePages(t *testing.T, list pagedList, rows, empty int, noCount bool) *Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != list.path {
			http.NotFound(w, r)
			return
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("pagenumber"))
		size, _ := strconv.Atoi(r.URL.Query().Get("pagesize"))
		sent := []map[string]any{}
		for i := (page - 1) * size; i < min(page*size, rows); i++ {
			sent = append(sent, map[string]any{"ID": i + 1, "BunkPlanID": 8401, "BunkID": i + 1})
		}
		count, next := rows, ""
		if len(sent) == size {
			next = "https://campminder.test/next"
		}
		if page == empty {
			sent, next = sent[:0], ""
			if noCount {
				count = 0
			}
		}
		body := map[string]any{"TotalCount": count, "Next": next, "Results": sent}
		if list.path == "/persons/custom-fields" {
			body = map[string]any{"totalCount": count, "next": next, "result": sent}
		}
		_ = json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(srv.Close)
	return newTestAPIClient(srv)
}

// A page without rows that comes before the end of the list is a request that failed: no rows come back,
// so what was on it can't be taken for gone.
func TestAnEmptyPageBeforeTheEndOfAListIsAFailure(t *testing.T) {
	t.Parallel()
	for name, list := range pagedLists() {
		for _, tc := range []struct {
			what    string
			empty   int
			noCount bool
		}{
			{"the first page", 1, false},
			{"the second page", 2, false},
			{"the last page", 3, false},
			{"the second page, without a count", 2, true},
			{"the last page, without a count", 3, true},
		} {
			t.Run(name+", "+tc.what, func(t *testing.T) {
				t.Parallel()
				rows, err := list.read(servePages(t, list, 2*list.pageSize+1, tc.empty, tc.noCount))

				if want := fmt.Sprintf("page %d came back empty", tc.empty); err == nil || !strings.Contains(err.Error(), want) {
					t.Errorf("error = %v, want one that says %q", err, want)
				}
				if len(rows) != 0 {
					t.Errorf("%d rows returned, want none", len(rows))
				}
			})
		}
	}
}

// Every list is read whole whatever its length, also one that ends with a full page: there CampMinder
// names a next page, and that one is really empty.
func TestAListIsReadToItsEnd(t *testing.T) {
	t.Parallel()
	for name, list := range pagedLists() {
		for _, rows := range []int{0, 1, list.pageSize, list.pageSize + 1, 2 * list.pageSize} {
			t.Run(fmt.Sprintf("%s, %d rows", name, rows), func(t *testing.T) {
				t.Parallel()
				got, err := list.read(servePages(t, list, rows, 0, false))
				if err != nil || len(got) != rows {
					t.Errorf("%d rows, error %v; want %d and none", len(got), err, rows)
				}
			})
		}
	}
}
