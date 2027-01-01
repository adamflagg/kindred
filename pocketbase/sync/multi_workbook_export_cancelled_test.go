package sync

import (
	"context"
	"maps"
	"testing"
)

// A cancelled session is on no tab of the season's workbook, nor are its sign-ups and cabin assignments. Taking the
// mark off brings every row back.
func TestTheExportLeavesACancelledSessionOut(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "2025")
	app, writer := newExportSchemaApp(t), NewMockSheetsWriter()
	cancelled := ""
	for _, name := range []string{"Session 2", "Session 3"} {
		cancelled = saveRecord(t, app, "camp_sessions", map[string]any{"year": 2025, "name": name})
		saveRecord(t, app, "attendees", map[string]any{"year": 2025, "session": cancelled})
		saveRecord(t, app, "bunk_assignments", map[string]any{"year": 2025, "session": cancelled})
	}
	saveRecord(t, app, "attendees", map[string]any{"year": 2025})
	export, err := NewMultiWorkbookExport(app, writer, NewMockWorkbookManager(), 2025)
	if err != nil {
		t.Fatal(err)
	}

	rows := func() map[string]int {
		t.Helper()
		if err := export.SyncYearData(context.Background(), 2025); err != nil {
			t.Fatal(err)
		}
		found := map[string]int{}
		for _, tab := range []string{"Sessions", "Attendees", "Bunk Assignments"} {
			found[tab] = len(writer.WrittenData[tab]) - 1 // the header
		}
		return found
	}
	mark := func(at string) {
		t.Helper()
		session, err := app.FindRecordById("camp_sessions", cancelled)
		if err != nil {
			t.Fatal(err)
		}
		session.Set(CancelledAtField, at)
		if err := app.Save(session); err != nil {
			t.Fatal(err)
		}
	}

	all := map[string]int{"Sessions": 2, "Attendees": 3, "Bunk Assignments": 2}
	if got := rows(); !maps.Equal(got, all) {
		t.Fatalf("before the mark: %v rows, want %v", got, all)
	}
	mark(markedAt)
	// The sign-up with no session stays: nobody cancelled it.
	if got, want := rows(), map[string]int{"Sessions": 1, "Attendees": 2, "Bunk Assignments": 1}; !maps.Equal(got, want) {
		t.Errorf("with the mark: %v rows, want %v", got, want)
	}
	mark("")
	if got := rows(); !maps.Equal(got, all) {
		t.Errorf("the mark taken off: %v rows, want %v", got, all)
	}
}
