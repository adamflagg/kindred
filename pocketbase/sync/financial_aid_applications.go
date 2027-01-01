package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/camp/kindred/pocketbase/aidform"
	"github.com/pocketbase/pocketbase/core"
)

// serviceNameFinancialAidApplications is the canonical name for this sync service
const serviceNameFinancialAidApplications = "financial_aid_applications"

// FA field name constants to avoid magic strings (goconst)
const (
	faFieldCAFinancialAssistanceInterest = "CA-FinancialAssistanceInterest"
	faFieldCAFinancialAssistanceAmount   = "CA-FinancialAssistanceAmount"
	faFieldCADonationAmount              = "CA-Donation amount"
	faFieldCADonationOther               = "CA-Donation other"
	faFieldSummerQuestAmtRequested       = "Summer/Quest: Amt Requested"
	faFieldFamilyCampAmtRequested        = "Family Camp: Amt Requested"
	faFieldBnaiMitzvahAmtRequested       = "B'nai Mitzvah: Amt Requested"
	// WW- fields are the adult weekends' equivalent of the CA- interest
	// indicators above -- same four-question shape (interest /
	// registration-time amount request / donation amount / donation other),
	// routed to the same four program-neutral columns. See kindred#2436.
	faFieldWWFinancialAssistanceInterest = "WW-FA"
	faFieldWWFinancialAssistanceAmount   = "WW-FA Amount"
	faFieldWWDonationAmount              = "WW-Donation Amount"
	faFieldWWDonationOther               = "WW-Donation Amount Other"
	// Boolean string parsing constants (shared with other sync files)
	boolYes = "yes"
)

// faReportedIncomeColumns maps the four income answers whose BLANK must stay
// distinguishable from a reported 0 (design §2 item 22) to their mirror columns.
// Every other number keeps "blank counts as 0" (the calculator's contract).
var faReportedIncomeColumns = map[string]string{
	"FA-Total Gross Pre-Tax Income":  "total_gross_income",
	"FA-Expected Gross Pre-Tax Inco": "expected_gross_income",
	"FA-Total Adjusted Gross Income": "total_adjusted_income",
	"FA-confirmpretax income":        "income_confirmed",
}

// FinancialAidApplicationsSync computes derived financial aid applications from custom values.
// This service reads from person_custom_values (FA- and CA- prefixed fields)
// and populates the financial_aid_applications table.
//
// Unlike CampMinder API syncs, this doesn't call external APIs - it computes
// derived/aggregated data from existing PocketBase records.
type FinancialAidApplicationsSync struct {
	App            core.App
	Year           int  // Year to compute for (0 = current year from env)
	DryRun         bool // Dry run mode (compute but don't write)
	Debug          bool // Enable verbose debug logging
	Stats          Stats
	SyncSuccessful bool

	// IntakeTrigger rebuilds campership intake after a successful non-dry-run
	// write (sub-project 5). Production sets TriggerFinancialAidIntake; nil skips.
	IntakeTrigger func(ctx context.Context, year int) error

	// keepOrphans makes the sweep keep every row for the run and log how many it
	// kept: a run of a closed season, whose FA- answers are kept too
	// (keepOrphansForReplay, replay_orphans.go, NOD-DB-6 = A).
	keepOrphans bool
	// closedSeason is set by Sync from the year it runs for (isClosedSeason) and
	// keeps the sweep the same way, on the paths that run an instance no replay
	// switched (the Manage > Sync card, Run Phase transform). Reset every Sync.
	closedSeason bool
	// Season, when a test pins it, stands in for the primary in the closed-season
	// check (as AidPostingsSync.Season does); 0 resolves it from the clock.
	Season int
}

// seasonClosed is isClosedSeason for this run, with Season standing in for the primary when set.
func (s *FinancialAidApplicationsSync) seasonClosed(year int) bool {
	if s.Season != 0 {
		return isClosedSeasonFor(year, s.Season)
	}
	return isClosedSeason(year, nowFn())
}

// keepOrphansForReplay makes a closed-season run keep and count this job's orphans.
func (s *FinancialAidApplicationsSync) keepOrphansForReplay() { s.keepOrphans = true }

// NewFinancialAidApplicationsSync creates a new financial aid applications sync service
func NewFinancialAidApplicationsSync(app core.App) *FinancialAidApplicationsSync {
	return &FinancialAidApplicationsSync{
		App:    app,
		Year:   0,
		DryRun: false,
	}
}

// GetStats returns the current stats
func (s *FinancialAidApplicationsSync) GetStats() Stats {
	return s.Stats
}

// SetDebug enables or disables debug logging
func (s *FinancialAidApplicationsSync) SetDebug(debug bool) {
	s.Debug = debug
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (s *FinancialAidApplicationsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// SetYear sets the year for this sync service
func (s *FinancialAidApplicationsSync) SetYear(year int) {
	s.Year = year
}

// DebugLog logs a message at INFO level only when Debug is enabled
func (s *FinancialAidApplicationsSync) DebugLog(msg string, args ...any) {
	if s.Debug {
		slog.Info(msg, args...)
	}
}

// faApplicationData holds extracted financial aid application information
type faApplicationData struct {
	personPBID    string
	householdPBID string
	personCMID    int

	// Interest indicators
	interestExpressed         bool
	donationPreference        string
	donationOther             string
	registrationRequestAmount float64

	// The same ask, one pair per program (IN-BUCKETS, owner 2026-10-28): the camper registration form's CA- answers
	// and the adult-weekend form's WW- answers. The legacy pair above takes both, first value wins, and stays as it
	// is for 2026 and back-compat; aid intake's 2027-on readers take these.
	camperInterestExpressed               bool
	camperRegistrationRequestAmount       float64
	adultWeekendInterestExpressed         bool
	adultWeekendRegistrationRequestAmount float64

	// Contact Parent 1
	contactFirstName     string
	contactLastName      string
	contactEmail         string
	contactPhone         string
	contactAddress       string
	contactCity          string
	contactState         string
	contactZip           string
	contactCountry       string
	contactMaritalStatus string
	contactJewish        string

	// Parent 2
	parent2Name          string
	parent2MaritalStatus string
	parent2Jewish        string

	// Financial - Income
	totalGrossIncome    float64
	expectedGrossIncome float64
	totalAdjustedIncome float64
	totalExemptions     float64
	unemployment        bool
	stillUnemployed     bool

	// Financial - Assets
	nonRetirementSavings float64
	retirementAccounts   float64
	studentDebt          float64
	ownsHome             bool

	// Financial - Expenses
	totalMedicalExpenses float64
	totalEduExpenses     float64
	totalHousingExpenses float64
	totalRent            float64

	// countNotes holds a note per count column (num_children, num_programs) whose CampMinder
	// answer was past the column's limit, or no number at all, and was read as unknown (0).
	countNotes map[string]string

	// Family Info
	numChildren          int
	singleParent         bool
	camperName           string
	specialCircumstances string

	// Jewish Affiliations
	affiliatedJCC            bool
	childAffiliatedSynagogue string
	childrenJewishDaySchool  string
	russianSpeaking          bool

	// Government/External Aid
	govSubsidies             bool
	govSubsidiesDetail       string
	synagogueGrant           string
	oneHappyCamper           string
	otherFinancialSupport    string
	otherSupportAmount       float64
	otherSupportExpectations string
	financialSupport         string

	// Program Requests
	summerProgram         string
	summerAmountRequested float64
	fcProgram             string
	fcAmountRequested     float64
	tbmProgram            string
	tbmAmountRequested    float64
	numPrograms           int
	numSessions           int

	// COVID/Disaster
	covidChildcare          bool
	covidChildcareAmount    float64
	covidExpenses           string
	covidExpensesAdditional string
	covidExpensesAmount     float64
	fire                    string
	fireAffected            bool
	fireDetail              string

	// Admin/Status
	depositPaidAdult   float64
	applicantSignature string
	incomeConfirmed    float64
	amountConfirmed    bool

	// is_applicant is true once the row has at least one seasonal answer that
	// countsAsAidAnswer accepts (design §6.4). Donation-only and carry-over-only
	// rows stay false.
	isApplicant bool

	// carryoverUpdated maps a non-seasonal ("carry-over") CampMinder field name to the
	// date part of its person_custom_values.last_updated. See stampCarryover.
	carryoverUpdated map[string]string

	// reportedIncome holds the mirror columns in faReportedIncomeColumns whose
	// CampMinder answer was non-blank and numeric, 0 included.
	reportedIncome map[string]bool
}

// Sync executes the financial aid applications computation
func (s *FinancialAidApplicationsSync) Sync(ctx context.Context) error {
	s.Stats = Stats{}
	s.SyncSuccessful = false

	// Determine year
	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	// Validate year
	if year < 2017 || year > 2050 {
		return fmt.Errorf("invalid year %d: must be between 2017 and 2050", year)
	}
	s.closedSeason = s.seasonClosed(year)

	slog.Info("Starting financial aid applications computation",
		"year", year,
		"dry_run", s.DryRun,
	)

	// Step 1: Build field name mapping (field_definition PB ID -> field name)
	fieldNameMap, err := s.loadFieldDefinitions(ctx)
	if err != nil {
		return fmt.Errorf("loading field definitions: %w", err)
	}
	slog.Info("Loaded field definitions", "count", len(fieldNameMap))

	// Step 2: Load person info (person PB ID -> person data including household)
	personInfo, err := s.loadPersonInfo(ctx, year)
	if err != nil {
		return fmt.Errorf("loading person info: %w", err)
	}
	slog.Info("Loaded person info", "count", len(personInfo))

	// Step 3: Load person custom values
	personValues, err := s.loadPersonCustomValues(ctx, year, fieldNameMap)
	if err != nil {
		return fmt.Errorf("loading person custom values: %w", err)
	}
	slog.Info("Loaded person custom values", "count", len(personValues))

	// Step 4: Process applications
	applications := s.processApplications(personValues, personInfo)
	slog.Info("Processed applications", "rows", len(applications), "applicants", countApplicants(applications))

	if s.DryRun && !s.closedSeason {
		slog.Info("Dry run mode - computed but not writing",
			"applications", len(applications),
		)
		s.Stats.Created = len(applications)
		s.SyncSuccessful = true
		return nil
	}

	// Step 5: Upsert, then sweep this season's rows whose person has no FA answer left.
	//
	// A closed season's DRY run gets here too, because its forecast has to be the diff the real
	// run would make: the rows it would create and the stored rows it would leave as they are
	// (closed_season_create_only.go). upsertApplications writes nothing on a dry run.
	existingMap, err := s.loadExistingApplications(ctx, year)
	if err != nil {
		return fmt.Errorf("loading existing applications: %w", err)
	}
	created, updated, errs := s.upsertApplications(ctx, applications, year, existingMap)
	s.Stats.Created = created
	s.Stats.Updated = updated
	s.Stats.Errors = errs
	// The writes stop quietly when the run is cancelled or out of time. Nothing below may run on
	// rows that are not all written: not the sweep, the ask history or the intake rebuild.
	if ctxErr := ctx.Err(); ctxErr != nil {
		if !s.DryRun && (created > 0 || updated > 0) {
			if cpErr := s.forceWALCheckpoint(); cpErr != nil {
				slog.Warn("WAL checkpoint failed", "error", cpErr)
			}
		}
		return fmt.Errorf("writing financial aid applications interrupted: %w", ctxErr)
	}
	s.SyncSuccessful = true
	if s.closedSeason {
		logClosedSeasonUpdatesLeft(serviceNameFinancialAidApplications, year, s.Stats.WouldUpdate)
	}
	computed := make(map[string]bool, len(applications))
	for _, a := range applications {
		computed[a.personPBID] = true
	}
	if s.DryRun {
		// Only a closed season's dry run gets here. Its sweep keeps every row, so running it
		// deletes nothing, but it judges the guard as the real run will: a collapsed computed set
		// fails the dry run too. Nothing past it is a forecast (the intake rebuild writes).
		_, sweepErr := s.deleteOrphans(existingMap, computed, year)
		slog.Info("Dry run mode - computed but not writing",
			"applications", len(applications),
			"would_create", created,
			"would_update", s.Stats.WouldUpdate,
		)
		if sweepErr != nil {
			return wrapOrphanSweepError(sweepErr)
		}
		return nil
	}
	deleted, sweepErr := s.deleteOrphans(existingMap, computed, year)
	s.Stats.Deleted = deleted

	// Checkpoint before the error return below: the upsert has already written.
	if s.Stats.Created > 0 || s.Stats.Updated > 0 || s.Stats.Deleted > 0 {
		if err := s.forceWALCheckpoint(); err != nil {
			slog.Warn("WAL checkpoint failed", "error", err)
		}
	}
	if sweepErr != nil {
		return wrapOrphanSweepError(sweepErr)
	}

	// Seed and heal the registration-ask history before intake runs, so the newest history
	// row always equals today's slot. Non-critical: a failure is logged, the job carries on.
	if err := s.reconcileAskHistory(ctx, year, personInfo); err != nil {
		slog.Warn("Registration ask history reconcile failed", "year", year, "error", err)
	}

	// Neither the sweep nor the ask history reports a stop, and the intake call cannot run on a
	// context that has ended.
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("financial aid applications interrupted before the intake rebuild: %w", err)
	}
	s.runIntakeTrigger(ctx, year)

	slog.Info("Financial aid applications computation completed",
		"year", year,
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"deleted", s.Stats.Deleted,
		"errors", s.Stats.Errors,
	)

	return nil
}

// faFieldDef is one admitted FA field definition: its trimmed CampMinder name and whether
// CampMinder asks it every season. A non-seasonal answer is carried over from whenever the
// family last typed it.
type faFieldDef struct {
	name     string
	seasonal bool
}

// countApplicants counts how many computed rows have at least one seasonal aid answer.
func countApplicants(apps []*faApplicationData) int {
	n := 0
	for _, a := range apps {
		if a.isApplicant {
			n++
		}
	}
	return n
}

// loadFieldDefinitions builds a map of field_definition PB ID -> faFieldDef
func (s *FinancialAidApplicationsSync) loadFieldDefinitions(_ context.Context) (map[string]faFieldDef, error) {
	result := make(map[string]faFieldDef)

	// Query all field definitions
	records, err := s.App.FindRecordsByFilter("custom_field_defs", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("querying field definitions: %w", err)
	}

	for _, record := range records {
		name := questionName(record)
		if isFAFieldName(name) {
			result[record.Id] = faFieldDef{name: name, seasonal: record.GetBool("is_seasonal")}
		}
	}

	return result, nil
}

// isFAFieldName checks if a field name is related to financial aid
func isFAFieldName(name string) bool {
	// FA- prefix (standard financial aid fields)
	if len(name) >= 3 && (name[:3] == "FA-" || name[:3] == "Fa-") {
		return true
	}

	// CA- prefix for financial assistance interest/amount only
	if len(name) >= 3 && name[:3] == "CA-" {
		if name == faFieldCAFinancialAssistanceInterest ||
			name == faFieldCAFinancialAssistanceAmount ||
			name == faFieldCADonationAmount ||
			name == faFieldCADonationOther {
			return true
		}
		return false
	}

	// WW- prefix: the adult weekends' equivalent of the CA- interest
	// indicators, same fixed allowlist shape (kindred#2436).
	if len(name) >= 3 && name[:3] == "WW-" {
		if name == faFieldWWFinancialAssistanceInterest ||
			name == faFieldWWFinancialAssistanceAmount ||
			name == faFieldWWDonationAmount ||
			name == faFieldWWDonationOther {
			return true
		}
		return false
	}

	// Special amount requested fields without FA- prefix
	if name == faFieldSummerQuestAmtRequested ||
		name == faFieldFamilyCampAmtRequested ||
		name == faFieldBnaiMitzvahAmtRequested {
		return true
	}

	return false
}

// personInfoEntry holds loaded person information
type personInfoEntry struct {
	pbID        string
	cmID        int
	householdID string
}

// loadPersonInfo loads person info for the year
func (s *FinancialAidApplicationsSync) loadPersonInfo(
	ctx context.Context, year int,
) (map[string]*personInfoEntry, error) {
	result := make(map[string]*personInfoEntry)

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := s.App.FindRecordsByFilter("persons", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying persons page %d: %w", page, err)
		}

		for _, record := range records {
			result[record.Id] = &personInfoEntry{
				pbID:        record.Id,
				cmID:        record.GetInt("cm_id"),
				householdID: record.GetString("household"),
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return result, nil
}

// faCustomValueEntry represents a loaded FA custom value
type faCustomValueEntry struct {
	personPBID  string
	fieldName   string
	value       string
	seasonal    bool
	lastUpdated string
}

// loadPersonCustomValues loads person custom values for FA fields
func (s *FinancialAidApplicationsSync) loadPersonCustomValues(
	ctx context.Context, year int, fieldDefs map[string]faFieldDef,
) ([]faCustomValueEntry, error) {
	var result []faCustomValueEntry

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := s.App.FindRecordsByFilter("person_custom_values", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying person custom values page %d: %w", page, err)
		}

		for _, record := range records {
			fieldDefID := record.GetString("field_definition")
			def, ok := fieldDefs[fieldDefID]
			if !ok {
				continue // Not an FA field
			}

			personID := record.GetString("person")
			value := record.GetString("value")

			if personID != "" && value != "" {
				result = append(result, faCustomValueEntry{
					personPBID:  personID,
					fieldName:   def.name,
					value:       value,
					seasonal:    def.seasonal,
					lastUpdated: record.GetString("last_updated"),
				})
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return result, nil
}

// processApplications extracts application data from custom values
func (s *FinancialAidApplicationsSync) processApplications(
	values []faCustomValueEntry, personInfo map[string]*personInfoEntry,
) []*faApplicationData {
	// Map: person PB ID -> application data
	appMap := make(map[string]*faApplicationData)

	for _, v := range values {
		info := personInfo[v.personPBID]
		if info == nil {
			continue // Person not found (shouldn't happen)
		}

		if appMap[v.personPBID] == nil {
			appMap[v.personPBID] = &faApplicationData{
				personPBID:    v.personPBID,
				householdPBID: info.householdID,
				personCMID:    info.cmID,
			}
		}

		app := appMap[v.personPBID]
		s.mapFieldToApplication(app, v.fieldName, v.value)
		app.noteReportedIncome(v.fieldName, v.value)

		if !v.seasonal {
			app.stampCarryover(v.fieldName, v.lastUpdated)
			continue
		}
		if countsAsAidAnswer(v.fieldName, v.value) {
			app.isApplicant = true
		}
	}

	// Convert map to slice (preallocate for efficiency)
	result := make([]*faApplicationData, 0, len(appMap))
	for _, app := range appMap {
		for column, note := range app.countNotes {
			slog.Warn("Aid form count not read; taken as unknown, row kept",
				"person", app.personPBID, "column", column, "note", note)
		}
		result = append(result, app)
	}

	return result
}

// faMaxPrograms is the maximum of num_programs and num_sessions (migration 1500000036).
const faMaxPrograms = 20

// boundedCount reads a count answer. One past the column's limit is a typo (a year or a dollar
// figure typed into the field), and the collection would refuse the whole row for it. Same rule as
// aidform.ParseCount (NOD-DB-2): read it as unknown, 0, and keep the row. The note is log-only
// here: the mirror table has no notes column (see processApplications).
func (app *faApplicationData) boundedCount(column, value string, limit int) int {
	n := parseNumberValue(value)
	if aidform.CountInRange(n, limit) {
		delete(app.countNotes, column) // a later in-range answer supersedes an earlier typo
		return int(n)
	}
	if app.countNotes == nil {
		app.countNotes = map[string]string{}
	}
	app.countNotes[column] = aidform.NoteCountOutOfRange + ": " + strings.TrimSpace(value)
	return 0
}

// childrenCount reads the children answer as the adult aid form's is read (aidform.ParseCount:
// "two", "1 child"), and as a plain number where that knows nothing ("3.5"). An answer neither
// reads is unknown, 0, with a note. The note leaves the answer out: families type addresses here.
func (app *faApplicationData) childrenCount(value string) int {
	const column = "num_children"
	if n, known, _ := aidform.ParseCount(value); known {
		delete(app.countNotes, column)
		return n
	}
	if _, isNumber := parseNumber(value); !isNumber && strings.TrimSpace(value) != "" {
		if app.countNotes == nil {
			app.countNotes = map[string]string{}
		}
		app.countNotes[column] = aidform.NoteNotNumber
		return 0
	}
	return app.boundedCount(column, value, aidform.MaxCount)
}

// mapFieldToApplication maps a field value to the application data structure
func (s *FinancialAidApplicationsSync) mapFieldToApplication(app *faApplicationData, fieldName, value string) {
	// Only set if not already set (first non-empty wins for deduplication)
	switch fieldName {
	// Interest indicators (CA- prefix)
	case faFieldCAFinancialAssistanceInterest:
		if !app.interestExpressed {
			app.interestExpressed = hasInterestExpressed(value)
		}
		if !app.camperInterestExpressed {
			app.camperInterestExpressed = hasInterestExpressed(value)
		}
	case faFieldCAFinancialAssistanceAmount:
		if app.registrationRequestAmount == 0 {
			app.registrationRequestAmount = parseNumberValue(value)
		}
		if app.camperRegistrationRequestAmount == 0 {
			app.camperRegistrationRequestAmount = parseNumberValue(value)
		}
	case faFieldCADonationAmount:
		if app.donationPreference == "" {
			app.donationPreference = value
		}
	case faFieldCADonationOther:
		if app.donationOther == "" {
			app.donationOther = value
		}

	// Interest indicators (WW- prefix, adult weekends -- kindred#2436). Same
	// four program-neutral legacy columns as the CA- arms above: a WW- answer
	// only ever lands on the row for the adult who filled out that form. The
	// ask also keeps its own adult-weekend pair (IN-BUCKETS), so a CA- answer
	// on the same row cannot hide it.
	case faFieldWWFinancialAssistanceInterest:
		if !app.interestExpressed {
			app.interestExpressed = hasInterestExpressed(value)
		}
		if !app.adultWeekendInterestExpressed {
			app.adultWeekendInterestExpressed = hasInterestExpressed(value)
		}
	case faFieldWWFinancialAssistanceAmount:
		if app.registrationRequestAmount == 0 {
			app.registrationRequestAmount = parseNumberValue(value)
		}
		if app.adultWeekendRegistrationRequestAmount == 0 {
			app.adultWeekendRegistrationRequestAmount = parseNumberValue(value)
		}
	case faFieldWWDonationAmount:
		if app.donationPreference == "" {
			app.donationPreference = value
		}
	case faFieldWWDonationOther:
		if app.donationOther == "" {
			app.donationOther = value
		}

	// Contact Parent 1
	case "FA-Contact Parent Name":
		if app.contactFirstName == "" {
			app.contactFirstName = value
		}
	case "Fa-Contact Parent Last Name":
		if app.contactLastName == "" {
			app.contactLastName = value
		}
	case "FA-Contact Parent Email":
		if app.contactEmail == "" {
			app.contactEmail = value
		}
	case "FA-Contact Parent Phone":
		if app.contactPhone == "" {
			app.contactPhone = value
		}
	case "FA-Contact Parent Address":
		if app.contactAddress == "" {
			app.contactAddress = value
		}
	case "FA-Contact parent city":
		if app.contactCity == "" {
			app.contactCity = value
		}
	case "FA-Contact Parent State":
		if app.contactState == "" {
			app.contactState = value
		}
	case "FA-Contact Parent Zip":
		if app.contactZip == "" {
			app.contactZip = value
		}
	case "FA-Contact Parent Country":
		if app.contactCountry == "" {
			app.contactCountry = value
		}
	case "FA-Contact Parent Marital Stat":
		if app.contactMaritalStatus == "" {
			app.contactMaritalStatus = value
		}
	case "FA-Contact Parent Jewish":
		if app.contactJewish == "" {
			app.contactJewish = value
		}

	// Parent 2
	case "FA-Parent 2 Name":
		if app.parent2Name == "" {
			app.parent2Name = value
		}
	case "FA-Parent 2 Marital Status":
		if app.parent2MaritalStatus == "" {
			app.parent2MaritalStatus = value
		}
	case "FA-Parent 2 Jewish":
		if app.parent2Jewish == "" {
			app.parent2Jewish = value
		}

	// Financial - Income
	case "FA-Total Gross Pre-Tax Income":
		if app.totalGrossIncome == 0 {
			app.totalGrossIncome = parseNumberValue(value)
		}
	case "FA-Expected Gross Pre-Tax Inco":
		if app.expectedGrossIncome == 0 {
			app.expectedGrossIncome = parseNumberValue(value)
		}
	case "FA-Total Adjusted Gross Income":
		if app.totalAdjustedIncome == 0 {
			app.totalAdjustedIncome = parseNumberValue(value)
		}
	case "FA-Total Exemptions":
		if app.totalExemptions == 0 {
			app.totalExemptions = parseNumberValue(value)
		}
	case "FA-Unemployment":
		if !app.unemployment {
			app.unemployment = parseBoolValue(value)
		}
	case "FA-still unemployed":
		if !app.stillUnemployed {
			app.stillUnemployed = parseBoolValue(value)
		}

	// Financial - Assets
	case "FA-Non-retirement savings":
		if app.nonRetirementSavings == 0 {
			app.nonRetirementSavings = parseNumberValue(value)
		}
	case "FA-Amt in retirement accounts":
		if app.retirementAccounts == 0 {
			app.retirementAccounts = parseNumberValue(value)
		}
	case "FA-StudentDebt":
		if app.studentDebt == 0 {
			app.studentDebt = parseNumberValue(value)
		}
	case "FA-Do parents own a home?":
		if !app.ownsHome {
			app.ownsHome = parseBoolValue(value)
		}

	// Financial - Expenses
	case "FA-TotaExpectedMedicalExpenses":
		if app.totalMedicalExpenses == 0 {
			app.totalMedicalExpenses = parseNumberValue(value)
		}
	case "FA-Total Expected Edu Expenses":
		if app.totalEduExpenses == 0 {
			app.totalEduExpenses = parseNumberValue(value)
		}
	case "FA-Total Mortgage/RentExpenses":
		if app.totalHousingExpenses == 0 {
			app.totalHousingExpenses = parseNumberValue(value)
		}
	case "FA-Total Rent":
		if app.totalRent == 0 {
			app.totalRent = parseNumberValue(value)
		}

	// Family Info
	case "FA-Number of Children in Fam":
		if app.numChildren == 0 {
			app.numChildren = app.childrenCount(value)
		}
	case "FA-Single Parent":
		if !app.singleParent {
			app.singleParent = parseBoolValue(value)
		}
	case "FA-Camper Name":
		if app.camperName == "" {
			app.camperName = value
		}
	case "FA-Special Financial Circumsta":
		if app.specialCircumstances == "" {
			app.specialCircumstances = value
		}

	// Jewish Affiliations
	case "FA-Affiliated with JCC":
		if !app.affiliatedJCC {
			app.affiliatedJCC = parseBoolValue(value)
		}
	case "FA-Child Affiliated Synagogue":
		if app.childAffiliatedSynagogue == "" {
			app.childAffiliatedSynagogue = value
		}
	case "FA-Children Jewish Day School":
		if app.childrenJewishDaySchool == "" {
			app.childrenJewishDaySchool = value
		}
	case "FA-Russian":
		if !app.russianSpeaking {
			app.russianSpeaking = parseBoolValue(value)
		}

	// Government/External Aid
	case "FA-Gov Subsidies":
		if !app.govSubsidies {
			app.govSubsidies = parseBoolValue(value)
		}
	case "FA-Gov Subsidies Detail":
		if app.govSubsidiesDetail == "" {
			app.govSubsidiesDetail = value
		}
	case "FA-SynagogueGrant":
		if app.synagogueGrant == "" {
			app.synagogueGrant = value
		}
	case "FA-OneHappy Camper":
		if app.oneHappyCamper == "" {
			app.oneHappyCamper = value
		}
	case "FA-Other financial support":
		if app.otherFinancialSupport == "" {
			app.otherFinancialSupport = value
		}
	case "FA-Other Support Amount":
		if app.otherSupportAmount == 0 {
			app.otherSupportAmount = parseNumberValue(value)
		}
	case "FA-Other Support Expectations":
		if app.otherSupportExpectations == "" {
			app.otherSupportExpectations = value
		}
	case "FA-Financial Support":
		if app.financialSupport == "" {
			app.financialSupport = value
		}

	// Program Requests
	case "FA-What Program":
		if app.summerProgram == "" {
			app.summerProgram = value
		}
	case faFieldSummerQuestAmtRequested:
		if app.summerAmountRequested == 0 {
			app.summerAmountRequested = parseNumberValue(value)
		}
	case "FA-What Family Camp Program":
		if app.fcProgram == "" {
			app.fcProgram = value
		}
	case faFieldFamilyCampAmtRequested:
		if app.fcAmountRequested == 0 {
			app.fcAmountRequested = parseNumberValue(value)
		}
	case "FA-What Bar and Bat Mitzvah":
		if app.tbmProgram == "" {
			app.tbmProgram = value
		}
	case faFieldBnaiMitzvahAmtRequested:
		if app.tbmAmountRequested == 0 {
			app.tbmAmountRequested = parseNumberValue(value)
		}
	case "FA-Number of Programs":
		if app.numPrograms == 0 {
			app.numPrograms = app.boundedCount("num_programs", value, faMaxPrograms)
		}
	case "FA-How many sessions":
		if app.numSessions == 0 {
			app.numSessions = app.boundedCount("num_sessions", value, faMaxPrograms)
		}

	// COVID/Disaster
	case "FA-COVIDchild care":
		if !app.covidChildcare {
			app.covidChildcare = parseBoolValue(value)
		}
	case "FA-COVIDchidcare amount":
		if app.covidChildcareAmount == 0 {
			app.covidChildcareAmount = parseNumberValue(value)
		}
	case "FA-COVIDexpenses":
		if app.covidExpenses == "" {
			app.covidExpenses = value
		}
	case "FA-COVIDexpenses additional":
		if app.covidExpensesAdditional == "" {
			app.covidExpensesAdditional = value
		}
	case "FA-COVIDexpenses amount":
		if app.covidExpensesAmount == 0 {
			app.covidExpensesAmount = parseNumberValue(value)
		}
	case "FA-Fire":
		if app.fire == "" {
			app.fire = value
		}
	case "FA-FireYes/No":
		if !app.fireAffected {
			app.fireAffected = parseBoolValue(value)
		}
	case "FA-Fire Detail":
		if app.fireDetail == "" {
			app.fireDetail = value
		}

	// Admin/Status
	case "FA-Applicant Signature":
		if app.applicantSignature == "" {
			app.applicantSignature = value
		}
	case "FA-confirmpretax income":
		if app.incomeConfirmed == 0 {
			app.incomeConfirmed = parseNumberValue(value)
		}
	case "FA-ComfirmationRequestedAmount":
		if !app.amountConfirmed {
			app.amountConfirmed = parseBoolValue(value)
		}
	}
}

// countsAsAidAnswer reports whether one SEASONAL answer makes a row an application rather
// than a registration-form side effect (design §6.4: donation-only rows stay out of
// applicant counts). A donation answer never counts. The two interest questions count
// only when they say yes. The registration-time amount and the three per-program requests
// count only when positive. Any other FA- answer counts.
func countsAsAidAnswer(fieldName, value string) bool {
	switch fieldName {
	case faFieldCADonationAmount, faFieldCADonationOther, faFieldWWDonationAmount, faFieldWWDonationOther:
		return false
	case faFieldCAFinancialAssistanceInterest, faFieldWWFinancialAssistanceInterest:
		return hasInterestExpressed(value)
	case faFieldCAFinancialAssistanceAmount, faFieldWWFinancialAssistanceAmount,
		faFieldSummerQuestAmtRequested, faFieldFamilyCampAmtRequested, faFieldBnaiMitzvahAmtRequested:
		return parseNumberValue(value) > 0
	default:
		return strings.TrimSpace(value) != ""
	}
}

// stampCarryover records when CampMinder last updated a non-seasonal ("carry-over") answer
// (design §6.4). Such answers read as this season's but were often typed years ago; the
// stamp lets a reader tell. Keyed by CampMinder field name; the value is the date part of
// person_custom_values.last_updated, or "" when CampMinder sent none. The first stamp for a
// field wins, matching mapFieldToApplication's first-non-empty rule.
func (app *faApplicationData) stampCarryover(fieldName, lastUpdated string) {
	if app.carryoverUpdated == nil {
		app.carryoverUpdated = map[string]string{}
	}
	if _, seen := app.carryoverUpdated[fieldName]; seen {
		return
	}
	date := ""
	if len(lastUpdated) >= len("2006-01-02") {
		date = lastUpdated[:len("2006-01-02")]
	}
	app.carryoverUpdated[fieldName] = date
}

// carryoverJSON renders the stamps as canonical JSON (encoding/json sorts map keys), so an
// unchanged set compares equal to what the previous run stored and the row is skipped.
func (app *faApplicationData) carryoverJSON() string {
	if len(app.carryoverUpdated) == 0 {
		return "{}"
	}
	b, err := json.Marshal(app.carryoverUpdated)
	if err != nil {
		return "{}" // unreachable: a map[string]string always marshals
	}
	return string(b)
}

// noteReportedIncome records that an income answer was given, when fieldName is
// one of faReportedIncomeColumns and value is a number (a "$" and "," are allowed,
// as parseNumberValue allows them). An unparseable answer is not a reported number.
func (app *faApplicationData) noteReportedIncome(fieldName, value string) {
	column, tracked := faReportedIncomeColumns[fieldName]
	if !tracked {
		return
	}
	clean := strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(value), "$", ""), ",", "")
	if clean == "" {
		return
	}
	// An absurd figure is stored as 0 (parseNumberValue), so it is not a reported one: marked
	// reported, one typo would read as a reported income of $0.
	if num, err := strconv.ParseFloat(clean, 64); err != nil || !plausibleFigure(num) {
		return
	}
	if app.reportedIncome == nil {
		app.reportedIncome = map[string]bool{}
	}
	app.reportedIncome[column] = true
}

// reportedIncomeJSON renders the reported columns as a sorted JSON list, so an
// unchanged row compares equal and a second run rewrites nothing.
func (app *faApplicationData) reportedIncomeJSON() string {
	columns := make([]string, 0, len(app.reportedIncome))
	for column := range app.reportedIncome {
		columns = append(columns, column)
	}
	sort.Strings(columns)
	b, err := json.Marshal(columns)
	if err != nil {
		return "[]" // unreachable: a []string always marshals
	}
	return string(b)
}

// hasInterestExpressed checks if the value indicates interest was expressed
func hasInterestExpressed(value string) bool {
	if value == "" {
		return false
	}
	lower := strings.ToLower(strings.TrimSpace(value))
	return lower != "no" && lower != "n" && lower != "0" && lower != boolFalseStr
}

// parseBoolValue parses boolean values from custom field strings
func parseBoolValue(value string) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	return lower == boolYes || lower == "y" || lower == boolTrueStr || lower == "1"
}

// parseNumberValue parses numeric values from text fields (handles currency formatting)
func parseNumberValue(value string) float64 {
	num, _ := parseNumber(value)
	return num
}

// parseNumber is parseNumberValue that also says whether the text was a number it could take.
func parseNumber(value string) (num float64, ok bool) {
	// Trim whitespace
	clean := strings.TrimSpace(value)

	// Remove $ and , characters
	clean = strings.ReplaceAll(clean, "$", "")
	clean = strings.ReplaceAll(clean, ",", "")

	// Parse as float
	num, err := strconv.ParseFloat(clean, 64)
	// Text that is not a number reads as 0 (unparsed), and so does a figure no household has: a
	// non-finite value or one past aidform.MaxFigure is a typo, and stored it would fail every
	// priced read of the season. Counts are bounded again by their own limits (boundedCount).
	if err != nil || !plausibleFigure(num) {
		return 0, false
	}
	return num, true
}

// plausibleFigure is false for a figure no household has: non-finite, or past aidform.MaxFigure.
// parseNumberValue and noteReportedIncome share it, so a figure stored as 0 is never reported.
func plausibleFigure(num float64) bool {
	return !math.IsNaN(num) && !math.IsInf(num, 0) && math.Abs(num) <= aidform.MaxFigure
}

// upsertApplications creates or updates application records. existingMap is preloaded by the
// caller (Sync), which also reuses it to compute the orphan sweep afterwards.
func (s *FinancialAidApplicationsSync) upsertApplications(
	ctx context.Context, applications []*faApplicationData, year int, existingMap map[string]*core.Record,
) (created, updated, errors int) {
	col, err := s.App.FindCollectionByNameOrId("financial_aid_applications")
	if err != nil {
		slog.Error("Error finding financial_aid_applications collection", "error", err)
		return 0, 0, len(applications)
	}

	// Fields to skip during idempotency comparison (always update these)
	skipFields := map[string]bool{"year": true}

	for _, app := range applications {
		select {
		case <-ctx.Done():
			return created, updated, errors
		default:
		}

		// Convert application data to map
		recordData := app.toRecordData(year)
		cutLongAnswers(recordData, app.personPBID)

		// Check if record exists (keyed by person PB ID)
		existingRecord := existingMap[app.personPBID]

		if existingRecord != nil {
			// Convert existing record to map for comparison
			existingData := s.recordToMap(existingRecord)

			// Check if update is needed
			if s.recordNeedsUpdate(existingData, recordData, skipFields) {
				if s.closedSeason { // stays as stored (closed_season_create_only.go)
					s.Stats.WouldUpdate++
					continue
				}
				// Update existing record
				for field, value := range recordData {
					existingRecord.Set(field, value)
				}
				if err := s.App.Save(existingRecord); err != nil {
					slog.Error("Error updating application record",
						"person", app.personPBID,
						"error", err,
					)
					errors++
					continue
				}
				updated++
			} else {
				s.Stats.Skipped++
			}
		} else {
			// Create new record
			record := core.NewRecord(col)
			for field, value := range recordData {
				record.Set(field, value)
			}
			if s.DryRun { // only a closed season's dry run reaches here
				created++
				continue
			}
			if err := s.App.Save(record); err != nil {
				slog.Error("Error creating application record",
					"person", app.personPBID,
					"error", err,
				)
				errors++
				continue
			}
			created++
		}
	}

	return created, updated, errors
}

// deleteOrphans removes this season's application rows whose person no longer has any FA
// answer (design §6.4). existing is keyed by person PB id, as loadExistingApplications
// builds it; computed is the set this run produced. Guarded like every sweep in the
// package: an empty or collapsed answer load must not read as "every family withdrew".
// A person who has FA answers but no persons row for the year -- the "shouldn't happen"
// skip in processApplications -- never enters computed, so their application row is
// swept too; that is safe because person_custom_values.person cascades on person delete
// (kindred#2394), so a real person deletion would have already carried the answers away.
func (s *FinancialAidApplicationsSync) deleteOrphans(
	existing map[string]*core.Record, computed map[string]bool, year int,
) (int, error) {
	guard := OrphanSweepGuard{
		Entity:   serviceNameFinancialAidApplications,
		Year:     year,
		Computed: len(computed),
		Hint:     "check that person_custom_values holds this season's FA- answers (the weekly custom-values sweep)",
	}
	if s.keepOrphans || s.closedSeason {
		// Nothing is deleted, but a collapsed computed set still fails the run (below), so
		// the intake rebuild never runs on it.
		logReplayKeptOrphans(serviceNameFinancialAidApplications, s.SyncSuccessful, func() (int, error) {
			n := 0
			for personPBID := range existing {
				if !computed[personPBID] {
					n++
				}
			}
			return n, nil
		})
		return 0, guard.Check(len(existing))
	}
	if err := guard.Check(len(existing)); err != nil {
		return 0, err
	}

	deleted := 0
	for personPBID, record := range existing {
		if computed[personPBID] {
			continue
		}
		if err := s.App.Delete(record); err != nil {
			slog.Error("Error deleting orphan financial aid application", "id", record.Id, "error", err)
			s.Stats.Errors++
			continue
		}
		deleted++
	}
	if deleted > 0 {
		slog.Info("Deleted orphan financial aid applications", "year", year, "count", deleted)
	}
	return deleted, nil
}

// recordToMap converts a PocketBase record to a map for comparison
func (s *FinancialAidApplicationsSync) recordToMap(record *core.Record) map[string]any {
	return map[string]any{
		// Core identifiers
		"person":    record.GetString("person"),
		"household": record.GetString("household"),
		"person_id": record.Get("person_id"),
		"year":      record.Get("year"),

		// Interest indicators
		"interest_expressed":          record.GetBool("interest_expressed"),
		"donation_preference":         record.GetString("donation_preference"),
		"donation_other":              record.GetString("donation_other"),
		"registration_request_amount": record.Get("registration_request_amount"),

		// The same ask, per program (IN-BUCKETS)
		"camper_interest_expressed":                 record.GetBool("camper_interest_expressed"),
		"camper_registration_request_amount":        record.Get("camper_registration_request_amount"),
		"adult_weekend_interest_expressed":          record.GetBool("adult_weekend_interest_expressed"),
		"adult_weekend_registration_request_amount": record.Get("adult_weekend_registration_request_amount"),

		// Contact Parent 1
		"contact_first_name":     record.GetString("contact_first_name"),
		"contact_last_name":      record.GetString("contact_last_name"),
		"contact_email":          record.GetString("contact_email"),
		"contact_phone":          record.GetString("contact_phone"),
		"contact_address":        record.GetString("contact_address"),
		"contact_city":           record.GetString("contact_city"),
		"contact_state":          record.GetString("contact_state"),
		"contact_zip":            record.GetString("contact_zip"),
		"contact_country":        record.GetString("contact_country"),
		"contact_marital_status": record.GetString("contact_marital_status"),
		"contact_jewish":         record.GetString("contact_jewish"),

		// Parent 2
		"parent_2_name":           record.GetString("parent_2_name"),
		"parent_2_marital_status": record.GetString("parent_2_marital_status"),
		"parent_2_jewish":         record.GetString("parent_2_jewish"),

		// Financial - Income
		"total_gross_income":    record.Get("total_gross_income"),
		"expected_gross_income": record.Get("expected_gross_income"),
		"total_adjusted_income": record.Get("total_adjusted_income"),
		"total_exemptions":      record.Get("total_exemptions"),
		"unemployment":          record.GetBool("unemployment"),
		"still_unemployed":      record.GetBool("still_unemployed"),

		// Financial - Assets
		"non_retirement_savings": record.Get("non_retirement_savings"),
		"retirement_accounts":    record.Get("retirement_accounts"),
		"student_debt":           record.Get("student_debt"),
		"owns_home":              record.GetBool("owns_home"),

		// Financial - Expenses
		"total_medical_expenses": record.Get("total_medical_expenses"),
		"total_edu_expenses":     record.Get("total_edu_expenses"),
		"total_housing_expenses": record.Get("total_housing_expenses"),
		"total_rent":             record.Get("total_rent"),

		// Family Info
		"num_children":          record.Get("num_children"),
		"single_parent":         record.GetBool("single_parent"),
		"camper_name":           record.GetString("camper_name"),
		"special_circumstances": record.GetString("special_circumstances"),

		// Jewish Affiliations
		"affiliated_jcc":             record.GetBool("affiliated_jcc"),
		"child_affiliated_synagogue": record.GetString("child_affiliated_synagogue"),
		"children_jewish_day_school": record.GetString("children_jewish_day_school"),
		"russian_speaking":           record.GetBool("russian_speaking"),

		// Government/External Aid
		"gov_subsidies":              record.GetBool("gov_subsidies"),
		"gov_subsidies_detail":       record.GetString("gov_subsidies_detail"),
		"synagogue_grant":            record.GetString("synagogue_grant"),
		"one_happy_camper":           record.GetString("one_happy_camper"),
		"other_financial_support":    record.GetString("other_financial_support"),
		"other_support_amount":       record.Get("other_support_amount"),
		"other_support_expectations": record.GetString("other_support_expectations"),
		"financial_support":          record.GetString("financial_support"),

		// Program Requests
		"summer_program":          record.GetString("summer_program"),
		"summer_amount_requested": record.Get("summer_amount_requested"),
		"fc_program":              record.GetString("fc_program"),
		"fc_amount_requested":     record.Get("fc_amount_requested"),
		"tbm_program":             record.GetString("tbm_program"),
		"tbm_amount_requested":    record.Get("tbm_amount_requested"),
		"num_programs":            record.Get("num_programs"),
		"num_sessions":            record.Get("num_sessions"),

		// COVID/Disaster
		"covid_childcare":           record.GetBool("covid_childcare"),
		"covid_childcare_amount":    record.Get("covid_childcare_amount"),
		"covid_expenses":            record.GetString("covid_expenses"),
		"covid_expenses_additional": record.GetString("covid_expenses_additional"),
		"covid_expenses_amount":     record.Get("covid_expenses_amount"),
		"fire":                      record.GetString("fire"),
		"fire_affected":             record.GetBool("fire_affected"),
		"fire_detail":               record.GetString("fire_detail"),

		// Admin/Status
		"deposit_paid_adult":     record.Get("deposit_paid_adult"),
		"applicant_signature":    record.GetString("applicant_signature"),
		"income_confirmed":       record.Get("income_confirmed"),
		"amount_confirmed":       record.GetBool("amount_confirmed"),
		"is_applicant":           record.GetBool("is_applicant"),
		"carryover_last_updated": record.GetString("carryover_last_updated"),
		"reported_income_fields": record.GetString("reported_income_fields"),
	}
}

// loadExistingApplications loads existing application records for the year
func (s *FinancialAidApplicationsSync) loadExistingApplications(
	ctx context.Context, year int,
) (map[string]*core.Record, error) {
	result := make(map[string]*core.Record)

	filter := fmt.Sprintf("year = %d", year)
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := s.App.FindRecordsByFilter("financial_aid_applications", filter, sortByID, perPage, (page-1)*perPage)
		if err != nil {
			return nil, fmt.Errorf("querying existing applications page %d: %w", page, err)
		}

		for _, record := range records {
			personID := record.GetString("person")
			if personID != "" {
				result[personID] = record
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	return result, nil
}

// forceWALCheckpoint forces a SQLite WAL checkpoint
func (s *FinancialAidApplicationsSync) forceWALCheckpoint() error {
	db := s.App.DB()
	if db == nil {
		return fmt.Errorf("unable to get database connection")
	}

	_, err := db.NewQuery("PRAGMA wal_checkpoint(FULL)").Execute()
	if err != nil {
		return fmt.Errorf("WAL checkpoint failed: %w", err)
	}

	return nil
}

// faTextMax is the length limit of every text column of financial_aid_applications, as migration
// 1500000036 declares it. PocketBase refuses the whole row for one answer over its limit, and the
// answers come from a column that takes far longer ones, so cutLongAnswers cuts to fit.
var faTextMax = map[string]int{
	"donation_preference":        500,
	"donation_other":             2000,
	"contact_first_name":         200,
	"contact_last_name":          200,
	"contact_email":              300,
	"contact_phone":              50,
	"contact_address":            500,
	"contact_city":               100,
	"contact_state":              100,
	"contact_zip":                20,
	"contact_country":            100,
	"contact_marital_status":     100,
	"contact_jewish":             100,
	"parent_2_name":              300,
	"parent_2_marital_status":    100,
	"parent_2_jewish":            100,
	"camper_name":                300,
	"special_circumstances":      10000,
	"child_affiliated_synagogue": 500,
	"children_jewish_day_school": 500,
	"gov_subsidies_detail":       2000,
	"synagogue_grant":            500,
	"one_happy_camper":           500,
	"other_financial_support":    2000,
	"other_support_expectations": 2000,
	"financial_support":          2000,
	"summer_program":             500,
	"fc_program":                 500,
	"tbm_program":                500,
	"covid_expenses":             2000,
	"covid_expenses_additional":  2000,
	"fire":                       2000,
	"fire_detail":                5000,
	"applicant_signature":        500,
}

// cutLongAnswers cuts each text answer in data to its column's limit and logs the column, never
// the text. It runs before the comparison with the stored row, so a cut answer compares equal.
func cutLongAnswers(data map[string]any, personPBID string) {
	for column, limit := range faTextMax {
		text, _ := data[column].(string)
		if cut := truncateRunes(text, limit); cut != text {
			slog.Warn("Aid form answer cut to its column's limit; the rest is in CampMinder",
				"person", personPBID, "column", column, "limit", limit)
			data[column] = cut
		}
	}
}

// toRecordData converts faApplicationData to a map for database operations
func (app *faApplicationData) toRecordData(year int) map[string]any {
	return map[string]any{
		// Core identifiers
		"person":    app.personPBID,
		"household": app.householdPBID,
		"person_id": app.personCMID,
		"year":      year,

		// Interest indicators
		"interest_expressed":          app.interestExpressed,
		"donation_preference":         app.donationPreference,
		"donation_other":              app.donationOther,
		"registration_request_amount": app.registrationRequestAmount,

		// The same ask, per program (IN-BUCKETS)
		"camper_interest_expressed":                 app.camperInterestExpressed,
		"camper_registration_request_amount":        app.camperRegistrationRequestAmount,
		"adult_weekend_interest_expressed":          app.adultWeekendInterestExpressed,
		"adult_weekend_registration_request_amount": app.adultWeekendRegistrationRequestAmount,

		// Contact Parent 1
		"contact_first_name":     app.contactFirstName,
		"contact_last_name":      app.contactLastName,
		"contact_email":          app.contactEmail,
		"contact_phone":          app.contactPhone,
		"contact_address":        app.contactAddress,
		"contact_city":           app.contactCity,
		"contact_state":          app.contactState,
		"contact_zip":            app.contactZip,
		"contact_country":        app.contactCountry,
		"contact_marital_status": app.contactMaritalStatus,
		"contact_jewish":         app.contactJewish,

		// Parent 2
		"parent_2_name":           app.parent2Name,
		"parent_2_marital_status": app.parent2MaritalStatus,
		"parent_2_jewish":         app.parent2Jewish,

		// Financial - Income
		"total_gross_income":    app.totalGrossIncome,
		"expected_gross_income": app.expectedGrossIncome,
		"total_adjusted_income": app.totalAdjustedIncome,
		"total_exemptions":      app.totalExemptions,
		"unemployment":          app.unemployment,
		"still_unemployed":      app.stillUnemployed,

		// Financial - Assets
		"non_retirement_savings": app.nonRetirementSavings,
		"retirement_accounts":    app.retirementAccounts,
		"student_debt":           app.studentDebt,
		"owns_home":              app.ownsHome,

		// Financial - Expenses
		"total_medical_expenses": app.totalMedicalExpenses,
		"total_edu_expenses":     app.totalEduExpenses,
		"total_housing_expenses": app.totalHousingExpenses,
		"total_rent":             app.totalRent,

		// Family Info
		"num_children":          float64(app.numChildren),
		"single_parent":         app.singleParent,
		"camper_name":           app.camperName,
		"special_circumstances": app.specialCircumstances,

		// Jewish Affiliations
		"affiliated_jcc":             app.affiliatedJCC,
		"child_affiliated_synagogue": app.childAffiliatedSynagogue,
		"children_jewish_day_school": app.childrenJewishDaySchool,
		"russian_speaking":           app.russianSpeaking,

		// Government/External Aid
		"gov_subsidies":              app.govSubsidies,
		"gov_subsidies_detail":       app.govSubsidiesDetail,
		"synagogue_grant":            app.synagogueGrant,
		"one_happy_camper":           app.oneHappyCamper,
		"other_financial_support":    app.otherFinancialSupport,
		"other_support_amount":       app.otherSupportAmount,
		"other_support_expectations": app.otherSupportExpectations,
		"financial_support":          app.financialSupport,

		// Program Requests
		"summer_program":          app.summerProgram,
		"summer_amount_requested": app.summerAmountRequested,
		"fc_program":              app.fcProgram,
		"fc_amount_requested":     app.fcAmountRequested,
		"tbm_program":             app.tbmProgram,
		"tbm_amount_requested":    app.tbmAmountRequested,
		"num_programs":            float64(app.numPrograms),
		"num_sessions":            float64(app.numSessions),

		// COVID/Disaster
		"covid_childcare":           app.covidChildcare,
		"covid_childcare_amount":    app.covidChildcareAmount,
		"covid_expenses":            app.covidExpenses,
		"covid_expenses_additional": app.covidExpensesAdditional,
		"covid_expenses_amount":     app.covidExpensesAmount,
		"fire":                      app.fire,
		"fire_affected":             app.fireAffected,
		"fire_detail":               app.fireDetail,

		// Admin/Status
		"deposit_paid_adult":     app.depositPaidAdult,
		"applicant_signature":    app.applicantSignature,
		"income_confirmed":       app.incomeConfirmed,
		"amount_confirmed":       app.amountConfirmed,
		"is_applicant":           app.isApplicant,
		"carryover_last_updated": app.carryoverJSON(),
		"reported_income_fields": app.reportedIncomeJSON(),
	}
}

// fieldEquals compares two field values for equality, handling type conversions
func (s *FinancialAidApplicationsSync) fieldEquals(existing, newVal any) bool {
	// Handle nil vs empty string
	if (existing == nil && newVal == "") || (existing == "" && newVal == nil) {
		return true
	}
	// Handle nil vs 0
	if existing == nil && newVal == 0 {
		return true
	}
	if existing == nil && newVal == 0.0 {
		return true
	}
	if existing == 0 && newVal == nil {
		return true
	}
	if existing == 0.0 && newVal == nil {
		return true
	}
	// Handle float64 vs int (PocketBase stores numbers as float64)
	if existingFloat, ok := existing.(float64); ok {
		if newInt, ok := newVal.(int); ok {
			// Only equal if the float is exactly representable as the int
			return existingFloat == float64(newInt)
		}
		if newFloat, ok := newVal.(float64); ok {
			return existingFloat == newFloat
		}
	}
	if existingInt, ok := existing.(int); ok {
		if newFloat, ok := newVal.(float64); ok {
			// Only equal if the float is exactly representable as the int
			return float64(existingInt) == newFloat
		}
	}
	// Handle bool
	if existingBool, ok := existing.(bool); ok {
		if newBool, ok := newVal.(bool); ok {
			return existingBool == newBool
		}
	}
	// Direct comparison
	return existing == newVal
}

// recordNeedsUpdate checks if any field differs between existing record and new data
func (s *FinancialAidApplicationsSync) recordNeedsUpdate(
	existing map[string]any, newData map[string]any, skipFields map[string]bool,
) bool {
	for field, newValue := range newData {
		if skipFields != nil && skipFields[field] {
			continue
		}
		if !s.fieldEquals(existing[field], newValue) {
			return true
		}
	}
	return false
}
