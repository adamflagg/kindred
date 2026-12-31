package sync

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestCarrySessionNamesPostsTheSeason(t *testing.T) {
	t.Parallel()
	var got string
	status := http.StatusOK
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Method + " " + r.URL.String()
		w.WriteHeader(status)
	}))
	t.Cleanup(srv.Close)

	if err := postCarrySessionNames(context.Background(), srv.URL, 2028); err != nil {
		t.Fatal(err)
	}
	if want := "POST /api/internal/session-names/carry?year=2028"; got != want {
		t.Errorf("called %q, want %q", got, want)
	}
	status = http.StatusInternalServerError
	err := postCarrySessionNames(context.Background(), srv.URL, 2028)
	if err == nil || !strings.Contains(err.Error(), "500") {
		t.Errorf("err = %v, want a 500", err)
	}
}

// Up to 2027 the old rule names a session, so nothing is carried and FastAPI being down must not fail the sync.
func TestASeasonTheRuleNamesAsksFastAPINothing(t *testing.T) {
	t.Parallel()
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(srv.Close)
	if err := postCarrySessionNames(context.Background(), srv.URL, 2027); err != nil || calls != 0 {
		t.Errorf("%d calls and err %v for 2027, want none", calls, err)
	}
	if err := postCarrySessionNames(context.Background(), srv.URL, 2028); err == nil || calls != 1 {
		t.Errorf("%d calls and err %v for 2028, want one that fails", calls, err)
	}
}

// A new session takes last season's names once it is stored, so the call comes after the write, and a dry run makes
// none. A failed call leaves the sessions as synced and shows on the run.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestTheSessionsSyncCarriesNamesAfterItWrote(t *testing.T) {
	session := map[string]any{
		"ID": 2, "Name": "Session 2", "StartDate": "2026-06-14T00:00:00", "EndDate": "2026-07-03T00:00:00",
		"SeasonID": quietTestYear,
	}
	for _, tc := range []struct {
		name          string
		dryRun        bool
		err           error
		calls, errors int
	}{
		{name: "a live run", calls: 1},
		{name: "a dry run", dryRun: true},
		{name: "FastAPI is down", err: errors.New("refused"), calls: 1, errors: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := newQuietLookupsApp(t)
			serveCampMinder(t, fakeCampMinder{"sessions": {session}})
			s := NewSessionsSync(app, newTestCampMinderClient(t, quietTestYear))
			s.SetDryRun(tc.dryRun)
			calls := 0
			s.CarryNames = func(_ context.Context, year int) error {
				calls++
				if _, err := app.FindFirstRecordByFilter("camp_sessions", "cm_id = 2"); err != nil {
					t.Errorf("called before the session was stored: %v", err)
				}
				if year != quietTestYear {
					t.Errorf("year = %d, want %d", year, quietTestYear)
				}
				return tc.err
			}
			if err := s.Sync(context.Background()); err != nil {
				t.Fatalf("Sync: %v", err)
			}
			if calls != tc.calls || s.Stats.Errors != tc.errors {
				t.Errorf("%d calls and %d errors, want %d and %d", calls, s.Stats.Errors, tc.calls, tc.errors)
			}
		})
	}
}

// A sessions job built without the call would leave a new season's names empty and say nothing.
func TestEverySessionsJobCarriesNames(t *testing.T) {
	t.Parallel()
	src, err := os.ReadFile("orchestrator.go")
	if err != nil {
		t.Fatal(err)
	}
	built := strings.Count(string(src), "NewSessionsSync(")
	if wired := strings.Count(string(src), ".CarryNames = CarrySessionNames"); built == 0 || wired != built {
		t.Errorf("%d of %d sessions jobs carry names", wired, built)
	}
}
