package geonames

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit"
)

// save posts a choice about a 2026 school as FastAPI would, and returns the stored row.
func (s *server) save(fields map[string]any) *core.Record {
	s.t.Helper()
	res := s.post(SavePath, "service", saveBody(s.t, fields))
	if res.Code != http.StatusOK {
		s.t.Fatalf("save %v = %d %s", fields, res.Code, res.Body)
	}
	var sent struct {
		ID string `json:"id"`
	}
	must(s.t, json.Unmarshal(res.Body.Bytes(), &sent))
	record, err := s.app.FindRecordById("geo_overrides", sent.ID)
	must(s.t, err)
	return record
}

func saveBody(t *testing.T, fields map[string]any) string {
	t.Helper()
	body := map[string]any{"category": "school", "year": 2026, "by": editorEmail}
	for key, value := range fields {
		body[key] = value
	}
	raw, err := json.Marshal(body)
	must(t, err)
	return string(raw)
}

func (s *server) count() int64 {
	s.t.Helper()
	n, err := s.app.CountRecords("geo_overrides")
	must(s.t, err)
	return n
}

func (s *server) mapped(typed, name string, year int) {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId("normalized_mappings")
	must(s.t, err)
	rec := core.NewRecord(col)
	rec.Load(map[string]any{"category": "school", "original_value": typed, "normalized_value": name, "year": year})
	must(s.t, s.app.Save(rec))
}

func TestASavedChoiceIsStoredAndLogged(t *testing.T) {
	for name, tc := range map[string]struct {
		save   map[string]any
		kind   string
		label  string
		before map[string]any
		after  map[string]any
	}{
		"merge": {
			map[string]any{"override_type": "merge", "canonical_name": "Oakwood Academy", "merged_into": "Oakwood Day School"},
			"merge", "Oakwood Academy",
			map[string]any{"becomes": nil}, map[string]any{"becomes": "Oakwood Day School"},
		},
		"mapping": {
			map[string]any{"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy"},
			"mapping", "The Oaks",
			map[string]any{"becomes": nil}, map[string]any{"becomes": "Oakwood Academy"},
		},
		"rename": {
			map[string]any{
				"override_type": "canonical", "raw_value": "Rivrbank", "canonical_name": "Riverbank Elementary",
				"city": "Riverbank", "state": "CA", "lat": 37.5, "lng": -122.0, "notes": "asked the family",
			},
			"rename", "Rivrbank",
			map[string]any{"becomes": nil, "city": nil, "state": nil, "lat": nil, "lng": nil, "notes": nil},
			map[string]any{
				"becomes": "Riverbank Elementary", "city": "Riverbank", "state": "CA",
				"lat": 37.5, "lng": -122.0, "notes": "asked the family",
			},
		},
		"approval": {
			map[string]any{"override_type": "canonical", "canonical_name": "Oakwood Academy", "address_country": "US"},
			"approval", "Oakwood Academy",
			map[string]any{"becomes": nil, "address_country": nil},
			map[string]any{"becomes": "Oakwood Academy", "address_country": "US"},
		},
		"rejection": {
			map[string]any{"override_type": "rejected", "canonical_name": "Oakwood Academy"},
			"rejection", "Oakwood Academy",
			map[string]any{"becomes": nil}, map[string]any{"becomes": "Oakwood Academy"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)

			record := s.save(tc.save)

			for field, want := range tc.save {
				if got := record.Get(field); got != want {
					t.Errorf("%s = %v, want %v", field, got, want)
				}
			}
			row := s.logged(1)[0]
			for field, want := range map[string]string{
				"type": "settings", "action": "geo_save", "actor_kind": "user", "actor_email": editorEmail,
				"actor_name": "Emma Johnson", "collection": "geo_overrides", "record_id": record.Id,
				"target_label": tc.label, "ip": "203.0.113.7",
			} {
				if got := row.GetString(field); got != want {
					t.Errorf("%s = %q, want %q", field, got, want)
				}
			}
			wantJSON(t, row, "before", tc.before)
			wantJSON(t, row, "after", tc.after)
			wantJSON(t, row, "detail", map[string]any{"kind": tc.kind, "category": "school", "year": 2026.0})
		})
	}
}

// Mapping a name again in the same season corrects the choice, and the log says what it was.
func TestAMappingSavedAgainRewritesItsRow(t *testing.T) {
	s := newServer(t)
	first := s.save(map[string]any{"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy"})
	otherSeason := s.save(map[string]any{
		"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy", "year": 2025,
	})

	again := s.save(map[string]any{
		"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Riverside Elementary",
	})

	if again.Id != first.Id || s.count() != 2 {
		t.Errorf("row %s, %d stored, want %s rewritten beside %s", again.Id, s.count(), first.Id, otherSeason.Id)
	}
	row := s.logged(3)[2]
	wantJSON(t, row, "before", map[string]any{"becomes": "Oakwood Academy"})
	wantJSON(t, row, "after", map[string]any{"becomes": "Riverside Elementary"})
}

// Resolve moves a whole group, Fix one spelling out of it, and both save the same kind of row. Later seasons have to
// know which it was, so a group's row says so in merged_into.
func TestAWholeGroupIsToldFromOneSpelling(t *testing.T) {
	for name, tc := range map[string]struct {
		overrideType, raw, want string
	}{
		"a group mapped":            {"alias", "Oakwod Academy", "Oakwood Academy"},
		"a group renamed":           {"canonical", "Oakwod Academy", "Oakwood Academy"},
		"one spelling mapped":       {"alias", "oakwod", ""},
		"a group of another season": {"alias", "The Oaks", ""},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			s.mapped("oakwod", "Oakwod Academy", 2026)
			s.mapped("the oaks", "The Oaks", 2025)

			record := s.save(map[string]any{
				"override_type": tc.overrideType, "raw_value": tc.raw, "canonical_name": "Oakwood Academy",
			})

			if got := record.GetString("merged_into"); got != tc.want {
				t.Errorf("merged_into = %q, want %q", got, tc.want)
			}
		})
	}
}

// Once mapped, nobody is listed under the group's old name, so the second save can't see that it was a group.
func TestAGroupMappedAgainIsStillAGroup(t *testing.T) {
	for name, year := range map[string]int{"in this season": 2026, "in next season, which counts here too": 2027} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			s.saved(map[string]any{
				"override_type": "canonical", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy",
				"merged_into": "Oakwood Academy", "year": year,
			})

			record := s.save(map[string]any{
				"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Riverside Elementary",
			})

			if got := record.GetString("merged_into"); got != "Riverside Elementary" {
				t.Errorf("merged_into = %q, want the new name", got)
			}
		})
	}
}

func TestARefusedSaveStoresNothing(t *testing.T) {
	merge := map[string]any{
		"override_type": "merge", "canonical_name": "Oakwood Academy", "merged_into": "Oakwood Day School",
	}
	with := func(fields map[string]any) string {
		body := map[string]any{}
		for _, m := range []map[string]any{merge, fields} {
			for key, value := range m {
				body[key] = value
			}
		}
		return saveBody(t, body)
	}
	for name, tc := range map[string]struct {
		who, body string
		want      int
	}{
		"nobody named":       {"service", with(map[string]any{"by": ""}), http.StatusBadRequest},
		"merged into itself": {"service", with(map[string]any{"merged_into": "Oakwood Academy"}), http.StatusBadRequest},
		"a spot": {
			"service", with(map[string]any{"override_type": "canonical", "lat": 1, "lng": 2}), http.StatusBadRequest,
		},
		"not signed in":       {"", with(nil), http.StatusUnauthorized},
		"not Kindred's API":   {"editor", with(nil), http.StatusForbidden},
		"an admin by himself": {"admin", with(nil), http.StatusForbidden},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			if res := s.post(SavePath, tc.who, tc.body); res.Code != tc.want {
				t.Errorf("save = %d, want %d", res.Code, tc.want)
			}
			if n := s.count(); n != 0 {
				t.Errorf("%d rows stored", n)
			}
			s.logged(0)
		})
	}
}

// A value the table does not take is a refusal that names the field, not a fault that may pass by itself.
func TestAValueTheTableDoesNotTakeIsRefused(t *testing.T) {
	s := newServer(t)
	overrides, err := s.app.FindCollectionByNameOrId("geo_overrides")
	must(t, err)
	state, ok := overrides.Fields.GetByName("state").(*core.TextField)
	if !ok {
		t.Fatal("state is no text field")
	}
	state.Max = 2
	must(t, s.app.Save(overrides))

	res := s.post(SavePath, "service", saveBody(t, map[string]any{
		"override_type": "canonical", "canonical_name": "Oakwood Academy", "state": "California",
	}))

	var sent struct {
		Data map[string]any `json:"data"`
	}
	must(t, json.Unmarshal(res.Body.Bytes(), &sent))
	if _, named := sent.Data["state"]; res.Code != http.StatusBadRequest || !named {
		t.Errorf("save = %d %s, want 400 naming the state", res.Code, res.Body)
	}
	if n := s.count(); n != 0 {
		t.Errorf("%d rows stored", n)
	}
	s.logged(0)
}

// "Fix" on a spelling that staff mapped to another name offers the spelling itself. An approval does not cancel the
// mapping, so its campers would stay where they are while the page says nothing.
func TestAnApprovalOfANameSavedAsAnotherIsRefused(t *testing.T) {
	approval := map[string]any{"override_type": "canonical", "canonical_name": "The Oaks"}
	for name, tc := range map[string]struct {
		saves []map[string]any
		want  string // "" when the approval is taken
	}{
		"mapped": {
			[]map[string]any{{"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy"}},
			"It is saved as Oakwood Academy. Undo that in Saved Name Changes first.",
		},
		"merged, into a name that was renamed": {
			[]map[string]any{
				{"override_type": "merge", "canonical_name": "The Oaks", "merged_into": "Oakwood Academy"},
				{"override_type": "canonical", "raw_value": "Oakwood Academy", "canonical_name": "Oakwood Day School"},
			},
			"It is saved as Oakwood Day School. Undo that in Saved Name Changes first.",
		},
		"mapped a season ago, and back since": {
			[]map[string]any{
				{"override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakwood Academy", "year": 2025},
				{"override_type": "alias", "raw_value": "Oakwood Academy", "canonical_name": "The Oaks"},
			}, "",
		},
		"only its capitals were fixed": {
			[]map[string]any{{"override_type": "alias", "raw_value": "the oaks", "canonical_name": "The Oaks"}}, "",
		},
		"mapped in another category": {
			[]map[string]any{{
				"category": "city", "override_type": "alias", "raw_value": "The Oaks", "canonical_name": "Oakdale, CA",
			}}, "",
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			for _, fields := range tc.saves {
				s.save(fields)
			}
			stored := s.count()

			res := s.post(SavePath, "service", saveBody(t, approval))

			var sent struct {
				Message string `json:"message"`
			}
			must(t, json.Unmarshal(res.Body.Bytes(), &sent))
			if tc.want == "" {
				if res.Code != http.StatusOK {
					t.Errorf("save = %d %s, want it taken", res.Code, res.Body)
				}
				return
			}
			if res.Code != http.StatusBadRequest || sent.Message != tc.want {
				t.Errorf("save = %d %q, want %q", res.Code, sent.Message, tc.want)
			}
			if n := s.count(); n != stored {
				t.Errorf("%d rows stored, want %d", n, stored)
			}
		})
	}
}

// FastAPI passes the message on to the page as it is.
func TestARefusalIsAPlainSentence(t *testing.T) {
	for name, tc := range map[string]struct {
		fields map[string]any
		want   string
	}{
		"nothing to save": {
			map[string]any{"override_type": "alias", "raw_value": "Oakwood Academy", "canonical_name": "Oakwood Academy"},
			"The name would stay as it is, so there is nothing to save.",
		},
		"no email": {
			map[string]any{"override_type": "rejected", "canonical_name": "Oakwood Academy", "by": ""},
			"Your account has no email address, so the Audit Log can't say who did it.",
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := newServer(t)
			res := s.post(SavePath, "service", saveBody(t, tc.fields))
			var sent struct {
				Message string `json:"message"`
			}
			must(t, json.Unmarshal(res.Body.Bytes(), &sent))
			if res.Code != http.StatusBadRequest || sent.Message != tc.want {
				t.Errorf("save = %d %q, want %q", res.Code, sent.Message, tc.want)
			}
		})
	}
}

// An approved town comes with the spot the lookup found. The name in raw_value is what tells it from a spot alone.
func TestAnApprovalWithASpotIsUndoneWithIt(t *testing.T) {
	s := newServer(t)

	record := s.save(map[string]any{
		"category": "city", "override_type": "canonical", "raw_value": "Oakdale Springs, CA",
		"canonical_name": "Oakdale Springs, CA", "state": "CA", "lat": 37.5, "lng": -122.0,
	})
	s.want(http.StatusNoContent, "service", undo(record.Id, "Oakdale Springs, CA"))

	s.wantStored(record.Id, false)
	for _, row := range s.logged(2) {
		wantJSON(t, row, "detail", map[string]any{"kind": "approval", "category": "city", "year": 2026.0})
	}
}

// The row and its line in the log stand or fall together.
func TestASaveThatCannotBeLoggedIsNotSaved(t *testing.T) {
	s := newServer(t)
	log, err := s.app.FindCollectionByNameOrId(audit.CollectionName)
	must(t, err)
	log.Fields.Add(&core.TextField{Name: "unfilled", Required: true})
	must(t, s.app.Save(log))

	res := s.post(SavePath, "service", saveBody(t, map[string]any{
		"override_type": "rejected", "canonical_name": "Oakwood Academy",
	}))

	if res.Code != http.StatusInternalServerError || s.count() != 0 {
		t.Errorf("save = %d with %d rows stored, want 500 and none", res.Code, s.count())
	}
}
