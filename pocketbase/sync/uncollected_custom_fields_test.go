package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// kindred#2624: Kindred stops collecting one demographic question, and stopping
// must not delete the answers it already holds. An open season's orphan sweep
// deletes every value a run did not see, and a skipped value is never seen, so
// the skip alone would erase this year's stored answers on the next sync.
//
// These drive the real Sync() of each service against a stand-in for
// CampMinder, because the danger is in how the write path and the sweep meet.

const (
	raceFieldCMID  = 165529 // "Family Camp-Race": no longer collected
	pocFieldCMID   = 165525 // "Family Camp-POC": still collected, Camperships reads it
	otherFieldCMID = 300    // any ordinary question

	uncollectedTestYear    = 2026
	uncollectedTestSession = 9001
)

// fakeCampMinder answers every CampMinder request from a map of path to result
// list, and signs in with a token the client reads as good for an hour. The list is under
// both names CampMinder uses for it: most endpoints say Results, a few say result. The
// tag list alone comes bare.
type fakeCampMinder map[string][]map[string]any

func (f fakeCampMinder) RoundTrip(req *http.Request) (*http.Response, error) {
	var body any = map[string]any{"Token": "test-token"}
	if !strings.HasSuffix(req.URL.Path, "/auth/apikey") {
		result, ok := f[strings.TrimPrefix(req.URL.Path, "/")]
		if !ok {
			return nil, fmt.Errorf("unexpected CampMinder request: %s", req.URL.Path)
		}
		if page := req.URL.Query().Get("pagenumber"); page != "" && page != "1" {
			result = []map[string]any{} // every list has one page
		}
		body = map[string]any{"totalCount": len(result), "result": result, "Results": result}
		if strings.HasSuffix(req.URL.Path, "/persons/tags") {
			body = result
		}
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("encoding the reply to %s: %w", req.URL.Path, err)
	}
	return &http.Response{
		StatusCode: http.StatusOK, Header: http.Header{}, Request: req,
		Body: io.NopCloser(strings.NewReader(string(encoded))),
	}, nil
}

// serveCampMinder points every request at f for the test's duration. The client
// uses http.DefaultTransport, which is process-global: a caller MUST NOT be parallel.
func serveCampMinder(t *testing.T, f fakeCampMinder) {
	t.Helper()
	prev := http.DefaultTransport
	http.DefaultTransport = f
	t.Cleanup(func() { http.DefaultTransport = prev })
}

// uncollectedFixture is one season with one owner stored (a person and their
// household), one owner new to Kindred, and an answer to each kind of question.
type uncollectedFixture struct {
	app                   core.App
	race, poc, other, old string // custom_field_defs ids
	owners                map[string][2]string
}

func newUncollectedFixture(t *testing.T) *uncollectedFixture {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	create := func(name string, fields ...core.Field) *core.Collection {
		col := core.NewBaseCollection(name)
		for _, f := range fields {
			col.Fields.Add(f)
		}
		col.Fields.Add(&core.AutodateField{Name: "created", OnCreate: true})
		if saveErr := app.Save(col); saveErr != nil {
			t.Fatalf("create %s: %v", name, saveErr)
		}
		return col
	}
	number := func(name string) core.Field { return &core.NumberField{Name: name} }
	text := func(name string) core.Field { return &core.TextField{Name: name} }
	date := func(name string) core.Field { return &core.DateField{Name: name} }

	create("custom_field_defs", number("cm_id"), text("name"))
	create("households", number("cm_id"), number("year"), date(retiredAtField))
	create("persons", number("cm_id"), number("year"), number("household_id"), text("household"), date(retiredAtField))
	sessions := create("camp_sessions", number("cm_id"), number("year"), text("session_type"), number("parent_id"))
	create("attendees", number("year"), number("person_id"), text("status"), text("person"), date(retiredAtField),
		&core.RelationField{Name: "session", CollectionId: sessions.Id, MaxSelect: 1})
	for collection, owner := range map[string]string{
		"person_custom_values": "person", "household_custom_values": "household",
	} {
		create(collection, text(owner), text("field_definition"), text("value"), text("last_updated"), number("year"))
	}

	f := &uncollectedFixture{app: app,
		race:  addFieldDef(t, app, raceFieldCMID, "Family Camp-Race"),
		poc:   addFieldDef(t, app, pocFieldCMID, "Family Camp-POC"),
		other: addFieldDef(t, app, otherFieldCMID, "Shirt Size"),
		old:   addFieldDef(t, app, otherFieldCMID+1, "Old Question"),
	}

	session := saveRecord(t, app, "camp_sessions", map[string]any{
		"cm_id": uncollectedTestSession, "year": uncollectedTestYear, "session_type": sessionTypeFamily,
	})
	f.owners = map[string][2]string{"person_custom_values": {}, "household_custom_values": {}}
	for i := range 2 {
		household := saveRecord(t, app, "households", map[string]any{"cm_id": 5001 + i, "year": uncollectedTestYear})
		person := saveRecord(t, app, "persons", map[string]any{
			"cm_id": 1001 + i, "year": uncollectedTestYear, "household_id": 5001 + i, "household": household,
		})
		saveRecord(t, app, "attendees", map[string]any{
			"year": uncollectedTestYear, "person_id": 1001 + i, "status": "enrolled",
			"person": person, "session": session,
		})
		for collection, id := range map[string]string{
			"person_custom_values": person, "household_custom_values": household,
		} {
			pair := f.owners[collection]
			pair[i] = id
			f.owners[collection] = pair
		}
	}
	return f
}

func (f *uncollectedFixture) values(t *testing.T, collection, owner, def string) []string {
	t.Helper()
	column := strings.TrimSuffix(collection, "_custom_values")
	rows, err := f.app.FindRecordsByFilter(collection,
		fmt.Sprintf("%s = '%s' && field_definition = '%s'", column, owner, def), "", 0, 0)
	if err != nil {
		t.Fatalf("read %s: %v", collection, err)
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.GetString("value"))
	}
	return out
}

// TestAnUncollectedQuestionIsSkippedAndItsStoredAnswersAreKept covers people and
// households, on a full run, a session-scoped run and one weekend's daily pass.
//
// Not parallel: t.Setenv for the client, and serveCampMinder swaps a global.
func TestAnUncollectedQuestionIsSkippedAndItsStoredAnswersAreKept(t *testing.T) {
	answers := []map[string]any{
		{"id": raceFieldCMID, "value": "changed at the source", "lastUpdated": "2026-05-01T00:00:00Z"},
		{"id": pocFieldCMID, "value": "Yes", "lastUpdated": "2026-05-01T00:00:00Z"},
		{"id": otherFieldCMID, "value": "Large", "lastUpdated": "2026-05-01T00:00:00Z"},
	}
	oneSession := fmt.Sprint(uncollectedTestSession)

	for _, run := range []struct {
		name    string
		session string
		scope   Scope
	}{
		{"full", DefaultSession, ScopeAll},
		{"one session", oneSession, ScopeAll},
		{"one weekend", oneSession, ScopeFamilyCamp},
	} {
		for _, collection := range []string{"person_custom_values", "household_custom_values"} {
			t.Run(run.name+"/"+collection, func(t *testing.T) {
				f := newUncollectedFixture(t)
				stored, newcomer := f.owners[collection][0], f.owners[collection][1]
				column := strings.TrimSuffix(collection, "_custom_values")
				for def, value := range map[string]string{f.race: "as stored", f.old: "cleared at the source"} {
					saveRecord(t, f.app, collection, map[string]any{
						column: stored, "field_definition": def, "value": value,
						"last_updated": "2026-01-01T00:00:00Z", "year": uncollectedTestYear,
					})
				}
				serveCampMinder(t, fakeCampMinder{
					"persons/1001/custom-fields": answers, "persons/1002/custom-fields": answers,
					"persons/households/5001/custom-fields": answers, "persons/households/5002/custom-fields": answers,
				})

				client := newTestCampMinderClient(t, uncollectedTestYear)
				var service interface{ Sync(context.Context) error }
				if collection == "person_custom_values" {
					s := NewPersonCustomFieldValuesSync(f.app, client)
					s.Session, s.Scope = run.session, run.scope
					service = s
				} else {
					s := NewHouseholdCustomFieldValuesSync(f.app, client)
					s.Session, s.Scope = run.session, run.scope
					service = s
				}
				if err := service.Sync(context.Background()); err != nil {
					t.Fatalf("Sync: %v", err)
				}

				if got := f.values(t, collection, stored, f.race); len(got) != 1 {
					t.Errorf("stored answers to the uncollected question = %q, want the one row kept", got)
				} else if got[0] != "as stored" {
					t.Errorf("the stored answer was rewritten to %q", got[0])
				}
				if got := f.values(t, collection, newcomer, f.race); len(got) != 0 {
					t.Errorf("collected %q for the uncollected question", got)
				}
				// Controls: the sweep ran, and the neighboring questions still sync.
				if got := f.values(t, collection, stored, f.old); len(got) != 0 {
					t.Errorf("a value cleared in CampMinder survived (%q): the sweep did not run", got)
				}
				for _, def := range []string{f.poc, f.other} {
					for _, owner := range []string{stored, newcomer} {
						if got := f.values(t, collection, owner, def); len(got) != 1 {
							t.Errorf("an ordinary question stored %q, want one answer", got)
						}
					}
				}
			})
		}
	}
}

// TestTheDefinitionSweepKeepsAnUncollectedQuestion: deleting the definition
// would blank the relation on every stored answer, leaving rows that no longer
// say what they answer.
//
// Not parallel: see above.
func TestTheDefinitionSweepKeepsAnUncollectedQuestion(t *testing.T) {
	f := newUncollectedFixture(t)
	serveCampMinder(t, fakeCampMinder{"persons/custom-fields": {
		{"id": otherFieldCMID, "name": "Shirt Size"},
		{"id": pocFieldCMID, "name": "Family Camp-POC"},
	}})

	s := NewCustomFieldDefinitionsSync(f.app, newTestCampMinderClient(t, uncollectedTestYear))
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	if _, err := f.app.FindRecordById("custom_field_defs", f.race); err != nil {
		t.Errorf("the uncollected question's definition was deleted: %v", err)
	}
	if _, err := f.app.FindRecordById("custom_field_defs", f.old); err == nil {
		t.Error("a definition CampMinder dropped survived: the sweep did not run")
	}
}

// TestOnlyTheRuledQuestionsAreUncollected holds the list to its rulings, id by id. The two questions
// Camperships reads (165525 and 209079) must never join it.
func TestOnlyTheRuledQuestionsAreUncollected(t *testing.T) {
	t.Parallel()
	want := map[int]bool{
		raceFieldCMID: true, // owner, 2026-08-30
		// "2001 History" to "2012 History", old staff pay: owner, 2026-12-23
		34183: true, 34184: true, 34141: true, 34142: true, 34143: true, 34144: true,
		34145: true, 34146: true, 34147: true, 34148: true, 34149: true, 34150: true,
		// Nine demographic questions nothing reads: owner, 2026-12-23
		209082: true, 181973: true, 168951: true, 248675: true, 234636: true,
		168949: true, 209061: true, 209062: true, 165532: true,
		// Eleven more gender, pronoun and race questions nothing reads: owner, 2026-12-23
		168950: true, 181974: true, 199877: true, 199878: true, 234637: true, 209067: true,
		209069: true, 165531: true, 166247: true, 201143: true, 165528: true,
		// A second adult's gender and pronouns, new for 2027, nothing reads them: owner, 2026-12-27
		290162: true, 290163: true,
	}
	if !maps.Equal(uncollectedFieldCMIDs, want) {
		t.Errorf("uncollectedFieldCMIDs = %v, want %v", uncollectedFieldCMIDs, want)
	}
}
