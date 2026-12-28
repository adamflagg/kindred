package seasonfacts

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

const nameSessionTwo = `{"year":2027,"by":"emma.johnson@example.com","names":[
	{"cm_id":9100002,"short_name":"Session Two","tiny_name":"S2"}]}`

func (s *server) wantNames(cmID int, short, tiny, givenFor string) {
	s.t.Helper()
	rec := s.session(2027, cmID)
	got := [3]string{rec.GetString("short_name"), rec.GetString("tiny_name"), rec.GetString("names_given_for")}
	if want := [3]string{short, tiny, givenFor}; got != want {
		s.t.Errorf("session %d holds %q, want %q", cmID, got, want)
	}
}

func TestANameSaveWritesBothNamesAndOneRowNamingThePerson(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	s.wantNames(sessionTwo, "Session Two", "S2", "Session 2")
	if got := s.session(2026, sessionTwo).GetString("short_name"); got != "" {
		t.Errorf("last season's short name is %q, want it untouched", got)
	}
	wantRow(t, s.logged(1)[0], map[string]string{
		"type": "settings", "action": "session_names", "actor_kind": "user", "actor_email": registrarEmail,
		"actor_name": "Emma Johnson", "collection": "camp_sessions", "record_id": s.session(2027, sessionTwo).Id,
		"target_label": "Session 2", "fields": "short_name tiny_name", "ip": "203.0.113.7",
	}, map[string]map[string]any{
		"before": {"short_name": nil, "tiny_name": nil},
		"after":  {"short_name": "Session Two", "tiny_name": "S2"},
		"detail": {"year": 2027.0},
	})
}

func TestTheSameNamesAgainLogNothing(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	untouched := s.session(2027, sessionTwo).GetString("updated")
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	if got := s.session(2027, sessionTwo).GetString("updated"); got != untouched {
		t.Error("names that did not change were written again")
	}
	s.logged(1)
}

// CampMinder renamed the session and staff say the names still fit: nothing they typed changes, but the names are
// now the ones for the new CampMinder name, and the log says who looked.
func TestKeepingTheNamesOfARenamedSessionIsSavedAndLogged(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	renamed := s.session(2027, sessionTwo)
	renamed.Set("name", "Session 2 (new dates)")
	must(t, s.app.Save(renamed))
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	s.wantNames(sessionTwo, "Session Two", "S2", "Session 2 (new dates)")
	kept := rowLabeled(t, s.logged(2), "Session 2 (new dates)")
	wantRow(t, kept, map[string]string{"action": "session_names", "fields": "names_given_for"},
		map[string]map[string]any{
			"before": {"names_given_for": "Session 2"},
			"after":  {"names_given_for": "Session 2 (new dates)"},
		})
}

func TestClearingANameLogsABlank(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusNoContent, "service", NamesPath, nameSessionTwo)
	s.want(http.StatusNoContent, "service", NamesPath,
		`{"year":2027,"by":"emma.johnson@example.com","names":[{"cm_id":9100002,"short_name":"Session Two","tiny_name":""}]}`)
	s.wantNames(sessionTwo, "Session Two", "", "Session 2")
	for _, row := range s.logged(2) {
		if row.GetString("fields") == "tiny_name" {
			wantRow(t, row, nil, map[string]map[string]any{"before": {"tiny_name": "S2"}, "after": {"tiny_name": nil}})
			return
		}
	}
	t.Error("no row for the cleared tiny name")
}

func TestAnUnknownSessionUndoesEveryName(t *testing.T) {
	s := newServer(t)
	s.want(http.StatusBadRequest, "service", NamesPath, `{"year":2027,"by":"emma.johnson@example.com","names":[
		{"cm_id":9100002,"short_name":"Session Two"},{"cm_id":9999999,"short_name":"Nobody"}]}`)
	s.wantNames(sessionTwo, "", "", "")
	s.logged(0)
}

func rowLabeled(t *testing.T, rows []*core.Record, label string) *core.Record {
	t.Helper()
	for _, row := range rows {
		if row.GetString("target_label") == label {
			return row
		}
	}
	t.Fatalf("no row labeled %q", label)
	return nil
}
