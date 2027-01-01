package sync

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit/audittest"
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

// TestASessionStaffNamedIsReferenced: a short or tiny name a person typed keeps a dropped session, as a
// fee does. A name Kindred carried over from last season, or a fill wrote, is stored in the same two
// fields but has no Audit Log entry: it keeps nothing, or every draft of a new season would stay.
func TestASessionStaffNamedIsReferenced(t *testing.T) {
	t.Parallel()
	const year = 2027
	type fields = map[string]any
	for _, tc := range []struct {
		name    string
		stored  fields
		logged  []fields // the "after" of each of the session's Audit Log entries
		wantRef string   // the field that keeps the session; "" means it is deleted
	}{
		{"a typed short name", fields{"short_name": "Session Two"},
			[]fields{{"short_name": "Session Two"}}, "camp_sessions.short_name"},
		{"a typed tiny name", fields{"tiny_name": "S2"}, []fields{{"tiny_name": "S2"}}, "camp_sessions.tiny_name"},
		{"carried names, the tiny one typed over", fields{"short_name": "Session Two", "tiny_name": "S2"},
			[]fields{{"tiny_name": "S2"}}, "camp_sessions.tiny_name"},
		{"typed, then the other one cleared", fields{"short_name": "Session Two"},
			[]fields{{"short_name": "Session Two", "tiny_name": "S2"}, {"tiny_name": nil}}, "camp_sessions.short_name"},
		{"carried names", fields{"short_name": "Session Two", "tiny_name": "S2"}, nil, ""},
		{"carried names staff said still fit", fields{"short_name": "Session Two"},
			[]fields{{"names_given_for": "Session 2"}}, ""},
		{"carried names, the tiny one cleared", fields{"short_name": "Session Two"},
			[]fields{{"tiny_name": nil}}, ""},
		{"typed, then cleared", fields{"names_given_for": "Session 2"},
			[]fields{{"short_name": "Session Two"}, {"short_name": nil}}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			app := newNamedSessionsApp(t)
			other := saveRecord(t, app, "camp_sessions", fields{"cm_id": 1001, "year": year})
			logNames(t, app, other, fields{"short_name": "Session Two", "tiny_name": "S2"})
			values := fields{"cm_id": 1002, "year": year}
			for k, v := range tc.stored {
				values[k] = v
			}
			orphan := saveRecord(t, app, "camp_sessions", values)
			for _, after := range tc.logged {
				logNames(t, app, orphan, after)
			}

			s := sweepSessions(t, app, year, 1001)
			if tc.wantRef == "" {
				if s.Stats.Deleted != 1 || existsByCMID(t, app, "camp_sessions", 1002, year) {
					t.Error("a session with no name a person typed is a draft and must be deleted")
				}
				return
			}
			if s.Stats.Deleted != 0 {
				t.Errorf("Stats.Deleted = %d, want 0: a session staff named is never deleted", s.Stats.Deleted)
			}
			got := findByCMID(t, app, "camp_sessions", 1002, year)
			if got.GetDateTime(retiredAtField).IsZero() {
				t.Error("named session 1002: retired_at empty, want the sweep's stamp")
			}
			for k, v := range tc.stored {
				if got.GetString(k) != v {
					t.Errorf("%s = %q, want %q kept", k, got.GetString(k), v)
				}
			}
			where, err := findSessionReference(app, got)
			if err != nil || where != tc.wantRef {
				t.Errorf("findSessionReference = %q, %v, want %s", where, err, tc.wantRef)
			}
		})
	}
}

// newNamedSessionsApp is newRetireTestApp with the name fields (migration 1500000300) and the Audit Log.
func newNamedSessionsApp(t *testing.T) core.App {
	t.Helper()
	app := newRetireTestApp(t)
	sessions, err := app.FindCollectionByNameOrId("camp_sessions")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"short_name", "tiny_name", "names_given_for"} {
		sessions.Fields.Add(&core.TextField{Name: f})
	}
	if err := app.Save(sessions); err != nil {
		t.Fatal(err)
	}
	audittest.CreateCollection(t, app)
	return app
}

// logNames writes the entry a person's save of a session's names leaves (seasonfacts/names.go).
func logNames(t *testing.T, app core.App, sessionID string, after map[string]any) {
	t.Helper()
	saveRecord(t, app, "admin_audit_log", map[string]any{
		"type": "settings", "action": "session_names", "actor_kind": "user", "actor_email": "emma.johnson@example.com",
		"collection": "camp_sessions", "record_id": sessionID, "after": after,
	})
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
