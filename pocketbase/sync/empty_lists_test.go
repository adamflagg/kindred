package sync

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// sweptList is a table one CampMinder list fills and sweeps, and the job that does it.
type sweptList struct {
	collection string
	path       string // the list's address
	id, name   string // the list's own spelling of the two fields
	others     []string
	service    func(app core.App, t *testing.T) quietSync
}

// answer is the job's CampMinder with rows 1 to n in the list, and one row in each other list the
// job reads.
func (l *sweptList) answer(n int) fakeCampMinder {
	rows := func(n int) []map[string]any {
		out := make([]map[string]any, 0, n)
		for i := 1; i <= n; i++ {
			out = append(out, map[string]any{l.id: i, l.name: fmt.Sprint("Name ", i)})
		}
		return out
	}
	f := fakeCampMinder{l.path: rows(n)}
	for _, other := range l.others {
		f[other] = rows(1)
	}
	return f
}

// smallLists are the lists that are never empty at a working camp once they have rows.
func smallLists() []sweptList {
	const areas, categories, positions = "staff/programareas", "staff/organizationalcategories", "staff/positions"
	const money, methods = "financials/financialcategories", "financials/paymentmethods"
	return []sweptList{
		{"custom_field_defs", "persons/custom-fields", "id", "name", nil, func(app core.App, t *testing.T) quietSync {
			return NewCustomFieldDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"staff_program_areas", areas, "ID", "Name", []string{categories, positions}, newQuietStaffLookups},
		{"staff_org_categories", categories, "ID", "Name", []string{areas, positions}, newQuietStaffLookups},
		{"staff_positions", positions, "ID", "Name", []string{areas, categories}, newQuietStaffLookups},
		{"financial_categories", money, "id", "name", []string{methods}, newQuietFinancialLookups},
		{"payment_methods", methods, "id", "name", []string{money}, newQuietFinancialLookups},
		{"person_tag_defs", "persons/tags", "ID", "Name", nil, func(app core.App, t *testing.T) quietSync {
			return NewPersonTagDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"divisions", "divisions", "ID", "Name", nil, func(app core.App, t *testing.T) quietSync {
			return NewDivisionsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"session_groups", "sessions/groups", "ID", "Name", nil, func(app core.App, t *testing.T) quietSync {
			return NewSessionGroupsSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
		{"bunks", "bunks", "ID", "Name", nil, func(app core.App, t *testing.T) quietSync {
			return NewBunksSync(app, newTestCampMinderClient(t, quietTestYear))
		}},
	}
}

// CampMinder sends a list, then the same list again with fewer rows, or with none and no error.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestAnEmptyListNeverClearsItsTable(t *testing.T) {
	for _, list := range smallLists() {
		for _, tc := range []struct {
			name          string
			first, second int
			left          int
			refused       bool
		}{
			{"empty, three rows stored", 3, 0, 3, true},
			{"empty, forty rows stored", 40, 0, 40, true},
			{"one row of forty", 40, 1, 40, true},
			{"two rows of forty gone", 40, 38, 38, false},
			{"two rows of three gone", 3, 1, 1, false},
			{"nothing gone", 3, 3, 3, false},
			{"empty, nothing stored", 0, 0, 0, false},
		} {
			t.Run(list.collection+", "+tc.name, func(t *testing.T) {
				app := newQuietLookupsApp(t)
				service := list.service(app, t)
				serveCampMinder(t, list.answer(tc.first))
				if status := quietVerdict(service); status.Status != statusSuccess {
					t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
				}
				if n := countRows(t, app, list.collection, "id != ''"); n != tc.first {
					t.Fatalf("the first run stored %d rows, want %d", n, tc.first)
				}

				serveCampMinder(t, list.answer(tc.second))
				status := quietVerdict(service)

				if n := countRows(t, app, list.collection, "id != ''"); n != tc.left {
					t.Errorf("%d rows left of %d, want %d", n, tc.first, tc.left)
				}
				if !tc.refused {
					if status.Status != statusSuccess {
						t.Errorf("status = %q, error = %q; want %q", status.Status, status.Error, statusSuccess)
					}
					return
				}
				if status.Status != statusFailed {
					t.Errorf("status = %q, want %q", status.Status, statusFailed)
				}
				for _, want := range []string{"orphan sweep refused", list.collection, fmt.Sprint(tc.first)} {
					if !strings.Contains(status.Error, want) {
						t.Errorf("error = %q, want it to say %q", status.Error, want)
					}
				}
				if strings.Contains(status.Error, "year 0") {
					t.Errorf("error = %q names a season that does not exist", status.Error)
				}
			})
		}
	}
}

// One job fills several lists. A refused one fails the run, and the others are stored all the same.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestARefusedListLeavesTheJobsOtherListsStored(t *testing.T) {
	for _, list := range smallLists() {
		if list.others == nil {
			continue
		}
		t.Run(list.collection, func(t *testing.T) {
			app := newQuietLookupsApp(t)
			service := list.service(app, t)
			serveCampMinder(t, list.answer(3))
			if err := service.Sync(context.Background()); err != nil {
				t.Fatalf("the first run: %v", err)
			}

			replies := list.answer(0)
			for _, other := range list.others {
				replies[other] = append(slices.Clone(replies[other]), map[string]any{list.id: 2, list.name: "New"})
			}
			serveCampMinder(t, replies)
			status := quietVerdict(service)

			if status.Status != statusFailed || !strings.Contains(status.Error, list.collection) {
				t.Errorf("status = %q, error = %q; want %q, naming %s",
					status.Status, status.Error, statusFailed, list.collection)
			}
			for _, other := range smallLists() {
				if !slices.Contains(list.others, other.path) {
					continue
				}
				if n := countRows(t, app, other.collection, "id != ''"); n != 2 {
					t.Errorf("%s holds %d rows, want the stored one and the new one", other.collection, n)
				}
			}

			// The next good answer is swept as always: the refusal is not remembered.
			serveCampMinder(t, list.answer(2))
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Errorf("the run after it: status = %q, error = %q", status.Status, status.Error)
			}
			if n := countRows(t, app, list.collection, "id != ''"); n != 2 {
				t.Errorf("the run after it left %d rows, want 2", n)
			}
		})
	}
}

// Kindred keeps the definition of a question it no longer collects, whatever CampMinder sends, so
// those definitions say nothing about the rest of the list.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestUncollectedQuestionsDoNotVouchForTheRestOfTheList(t *testing.T) {
	uncollected := slices.Sorted(maps.Keys(uncollectedFieldCMIDs))
	const collected = 40
	answer := func(n int) fakeCampMinder {
		var rows []map[string]any
		for i := 1; i <= n; i++ {
			rows = append(rows, map[string]any{"id": i, "name": fmt.Sprint("Name ", i)})
		}
		for _, id := range uncollected {
			rows = append(rows, map[string]any{"id": id, "name": fmt.Sprint("Old question ", id)})
		}
		return fakeCampMinder{"persons/custom-fields": rows}
	}
	for _, tc := range []struct {
		name          string
		first, second int
		refused       bool
	}{
		{"none of forty others", collected, 0, true},
		{"one of forty others", collected, 1, true},
		{"none of three others", 3, 0, true},
		{"two of forty others gone", collected, collected - 2, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := newQuietLookupsApp(t)
			service := NewCustomFieldDefinitionsSync(app, newTestCampMinderClient(t, quietTestYear))
			serveCampMinder(t, answer(tc.first))
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}

			serveCampMinder(t, answer(tc.second))
			status := quietVerdict(service)

			wantStatus, wantRows := statusSuccess, tc.second+len(uncollected)
			if tc.refused {
				wantStatus, wantRows = statusFailed, tc.first+len(uncollected)
			}
			if status.Status != wantStatus {
				t.Errorf("status = %q, error = %q; want %q", status.Status, status.Error, wantStatus)
			}
			if n := countRows(t, app, "custom_field_defs", "id != ''"); n != wantRows {
				t.Errorf("%d rows left, want %d", n, wantRows)
			}
		})
	}
}

// Rows the job turned down in one list don't explain why a later list came back empty.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestRejectedRowsOfOneListDoNotExcuseAnotherEmptyOne(t *testing.T) {
	for _, list := range smallLists() {
		// The last list of each job that fills several.
		if list.collection != "staff_positions" && list.collection != "payment_methods" {
			continue
		}
		t.Run(list.collection, func(t *testing.T) {
			app := newQuietLookupsApp(t)
			service := list.service(app, t)
			serveCampMinder(t, list.answer(3))
			if status := quietVerdict(service); status.Status != statusSuccess {
				t.Fatalf("the first run: status = %q, error = %q", status.Status, status.Error)
			}

			replies := list.answer(0)
			noID := []map[string]any{{list.name: "One"}, {list.name: "Two"}, {list.name: "Three"}}
			replies[list.others[0]] = append(slices.Clone(replies[list.others[0]]), noID...)
			serveCampMinder(t, replies)
			status := quietVerdict(service)

			if rejected := service.GetStats().Rejected; rejected != len(noID) {
				t.Fatalf("%d rows rejected, want %d", rejected, len(noID))
			}
			if status.Status != statusFailed || !strings.Contains(status.Error, list.collection) {
				t.Errorf("status = %q, error = %q; want %q, naming %s",
					status.Status, status.Error, statusFailed, list.collection)
			}
			if n := countRows(t, app, list.collection, "id != ''"); n != 3 {
				t.Errorf("%d rows left, want 3", n)
			}
		})
	}
}
