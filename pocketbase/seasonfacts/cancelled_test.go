package seasonfacts

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

const (
	mainSession  = 9100011
	allGender    = 9100012
	shortSession = 9100013
	weekend      = 9100014
	adultReg     = 9100015
	lonelyAdults = 9100016
)

// cancelServer is newServer with a season to mark: a summer session with its all-gender one and a session inside it, a
// Family Camp weekend with its Adult Registration, and an Adult Registration whose weekend is not stored.
func cancelServer(t *testing.T) *server {
	t.Helper()
	s := newServer(t)
	status := core.NewBaseCollection("lodging_session_status")
	status.Fields.Add(&core.NumberField{Name: "session_cm_id"}, &core.NumberField{Name: "year"},
		&core.TextField{Name: "status"}, &core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true})
	must(t, s.app.Save(status))
	for _, year := range []int{2026, 2027} {
		for _, row := range []map[string]any{
			{"cm_id": mainSession, "name": "Session 4", "session_type": "main", "price": 3100},
			{"cm_id": allGender, "name": "AG Session 4", "session_type": "ag", "parent_id": mainSession},
			{"cm_id": shortSession, "name": "Session 4a", "session_type": "embedded", "parent_id": mainSession},
			{"cm_id": weekend, "name": "Family Camp 3", "session_type": "family"},
			{"cm_id": adultReg, "name": "Adult Reg 3", "session_type": "family_adult", "parent_id": weekend},
			{"cm_id": lonelyAdults, "name": "Adult Reg 9", "session_type": "family_adult", "parent_id": 9999999},
		} {
			s.store("camp_sessions", row, map[string]any{"year": year})
		}
	}
	return s
}

func (s *server) store(collection string, rows ...map[string]any) *core.Record {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId(collection)
	must(s.t, err)
	rec := core.NewRecord(col)
	for _, row := range rows {
		rec.Load(row)
	}
	must(s.t, s.app.Save(rec))
	return rec
}

func (s *server) mark(status int, marks ...string) {
	s.t.Helper()
	s.want(status, "service", CancelledPath,
		`{"year":2027,"by":"emma.johnson@example.com","sessions":[`+strings.Join(marks, ",")+`]}`)
}

func cancelled(cmID int) string { return fmt.Sprintf(`{"cm_id":%d,"cancelled":true}`, cmID) }
func running(cmID int) string   { return fmt.Sprintf(`{"cm_id":%d,"cancelled":false}`, cmID) }

// wantMarked is every marked session of any year, and every weekend the lodging board's own table calls cancelled.
func (s *server) wantMarked(sessions, weekends []int) {
	s.t.Helper()
	rows, err := s.app.FindRecordsByFilter("camp_sessions", "cancelled_at != ''", "cm_id", 0, 0)
	must(s.t, err)
	marked, dates := make([]int, 0, len(rows)), map[string]bool{}
	for _, r := range rows {
		if r.GetInt("year") != 2027 {
			s.t.Errorf("session %d of %d is marked too", r.GetInt("cm_id"), r.GetInt("year"))
		}
		marked = append(marked, r.GetInt("cm_id"))
		dates[r.GetString("cancelled_at")] = true
	}
	if !slices.Equal(marked, sessions) {
		s.t.Errorf("marked %v, want %v", marked, sessions)
	}
	status, err := s.app.FindRecordsByFilter("lodging_session_status", "", "session_cm_id", 0, 0)
	must(s.t, err)
	board := make([]int, 0, len(status))
	for _, r := range status {
		if r.GetInt("year") != 2027 || r.GetString("status") != "cancelled" {
			s.t.Errorf("weekend row %d is %s in %d", r.GetInt("session_cm_id"), r.GetString("status"), r.GetInt("year"))
		}
		board = append(board, r.GetInt("session_cm_id"))
		if !dates[r.GetString("updated")] {
			s.t.Errorf("no session carries the date of weekend row %d", r.GetInt("session_cm_id"))
		}
	}
	if !slices.Equal(board, weekends) {
		s.t.Errorf("the board calls %v cancelled, want %v", board, weekends)
	}
}

func TestAMarkTakesTheAllGenderSessionAndTheAdultRegistrationAlong(t *testing.T) {
	s := cancelServer(t)
	s.mark(http.StatusNoContent, cancelled(mainSession), cancelled(weekend))
	s.wantMarked([]int{mainSession, allGender, weekend, adultReg}, []int{weekend})
	for _, pair := range [][2]int{{mainSession, allGender}, {weekend, adultReg}} {
		a, b := s.session(2027, pair[0]).GetString("cancelled_at"), s.session(2027, pair[1]).GetString("cancelled_at")
		if a != b {
			t.Errorf("%d and %d carry %q and %q, want one date", pair[0], pair[1], a, b)
		}
	}
}

func TestEachMarkAndUnmarkIsOneLineWithTheSessionsName(t *testing.T) {
	s := cancelServer(t)
	s.mark(http.StatusNoContent, cancelled(weekend))
	day := s.session(2027, weekend).GetString("cancelled_at")
	wantRow(t, s.logged(1)[0], map[string]string{
		"type": "settings", "action": "update", "actor_email": registrarEmail, "collection": "camp_sessions",
		"record_id": s.session(2027, weekend).Id, "target_label": "Family Camp 3", "fields": "cancelled_at",
		"ip": "203.0.113.7",
	}, map[string]map[string]any{
		"before": {"cancelled_at": nil}, "after": {"cancelled_at": day}, "detail": {"year": 2027.0},
	})
	s.mark(http.StatusNoContent, running(weekend))
	for _, row := range s.logged(2) {
		if row.GetDateTime("created").IsZero() || row.GetString("target_label") != "Family Camp 3" {
			t.Errorf("a line is about %q", row.GetString("target_label"))
		}
	}
}

func TestUntickingClearsAllOfThemAndTouchesNothingElse(t *testing.T) {
	s := cancelServer(t)
	s.mark(http.StatusNoContent, cancelled(mainSession), cancelled(weekend))
	s.mark(http.StatusNoContent, running(mainSession), running(weekend))
	s.wantMarked([]int{}, []int{})
	if got := s.session(2027, mainSession).GetFloat("price"); got != 3100 {
		t.Errorf("the fee is %v, want it untouched", got)
	}
}

// Nothing may be half done: the first session's mark, its weekend row and its line go back with the one that fails.
func TestAHalfFailedMarkWritesNothing(t *testing.T) {
	for name, bad := range map[string]string{
		"no such session":                    cancelled(9999999),
		"an all-gender session alone":        cancelled(allGender),
		"an Adult Registration by itself":    cancelled(adultReg),
		"taking the mark off a companion":    running(adultReg),
		"a session marked twice in one save": running(weekend),
	} {
		t.Run(name, func(t *testing.T) {
			s := cancelServer(t)
			s.mark(http.StatusBadRequest, cancelled(weekend), bad)
			s.wantMarked([]int{}, []int{})
			s.logged(0)
		})
	}
}

func TestAnAdultRegistrationWithNoWeekendIsMarkedByItself(t *testing.T) {
	s := cancelServer(t)
	s.mark(http.StatusNoContent, cancelled(lonelyAdults))
	s.wantMarked([]int{lonelyAdults}, []int{})
}

// The day it was marked is what the screen shows, so the same answer again keeps it, and logs nothing.
func TestTheSameMarkAgainKeepsItsDay(t *testing.T) {
	s := cancelServer(t)
	s.mark(http.StatusNoContent, cancelled(weekend))
	day := s.session(2027, weekend).GetString("cancelled_at")
	time.Sleep(5 * time.Millisecond)
	s.mark(http.StatusNoContent, cancelled(weekend), running(mainSession))
	if got := s.session(2027, weekend).GetString("cancelled_at"); got != day {
		t.Errorf("marked %q, want the first day %q", got, day)
	}
	s.logged(1)
}

// Camperships asks what changed since a price was worked out by this date; a mark is such a change.
func TestAMarkMovesTheSessionsUpdatedDate(t *testing.T) {
	s := cancelServer(t)
	before := s.session(2027, mainSession).GetString("updated")
	time.Sleep(5 * time.Millisecond)
	s.mark(http.StatusNoContent, cancelled(mainSession))
	if got := s.session(2027, mainSession).GetString("updated"); got <= before {
		t.Errorf("updated is %q, want it after %q", got, before)
	}
}

// A weekend with an 'active' row reads the same as one with none; the mark takes the row over instead of a second one.
func TestAWeekendsActiveRowIsTakenOver(t *testing.T) {
	s := cancelServer(t)
	s.store("lodging_session_status", map[string]any{"session_cm_id": weekend, "year": 2027, "status": "active"})
	s.mark(http.StatusNoContent, cancelled(weekend))
	s.wantMarked([]int{weekend, adultReg}, []int{weekend})
}

func TestOnlyTheServiceAccountMayMark(t *testing.T) {
	s := cancelServer(t)
	body := `{"year":2027,"by":"emma.johnson@example.com","sessions":[` + cancelled(mainSession) + `]}`
	for _, who := range []string{"registrar", "admin", "owner"} {
		s.want(http.StatusForbidden, who, CancelledPath, body)
	}
	s.want(http.StatusBadRequest, "service", CancelledPath, `{"year":2027,"sessions":[]}`)
	s.wantMarked([]int{}, []int{})
}
