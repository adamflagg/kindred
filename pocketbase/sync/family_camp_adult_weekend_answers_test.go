package sync

import (
	"context"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A parent's Women's or Men's Weekend answers stay off their family's Family
// Camp card (owner ruling, 2026-12-23).

// adultFormAnswers is every housing question the adult form asks, each answered
// so that it would mark the household.
var adultFormAnswers = map[int][2]string{
	274055: {"Housing Accomodation", "Yes"},
	274053: {fieldAdultBathroom, "Yes"},
	256933: {fieldAdultCPAP, "Yes, outlet needed for CPAP machine"},
	257248: {fieldAdultInfant, "Yes"},
	256935: {fieldAdultOptOut, "No, I am only able to attend with this accommodation in place"},
	224987: {"Accommodation-Explain", "I use a wheelchair and keep insulin in a fridge"},
	274054: {"Bathroom-Yes", "I need a bathroom at night"},
}

type adultAnswersFixture struct {
	t    *testing.T
	app  core.App
	defs map[string]string // question name -> custom_field_defs PB id

	family, adultReg, womens string // camp_sessions PB ids
}

func newAdultAnswersFixture(t *testing.T) *adultAnswersFixture {
	t.Helper()
	app := newFamilyCampReplayTestApp(t)
	f := &adultAnswersFixture{
		t: t, app: app, defs: map[string]string{},
		family:   seedWeekendSession(t, app, 101, "Family Camp 1", sessionTypeFamily, 2027),
		adultReg: seedWeekendSession(t, app, 102, "Adult Reg: Family Camp 1", sessionTypeFamilyAdult, 2027),
		womens:   seedWeekendSession(t, app, 103, "Women's Weekend", sessionTypeAdult, 2027),
	}
	define := func(cmID int, name string) {
		f.defs[name] = seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": cmID, "name": name}).Id
	}
	for cmID, answer := range adultFormAnswers {
		define(cmID, answer[0])
	}
	define(36528, "Family Camp-Anything else")

	// The child whose Family Camp card is under test. The note keeps the
	// household's row, so a dropped answer reads as false, not as no row.
	child := seedHouseholdMember(t, app, "hh_001", 2027)
	f.register(child, f.family, statusIDActiveEnrolled)
	f.answer(child, "Family Camp-Anything else", "Arriving late")
	return f
}

func (f *adultAnswersFixture) register(person, session string, statusID int) {
	f.t.Helper()
	status := "none"
	if statusID == statusIDActiveEnrolled {
		status = "enrolled"
	}
	seedAttendee(f.t, f.app, person, session, status, statusID, 2027)
}

func (f *adultAnswersFixture) answer(person, question, value string) {
	f.t.Helper()
	seedRow(f.t, f.app, "person_custom_values", map[string]any{
		"year": 2027, "person": person, "field_definition": f.defs[question], "value": value,
	})
}

// parent adds a member of the household who answers the whole adult form.
func (f *adultAnswersFixture) parent() string {
	f.t.Helper()
	parent := seedHouseholdMember(f.t, f.app, "hh_001", 2027)
	for _, answer := range adultFormAnswers {
		f.answer(parent, answer[0], answer[1])
	}
	return parent
}

func (f *adultAnswersFixture) sync() {
	f.t.Helper()
	s := NewFamilyCampDerivedSync(f.app)
	s.Season = 2027
	s.Year = 2027
	if err := s.Sync(context.Background()); err != nil {
		f.t.Fatalf("Sync: %v", err)
	}
}

func (f *adultAnswersFixture) rows(collection string) []*core.Record {
	f.t.Helper()
	rows, err := f.app.FindRecordsByFilter(collection, "year = 2027", "", 0, 0)
	if err != nil {
		f.t.Fatalf("%s: %v", collection, err)
	}
	return rows
}

var adultFormNeedColumns = []string{
	"needs_accommodation", "needs_private_bathroom", "needs_power", "has_infant",
	"accommodation_is_mandatory", "needs_fridge", "needs_step_free",
}

func TestAdultWeekendAnswersStayOffTheFamilyCampCard(t *testing.T) {
	t.Parallel()
	const enrolled, notRegistered = statusIDActiveEnrolled, 1

	for name, tc := range map[string]struct {
		register func(f *adultAnswersFixture, parent string)
		marked   bool
	}{
		"on the adult weekend only": {
			register: func(f *adultAnswersFixture, p string) { f.register(p, f.womens, enrolled) },
		},
		"a cancelled adult weekend is still where they answered": {
			register: func(f *adultAnswersFixture, p string) { f.register(p, f.womens, 32) },
		},
		"an Adult Reg they opened and never took does not count": {
			register: func(f *adultAnswersFixture, p string) {
				f.register(p, f.womens, enrolled)
				f.register(p, f.adultReg, notRegistered)
			},
		},
		"on Adult Reg": {
			register: func(f *adultAnswersFixture, p string) { f.register(p, f.adultReg, enrolled) },
			marked:   true,
		},
		"on both": {
			register: func(f *adultAnswersFixture, p string) {
				f.register(p, f.womens, enrolled)
				f.register(p, f.adultReg, enrolled)
			},
			marked: true,
		},
		"on neither": {
			register: func(*adultAnswersFixture, string) {},
			marked:   true,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAdultAnswersFixture(t)
			tc.register(f, f.parent())
			f.sync()

			regs := f.rows("family_camp_registrations")
			if len(regs) != 1 {
				t.Fatalf("registration rows = %d, want 1", len(regs))
			}
			for _, column := range adultFormNeedColumns {
				if got := regs[0].GetBool(column); got != tc.marked {
					t.Errorf("%s = %v, want %v", column, got, tc.marked)
				}
			}

			// The words behind a mark go with it, so the panel never explains a
			// need the card does not show.
			var bathroom, accommodation, cpap string
			for _, row := range f.rows("family_camp_medical") {
				bathroom += row.GetString("bathroom_explain")
				accommodation += row.GetString("accommodation_explain")
				cpap += row.GetString("cpap_gate")
			}
			for column, got := range map[string]string{
				"bathroom_explain": bathroom, "accommodation_explain": accommodation, "cpap_gate": cpap,
			} {
				if (got != "") != tc.marked {
					t.Errorf("%s = %q, want filled in = %v", column, got, tc.marked)
				}
			}
		})
	}
}

// A retired adult-weekend row is one CampMinder no longer lists, so it says
// nothing about where the answers came from.
func TestARetiredAdultWeekendRowDropsNothing(t *testing.T) {
	t.Parallel()
	f := newAdultAnswersFixture(t)
	parent := f.parent()
	seedRow(t, f.app, "attendees", map[string]any{
		"person": parent, "session": f.womens, "status": "enrolled",
		"status_id": statusIDActiveEnrolled, "year": 2027, retiredAtField: "2027-01-05 07:00:00.000Z",
	})
	f.sync()

	if regs := f.rows("family_camp_registrations"); len(regs) != 1 || !regs[0].GetBool("needs_private_bathroom") {
		t.Errorf("needs_private_bathroom was dropped on the strength of a retired row")
	}
}

// Only the adult form's own questions are dropped: what the same parent said on
// the family form still counts.
func TestAnAdultWeekendGuestsFamilyFormAnswersStay(t *testing.T) {
	t.Parallel()
	f := newAdultAnswersFixture(t)
	f.defs[fieldFamCampBathroom] = seedRow(t, f.app, "custom_field_defs", map[string]any{
		"cm_id": cmIDFamCampBathroom, "name": fieldFamCampBathroom,
	}).Id
	parent := f.parent()
	f.register(parent, f.womens, statusIDActiveEnrolled)
	f.answer(parent, fieldFamCampBathroom, "Yes")
	f.sync()

	regs := f.rows("family_camp_registrations")
	if len(regs) != 1 {
		t.Fatalf("registration rows = %d, want 1", len(regs))
	}
	if !regs[0].GetBool("needs_private_bathroom") {
		t.Error("the family form's bathroom answer was dropped with the adult form's")
	}
	if regs[0].GetBool("needs_power") {
		t.Error("needs_power came from the adult form")
	}
}

// A household with nobody registered for Family Camp has no card to keep clean,
// so its rows stay as they are and no sweep is started over them.
func TestAnAdultWeekendOnlyHouseholdKeepsItsRows(t *testing.T) {
	t.Parallel()
	f := newAdultAnswersFixture(t)
	guest := seedHouseholdMember(t, f.app, "hh_002", 2027)
	f.register(guest, f.womens, statusIDActiveEnrolled)
	f.answer(guest, fieldAdultBathroom, "Yes")
	f.answer(guest, "Bathroom-Yes", "I need a bathroom at night")
	f.sync()

	for collection, column := range map[string]string{
		"family_camp_registrations": "needs_private_bathroom", "family_camp_medical": "bathroom_explain",
	} {
		found := false
		for _, row := range f.rows(collection) {
			found = found || row.GetString("household") == "hh_002" && row.GetString(column) != ""
		}
		if !found {
			t.Errorf("%s has no %s for the adult-weekend household", collection, column)
		}
	}
}

// Any Family Camp registration gives a household a card, whatever became of it, so
// a guest's answers stay off that card too.
func TestAnyFamilyCampRegistrationGivesTheHouseholdACard(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		session  func(f *adultAnswersFixture) string
		statusID int
	}{
		"a weekend the child cancelled": {
			session: func(f *adultAnswersFixture) string { return f.family }, statusID: 32,
		},
		"an Adult Reg nobody took": {
			session: func(f *adultAnswersFixture) string { return f.adultReg }, statusID: 1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newAdultAnswersFixture(t)
			member := seedHouseholdMember(t, f.app, "hh_002", 2027)
			f.register(member, tc.session(f), tc.statusID)
			f.answer(member, "Family Camp-Anything else", "Arriving late")
			guest := seedHouseholdMember(t, f.app, "hh_002", 2027)
			f.register(guest, f.womens, statusIDActiveEnrolled)
			f.answer(guest, fieldAdultBathroom, "Yes")
			f.sync()

			found := false
			for _, row := range f.rows("family_camp_registrations") {
				if row.GetString("household") != "hh_002" {
					continue
				}
				found = true
				if row.GetBool("needs_private_bathroom") {
					t.Error("the guest's answer marked the family's card")
				}
			}
			if !found {
				t.Error("hh_002 has no registration row")
			}
		})
	}
}

// seedWeekendSession writes one camp_sessions row and returns its PB id.
func seedWeekendSession(t *testing.T, app core.App, cmID int, name, sessionType string, year int) string {
	t.Helper()
	return seedRow(t, app, "camp_sessions", map[string]any{
		"cm_id": cmID, "name": name, "session_type": sessionType, "year": year,
		"start_date": "2026-06-05 07:00:00.000Z", "end_date": "2026-06-07 07:00:00.000Z",
	}).Id
}

// seedHouseholdMember writes one persons row bound to a household PB id and
// returns the person's PB id. The replay scaffolding stores `household` as
// text, exactly as loadPersonHouseholdMapping reads it.
func seedHouseholdMember(t *testing.T, app core.App, householdPBID string, year int) string {
	t.Helper()
	return seedRow(t, app, "persons", map[string]any{"household": householdPBID, "year": year}).Id
}

// seedAttendee writes one attendees row.
func seedAttendee(t *testing.T, app core.App, personPBID, sessionPBID, status string, statusID, year int) {
	t.Helper()
	seedRow(t, app, "attendees", map[string]any{
		"person": personPBID, "session": sessionPBID,
		"status": status, "status_id": statusID, "year": year,
	})
}
