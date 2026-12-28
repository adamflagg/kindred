package sync

import (
	"errors"
	"testing"
)

// The roster lists the Adult Reg adults who are at the weekend (owner ruling,
// 2026-12-23).

// addAdultRegSession files an "Adult Reg" session beside the fixture's weekend
// and returns its record id.
func (f *rosterFixture) addAdultRegSession(cmID, weekendCMID int) string {
	f.t.Helper()
	id := f.addSession(cmID, "Adult Reg: Family Camp 2", sessionTypeFamilyAdult,
		"2026-08-20 07:00:00.000Z", "2026-08-23 07:00:00.000Z")
	record, err := f.app.FindRecordById("camp_sessions", id)
	if err != nil {
		f.t.Fatalf("Adult Reg session: %v", err)
	}
	record.Set("parent_id", weekendCMID)
	if err := f.app.Save(record); err != nil {
		f.t.Fatalf("pair the Adult Reg session: %v", err)
	}
	return id
}

// addAdultReg enrolls a new person in an Adult Reg session.
func (f *rosterFixture) addAdultReg(householdID, sessionID string, p *rosterTestPerson) string {
	f.t.Helper()
	personID := f.addPerson(householdID, p)
	f.enroll(personID, sessionID, statusIDActiveEnrolled, rosterYear)
	return personID
}

// An adult whose family is at the weekend is a row in that family's block, after
// the adults the family's own form names.
func TestBuildFamilyCampRosterPutsAnAdultRegAdultInTheirFamilysBlock(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	household := f.addHousehold(9001)
	f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
	f.addAdult(household, &rosterTestAdult{Number: 1, Name: "Olivia Johnson", Email: "olivia@example.com"})
	f.addAdultReg(household, adultReg, &rosterTestPerson{
		CMID: 2, First: "Samuel", Last: "Johnson", Birthdate: "1950-01-01", Email: " samuel@example.com ",
	})

	roster := f.mustBuild()
	if len(roster.Blocks) != 1 {
		t.Fatalf("blocks = %d, want 1", len(roster.Blocks))
	}
	assertRows(t, roster.Blocks[0], []string{
		"Emma Johnson|Camper|12|",
		"Olivia Johnson|Adult 1||olivia@example.com",
		"Samuel Johnson|Adult||samuel@example.com",
	})
	if roster.CamperCount() != 1 || roster.AdultCount() != 2 {
		t.Errorf("counts = %d campers, %d adults, want 1 and 2", roster.CamperCount(), roster.AdultCount())
	}
}

// The family form often names the same person, and they are one row, not two.
func TestBuildFamilyCampRosterListsATypedAdultRegAdultOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		typed []string
		want  []string
	}{
		"typed by preferred name": {
			typed: []string{"sam  johnson"},
			want:  []string{"Emma Johnson|Camper|12|", "sam  johnson|Adult 1||samuel@example.com"},
		},
		"typed by legal name": {
			typed: []string{"Samuel Johnson"},
			want:  []string{"Emma Johnson|Camper|12|", "Samuel Johnson|Adult 1||samuel@example.com"},
		},
		"a different person of the same surname": {
			typed: []string{"Olivia Johnson"},
			want: []string{
				"Emma Johnson|Camper|12|", "Olivia Johnson|Adult 1||", "Sam Johnson|Adult||samuel@example.com",
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newRosterFixture(t)
			adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
			household := f.addHousehold(9001)
			f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
			for i, typed := range tc.typed {
				f.addAdult(household, &rosterTestAdult{Number: i + 1, Name: typed})
			}
			f.addAdultReg(household, adultReg, &rosterTestPerson{
				CMID: 2, First: "Samuel", Preferred: "Sam", Last: "Johnson", Email: "samuel@example.com",
			})

			assertRows(t, f.mustBuild().Blocks[0], tc.want)
		})
	}
}

// The sheet prints neither spelling, but the family's form may hold the nickname
// as CampMinder stores it.
func TestBuildFamilyCampRosterMatchesANicknameTypedAsItIsStored(t *testing.T) {
	t.Parallel()
	for stored, typed := range map[string]string{
		"AnnaLise":      "AnnaLise Rook",
		"AnnaLise Rook": "AnnaLise Rook",
		"\"Annie\"":     "\"Annie\" Rook",
	} {
		t.Run(stored, func(t *testing.T) {
			t.Parallel()
			f := newRosterFixture(t)
			adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
			household := f.addHousehold(9001)
			f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
			f.addAdult(household, &rosterTestAdult{Number: 1, Name: typed})
			f.addAdultReg(household, adultReg, &rosterTestPerson{
				CMID: 2, First: "Anna Lise", Preferred: stored, Last: "Rook", Email: "annalise@example.com",
			})

			assertRows(t, f.mustBuild().Blocks[0], []string{
				"Emma Johnson|Camper|12|", typed + "|Adult 1||annalise@example.com",
			})
		})
	}
}

// A row with only the last name is nobody in particular, also for an adult without
// a nickname.
func TestBuildFamilyCampRosterMatchesNobodyToALastNameAlone(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	household := f.addHousehold(9001)
	f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
	f.addAdult(household, &rosterTestAdult{Number: 1, Name: "Rook"})
	f.addAdultReg(household, adultReg, &rosterTestPerson{CMID: 2, First: "Bruno", Last: "Rook"})

	assertRows(t, f.mustBuild().Blocks[0], []string{
		"Emma Johnson|Camper|12|", "Rook|Adult 1||", "Bruno Rook|Adult||",
	})
}

// Two adults of one name (Sr and Jr) are two people: one typed name answers for
// one of them.
func TestBuildFamilyCampRosterMatchesATypedNameToOneAdult(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	household := f.addHousehold(9001)
	f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
	f.addAdult(household, &rosterTestAdult{Number: 1, Name: "Samuel Johnson"})
	for cmID := 2; cmID <= 3; cmID++ {
		f.addAdultReg(household, adultReg, &rosterTestPerson{CMID: cmID, First: "Samuel", Last: "Johnson"})
	}

	assertRows(t, f.mustBuild().Blocks[0], []string{
		"Emma Johnson|Camper|12|", "Samuel Johnson|Adult 1||", "Samuel Johnson|Adult||",
	})
}

// The name someone goes by beats the legal one, whoever sorts first: Sam, whose
// legal name is also Samuel, must not take the other Samuel's row.
func TestBuildFamilyCampRosterMatchesPreferredNamesBeforeLegalOnes(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	household := f.addHousehold(9001)
	f.addCamper(household, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02"})
	f.addAdult(household, &rosterTestAdult{Number: 1, Name: "Samuel Johnson"})
	f.addAdult(household, &rosterTestAdult{Number: 2, Name: "Sam Johnson"})
	f.addAdultReg(household, adultReg, &rosterTestPerson{
		CMID: 2, First: "Samuel", Preferred: "Sam", Last: "Johnson", Email: "sam@example.com",
	})
	f.addAdultReg(household, adultReg, &rosterTestPerson{
		CMID: 3, First: "Samuel", Last: "Johnson", Email: "samuel@example.com",
	})

	assertRows(t, f.mustBuild().Blocks[0], []string{
		"Emma Johnson|Camper|12|",
		"Samuel Johnson|Adult 1||samuel@example.com",
		"Sam Johnson|Adult 2||sam@example.com",
	})
}

// Anyone else is a block of their own, one per household, sorted among the
// families by surname. The typed adults of a household that is not at this
// weekend are not coming, so they stay off it.
func TestBuildFamilyCampRosterGivesOtherAdultRegAdultsTheirOwnBlock(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	for cmID, surname := range map[int]string{9001: "Ortiz", 9002: "Garcia"} {
		household := f.addHousehold(cmID)
		f.addCamper(household, &rosterTestPerson{CMID: cmID, First: "Kid", Last: surname, Birthdate: "2014-03-02"})
	}
	couple := f.addHousehold(9003)
	f.addAdult(couple, &rosterTestAdult{Number: 1, Name: "Grace Lee"})
	f.addAdultReg(couple, adultReg, &rosterTestPerson{CMID: 11, First: "Noah", Last: "Johnson"})
	f.addAdultReg(couple, adultReg, &rosterTestPerson{
		CMID: 10, First: "Ava", Last: "Johnson", NormalizedCity: "Berkeley, CA", Email: "ava@example.com",
	})
	// CampMinder has no household for this one, and they are still coming.
	f.addAdultReg("", adultReg, &rosterTestPerson{CMID: 12, First: "Mia", Last: "Chen", AddressCity: "Oakland"})

	roster := f.mustBuild()
	if len(roster.Blocks) != 4 {
		t.Fatalf("blocks = %d, want 4", len(roster.Blocks))
	}
	assertRows(t, roster.Blocks[0], []string{"Mia Chen|Adult||"})
	assertRows(t, roster.Blocks[1], []string{"Kid Garcia|Camper|12|"})
	assertRows(t, roster.Blocks[2], []string{"Ava Johnson|Adult||ava@example.com", "Noah Johnson|Adult||"})
	assertRows(t, roster.Blocks[3], []string{"Kid Ortiz|Camper|12|"})
	if city := roster.Blocks[0].City; city != "Oakland" {
		t.Errorf("Mia's city = %q, want Oakland", city)
	}
	if city := roster.Blocks[2].City; city != "Berkeley" {
		t.Errorf("the Johnsons' city = %q, want Berkeley", city)
	}
	if roster.CamperCount() != 2 || roster.AdultCount() != 3 {
		t.Errorf("counts = %d campers, %d adults, want 2 and 3", roster.CamperCount(), roster.AdultCount())
	}
}

// Not at this weekend: another weekend's Adult Reg, an unpaired one, a
// cancelled or retired registration, and an adult weekend.
func TestBuildFamilyCampRosterLeavesOffAdultsWhoAreNotAtTheWeekend(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	otherWeekend := f.addAdultRegSession(8001, 8000)
	unpaired := f.addAdultRegSession(8002, 0)
	womens := f.addSession(8003, "Women's Weekend", sessionTypeAdult,
		"2026-08-20 07:00:00.000Z", "2026-08-23 07:00:00.000Z")

	household := f.addHousehold(9001)
	camper := f.addCamper(household, &rosterTestPerson{
		CMID: 1, First: "Emma", Last: "Johnson", Birthdate: "2014-03-02",
	})
	for cmID, session := range map[int]string{2: otherWeekend, 3: unpaired, 4: womens} {
		f.addAdultReg(household, session, &rosterTestPerson{CMID: cmID, First: "Not", Last: "Coming"})
	}
	cancelled := f.addPerson(household, &rosterTestPerson{CMID: 5, First: "Not", Last: "Coming"})
	f.enroll(cancelled, adultReg, 32, rosterYear)
	retired := f.addAdultReg(household, adultReg, &rosterTestPerson{CMID: 6, First: "Not", Last: "Coming"})
	row, err := f.app.FindFirstRecordByData("attendees", "person", retired)
	if err != nil {
		t.Fatalf("the retired registration: %v", err)
	}
	row.Set(retiredAtField, "2026-06-01 07:00:00.000Z")
	if err := f.app.Save(row); err != nil {
		t.Fatalf("retire it: %v", err)
	}
	// Registered both ways: they are already a camper row.
	f.enroll(camper, adultReg, statusIDActiveEnrolled, rosterYear)

	roster := f.mustBuild()
	if len(roster.Blocks) != 1 {
		t.Fatalf("blocks = %d, want 1", len(roster.Blocks))
	}
	assertRows(t, roster.Blocks[0], []string{"Emma Johnson|Camper|12|"})
}

// A weekend with nobody but Adult Reg adults has a roster.
func TestBuildFamilyCampRosterBuildsAnAdultsOnlyWeekend(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	f.addAdultReg(f.addHousehold(9001), adultReg, &rosterTestPerson{CMID: 1, First: "Ava", Last: "Johnson"})

	roster, err := f.build()
	if errors.Is(err, ErrRosterNoEnrolledCampers) {
		t.Fatalf("refused a weekend with an enrolled adult: %v", err)
	}
	if err != nil {
		t.Fatalf("BuildFamilyCampRoster: %v", err)
	}
	assertRows(t, roster.Blocks[0], []string{"Ava Johnson|Adult||"})
}

// An adult with a block of their own who is also typed on another family's form
// is the "look here" case the linked color exists for.
func TestBuildFamilyCampRosterLinksAnAdultRegAdultTypedByAnotherFamily(t *testing.T) {
	t.Parallel()
	f := newRosterFixture(t)
	adultReg := f.addAdultRegSession(cmIDFamilyCamp2, cmIDFamilyCamp1)
	family := f.addHousehold(9001)
	f.addCamper(family, &rosterTestPerson{CMID: 1, First: "Emma", Last: "Garcia", Birthdate: "2014-03-02"})
	f.addAdult(family, &rosterTestAdult{Number: 1, Name: "Ava Johnson"})
	f.addAdultReg(f.addHousehold(9002), adultReg, &rosterTestPerson{CMID: 2, First: "Ava", Last: "Johnson"})

	roster := f.mustBuild()
	if len(roster.Blocks) != 2 {
		t.Fatalf("blocks = %d, want 2", len(roster.Blocks))
	}
	if a, b := roster.Blocks[0].LinkGroup, roster.Blocks[1].LinkGroup; a == 0 || a != b {
		t.Errorf("link groups = %d and %d, want equal and non-zero", a, b)
	}
}
