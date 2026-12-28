package sync

import "github.com/pocketbase/pocketbase/core"

// questionNames is every CampMinder question the pages get through a job or a query that routes by
// name: its number in CampMinder (custom_field_defs.cm_id, the same in every season) and the name
// Kindred's code knows it by. So a question reworded in CampMinder keeps its column (kindred#3710).
//
// A wrong number fills a column with another question's answers and nothing complains, so
// question_numbers_test.go holds each one to the stored definition. A new question needs a line here
// and one in testdata/question_numbers.txt, copied from custom_field_defs.
//
// The questions that only fill Google Sheets tabs are still found by name (camper_dietary,
// camper_transportation, household_demographics, quest_registrations and the staff jobs).
var questionNames = withLodgingRequestNames(map[int]string{
	// Family Camp's form (family_camp_derived). Its housing requests come from lodgingRequestFields.
	cmIDFamilyCampCabin: fieldNameFamilyCampCabin,

	34160:  "Family Camp-P1 First Name",
	34161:  "Family Camp-P2 First Name",
	34163:  "Family Camp Gender 1",
	34164:  "Family Camp Gender 2",
	34166:  "Family Camp DOB 1",
	34167:  "Family Camp DOB 2",
	36523:  "Family Camp-Relationship to 1",
	36524:  "Family Camp-Relationship to 2",
	36526:  "Family Camp-Goals Attending",
	36528:  "Family Camp-Anything else",
	36529:  "Family Camp-Trans ETA",
	36870:  "Family Medical-Allergies",
	36871:  "Family Medical-Allergy Info",
	36872:  "Family Medical-Dietary Needs",
	36873:  "Family Medical-Dietary Explain",
	36874:  "Family Medical-Additional",
	39680:  "Family Camp-Physician",
	39681:  "Family Camp-Physician If Yes",
	60413:  "Family Camp-Special occasions",
	60414:  "Family Camp-describe special occasion",
	171578: "Family Medical-CPAP Explain",
	182696: "Family Camp-Special Needs",
	182698: "Family Camp-Special Needs Yes",
	216785: "Family Camp-P1 Last Name",
	216786: "Family Camp-P2 Last Name",
	219270: "Family Camp Adult 1",
	219271: "Family Camp Adult 2",
	219272: "Family Camp Adult 3",
	221653: "Family Camp Adult 4",
	221654: "Family Camp Adult 5",
	223999: "FAM Camp-Accommodation",
	224590: "Family Camp Adult 2 Email",
	224591: "Family Camp Adult 1 Email",
	224987: "Accommodation-Explain",
	240871: "FAM CAMP Adult 1 Gender-Other",
	240872: "FAM CAMP Adult 2 Gender-Other",
	241038: "Family Camp Adult 1-Pronouns",
	241039: "Family Camp Adult 2-Pronouns",
	241040: "FAM Camp Adult 1-Pronouns other",
	241042: "Family Camp Adult 2-Pronouns Other",
	274054: "Bathroom-Yes",
	274055: "Housing Accomodation",
	274057: "Housing Accommodation",
	274058: "Housing Accommodation-Yes",
	274059: "Housing-Bathroom",

	// The financial aid form (financial_aid_applications)
	cmIDCAFinancialAssistanceAmount: faFieldCAFinancialAssistanceAmount,
	cmIDWWFinancialAssistanceAmount: faFieldWWFinancialAssistanceAmount,

	28905:  "CA-FinancialAssistanceInterest",
	31664:  "FA-Contact Parent Name",
	31665:  "FA-Contact Parent Address",
	31666:  "FA-Contact Parent Phone",
	31667:  "FA-Contact Parent Email",
	31668:  "FA-How many sessions",
	31670:  "FA-Number of Children in Fam",
	31671:  "FA-Child Affiliated Synagogue",
	31672:  "FA-Affiliated with JCC",
	31673:  "FA-Children Jewish Day School",
	31674:  "FA-Contact Parent Marital Stat",
	31675:  "FA-Contact Parent Jewish",
	31676:  "FA-Contact parent city",
	31677:  "FA-Contact Parent State",
	31678:  "FA-Contact Parent Zip",
	31679:  "FA-Contact Parent Country",
	31680:  "FA-Parent 2 Name",
	31681:  "FA-Parent 2 Marital Status",
	31682:  "FA-Parent 2 Jewish",
	31683:  "FA-Total Gross Pre-Tax Income",
	31684:  "FA-Total Adjusted Gross Income",
	31685:  "FA-Total Exemptions",
	31686:  "FA-Expected Gross Pre-Tax Inco",
	31687:  "FA-Do parents own a home?",
	31688:  "FA-Non-retirement savings",
	31689:  "FA-Amt in retirement accounts",
	31690:  "FA-Special Financial Circumsta",
	31691:  "FA-Applicant Signature",
	33607:  "FA-Total Mortgage/RentExpenses",
	33609:  "FA-TotaExpectedMedicalExpenses",
	33610:  "FA-Total Expected Edu Expenses",
	38475:  "Summer/Quest: Amt Requested",
	38476:  "Family Camp: Amt Requested",
	51006:  "Fa-Contact Parent Last Name",
	51008:  "FA-What Program",
	51023:  "FA-What Family Camp Program",
	78044:  "CA-Donation amount",
	78046:  "CA-Donation other",
	115278: "B'nai Mitzvah: Amt Requested",
	143349: "FA-What Bar and Bat Mitzvah",
	160333: "FA-Unemployment",
	160334: "FA-Fire",
	160335: "FA-Single Parent",
	177211: "FA-OneHappy Camper",
	177212: "FA-SynagogueGrant",
	177213: "FA-StudentDebt",
	177258: "FA-confirmpretax income",
	177823: "FA-ComfirmationRequestedAmount",
	178090: "FA-Russian",
	194406: "FA-still unemployed",
	194407: "FA-COVIDchild care",
	194408: "FA-COVIDchidcare amount",
	194409: "FA-COVIDexpenses",
	194410: "FA-COVIDexpenses amount",
	194411: "FA-COVIDexpenses additional",
	194412: "FA-Gov Subsidies",
	194413: "FA-Gov Subsidies Detail",
	194414: "FA-FireYes/No",
	194415: "FA-Fire Detail",
	209086: "WW-FA",
	209095: "WW-Donation Amount",
	209096: "WW-Donation Amount Other",
	212915: "FA-Other financial support",
	212924: "FA-Number of Programs",
	212925: "FA-Camper Name",
	212930: "FA-Other Support Amount",
	213010: "FA-Total Rent",
	274085: "FA-Financial Support",
	274086: "FA-Other Support Expectations",

	// Geo Data (normalize_geographic)
	congregationQuestionCMID: congregationQuestion,

	// Analytics only (api/services/metrics_repository.py)
	209430: "Total Adults-FC",
})

func withLodgingRequestNames(names map[int]string) map[int]string {
	for _, f := range lodgingRequestFields {
		names[f.CMID] = f.Name
	}
	return names
}

// questionName is the name Kindred's code knows a stored question by: the one beside its number in
// questionNames, whatever CampMinder calls it today. For a number not in there it is CampMinder's own
// name, so a question deleted in CampMinder and made again under the old name is still found.
func questionName(def *core.Record) string {
	if name, ok := questionNames[def.GetInt("cm_id")]; ok {
		return name
	}
	return normalizeFieldName(def.GetString("name"))
}
