package sync

import (
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// CampMinder financial categories whose postings are aid (campership design §6.4):
// "Financial Assistance" and a family-incentive category. Stable CampMinder ids.
const (
	aidCategoryFinancialAssistance = 3840
	aidCategoryFamilyIncentive     = 19616
)

// aidCohort is who the bounded daily custom-values pass keeps fresh for financial aid in
// season N (design §6.4). FA answers are CampMinder custom fields, served one person per
// call, so they ride on that pass instead of a job of their own.
type aidCohort struct {
	personCMIDs    []int
	householdCMIDs []int
}

// loadAidCohort returns season N's aid cohort:
//   - persons: every season-N person with an application marked is_applicant for N, or
//     named on an aid posting (categories 3840/19616) in N or N+1, or in a household named
//     on one (most aid postings carry a household but no person), or holding a stored
//     non-blank SEASONAL aid-form answer (an FA-/CA-/WW- field) for N, even one that does not yet
//     make them an applicant: a brand-new applicant's first answers reach the store through this
//     pass, and until then they are on no application row at all (IN-6);
//   - households: those posting households plus the households of the cohort's persons.
//
// Only ids with a season-N record are returned, because the pass stores values against
// season-N rows. A family new in N+1 joins once the season rolls over.
func loadAidCohort(app core.App, year int) (aidCohort, error) {
	direct := map[int]bool{}
	postingHouseholds := map[int]bool{}

	apps, err := app.FindRecordsByFilter("financial_aid_applications",
		fmt.Sprintf("year = %d && is_applicant = true", year), "", 0, 0)
	if err != nil {
		return aidCohort{}, fmt.Errorf("aid cohort: reading applications: %w", err)
	}
	for _, r := range apps {
		if id := r.GetInt("person_id"); id > 0 {
			direct[id] = true
		}
	}

	postings, err := app.FindRecordsByFilter("financial_transactions", fmt.Sprintf(
		"(year = %d || year = %d) && (financial_category_cm_id = %d || financial_category_cm_id = %d)",
		year, year+1, aidCategoryFinancialAssistance, aidCategoryFamilyIncentive), "", 0, 0)
	if err != nil {
		return aidCohort{}, fmt.Errorf("aid cohort: reading aid postings: %w", err)
	}
	for _, r := range postings {
		if id := r.GetInt("person_cm_id"); id > 0 {
			direct[id] = true
		}
		if id := r.GetInt("household_cm_id"); id > 0 {
			postingHouseholds[id] = true
		}
	}

	answered, err := loadSeasonalAidAnswerOwners(app, year)
	if err != nil {
		return aidCohort{}, err
	}

	// Live rows only (OD-08): a retired household or person is not asked of CampMinder again.
	yearFilter := liveRowsFilter(fmt.Sprintf("year = %d", year))
	households, err := app.FindRecordsByFilter("households", yearFilter, "", 0, 0)
	if err != nil {
		return aidCohort{}, fmt.Errorf("aid cohort: reading households: %w", err)
	}
	seasonHouseholds := make(map[int]bool, len(households))
	for _, h := range households {
		seasonHouseholds[h.GetInt("cm_id")] = true
	}

	persons, err := app.FindRecordsByFilter("persons", yearFilter, "", 0, 0)
	if err != nil {
		return aidCohort{}, fmt.Errorf("aid cohort: reading persons: %w", err)
	}
	personSet := map[int]bool{}
	householdSet := map[int]bool{}
	for id := range postingHouseholds {
		if seasonHouseholds[id] {
			householdSet[id] = true
		}
	}
	for _, p := range persons {
		cmID, hh := p.GetInt("cm_id"), p.GetInt("household_id")
		if cmID <= 0 || (!direct[cmID] && !postingHouseholds[hh] && !answered[p.Id]) {
			continue
		}
		personSet[cmID] = true
		if hh > 0 && seasonHouseholds[hh] {
			householdSet[hh] = true
		}
	}

	cohort := aidCohort{personCMIDs: sortedIDs(personSet), householdCMIDs: sortedIDs(householdSet)}
	slog.Debug("Resolved aid cohort", "year", year,
		"persons", len(cohort.personCMIDs), "households", len(cohort.householdCMIDs))
	return cohort, nil
}

// loadSeasonalAidAnswerOwners returns the PocketBase ids of persons holding a stored, non-blank
// seasonal aid-form answer for the year. Carry-over (non-seasonal) answers are left out: they
// are typed years ago and say nothing about this season. isFAFieldName is the same admission the
// applications mirror uses, so the two cannot disagree on what an aid field is.
func loadSeasonalAidAnswerOwners(app core.App, year int) (map[string]bool, error) {
	defs, err := app.FindRecordsByFilter("custom_field_defs", "is_seasonal = true", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("aid cohort: reading field definitions: %w", err)
	}
	var clauses []string
	params := dbx.Params{}
	for _, d := range defs {
		if isFAFieldName(normalizeFieldName(d.GetString("name"))) {
			key := fmt.Sprintf("d%d", len(clauses))
			clauses = append(clauses, "field_definition = {:"+key+"}")
			params[key] = d.Id
		}
	}
	owners := map[string]bool{}
	if len(clauses) == 0 {
		return owners, nil
	}
	values, err := app.FindRecordsByFilter("person_custom_values",
		fmt.Sprintf("year = %d && value != '' && (%s)", year, strings.Join(clauses, " || ")), "", 0, 0, params)
	if err != nil {
		return nil, fmt.Errorf("aid cohort: reading aid answers: %w", err)
	}
	for _, v := range values {
		if id := v.GetString("person"); id != "" {
			owners[id] = true
		}
	}
	return owners, nil
}

func sortedIDs(set map[int]bool) []int {
	out := make([]int, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	slices.Sort(out)
	return out
}

// unionCMIDs returns a followed by the ids of b that a lacks, in first-seen order.
func unionCMIDs(a, b []int) []int {
	seen := make(map[int]bool, len(a)+len(b))
	out := make([]int, 0, len(a)+len(b))
	for _, ids := range [][]int{a, b} {
		for _, id := range ids {
			if !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
		}
	}
	return out
}

// withAidCohort widens the bounded daily pass's family-camp cohort by the aid cohort
// (design §6.4). pick selects the person or household half. If the aid half cannot be
// read, it is logged and the family-camp cohort is returned alone: that half feeds the
// weekend board and must not go stale because the aid half failed.
func withAidCohort(app core.App, year int, job string, base []int, pick func(aidCohort) []int) []int {
	cohort, err := loadAidCohort(app, year)
	if err != nil {
		slog.Error("Aid cohort unavailable; the daily targeted pass covers its family-camp cohort only",
			"job", job, "year", year, "error", err)
		return base
	}
	return unionCMIDs(base, pick(cohort))
}
