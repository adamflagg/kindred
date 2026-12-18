package lineage

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	pbsync "github.com/camp/kindred/pocketbase/sync"
	"github.com/pocketbase/pocketbase/core"
)

// sess is a fictional camp_sessions row; nights is the end-start difference.
type sess struct {
	year, cmID int
	name, typ  string
	nights     int
	retired    bool
}

func addCampSessions(t testing.TB, app core.App, sessions ...sess) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		col = core.NewBaseCollection("camp_sessions")
		col.Fields.Add(
			&core.NumberField{Name: "cm_id", OnlyInt: true},
			&core.TextField{Name: "name"},
			&core.NumberField{Name: "year", OnlyInt: true},
			&core.DateField{Name: "start_date"},
			&core.DateField{Name: "end_date"},
			&core.TextField{Name: "session_type"},
			&core.DateField{Name: "retired_at"},
		)
		if err := app.Save(col); err != nil {
			t.Fatal(err)
		}
	}
	for _, s := range sessions {
		start := time.Date(s.year, 6, 1, 0, 0, 0, 0, time.UTC)
		rec := core.NewRecord(col)
		rec.Set("cm_id", s.cmID)
		rec.Set("name", s.name)
		rec.Set("year", s.year)
		rec.Set("start_date", start.Format("2006-01-02 15:04:05.000Z"))
		rec.Set("end_date", start.AddDate(0, 0, s.nights).Format("2006-01-02 15:04:05.000Z"))
		rec.Set("session_type", s.typ)
		if s.retired {
			rec.Set("retired_at", start.Format("2006-01-02 15:04:05.000Z"))
		}
		if err := app.Save(rec); err != nil {
			t.Fatal(err)
		}
	}
}

// anyRow keeps the table non-empty (in a season the audit skips) so the audit does not short-circuit to not_loaded.
func anyRow(t testing.TB, app core.App) {
	t.Helper()
	seedRow(t, app, &Row{Year: 2020, SessionCMID: 9100099, LineageKey: "SPARE:one", Role: RoleMember})
}

// kinds returns "kind:cmid" for every finding, in order.
func kinds(fs []Finding) []string {
	out := make([]string, 0, len(fs))
	for _, f := range fs {
		out = append(out, f.Kind+":"+strconv.Itoa(f.SessionCMID))
	}
	return out
}

func primarySeasonNow() (int, error) {
	season, err := pbsync.PrimarySeason(time.Now())
	if err != nil {
		return 0, fmt.Errorf("primary season: %w", err)
	}
	return season, nil
}

func wantFindings(t *testing.T, got []Finding, want ...string) {
	t.Helper()
	g := kinds(got)
	if strings.Join(g, ",") != strings.Join(want, ",") {
		t.Fatalf("findings = %v, want %v", g, want)
	}
}

func TestAuditNewIDWithoutRow(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	addCampSessions(t, app,
		sess{year: 2026, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Session A", typ: "main", nights: 12}, // new id, no row
		sess{year: 2027, cmID: 9100003, name: "Session B", typ: "main", nights: 12}, // new id, row
	)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100003, LineageKey: "ID:9100003", Role: RoleMember})
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "unreviewed_new_id:9100002")
}

func TestAuditRenamedAndTypeChanged(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	addCampSessions(t, app,
		sess{year: 2026, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2026, cmID: 9100002, name: "Session B", typ: "main", nights: 12},
		sess{year: 2026, cmID: 9100003, name: "Session C", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100001, name: "Session A", typ: "main", nights: 12},     // same: nothing
		sess{year: 2027, cmID: 9100002, name: "Session Bee", typ: "main", nights: 12},   // renamed, no row
		sess{year: 2027, cmID: 9100003, name: "Session C", typ: "embedded", nights: 12}, // type changed, no row
	)
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "unreviewed_renamed:9100002", "unreviewed_type_changed:9100003")
}

func TestAuditLengthTolerance(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	pairs := []struct {
		id, prev, now int
	}{
		{9100001, 12, 16},   // changed
		{9100002, 271, 273}, // both > 100: within tolerance
		{9100003, 100, 102}, // not both > 100: exact, changed
		{9100004, 12, 12},   // same
		{9100005, 271, 274}, // beyond tolerance
	}
	for _, p := range pairs {
		addCampSessions(t, app,
			sess{year: 2026, cmID: p.id, name: "Session A", typ: "main", nights: p.prev},
			sess{year: 2027, cmID: p.id, name: "Session A", typ: "main", nights: p.now})
	}
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "length_changed:9100001", "length_changed:9100003", "length_changed:9100005")
	if got[0].PrevNights != 12 || got[0].Nights != 16 {
		t.Errorf("nights = %d -> %d, want 12 -> 16", got[0].PrevNights, got[0].Nights)
	}
}

func TestAuditScopeAndRetired(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	addCampSessions(t, app,
		sess{year: 2027, cmID: 9100001, name: "Fold", typ: "ag", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Out", typ: "hebrew", nights: 12},
		sess{year: 2027, cmID: 9100003, name: "Gone", typ: "main", nights: 12, retired: true},
		sess{year: 2025, cmID: 9100004, name: "Old", typ: "main", nights: 12}, // before fromSeason
	)
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got)
}

func TestAuditReviewedNameDrift(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	addCampSessions(t, app,
		sess{year: 2027, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Session B", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100003, name: "Session C", typ: "main", nights: 12})
	seedRow(t, app, &Row{
		Year: 2027, SessionCMID: 9100001, LineageKey: "ID:9100001", Role: RoleMember, ReviewedName: "Session A",
	})
	seedRow(t, app, &Row{
		Year: 2027, SessionCMID: 9100002, LineageKey: "ID:9100002", Role: RoleMember, ReviewedName: "Old Name",
	})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100003, LineageKey: "ID:9100003", Role: RoleMember})
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "unreviewed_renamed:9100002")
}

func TestAuditRowWithoutSession(t *testing.T) {
	app := newLineageApp(t)
	addCampSessions(t, app, sess{year: 2027, cmID: 9100001, name: "Session A", typ: "main", nights: 12})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "ID:9100001", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100050, LineageKey: "ID:9100050", Role: RoleMember}) // no session
	seedRow(t, app, &Row{Year: 2020, SessionCMID: 9100051, LineageKey: "ID:9100051", Role: RoleMember}) // old season
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "row_without_session:9100050")
}

func TestAuditMarkerRowOnAnOutOfScopeSessionIsNotAFinding(t *testing.T) {
	app := newLineageApp(t)
	addCampSessions(t, app,
		sess{year: 2027, cmID: 9100001, name: "Holder A", typ: "other", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Holder B", typ: "other", nights: 12},
		sess{year: 2027, cmID: 9100003, name: "Holder C", typ: "other", nights: 12},
		sess{year: 2027, cmID: 9100004, name: "Holder D", typ: "other", nights: 12})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "ID:9100001", Role: RolePlaceholder})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100002, LineageKey: "ID:9100002", Role: RoleDuplicate})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100003, LineageKey: "ID:9100003", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100004, LineageKey: "ID:9100004", Role: RolePart})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100050, LineageKey: "ID:9100050", Role: RolePlaceholder}) // no session
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "row_without_session:9100003", "row_without_session:9100004", "row_without_session:9100050")
}

func TestAuditEmptyTableIsOneNotLoaded(t *testing.T) {
	app := newLineageApp(t)
	addCampSessions(t, app,
		sess{year: 2027, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Session B", typ: "main", nights: 12})
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "not_loaded:0")
}

func TestLogAuditLevelsAndNoPerSessionInfo(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	season, err := primarySeasonNow()
	if err != nil {
		t.Fatal(err)
	}
	addCampSessions(t, app,
		sess{year: season, cmID: 9100002, name: "Session A", typ: "main", nights: 12}, // new id: WARN
		sess{year: season, cmID: 9100060, name: "Session Z", typ: "ag", nights: 12})   // fold: nothing
	seedRow(t, app, &Row{Year: season, SessionCMID: 9100070, LineageKey: "ID:9100070", Role: RoleMember})
	logs := captureLogs(t)
	LogAudit(app)
	out := logs.String()
	if strings.Count(out, "level=WARN") != 1 || !strings.Contains(out, "kind=unreviewed_new_id") ||
		!strings.Contains(out, "cm_id=9100002") {
		t.Errorf("want exactly one WARN for the new id:\n%s", out)
	}
	if strings.Count(out, "level=INFO") != 1 ||
		!strings.Contains(out, "length_changed=0 rows_without_session=1 unreviewed=1") {
		t.Errorf("want one INFO summary with counts:\n%s", out)
	}
	if strings.Contains(out, "9100070") {
		t.Errorf("the id of a row without a session was logged:\n%s", out)
	}
}

func TestLogAuditEmptyTableOneWarn(t *testing.T) {
	app := newLineageApp(t)
	season, _ := primarySeasonNow()
	addCampSessions(t, app,
		sess{year: season, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: season, cmID: 9100002, name: "Session B", typ: "main", nights: 12})
	logs := captureLogs(t)
	LogAudit(app)
	if n := strings.Count(logs.String(), "level=WARN"); n != 1 || !strings.Contains(logs.String(), "kind=not_loaded") {
		t.Errorf("want exactly one not_loaded WARN, got %d:\n%s", n, logs.String())
	}
	if !strings.Contains(logs.String(), "session lineages not loaded; renamed sessions read as new") {
		t.Errorf("the not_loaded WARN must say what it costs:\n%s", logs.String())
	}
}

func TestAuditInheritedOffset(t *testing.T) {
	app := newLineageApp(t)
	anyRow(t, app)
	shifted := 2027
	addCampSessions(t, app,
		sess{year: 2026, cmID: 9100001, name: "Retreat A", typ: "teen", nights: 3}, // row with an offset
		sess{year: 2026, cmID: 9100002, name: "Retreat B", typ: "teen", nights: 3}, // row without an offset
		sess{year: 2026, cmID: 9100003, name: "Retreat C", typ: "teen", nights: 3}, // no row at all
		sess{year: 2026, cmID: 9100004, name: "Retreat D", typ: "teen", nights: 3}, // offset, but type changes
		sess{year: 2027, cmID: 9100001, name: "Retreat A", typ: "teen", nights: 3}, // inherits an offset: finding
		sess{year: 2027, cmID: 9100002, name: "Retreat B", typ: "teen", nights: 3},
		sess{year: 2027, cmID: 9100003, name: "Retreat C", typ: "teen", nights: 3},
		sess{year: 2027, cmID: 9100004, name: "Retreat D", typ: "main", nights: 3},
	)
	seedRow(t, app, &Row{
		Year: 2026, SessionCMID: 9100001, LineageKey: "TEEN:retreat", Role: RoleMember, LineageSeason: &shifted,
	})
	seedRow(t, app, &Row{Year: 2026, SessionCMID: 9100002, LineageKey: "TEEN:other", Role: RoleMember})
	seedRow(t, app, &Row{
		Year: 2026, SessionCMID: 9100004, LineageKey: "TEEN:fourth", Role: RoleMember, LineageSeason: &shifted,
	})
	got, err := Audit(app, 2027)
	if err != nil {
		t.Fatal(err)
	}
	wantFindings(t, got, "unreviewed_inherited_offset:9100001", "unreviewed_type_changed:9100004")
}
