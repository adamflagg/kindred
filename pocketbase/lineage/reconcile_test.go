package lineage

import (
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

func TestLoadAtBootAbsentFileLeavesTable(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	logs := captureLogs(t)

	loaded, err := loadAtBoot(app, "", false)
	if err != nil || loaded {
		t.Fatalf("loaded=%v err=%v, want false/nil", loaded, err)
	}
	if len(tableRows(t, app)) != 1 {
		t.Error("the table changed with no file")
	}
	out := logs.String()
	if !strings.Contains(out, "session lineage file not found; table left as is") || !strings.Contains(out, "rows=1") {
		t.Errorf("missing INFO with row count:\n%s", out)
	}
}

// With no file there is nothing to load, so a table that cannot be read (a binary booted
// against an older migration set, as the consolidation guard's drift self-test does) is
// logged and must not fail the boot.
func TestLoadAtBootAbsentFileAndAbsentTableIsNotAnError(t *testing.T) {
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("new test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	logs := captureLogs(t)

	loaded, err := loadAtBoot(app, "", false)
	if err != nil || loaded {
		t.Fatalf("loaded=%v err=%v, want false/nil", loaded, err)
	}
	if out := logs.String(); !strings.Contains(out, "session lineage file not found") {
		t.Errorf("missing log line:\n%s", out)
	}
}

func TestLoadAtBootInvalidFileFailsAndLeavesTable(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100002, LineageKey: "SESSIONB:two", Role: RoleMember})
	// Parses, fails Validate (a bad key); a secret-looking value must not be echoed.
	path := writeFile(t, `{"format_version":1,"rows":[
 {"year":2027,"session_cm_id":9100001,"lineage_key":"lower secretword","role":"member"}]}`)

	loaded, err := loadAtBoot(app, path, true)
	if err == nil || loaded {
		t.Fatalf("loaded=%v err=%v, want an error", loaded, err)
	}
	if strings.Contains(err.Error(), "secretword") {
		t.Errorf("error quotes a file value: %v", err)
	}
	if len(tableRows(t, app)) != 2 {
		t.Error("the table was touched by an invalid file")
	}
}

func TestLoadAtBootMalformedFileFails(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	if _, err := loadAtBoot(app, writeFile(t, `{"rows": [`), true); err == nil {
		t.Fatal("expected an error")
	}
	if len(tableRows(t, app)) != 1 {
		t.Error("the table was touched")
	}
}

func TestLoadAtBootEmptyRowsFails(t *testing.T) {
	app := newLineageApp(t)
	seedRow(t, app, &Row{Year: 2027, SessionCMID: 9100001, LineageKey: "SESSIONA:one", Role: RoleMember})
	loaded, err := loadAtBoot(app, writeFile(t, `{"format_version":1,"rows":[]}`), true)
	if err == nil || loaded {
		t.Fatalf("loaded=%v err=%v, want an error", loaded, err)
	}
	if len(tableRows(t, app)) != 1 {
		t.Error("an empty file reconciled the table to zero")
	}
}

func TestLoadAtBootValidFileReconcilesAndLogsWithoutValues(t *testing.T) {
	app := newLineageApp(t)
	logs := captureLogs(t)
	loaded, err := loadAtBoot(app, writeFile(t, validFileJSON), true)
	if err != nil || !loaded {
		t.Fatalf("loaded=%v err=%v", loaded, err)
	}
	if len(tableRows(t, app)) != 1 {
		t.Error("row not created")
	}
	out := logs.String()
	for _, want := range []string{"created=1", "hash=", "WARN", "color"} {
		if !strings.Contains(out, want) {
			t.Errorf("log missing %q:\n%s", want, out)
		}
	}
	for _, leak := range []string{"SESSIONA", "9100001"} {
		if strings.Contains(out, leak) {
			t.Errorf("log quotes a file value %q:\n%s", leak, out)
		}
	}
}
