package lineage

import (
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

func fileOf(rows ...Row) *File { return &File{FormatVersion: FormatVersion, Rows: rows} }

func TestReconcileCreatesUpdatesDeletes(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100002, LineageKey: "SESSIONB:two", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100003, LineageKey: "SESSIONC:three", Role: RoleMember})

	got, err := Reconcile(app, fileOf(
		// unchanged
		Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember},
		// updated
		Row{Year: 2027, SessionCMID: 9100002, LineageKey: "SESSIONB:two", Role: RolePart, Note: "now a part"},
		// created
		Row{
			Year: 2027, SessionCMID: 9100004, LineageKey: "WINTER:retreat", Role: RoleMember,
			LineageSeason: intPtr(2026),
		},
	))
	if err != nil {
		t.Fatalf("Reconcile: %v", err)
	}
	if want := (Counts{Created: 1, Updated: 1, Deleted: 1, Unchanged: 1}); got != want {
		t.Fatalf("counts = %+v, want %+v", got, want)
	}
	rows := tableRows(t, app)
	if len(rows) != 3 {
		t.Fatalf("table has %d rows, want 3", len(rows))
	}
	if r := rows[[2]int{2027, 9100002}]; r.Role != RolePart || r.Note != "now a part" {
		t.Errorf("row 2 not updated: %+v", r)
	}
	if r := rows[[2]int{2027, 9100004}]; r.LineageSeason == nil || *r.LineageSeason != 2026 {
		t.Errorf("created row lost lineage_season: %+v", r)
	}
	if _, ok := rows[[2]int{2027, 9100003}]; ok {
		t.Error("row absent from the file was not deleted")
	}
}

func TestReconcileIsIdempotent(t *testing.T) {
	app := newLineageApp(t)
	f := fileOf(
		Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember, ReviewedName: "Session A"},
		Row{Year: 2027, SessionCMID: 9100004, LineageKey: "WINTER:retreat", Role: RoleMember, LineageSeason: intPtr(2026)},
	)
	if _, err := Reconcile(app, f); err != nil {
		t.Fatal(err)
	}
	got, err := Reconcile(app, f)
	if err != nil {
		t.Fatal(err)
	}
	if want := (Counts{Unchanged: 2}); got != want {
		t.Fatalf("second run counts = %+v, want %+v", got, want)
	}
}

func TestReconcileRollsBackOnError(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100002, LineageKey: "SESSIONB:two", Role: RoleMember})

	// The second file row is one the collection refuses (a key breaking the pattern),
	// reached after the first row was already updated and before the delete pass.
	_, err := Reconcile(app, fileOf(
		Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RolePart},
		Row{Year: 2027, SessionCMID: 9100009, LineageKey: "not a key", Role: RoleMember},
	))
	if err == nil {
		t.Fatal("expected an error")
	}
	rows := tableRows(t, app)
	if len(rows) != 2 {
		t.Fatalf("table has %d rows after a failed reconcile, want the original 2", len(rows))
	}
	if r := rows[[2]int{2027, 9100001}]; r.Role != RoleMember {
		t.Errorf("the first row's update survived the rollback: %+v", r)
	}
	if _, ok := rows[[2]int{2027, 9100002}]; !ok {
		t.Error("a row was deleted despite the rollback")
	}
}

func writeFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "session_lineages.json")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

const validFileJSON = `{"format_version":1,"rows":[
 {"year":2027,"session_cm_id":9100001,"lineage_key":"SESSIONA:one","role":"member","color":"x"}]}`

func TestSeedIfEmptyWithNoFile(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	logs := captureLogs(t)

	if seedIfEmpty(app, "", false) {
		t.Fatal("seeded with no file")
	}
	if len(tableRows(t, app)) != 1 {
		t.Error("the table changed with no file")
	}
	// Word for word: the release steps look for this line.
	out := logs.String()
	if !strings.Contains(out, `level=INFO msg="session lineage file not found; table left as is" rows=1`) {
		t.Errorf("missing INFO with row count:\n%s", out)
	}
}

// A table that cannot be read (a binary booted against an older migration set, as the
// consolidation guard's drift self-test does) is logged and must not fail the boot.
func TestSeedIfEmptyWithNoFileAndNoTable(t *testing.T) {
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("new test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	logs := captureLogs(t)

	if seedIfEmpty(app, "", false) {
		t.Fatal("seeded with no file")
	}
	if out := logs.String(); !strings.Contains(out, "session lineage file not found") {
		t.Errorf("missing log line:\n%s", out)
	}
	logs.Reset()
	if seedIfEmpty(app, writeFile(t, validFileJSON), true) {
		t.Fatal("seeded a table that is not there")
	}
	if out := logs.String(); !strings.Contains(out, "level=ERROR") {
		t.Errorf("a file that could not be loaded was not reported:\n%s", out)
	}
}

// The file omits one stored row and changes the other: a loader that reconciled would delete
// the first and overwrite the second, and those rows may be staff's own edits.
func TestSeedIfEmptyNeverTouchesATableWithRows(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:edited", Role: RolePart})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100002, LineageKey: "SESSIONB:two", Role: RoleMember})
	before := snapshot(t, app)
	logs := captureLogs(t)

	if seedIfEmpty(app, writeFile(t, validFileJSON), true) {
		t.Error("seeded a table that has rows")
	}
	if after := snapshot(t, app); !maps.Equal(before, after) {
		t.Errorf("the table changed:\nbefore %v\nafter  %v", before, after)
	}
	out := logs.String()
	if !strings.Contains(out, "level=INFO") || !strings.Contains(out, "the database is the master copy") ||
		!strings.Contains(out, "rows=2") {
		t.Errorf("missing INFO with the row count:\n%s", out)
	}
}

func TestSeedIfEmptySeedsAnEmptyTable(t *testing.T) {
	app := newLineageApp(t)
	logs := captureLogs(t)
	path := writeFile(t, `{"format_version":1,"rows":[
 {"year":2027,"session_cm_id":9100001,"lineage_key":"SESSIONA:one","role":"part","color":"x"},
 {"year":2027,"session_cm_id":9100002,"lineage_key":"WINTER:two","lineage_season":2026,"note":"secretword"}]}`)

	if !seedIfEmpty(app, path, true) {
		t.Fatalf("not seeded:\n%s", logs)
	}
	rows := tableRows(t, app)
	a, b := rows[[2]int{2027, 9100001}], rows[[2]int{2027, 9100002}]
	if len(rows) != 2 || a.LineageKey != "SESSIONA:one" || a.Role != RolePart ||
		b.LineageKey != "WINTER:two" || b.Role != RoleMember || b.Note != "secretword" ||
		b.LineageSeason == nil || *b.LineageSeason != 2026 {
		t.Errorf("table = %+v", rows)
	}
	out := logs.String()
	for _, want := range []string{"session lineages seeded", "rows=2", "hash=", "level=WARN", "color"} {
		if !strings.Contains(out, want) {
			t.Errorf("log missing %q:\n%s", want, out)
		}
	}
	for _, leak := range []string{"SESSIONA", "9100001", "secretword"} {
		if strings.Contains(out, leak) {
			t.Errorf("log quotes a file value %q:\n%s", leak, out)
		}
	}
}

// badFiles are files the loader cannot use; none may reach the log.
var badFiles = map[string]string{
	"a broken rule": `{"format_version":1,"rows":[
 {"year":2027,"session_cm_id":9100001,"lineage_key":"lower secretword","role":"member"}]}`,
	"not JSON": `{"secretword": [`,
	"no rows":  `{"format_version":1,"_notes":"secretword","rows":[]}`,
	"a newer format": `{"format_version":2,"rows":[
 {"year":2027,"session_cm_id":9100001,"lineage_key":"SESSIONA:secretword"}]}`,
}

func TestSeedIfEmptyIgnoresABadFileWhenThereAreRows(t *testing.T) {
	for name, content := range badFiles {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
			before := snapshot(t, app)
			logs := captureLogs(t)
			if seedIfEmpty(app, writeFile(t, content), true) {
				t.Error("seeded from a bad file")
			}
			if after := snapshot(t, app); !maps.Equal(before, after) {
				t.Errorf("the table changed: %v", after)
			}
			if out := logs.String(); strings.Contains(out, "level=ERROR") {
				t.Errorf("a file nobody reads any more was reported as an error:\n%s", out)
			}
		})
	}
}

func TestSeedIfEmptyWithABadFileAndNoRowsLogsAndBoots(t *testing.T) {
	files := map[string]string{"unreadable": t.TempDir()}
	for name, content := range badFiles {
		files[name] = writeFile(t, content)
	}
	for name, path := range files {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			logs := captureLogs(t)
			if seedIfEmpty(app, path, true) {
				t.Error("seeded from a bad file")
			}
			if n := len(tableRows(t, app)); n != 0 {
				t.Errorf("table has %d rows, want none", n)
			}
			out := logs.String()
			if n := strings.Count(out, "level=ERROR"); n != 1 {
				t.Errorf("%d errors, want 1:\n%s", n, out)
			}
			if strings.Contains(out, "secretword") {
				t.Errorf("the log quotes a file value:\n%s", out)
			}
		})
	}
}
