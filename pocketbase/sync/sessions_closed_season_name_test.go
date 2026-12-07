package sync

import (
	"testing"
	"time"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/pocketbase/pocketbase/core"
)

// A closed season keeps the camp_sessions.name it stored (owner ruling D10c, 2026-12-07).
// CampMinder answers an old season with the session's CURRENT name: Family Camp weekends get a
// new subtitle every year and reuse their CampMinder id across years, so the weekly all-seasons
// re-sync was writing this year's title onto 2017-2019 rows. The closed-season freeze (#3289)
// already keeps a closed season's family structure; this extends it to the session name.

// sessionNameRun runs ProcessSimpleRecord over incoming the way SessionsSync.Sync does, with the
// name rule applied for a closed or open season, and returns each cm_id's stored name.
func sessionNameRun(t *testing.T, app core.App, year int, closed bool, incoming map[int]string) map[int]string {
	t.Helper()
	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	existing, err := s.PreloadRecords("camp_sessions", "year = 2019", func(r *core.Record) (any, bool) {
		return r.GetInt("cm_id"), true
	})
	if err != nil {
		t.Fatalf("preload: %v", err)
	}
	for cmID, name := range incoming {
		pbData := map[string]any{"cm_id": cmID, "name": name, "year": year}
		keepClosedSeasonSessionName(closed, existing[CompositeKey(cmID, year)], pbData)
		if perr := s.ProcessSimpleRecord("camp_sessions", cmID, pbData, existing, []string{"cm_id", "name"}); perr != nil {
			t.Fatalf("ProcessSimpleRecord %d: %v", cmID, perr)
		}
	}
	rows, err := app.FindRecordsByFilter("camp_sessions", "year = 2019", "", 0, 0)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	names := map[int]string{}
	for _, r := range rows {
		names[r.GetInt("cm_id")] = r.GetString("name")
	}
	return names
}

func TestClosedSeasonSessionKeepsItsStoredName(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addSession(t, app, 1001, "Family Camp 2 - Spring Weekend", "family", "", "", 2019)
	addSession(t, app, 1002, "", "family", "", "", 2019)

	got := sessionNameRun(t, app, 2019, true, map[int]string{
		1001: "Family Camp 2 - This Year's Theme", // CampMinder's current title for a reused id
		1002: "Family Camp 3",                     // a blank stored name is filled
		1003: "Family Camp 4",                     // a session new to the season takes CampMinder's name
	})
	want := map[int]string{
		1001: "Family Camp 2 - Spring Weekend",
		1002: "Family Camp 3",
		1003: "Family Camp 4",
	}
	for cmID, w := range want {
		if got[cmID] != w {
			t.Errorf("closed season, session %d: name = %q, want %q", cmID, got[cmID], w)
		}
	}
}

func TestOpenSeasonSessionTakesCampMindersName(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addSession(t, app, 1001, "Family Camp 2 - Spring Weekend", "family", "", "", 2019)

	got := sessionNameRun(t, app, 2019, false, map[int]string{1001: "Family Camp 2 - Renamed"})
	if got[1001] != "Family Camp 2 - Renamed" {
		t.Errorf("open season: name = %q, want CampMinder's", got[1001])
	}
}

// Every path that re-reads a closed season's sessions -- the weekly all-seasons pass and a replay
// or named single job for an old year -- builds a sessions instance that treats the season as
// closed; the open seasons N and N-1 do not.
func TestClosedSeasonSessionNameFreezeReachesEveryPath(t *testing.T) {
	t.Setenv("CAMPMINDER_PRIMARY_KEY", "test-key")
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, pacific(t, 2026, time.October, 17, 9, 0)) // primary 2027; closed is 2025 and older
	o := newTestOrchestrator(t)
	boot, err := campminder.NewClient(&campminder.Config{APIKey: "k", ClientID: "c", SeasonID: 2027})
	if err != nil {
		t.Fatalf("campminder.NewClient: %v", err)
	}
	o.baseClient = boot

	closed := func(t *testing.T, svcs map[string]Service) bool {
		t.Helper()
		s, ok := svcs["sessions"].(*SessionsSync)
		if !ok || s.Client == nil {
			t.Fatalf("sessions instance = %T", svcs["sessions"])
		}
		return s.seasonClosed(s.Client.GetSeasonID())
	}

	seasons, err := HistoricalSeasons(nowFn())
	if err != nil || len(seasons) == 0 {
		t.Fatalf("HistoricalSeasons = %v, %v", seasons, err)
	}
	for _, year := range seasons {
		if !closed(t, o.yearServices(year, false)) {
			t.Errorf("weekly pass, %d: sessions would take CampMinder's current names", year)
		}
	}
	if !closed(t, o.replayOverrides(2019, false)) {
		t.Error("2019 replay: sessions would take CampMinder's current names")
	}
	for _, year := range []int{2027, 2026} {
		if closed(t, o.yearServices(year, false)) {
			t.Errorf("open season %d: sessions treats it as closed", year)
		}
	}
}
