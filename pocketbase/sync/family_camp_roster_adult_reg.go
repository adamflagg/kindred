package sync

import (
	"fmt"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// The Adult Reg adults on the roster (owner ruling, 2026-12-23): in their
// family's block when the family is at the weekend, in a block of their own
// otherwise. The lodging board places them the same way
// (docs/architecture/session-types.md, OD-52).

// rosterAdultReg is one adult enrolled in the weekend's paired Adult Reg
// session, before rendering.
type rosterAdultReg struct {
	Name      string // as a camper's: preferred name first
	LegalName string
	Last      string
	Email     string
}

// addRosterAdultReg adds the weekend's Adult Reg adults to households, creating
// the ones with nobody else at the weekend. Someone registered both ways is a
// camper row already.
func addRosterAdultReg(app core.App, year, weekendCMID int, households map[string]*rosterHousehold) error {
	campers := make(map[string]bool)
	for _, household := range households {
		for _, camper := range household.Campers {
			campers[camper.PersonID] = true
		}
	}

	// Paired means the Adult Reg session's parent_id names this weekend.
	attendees, err := findAllRecords(app, "attendees", liveRowsFilter(fmt.Sprintf(
		"year = %d && status_id = %d && session.session_type = {:type} && session.parent_id = %d",
		year, statusIDActiveEnrolled, weekendCMID)), dbx.Params{"type": sessionTypeFamilyAdult})
	if err != nil {
		return err
	}
	personIDs := make([]string, 0, len(attendees))
	for _, attendee := range attendees {
		if id := attendee.GetString("person"); id != "" && !campers[id] {
			personIDs = append(personIDs, id)
		}
	}
	persons, err := findRosterRecordsByID(app, "persons", personIDs)
	if err != nil {
		return err
	}

	for _, person := range persons {
		first, last := person.GetString("first_name"), strings.TrimSpace(person.GetString("last_name"))
		adult := rosterAdultReg{
			Name:      rosterCamperName(person.GetString("preferred_name"), first, last),
			LegalName: rosterCamperName("", first, last),
			Last:      last,
			Email:     strings.TrimSpace(person.GetString("primary_email")),
		}
		if adult.Name == "" {
			continue
		}
		// No household is a block of one. Unlike a child's, it is whole.
		id := person.GetString("household")
		if id == "" {
			id = person.Id
		}
		household, ok := households[id]
		if !ok {
			household = &rosterHousehold{ID: id}
			households[id] = household
		}
		household.AdultReg = append(household.AdultReg, adult)
		if household.City == "" && len(household.Campers) == 0 {
			household.City = rosterCleanCity(person.GetString("normalized_city"), person.GetString("address_city"))
		}
	}
	return nil
}

// sortRosterAdultReg orders one household's Adult Reg adults by surname, then
// name, so two exports of unchanged data match.
func sortRosterAdultReg(adults []rosterAdultReg) {
	slices.SortStableFunc(adults, func(a, b rosterAdultReg) int {
		if c := strings.Compare(strings.ToLower(a.Last), strings.ToLower(b.Last)); c != 0 {
			return c
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
}

// joinRosterAdultReg adds the Adult Reg adults to the ones the family's form
// names. One the form already names keeps that row, and takes their own email if
// it has none. A typed name answers for one adult, so a Sr and a Jr are both
// listed.
//
// Exact names only, preferred or legal. The board also matches nicknames; a miss
// here lists someone twice, which staff can see, where a wrong match hides them.
func joinRosterAdultReg(typed []rosterAdult, adultReg []rosterAdultReg) []rosterAdult {
	joined := slices.Clone(typed)
	claimed := make([]bool, len(typed))
	for _, adult := range adultReg {
		slot := -1
		for i := range typed {
			key := rosterNameKey(typed[i].Name)
			if !claimed[i] && (key == rosterNameKey(adult.Name) || key == rosterNameKey(adult.LegalName)) {
				slot = i
				break
			}
		}
		if slot < 0 {
			joined = append(joined, rosterAdult{Name: adult.Name, Email: adult.Email})
			continue
		}
		claimed[slot] = true
		if joined[slot].Email == "" {
			joined[slot].Email = adult.Email
		}
	}
	return joined
}

// rosterNameKey is a name as compared: any case, any spacing.
func rosterNameKey(name string) string {
	return strings.ToLower(strings.Join(strings.Fields(name), " "))
}
