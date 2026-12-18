package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// TestAPricedSessionIsReferenced: a session CampMinder no longer returns but that carries a price
// is retired, never deleted, and keeps the price. A session price, or either Family Camp rate,
// counts; with no price it is a draft and is deleted as before.
func TestAPricedSessionIsReferenced(t *testing.T) {
	t.Parallel()
	const year = 2027
	for _, tc := range []struct {
		name       string
		prices     map[string]any
		wantRetire bool
	}{
		{"a session price", map[string]any{"price": 1200.5}, true},
		{"both family rates", map[string]any{"family_rate_standard": 300, "family_rate_infant": 50}, true},
		{"a lone family rate", map[string]any{"family_rate_standard": 300}, true},
		{"no price", map[string]any{}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newRetireTestApp(t)
			saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1001, "year": year})
			values := map[string]any{"cm_id": 1002, "year": year}
			for k, v := range tc.prices {
				values[k] = v
			}
			orphan := saveRecord(t, app, "camp_sessions", values)

			s := sweepSessions(t, app, year, 1001)
			if !tc.wantRetire {
				if s.Stats.Deleted != 1 || existsByCMID(t, app, "camp_sessions", 1002, year) {
					t.Error("an unpriced, unreferenced session is a draft and must be deleted")
				}
				return
			}
			if s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d, want 0: a priced session is never deleted", s.Stats.Deleted)
			}
			got := findByCMID(t, app, "camp_sessions", 1002, year)
			if got.Id != orphan {
				t.Fatalf("session 1002 was re-created (id %s, want %s)", got.Id, orphan)
			}
			if got.GetDateTime(retiredAtField).IsZero() {
				t.Error("priced session 1002: retired_at empty, want the sweep's stamp")
			}
			for k, v := range tc.prices {
				if got.GetFloat(k) != toFloat(v) {
					t.Errorf("%s = %v, want %v kept", k, got.GetFloat(k), v)
				}
			}
		})
	}
}

// TestAPricedSessionIsNamedAsThePriceReference: findSessionReference (which a closed season's
// sweep logs) names "camp_sessions.price" as what keeps a priced session.
func TestAPricedSessionIsNamedAsThePriceReference(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	id := saveRecord(t, app, "camp_sessions", map[string]any{"cm_id": 1002, "year": 2027, "price": 900})
	rec, err := app.FindRecordById("camp_sessions", id)
	if err != nil {
		t.Fatal(err)
	}
	where, err := findSessionReference(app, rec)
	if err != nil {
		t.Fatal(err)
	}
	if where != "camp_sessions.price" {
		t.Errorf("findSessionReference = %q, want camp_sessions.price", where)
	}
}

// TestSessionsSyncUpdateKeepsThePrices pins the sync-never-writes-prices rule: a priced existing
// row run through the sessions sync's update path (ProcessSimpleRecord with sessionCompareFields)
// with changed synced fields keeps all three price fields.
func TestSessionsSyncUpdateKeepsThePrices(t *testing.T) {
	t.Parallel()
	app := newRetireTestApp(t)
	const year = 2027
	saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": 1001, "name": "Old name", "year": year,
		"price": 1200.5, "family_rate_standard": 300, "family_rate_infant": 50,
	})
	s := &SessionsSync{BaseSyncService: NewBaseSyncService(app, nil)}
	existing := findByCMID(t, app, "camp_sessions", 1001, year)
	existingRecords := map[any]*core.Record{CompositeKey(1001, year): existing}
	pbData := map[string]any{"cm_id": 1001, "name": "New name", "year": year}
	if err := s.ProcessSimpleRecord("camp_sessions", 1001, pbData, existingRecords, sessionCompareFields); err != nil {
		t.Fatalf("ProcessSimpleRecord: %v", err)
	}
	if s.Stats.Updated != 1 {
		t.Fatalf("Stats.Updated = %d, want 1: the changed name must take the update path", s.Stats.Updated)
	}
	got := findByCMID(t, app, "camp_sessions", 1001, year)
	if got.GetString("name") != "New name" {
		t.Errorf("name = %q, want the synced change", got.GetString("name"))
	}
	for k, want := range map[string]float64{"price": 1200.5, "family_rate_standard": 300, "family_rate_infant": 50} {
		if got.GetFloat(k) != want {
			t.Errorf("%s = %v after sync, want %v untouched", k, got.GetFloat(k), want)
		}
	}
}

func toFloat(v any) float64 {
	switch n := v.(type) {
	case int:
		return float64(n)
	case float64:
		return n
	}
	return 0
}
