package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Merges, renames and removed answers through a whole Sync(): what the camp's
// lists and Analytics read is persons.normalized_*, so that is what these check.

const overrideYear = 2026

// geoSeason is one season of people, answers and overrides, and the job run on it.
type geoSeason struct {
	t       *testing.T
	app     core.App
	session *core.Record
	saves   int // overrides saved so far; each is a minute newer than the last
	apiURL  string
	joins   map[string]string      // what /school-levels answers: "typed|town" -> listed school
	asked   []townAnswer           // what /school-levels was asked
	near    map[string]string      // what /congregations-near answers: "typed|town" -> name
	askedOf []townAnswer           // what /congregations-near was asked
	known   map[string][]knownName // the names the matcher was last sent, by category
	spotsOf []string               // the seasons /towns-abroad was asked to look up
}

// newGeoSeason starts an empty season. groups is what the name matcher answers:
// typed value -> group name, "" for one that is no answer. A value not in it comes back as typed, and a US
// city gets its state, as the real matcher does, unless its group name has one.
func newGeoSeason(t *testing.T, groups map[string]string) *geoSeason {
	t.Helper()
	s := &geoSeason{t: t, known: map[string][]knownName{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == schoolLevelsPath {
			s.asked = s.answerByTown(w, r, s.joins)
			return
		}
		if r.URL.Path == congregationsNearPath {
			s.askedOf = s.answerByTown(w, r, s.near)
			return
		}
		if r.URL.Path == townsAbroadPath {
			s.spotsOf = append(s.spotsOf, r.URL.Query().Get("year"))
			_ = json.NewEncoder(w).Encode(townsAbroadResponse{Asked: 1, Found: 1})
			return
		}
		var fields map[string]json.RawMessage
		var req geoNormalizeRequest
		body, err := io.ReadAll(r.Body)
		if err = errors.Join(err, json.Unmarshal(body, &fields), json.Unmarshal(body, &req)); err != nil {
			t.Errorf("decoding request: %v", err)
		}
		for field, value := range fields {
			if string(value) == "null" { // FastAPI answers 422: a list may be left out or empty, never null
				t.Errorf("%s %s sent as null", req.Category, field)
			}
		}
		s.known[req.Category] = req.Names
		resp := make(map[string]pythonNormalizedResult)
		for _, v := range req.Values {
			name := v.Value
			if group, ok := groups[v.Value]; ok {
				if group == "" {
					continue // it names no place, and the matcher leaves it out
				}
				name = group
			}
			if req.Category == categoryCity && !strings.Contains(name, ", ") {
				name += ", " + v.State
			}
			resp[v.Value] = pythonNormalizedResult{Canonical: name, Confidence: 0.9}
		}
		_ = json.NewEncoder(w).Encode(resp)
	}))
	t.Cleanup(server.Close)

	s.app, s.apiURL = newNormalizeGeographicSyncTestApp(t), server.URL
	s.session = s.save("camp_sessions", map[string]any{"cm_id": 300, "name": "Session A"})
	return s
}

func (s *geoSeason) save(collection string, fields map[string]any) *core.Record {
	s.t.Helper()
	col, err := s.app.FindCollectionByNameOrId(collection)
	if err != nil {
		s.t.Fatalf("find %s: %v", collection, err)
	}
	rec := core.NewRecord(col)
	for name, value := range fields {
		rec.Set(name, value)
	}
	if err := s.app.Save(rec); err != nil {
		s.t.Fatalf("save %s: %v", collection, err)
	}
	return rec
}

// relative is a person with no enrollment of their own: a parent, a sibling.
func (s *geoSeason) relative(fields map[string]any) *core.Record {
	s.t.Helper()
	fields["year"] = overrideYear
	return s.save("persons", fields)
}

func (s *geoSeason) camper(fields map[string]any) *core.Record {
	s.t.Helper()
	person := s.relative(fields)
	s.save("attendees", map[string]any{"person": person.Id, "session": s.session.Id, "year": overrideYear})
	return person
}

func (s *geoSeason) override(overrideType, category string, fields map[string]any) {
	s.t.Helper()
	s.saves++
	row := map[string]any{
		"override_type": overrideType, "category": category, "year": overrideYear,
		"updated": fmt.Sprintf("2026-03-01 10:%02d:00.000Z", s.saves),
	}
	for name, value := range fields {
		row[name] = value
	}
	s.save("geo_overrides", row)
}

func (s *geoSeason) alias(category, raw, to string) {
	s.t.Helper()
	s.override("alias", category, map[string]any{"raw_value": raw, "canonical_name": to})
}

func (s *geoSeason) merge(category, from, into string) {
	s.t.Helper()
	s.override("merge", category, map[string]any{"canonical_name": from, "merged_into": into})
}

func (s *geoSeason) sync() (Stats, error) {
	s.t.Helper()
	n := NewNormalizeGeographicSync(s.app)
	n.Year = overrideYear
	n.APIURL = s.apiURL
	err := n.Sync(context.Background())
	return n.GetStats(), err
}

func (s *geoSeason) mustSync() Stats {
	s.t.Helper()
	stats, err := s.sync()
	if err != nil {
		s.t.Fatalf("Sync: %v", err)
	}
	return stats
}

// expect checks what the lists and Analytics read for one person.
func (s *geoSeason) expect(who string, person *core.Record, column, want string) {
	s.t.Helper()
	fresh, err := s.app.FindRecordById("persons", person.Id)
	if err != nil {
		s.t.Fatalf("find %s: %v", who, err)
	}
	if got := fresh.GetString(column); got != want {
		s.t.Errorf("%s: %s = %q, want %q", who, column, got, want)
	}
}

// expectMapped checks what the Geographic Data page lists the person under.
func (s *geoSeason) expectMapped(who string, person *core.Record, category, want string) {
	s.t.Helper()
	rows, err := s.app.FindRecordsByFilter("normalized_mappings",
		"person = '"+person.Id+"' && category = '"+category+"'", "", 0, 0)
	if err != nil || len(rows) != 1 {
		s.t.Fatalf("%s: %d mapping rows (%v), want 1", who, len(rows), err)
	}
	if got := rows[0].GetString("normalized_value"); got != want {
		s.t.Errorf("%s: mapped to %q, want %q", who, got, want)
	}
}

func TestGeoOverrides_AMergeReachesEveryPersonOfTheSeason(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "Oakwood Academy"})
	sibling := s.relative(map[string]any{"school": "Oakwood Academy"})
	other := s.camper(map[string]any{"school": "Riverside Elementary"})
	s.merge(categorySchool, "Oakwood Academy", "Oakwood Day School")

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Day School")
	s.expect("sibling with no enrollment", sibling, "normalized_school", "Oakwood Day School")
	s.expect("camper of another school", other, "normalized_school", "Riverside Elementary")
	s.expectMapped("camper", camper, categorySchool, "Oakwood Day School")
}

func TestGeoOverrides_AnAliasReachesEveryPersonOfTheSeason(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "The Oaks", "address_city": "Oakdle", "address_state": "CA"})
	sibling := s.relative(map[string]any{"school": "The Oaks", "address_city": "Oakdle", "address_state": "CA"})
	s.alias(categorySchool, "the oaks", "Oakwood Academy")
	s.alias(categoryCity, "Oakdle", "Oakdale, CA")

	s.mustSync()

	for who, person := range map[string]*core.Record{"camper": camper, "sibling with no enrollment": sibling} {
		s.expect(who, person, "normalized_school", "Oakwood Academy")
		s.expect(who, person, "normalized_city", "Oakdale, CA")
	}
}

func TestGeoOverrides_ACongregationMergeReachesTheCamper(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{})
	s.congregation(camper, "Temple Shalom of Rivertown")
	s.merge(categoryCongregation, "Temple Shalom of Rivertown", "Temple Shalom")

	s.mustSync()

	s.expect("camper", camper, "normalized_congregation", "Temple Shalom")
}

// The page moves the mappings itself when staff merge, so the run that brings the merge to
// Analytics can count nothing written. It must still clear the figures Analytics has cached.
func TestGeoOverrides_ARunThatOnlyMovesPersonsStillClearsTheCaches(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "Oakwood Academy"})
	s.mustSync()
	s.merge(categorySchool, "Oakwood Academy", "Oakwood Day School")
	mapped, err := s.app.FindFirstRecordByData("normalized_mappings", "person", camper.Id)
	if err != nil {
		t.Fatal(err)
	}
	mapped.Set("normalized_value", "Oakwood Day School")
	if err := s.app.Save(mapped); err != nil {
		t.Fatal(err)
	}

	stats := s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Day School")
	if !stats.IsNoOp() {
		t.Fatalf("stats = %+v, want a run that counts nothing: this test has lost its case", stats)
	}
	if skipsNotifyAsNoOp(&Status{Type: "normalize_geographic", Status: statusSuccess, Summary: stats}) {
		t.Error("the run moved a camper to another school and left Analytics on the old figures")
	}
}

// Resolve sends the name the page lists, which for a US city ends in its state.
func TestGeoOverrides_ResolvingAListedCityMovesOnlyThatState(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camperCA := s.camper(map[string]any{"address_city": "Oakdale", "address_state": "CA"})
	parentCA := s.relative(map[string]any{"address_city": "Oakdale", "address_state": "CA"})
	camperMN := s.camper(map[string]any{"address_city": "Oakdale", "address_state": "MN"})
	s.alias(categoryCity, "Oakdale, CA", "Riverbank, CA")

	s.mustSync()

	s.expect("California camper", camperCA, "normalized_city", "Riverbank, CA")
	s.expectMapped("California camper", camperCA, categoryCity, "Riverbank, CA")
	s.expect("California parent", parentCA, "normalized_city", "Riverbank, CA")
	s.expect("Minnesota camper", camperMN, "normalized_city", "Oakdale, MN")
	s.expectMapped("Minnesota camper", camperMN, categoryCity, "Oakdale, MN")
}

func TestGeoOverrides_ResolvingAGroupMovesEverySpelling(t *testing.T) {
	t.Parallel()
	for name, save := range map[string]func(*geoSeason){
		"mapped to an existing entry": func(s *geoSeason) {
			s.alias(categorySchool, "Oakwod Academy", "Oakwood Academy")
		},
		// Create new, with the spelling corrected in the box.
		"created as a new entry": func(s *geoSeason) {
			s.override("canonical", categorySchool, map[string]any{
				"raw_value": "Oakwod Academy", "canonical_name": "Oakwood Academy",
			})
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, map[string]string{"oakwod": "Oakwod Academy", "Oakwod Acad": "Oakwod Academy"})
			short := s.camper(map[string]any{"school": "oakwod"})
			long := s.camper(map[string]any{"school": "Oakwod Acad"})
			save(s)

			s.mustSync()

			for who, person := range map[string]*core.Record{"short spelling": short, "long spelling": long} {
				s.expect(who, person, "normalized_school", "Oakwood Academy")
				s.expectMapped(who, person, categorySchool, "Oakwood Academy")
			}
		})
	}
}

func TestGeoOverrides_AnAliasOnATypedSpellingWinsOverItsGroup(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, map[string]string{"oakwod": "Oakwod Academy", "Oakwod Acad": "Oakwod Academy"})
	picked := s.camper(map[string]any{"school": "oakwod"})
	rest := s.camper(map[string]any{"school": "Oakwod Acad"})
	s.alias(categorySchool, "oakwod", "Riverside Elementary")
	s.alias(categorySchool, "Oakwod Academy", "Oakwood Academy")

	s.mustSync()

	s.expect("the spelling staff picked out", picked, "normalized_school", "Riverside Elementary")
	s.expect("the rest of the group", rest, "normalized_school", "Oakwood Academy")
}

// Approving a name, or giving it coordinates, saves a row that names no other spelling.
func TestGeoOverrides_ACanonicalRowThatRenamesNothingMovesNobody(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "Oakwood Academy"})
	s.override("canonical", categorySchool, map[string]any{"canonical_name": "Oakwood Academy"})
	s.override("canonical", categorySchool, map[string]any{
		"raw_value": "Oakwood Academy", "canonical_name": "Oakwood Academy",
	})

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Academy")
}

func TestGeoOverrides_ChainsEndAtTheLastName(t *testing.T) {
	t.Parallel()
	const first, second, third = "Oakwood Academy", "Oakwood Day School", "Riverside Elementary"
	for name, tc := range map[string]struct {
		save func(*geoSeason)
		want string
	}{
		"two merges": {func(s *geoSeason) {
			s.merge(categorySchool, first, second)
			s.merge(categorySchool, second, third)
		}, third},
		"a merge, then its target resolved to another name": {func(s *geoSeason) {
			s.merge(categorySchool, first, second)
			s.alias(categorySchool, second, third)
		}, third},
		"a name mapped to one that was merged away": {func(s *geoSeason) {
			s.merge(categorySchool, second, third)
			s.alias(categorySchool, first, second)
		}, third},
		"a loop ends at the newest decision's name": {func(s *geoSeason) {
			s.merge(categorySchool, first, second)
			s.merge(categorySchool, second, first)
		}, first},
		"and so does a longer loop": {func(s *geoSeason) {
			s.merge(categorySchool, first, second)
			s.merge(categorySchool, second, third)
			s.alias(categorySchool, third, first)
		}, first},
		"a loop closed by a name that was merged elsewhere before": {func(s *geoSeason) {
			s.merge(categorySchool, first, third)
			s.alias(categorySchool, second, first)
			s.alias(categorySchool, first, second)
		}, second},
		"a second merge of one name replaces the first": {func(s *geoSeason) {
			s.merge(categorySchool, first, second)
			s.merge(categorySchool, first, third)
		}, third},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			camper := s.camper(map[string]any{"school": first})
			tc.save(s)

			s.mustSync()

			s.expect("camper", camper, "normalized_school", tc.want)
			s.expectMapped("camper", camper, categorySchool, tc.want)
		})
	}
}

// Resolving a name again rewrites its row, so the newest decision can sit in the oldest row.
func TestGeoOverrides_TheNewestSaveOfASeasonWins(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "Oakwod Academy"})
	s.override("alias", categorySchool, map[string]any{
		"raw_value": "Oakwod Academy", "canonical_name": "Oakwood Academy", "updated": "2026-05-01 10:00:00.000Z",
	})
	s.override("canonical", categorySchool, map[string]any{
		"raw_value": "Oakwod Academy", "canonical_name": "Oakwod School", "updated": "2026-04-01 10:00:00.000Z",
	})

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Academy")
}

func TestGeoOverrides_ANameCanBeRenamedToItsOwnCapitals(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "oakwood academy"})
	s.override("canonical", categorySchool, map[string]any{
		"raw_value": "oakwood academy", "canonical_name": "Oakwood Academy",
	})

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Academy")
}

// Fixing a name's capitals leads to the name, not away from it, so it must not stop or hide a merge of that name.
func TestGeoOverrides_AFixOfTheCapitalsAndAMergeBothHold(t *testing.T) {
	t.Parallel()
	const typed, name, target = "oakwood academy", "Oakwood Academy", "Riverside Elementary"
	fixCapitals := func(s *geoSeason) {
		s.override("canonical", categorySchool, map[string]any{"raw_value": typed, "canonical_name": name})
	}
	for title, tc := range map[string]struct {
		save func(*geoSeason)
		want string
	}{
		"merged after the fix": {func(s *geoSeason) {
			fixCapitals(s)
			s.merge(categorySchool, name, target)
		}, target},
		"merged before the fix": {func(s *geoSeason) {
			s.merge(categorySchool, name, target)
			fixCapitals(s)
		}, target},
		"merged away and back again": {func(s *geoSeason) {
			fixCapitals(s)
			s.merge(categorySchool, name, target)
			s.merge(categorySchool, target, name)
		}, name},
	} {
		t.Run(title, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			lower := s.camper(map[string]any{"school": typed})
			proper := s.camper(map[string]any{"school": name})
			tc.save(s)

			s.mustSync()

			for who, person := range map[string]*core.Record{"typed in lower case": lower, "typed properly": proper} {
				s.expect(who, person, "normalized_school", tc.want)
				s.expectMapped(who, person, categorySchool, tc.want)
			}
		})
	}
}

// Both names of a loop must agree, or a merge made both ways would swap the two schools' campers.
func TestGeoOverrides_ALoopLeavesOneName(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	first := s.camper(map[string]any{"school": "Oakwood Academy"})
	second := s.camper(map[string]any{"school": "Oakwood Day School"})
	s.merge(categorySchool, "Oakwood Academy", "Oakwood Day School")
	s.merge(categorySchool, "Oakwood Day School", "Oakwood Academy")

	s.mustSync()

	s.expect("camper of the first", first, "normalized_school", "Oakwood Academy")
	s.expect("camper of the second", second, "normalized_school", "Oakwood Academy")
}

// Staff rejected the group; what its campers should read instead is not decided, so they keep the group's name.
func TestGeoOverrides_ARejectedNameStaysAsItIsOnPersons(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, map[string]string{"oakwod": "Oakwood Academy"})
	camper := s.camper(map[string]any{"school": "oakwod"})
	s.override("rejected", categorySchool, map[string]any{"canonical_name": "Oakwood Academy"})

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Academy")
}

// Going on without the overrides would undo every merge and bring rejected names back.
func TestGeoOverrides_AFailedLoadWritesNothing(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	camper := s.camper(map[string]any{"school": "Oakwood Academy", "normalized_school": "Oakwood Day School"})
	overrides, err := s.app.FindCollectionByNameOrId("geo_overrides")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.app.Delete(overrides); err != nil {
		t.Fatal(err)
	}

	if _, err := s.sync(); err == nil {
		t.Error("Sync returned nil with the overrides unreadable")
	}

	s.expect("camper", camper, "normalized_school", "Oakwood Day School")
	if rows, err := s.app.CountRecords("normalized_mappings"); err != nil || rows != 0 {
		t.Errorf("%d mappings written (%v), want 0", rows, err)
	}
}

const congregationFieldName = "HH-Name of Congregation"

// congregation saves one person's answer, and the question itself the first time.
func (s *geoSeason) congregation(person *core.Record, answer string) {
	s.t.Helper()
	field, err := s.app.FindFirstRecordByData("custom_field_defs", "name", congregationFieldName)
	if err != nil {
		field = s.save("custom_field_defs", map[string]any{"name": congregationFieldName})
	}
	s.save("person_custom_values", map[string]any{
		"person": person.Id, "field_definition": field.Id, "value": answer, "year": overrideYear,
	})
}

// ============================================================================
// Answers removed in CampMinder
// ============================================================================

func TestRemovedAnswers_AreClearedFromPersons(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	stored := func() map[string]any {
		return map[string]any{
			"normalized_school": "Oakwood Academy", "normalized_city": "Oakdale, CA",
			"normalized_congregation": "Temple Shalom",
		}
	}
	camper := s.camper(stored())
	parent := s.relative(stored())
	answered := s.camper(map[string]any{
		"school": "Riverside Elementary", "address_city": "Riverbank", "address_state": "CA",
	})
	s.congregation(answered, "Beth One")

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "")
	s.expect("camper", camper, "normalized_city", "")
	s.expect("camper", camper, "normalized_congregation", "")
	s.expect("parent", parent, "normalized_school", "")
	s.expect("parent", parent, "normalized_city", "")
	// Only an enrolled person's congregation is read, so a parent's was never seen to be blank.
	s.expect("parent", parent, "normalized_congregation", "Temple Shalom")
	s.expect("camper who answered", answered, "normalized_school", "Riverside Elementary")
	s.expect("camper who answered", answered, "normalized_congregation", "Beth One")
}

// A season where nobody has an answer is a short read from CampMinder, not a camp of blanks.
func TestRemovedAnswers_ASeasonWithNoneAtAllClearsNothing(t *testing.T) {
	t.Parallel()
	for column, answeredOthers := range map[string]map[string]any{
		"normalized_school":       {"address_city": "Riverbank", "address_state": "CA"},
		"normalized_city":         {"school": "Riverside Elementary"},
		"normalized_congregation": {"school": "Riverside Elementary"},
	} {
		t.Run(column, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			s.save("custom_field_defs", map[string]any{"name": congregationFieldName})
			s.camper(answeredOthers)
			camper := s.camper(map[string]any{column: "Oakwood"})

			s.mustSync()

			s.expect("camper", camper, column, "Oakwood")
		})
	}
}

// Last season's answers do not vouch for this season's read.
func TestRemovedAnswers_AnotherSeasonsAnswersDoNotCount(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	s.save("persons", map[string]any{"year": overrideYear - 1, "school": "Riverside Elementary"})
	s.camper(map[string]any{"address_city": "Riverbank", "address_state": "CA"})
	camper := s.camper(map[string]any{"normalized_school": "Oakwood Academy"})

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "Oakwood Academy")
}

func TestRemovedAnswers_AFailedCongregationReadClearsNothing(t *testing.T) {
	t.Parallel()
	for name, breakRead := range map[string]func(*geoSeason){
		"the question is missing": func(*geoSeason) {},
		"the answers cannot be read": func(s *geoSeason) {
			s.save("custom_field_defs", map[string]any{"name": congregationFieldName})
			answers, err := s.app.FindCollectionByNameOrId("person_custom_values")
			if err != nil {
				s.t.Fatal(err)
			}
			if err := s.app.Delete(answers); err != nil {
				s.t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newGeoSeason(t, nil)
			s.camper(map[string]any{"school": "Riverside Elementary"})
			camper := s.camper(map[string]any{"normalized_congregation": "Temple Shalom"})
			breakRead(s)

			s.mustSync()

			s.expect("camper", camper, "normalized_congregation", "Temple Shalom")
		})
	}
}
