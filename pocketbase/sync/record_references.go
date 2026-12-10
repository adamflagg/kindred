package sync

import (
	"fmt"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// The closed-season sweep's reference check for persons and households (retireUnreferencedOrphans).
// A closed season's person or household CampMinder stopped returning is retired only when nothing
// references it; anything that does -- staff, an enrollment, a bunk assignment, the ledger, a
// Camperships table, another person's household pointer -- keeps it live (coordinator's guard on
// the 12-10 "173 A" ruling).
//
// A reference takes one of two shapes, both found in the schema at run time so a new table is
// covered without a list (the definition the read-only M/172 scope used):
//
//   - a relation field pointing at the row's collection (staff.person, attendees.person,
//     bunk_assignments.person, persons.household, family_camp_registrations.household...);
//   - a number field holding the row's CampMinder id, named <kind>_id, <kind>_cm_id or
//     *_<kind>_cm_id (attendees.person_id, financial_transactions.person_cm_id,
//     aid_household_links.household_cm_id, persons.household_id...), plus the few listed in
//     personCMIDFields under other names, a JSON array of ids among them. In a collection with a year
//     field only a row of the same season counts, since a person or household holds one row per
//     season; in one without, any row counts.
//
// View collections hold no rows of their own and are skipped.

// findPersonReference returns "collection.field" of the first reference to person, or "".
func findPersonReference(app core.App, person *core.Record) (string, error) {
	return findCMRecordReference(app, person, "person")
}

// findHouseholdReference returns "collection.field" of the first reference to household, or "".
func findHouseholdReference(app core.App, household *core.Record) (string, error) {
	return findCMRecordReference(app, household, "household")
}

// holdsCMIDOf reports whether a number field named name holds the CampMinder id of a kind row.
func holdsCMIDOf(kind, name string) bool {
	return name == kind+"_id" || name == kind+"_cm_id" || strings.HasSuffix(name, "_"+kind+"_cm_id")
}

// personCMIDFields are the fields ("collection.field") that hold a person's CampMinder id under a
// name holdsCMIDOf does not reach: a bunk request's two people, and the members an aid
// application lists (a JSON array of ids). The request-pipeline debug traces' requester_cm_id is
// left out on purpose, as the sessions check leaves its debug_* traces out: a trace is not
// anything staff did.
var personCMIDFields = map[string]bool{
	"bunk_requests.requester_id":            true,
	"bunk_requests.requestee_id":            true,
	"aid_applications.member_person_cm_ids": true,
}

// holdsCMIDFor reports whether field f of collection c holds the CampMinder id of a kind row.
func holdsCMIDFor(kind, c, f string) bool {
	return holdsCMIDOf(kind, f) || (kind == "person" && personCMIDFields[c+"."+f])
}

func findCMRecordReference(app core.App, rec *core.Record, kind string) (string, error) {
	collections, err := app.FindAllCollections()
	if err != nil {
		return "", fmt.Errorf("listing collections: %w", err)
	}
	target := rec.Collection()
	cmID, year := rec.GetInt("cm_id"), rec.GetInt("year")
	for _, c := range collections {
		if c.Id == target.Id || c.IsView() {
			continue
		}
		yearScoped := c.Fields.GetByName("year") != nil
		for _, f := range c.Fields {
			var query string
			params := dbx.Params{}
			switch field := f.(type) {
			case *core.RelationField:
				if field.CollectionId != target.Id {
					continue
				}
				params["id"] = rec.Id
				query = "SELECT 1 AS one FROM {{" + c.Name + "}} WHERE [[" + field.Name + "]] = {:id} LIMIT 1"
				if field.IsMultiple() {
					query = "SELECT 1 AS one FROM {{" + c.Name + "}}, json_each({{" + c.Name + "}}.[[" +
						field.Name + "]]) AS j WHERE j.value = {:id} LIMIT 1"
				}
			case *core.NumberField:
				if cmID <= 0 || !holdsCMIDFor(kind, c.Name, field.Name) {
					continue
				}
				params["cm"] = cmID
				query = "SELECT 1 AS one FROM {{" + c.Name + "}} WHERE [[" + field.Name + "]] = {:cm}"
				if yearScoped {
					params["year"] = year
					query += " AND [[year]] = {:year}"
				}
				query += " LIMIT 1"
			case *core.JSONField:
				// A JSON array of CampMinder ids (aid_applications.member_person_cm_ids).
				if cmID <= 0 || !holdsCMIDFor(kind, c.Name, field.Name) {
					continue
				}
				params["cm"] = cmID
				query = "SELECT 1 AS one FROM {{" + c.Name + "}}, json_each({{" + c.Name + "}}.[[" +
					field.Name + "]]) AS j WHERE j.value = {:cm}"
				if yearScoped {
					params["year"] = year
					query += " AND {{" + c.Name + "}}.[[year]] = {:year}"
				}
				query += " LIMIT 1"
			default:
				continue
			}
			found, qErr := anyRow(app, query, params)
			if qErr != nil {
				return "", fmt.Errorf("reading %s.%s: %w", c.Name, f.GetName(), qErr)
			}
			if found {
				return c.Name + "." + f.GetName(), nil
			}
		}
	}
	return "", nil
}
