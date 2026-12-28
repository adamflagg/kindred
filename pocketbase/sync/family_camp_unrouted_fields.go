package sync

import (
	"maps"
	"slices"
	"strings"
)

// Every Family Camp question loadFieldDefinitions admits is either routed to a
// column (routedFamilyCampFields) or listed as not used with a reason
// (notUsedFamilyCampFieldReasons). One in neither is a question CampMinder has
// added or renamed, and Sync warns about it by name (kindred#2624): until this
// existed, "nobody wants it" and "nobody noticed it" looked the same.
//
// Both are keyed by name, as the routing is. A question listed as not used that
// CampMinder renames shows up here on the next run. A routed one does not: it is
// known by its number (questionNames) and keeps its name here.

// routedFamilyCampFields names every question whose answer this sync stores.
//
// It declares the routing rather than doing it: the arms live in processAdults,
// processRegistrations, CollapseToHouseholdGrain and processMedical, and match
// by literal, by substring and by name list.
// TestRoutedFamilyCampFieldsEachReachAColumn runs every name here through those
// functions, so a name cannot stay listed after its arm goes.
var routedFamilyCampFields = map[string]bool{
	// processAdults
	"FAM CAMP Adult 1 Gender-Other":      true,
	"FAM CAMP Adult 2 Gender-Other":      true,
	"FAM Camp Adult 1-Pronouns other":    true,
	"Family Camp Adult 1":                true,
	"Family Camp Adult 1 Email":          true,
	"Family Camp Adult 1-Pronouns":       true,
	"Family Camp Adult 2":                true,
	"Family Camp Adult 2 Email":          true,
	"Family Camp Adult 2-Pronouns":       true,
	"Family Camp Adult 2-Pronouns Other": true,
	"Family Camp Adult 3":                true,
	"Family Camp Adult 4":                true,
	"Family Camp Adult 5":                true,
	"Family Camp DOB 1":                  true,
	"Family Camp DOB 2":                  true,
	"Family Camp Gender 1":               true,
	"Family Camp Gender 2":               true,
	"Family Camp-P1 First Name":          true,
	"Family Camp-P1 Last Name":           true,
	"Family Camp-P2 First Name":          true,
	"Family Camp-P2 Last Name":           true,
	"Family Camp-Relationship to 1":      true,
	"Family Camp-Relationship to 2":      true,

	// processRegistrations and CollapseToHouseholdGrain
	fieldAdultBathroom:                      true,
	fieldAdultCPAP:                          true,
	fieldAdultInfant:                        true,
	fieldAdultOptOut:                        true,
	fieldCovidBunkingRequests:               true,
	fieldFamCampCPAP:                        true,
	fieldFamCampOptOutVIP:                   true,
	fieldShareCabinsRegistration:            true,
	fieldShareComments:                      true,
	fieldSharedCabinForm:                    true,
	fieldFamCampBathroom:                    true,
	"FAM Camp-Accommodation":                true,
	fieldNameFamilyCampCabin:                true,
	fieldAdditionalAdults:                   true,
	"Family Camp-Anything else":             true,
	fieldFamilyCampCPAP:                     true,
	"Family Camp-Goals Attending":           true,
	"Family Camp-Special occasions":         true,
	"Family Camp-Trans ETA":                 true,
	"Family Camp-describe special occasion": true,
	"Housing Accommodation":                 true,
	"Housing Accomodation":                  true,
	fieldSharedRequest:                      true,

	// processMedical
	"Accommodation-Explain":          true,
	"Bathroom-Yes":                   true,
	"Family Camp-Physician":          true,
	"Family Camp-Physician If Yes":   true,
	"Family Camp-Special Needs":      true,
	"Family Camp-Special Needs Yes":  true,
	"Family Medical-Additional":      true,
	"Family Medical-Allergies":       true,
	"Family Medical-Allergy Info":    true,
	"Family Medical-CPAP Explain":    true,
	"Family Medical-Dietary Explain": true,
	"Family Medical-Dietary Needs":   true,
	"Housing Accommodation-Yes":      true,
	"Housing-Bathroom":               true,
}

// Reasons several questions share.
const (
	notUsedDayGroups     = "day groups are not planned in Kindred (owner, 2026-12-22)"
	notUsedNeverAnswered = "never answered in any season"
	notUsedSince2019     = "no answers since 2019"
	notUsedSince2020     = "no answers since 2020"
)

// notUsedFamilyCampFieldReasons names every admitted question this sync stores
// nowhere, and why. Its answers still reach the custom value tables, except
// where the reason says it is no longer collected.
//
// Add a name here only for a question somebody has decided about. To start using
// one, give it a routing arm and move it to routedFamilyCampFields.
var notUsedFamilyCampFieldReasons = map[string]string{
	// Read by another job or service, straight from the custom value tables.
	"FA-What Family Camp Program":      "read by financial_aid_applications",
	faFieldFamilyCampAmtRequested:      "read by financial_aid_applications",
	fieldNameReportableFamilyCampCabin: "read by lodging_assignments (cmIDReportableFamilyCampCabin)",
	"Family Camp-POC": "read by the financial aid intake (CAMPER_POC_FIELD_CM_ID); " +
		"stays collected (owner, 2026-12-22)",

	// Owner rulings.
	"Family Camp-Race": "no longer collected (owner, 2026-08-30); see uncollectedFieldCMIDs",
	"Family Camp-Share Cabin With": "left the application and still takes a rare later edit; " +
		"cabin requests from staff reach Kindred through Bunking Notes",
	"Family Camp-Day Group Request":       notUsedDayGroups,
	"Family Camp-Camper 1 Day Group":      notUsedDayGroups,
	"Family Camp-Camper 1 Day Group Name": notUsedDayGroups,
	"Family Camp-Camper 2 Day Group":      notUsedDayGroups,
	"Family Camp-Camper 2 Day Group Name": notUsedDayGroups,
	"Family Camp-Camper 3 Day Group":      notUsedDayGroups,
	"Family Camp-Camper 3 Day Group Name": notUsedDayGroups,
	"Family Camp-Camper 4 Day Group":      notUsedDayGroups,
	"Family Camp-Camper 4 Day Group Name": notUsedDayGroups,

	// Left the form, or never used.
	"CA-Register for Family Camp":    notUsedSince2019,
	"CA-Family Camp Comments":        notUsedSince2019,
	"CA-Family Camp Name 3":          notUsedNeverAnswered,
	"CA-Family Camp Gender 3":        notUsedNeverAnswered,
	"CA-Family Camp DOB 3":           notUsedNeverAnswered,
	"Family Camp-Goals Other":        "no answers since 2018",
	"Family Camp-Mobility":           notUsedNeverAnswered,
	"Family Camp-Mobility Explain":   "no answers since 2021",
	"Family Camp-Bus":                "asked for 2020 only",
	"Family Camp Bus-Explain":        "asked for 2020 only",
	"Staff- Family Camps 2020":       "a staff question, asked for 2020 only",
	"FAM CAMP-Share":                 notUsedNeverAnswered,
	"FAM CAMP-Share Cabin":           "tried in 2023 and replaced by FAM CAMP-Share Cabins",
	"Family Camp-Camper 1 Name":      notUsedSince2020,
	"Family Camp-Camper 2 Name":      notUsedSince2020,
	"Family Camp-Camper 3 Name":      notUsedSince2020,
	"Family Camp-Camper 4 Name":      notUsedSince2019,
	"Family Camp-Camper 5 Name":      notUsedNeverAnswered,
	"Family Camp-Camper 6 Name":      notUsedNeverAnswered,
	"Family Camp-Camper 7 Name":      notUsedNeverAnswered,
	"Family Camp-Camper 1 Bunk With": notUsedSince2020,
	"Family Camp-Camper 2 Bunk With": notUsedSince2020,
	"Family Camp-Camper 3 Bunk With": notUsedSince2020,
	"Family Camp-Camper 4 Bunk With": notUsedSince2019,
	"Family Camp-Camper 5 Bunk With": notUsedNeverAnswered,
	"Family Camp-Camper 6 Bunk With": notUsedNeverAnswered,
	"Family Camp-Camper 7 Bunk With": notUsedNeverAnswered,
	"Family Camp-Camper 1 Bunkmate":  notUsedSince2020,
	"Family Camp-Camper 2 Bunkmate":  notUsedSince2020,
	"Family Camp-Camper 3 Bunkmate":  "no answers since 2018",
	"Family Camp-Camper 4 Bunkmate":  notUsedNeverAnswered,
	"Family Camp-Camper 5 Bunkmate":  notUsedNeverAnswered,
	"Family Camp-Camper 6 Bunkmate":  notUsedNeverAnswered,
	"Family Camp-Camper 7 Bunkmate":  notUsedNeverAnswered,
}

// unexplainedFamilyCampFields returns the admitted questions that are neither
// routed nor listed as not used, sorted and without repeats. fieldNames is
// loadFieldDefinitions' map, definition id to name.
func unexplainedFamilyCampFields(fieldNames map[string]string) []string {
	unexplained := make(map[string]bool)
	for _, name := range fieldNames {
		if _, listed := notUsedFamilyCampFieldReasons[name]; !listed && !routedFamilyCampFields[name] {
			unexplained[name] = true
		}
	}
	return slices.Sorted(maps.Keys(unexplained))
}

// countUnlistedAnswer adds a non-blank answer to one of the unlisted questions to
// Stats.SkippedValues (kindred#2625). Both loaders call it before they drop
// anything, so an answer from a person with no household still counts: what
// matters is that CampMinder asks something Kindred does not know.
// It sees only what loadFieldDefinitions admits: a question renamed to a name
// without the Family Camp wording, and not admitted by cm_id, is not counted.
//
// Questions listed as not used are deliberately left out, though the other jobs
// that set SkippedValues count their retired ones. Families still answer some of
// these, so counting them would hide a new question in a number that is never
// zero.
func (s *FamilyCampDerivedSync) countUnlistedAnswer(unlisted []string, fieldName, value string) {
	if strings.TrimSpace(value) != "" && slices.Contains(unlisted, fieldName) {
		s.Stats.SkippedValues++
	}
}
