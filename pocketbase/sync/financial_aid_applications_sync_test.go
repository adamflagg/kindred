package sync

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

const faTestYear = 2026

// newFAApplicationsTestApp builds the four collections the FA transform reads and writes.
// financial_aid_applications is derived from toRecordData's own keys, so the fixture cannot
// drift from what the sync writes; carryover_last_updated is a real JSON field so the
// idempotency test exercises the production comparison.
func newFAApplicationsTestApp(t *testing.T) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "newFAApplicationsTestApp", buildFAApplicationsTestAppSchema)
	t.Cleanup(app.Cleanup)
	return app
}

// buildFAApplicationsTestAppSchema is newFAApplicationsTestApp's schema, built once per test binary
// (testapp.FromTemplate).
func buildFAApplicationsTestAppSchema(t *testing.T, app core.App) {
	t.Helper()
	defs := core.NewBaseCollection("custom_field_defs")
	defs.Fields.Add(&core.NumberField{Name: "cm_id"})
	defs.Fields.Add(&core.TextField{Name: "name"})
	defs.Fields.Add(&core.BoolField{Name: "is_seasonal"})
	mustSave(t, app, defs)

	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(&core.NumberField{Name: "cm_id"})
	persons.Fields.Add(&core.TextField{Name: "household"})
	persons.Fields.Add(&core.NumberField{Name: "year"})
	mustSave(t, app, persons)

	pcv := core.NewBaseCollection("person_custom_values")
	for _, n := range []string{"person", "field_definition", "value", "last_updated"} {
		pcv.Fields.Add(&core.TextField{Name: n, Max: 100000}) // the answer column's own limit
	}
	pcv.Fields.Add(&core.NumberField{Name: "year"})
	mustSave(t, app, pcv)

	fa := core.NewBaseCollection("financial_aid_applications")
	for name, value := range (&faApplicationData{}).toRecordData(faTestYear) {
		if name == "carryover_last_updated" || name == "reported_income_fields" {
			fa.Fields.Add(&core.JSONField{Name: name, MaxSize: 10000})
			continue
		}
		switch value.(type) {
		case bool:
			fa.Fields.Add(&core.BoolField{Name: name})
		case string:
			fa.Fields.Add(&core.TextField{Name: name, Max: faTextMax[name]}) // pinned by TestFATextLimitsAreTheMigrations
		default:
			fa.Fields.Add(&core.NumberField{Name: name})
		}
	}
	mustSave(t, app, fa)
}

func mustSave(t *testing.T, app core.App, c *core.Collection) {
	t.Helper()
	if err := app.Save(c); err != nil {
		t.Fatalf("save %s: %v", c.Name, err)
	}
}

func faAddDef(t *testing.T, app core.App, cmID int, name string, seasonal bool) string {
	t.Helper()
	return saveRecord(t, app, "custom_field_defs", map[string]any{"cm_id": cmID, "name": name, "is_seasonal": seasonal})
}

func faAddPerson(t *testing.T, app core.App, cmID int) string {
	t.Helper()
	return saveRecord(t, app, "persons", map[string]any{
		"cm_id": cmID, "household": fmt.Sprintf("hh%d", cmID), "year": faTestYear,
	})
}

func faAddValue(t *testing.T, app core.App, personPBID, defPBID, value, lastUpdated string) {
	t.Helper()
	saveRecord(t, app, "person_custom_values", map[string]any{
		"person": personPBID, "field_definition": defPBID, "value": value,
		"last_updated": lastUpdated, "year": faTestYear,
	})
}

func faRun(t *testing.T, app core.App) *FinancialAidApplicationsSync {
	t.Helper()
	s := NewFinancialAidApplicationsSync(app)
	s.Year = faTestYear
	s.Season = faTestYear + 1 // pins faTestYear as an open season whatever the date (NOD-DB-6)
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	return s
}

func faRow(t *testing.T, app core.App, personPBID string) *core.Record {
	t.Helper()
	rec, err := app.FindFirstRecordByFilter("financial_aid_applications",
		"person = {:p} && year = {:y}", map[string]any{"p": personPBID, "y": faTestYear})
	if err != nil {
		t.Fatalf("no application row for %s: %v", personPBID, err)
	}
	return rec
}

const faSeasonalAt = "2026-02-10T17:00:00.000+00:00"

// Design §6.4: donation-only rows stay out of applicant counts; carry-over-only rows too.
func TestFASync_MarksApplicantsAndLeavesDonationOnlyRowsOut(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	income := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	donation := faAddDef(t, app, 3, "CA-Donation amount", true)
	govSubsidies := faAddDef(t, app, 4, "FA-Gov Subsidies", false)
	noInterest := faAddDef(t, app, 5, "WW-FA", true)

	applicant := faAddPerson(t, app, 9200001)
	faAddValue(t, app, applicant, interest, "Yes", faSeasonalAt)
	faAddValue(t, app, applicant, income, "$85,000", faSeasonalAt)

	donor := faAddPerson(t, app, 9200002)
	faAddValue(t, app, donor, donation, "$50", faSeasonalAt)

	carryOverOnly := faAddPerson(t, app, 9200003)
	faAddValue(t, app, carryOverOnly, govSubsidies, "Yes", "2019-03-02T18:04:05.000+00:00")

	saidNo := faAddPerson(t, app, 9200004)
	faAddValue(t, app, saidNo, noInterest, "No", faSeasonalAt)

	faRun(t, app)

	for pb, want := range map[string]bool{applicant: true, donor: false, carryOverOnly: false, saidNo: false} {
		if got := faRow(t, app, pb).GetBool("is_applicant"); got != want {
			t.Errorf("is_applicant for %s = %v, want %v", pb, got, want)
		}
	}
}

func TestFASync_StampsCarryOverAnswersOnly(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	income := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	govSubsidies := faAddDef(t, app, 4, "FA-Gov Subsidies", false)
	parentName := faAddDef(t, app, 6, "FA-Parent 2 Name", false)

	p := faAddPerson(t, app, 9200011)
	faAddValue(t, app, p, income, "$60,000", faSeasonalAt)
	faAddValue(t, app, p, govSubsidies, "Yes", "2019-03-02T18:04:05.000+00:00")
	faAddValue(t, app, p, parentName, "Olivia Chen", "")

	faRun(t, app)

	var stamps map[string]string
	if err := faRow(t, app, p).UnmarshalJSONField("carryover_last_updated", &stamps); err != nil {
		t.Fatalf("read carryover_last_updated: %v", err)
	}
	want := map[string]string{"FA-Gov Subsidies": "2019-03-02", "FA-Parent 2 Name": ""}
	if fmt.Sprint(stamps) != fmt.Sprint(want) {
		t.Errorf("carryover_last_updated = %v, want %v (seasonal answers are not stamped)", stamps, want)
	}
}

func TestFASync_ConfirmedIncomeIsANumber(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	confirmed := faAddDef(t, app, 7, "FA-confirmpretax income", true)
	p := faAddPerson(t, app, 9200021)
	faAddValue(t, app, p, confirmed, "$72,500", faSeasonalAt)

	faRun(t, app)

	if got := faRow(t, app, p).GetFloat("income_confirmed"); got != 72500 {
		t.Errorf("income_confirmed = %v, want 72500", got)
	}
}

func TestFASync_RegistrationRequestReplacesAmountAwarded(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	amount := faAddDef(t, app, 8, "CA-FinancialAssistanceAmount", true)
	p := faAddPerson(t, app, 9200031)
	faAddValue(t, app, p, amount, "$1,200", faSeasonalAt)

	faRun(t, app)

	if got := faRow(t, app, p).GetFloat("registration_request_amount"); got != 1200 {
		t.Errorf("registration_request_amount = %v, want 1200", got)
	}
	data := (&faApplicationData{}).toRecordData(faTestYear)
	for _, gone := range []string{"amount_awarded", "amount_requested", "deposit_paid"} {
		if _, present := data[gone]; present {
			t.Errorf("toRecordData still writes %q", gone)
		}
	}
}

// Pin (already true before this plan): the grant cross-check answers are mirrored.
func TestFASync_MirrorsGrantCrossCheckAnswers(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	ohc := faAddDef(t, app, 9, "FA-OneHappy Camper", true)
	synagogue := faAddDef(t, app, 10, "FA-SynagogueGrant", true)
	p := faAddPerson(t, app, 9200041)
	faAddValue(t, app, p, ohc, "Yes", faSeasonalAt)
	faAddValue(t, app, p, synagogue, "No", faSeasonalAt)

	faRun(t, app)

	rec := faRow(t, app, p)
	if rec.GetString("one_happy_camper") != "Yes" || rec.GetString("synagogue_grant") != "No" {
		t.Errorf("one_happy_camper=%q synagogue_grant=%q, want Yes/No",
			rec.GetString("one_happy_camper"), rec.GetString("synagogue_grant"))
	}
}

func TestFASync_SweepsAnApplicationWhoseAnswersAreGone(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	kept := faAddPerson(t, app, 9200051)
	gone := faAddPerson(t, app, 9200052)
	faAddValue(t, app, kept, interest, "Yes", faSeasonalAt)
	faAddValue(t, app, gone, interest, "Yes", faSeasonalAt)
	faRun(t, app)

	rows, err := app.FindRecordsByFilter("person_custom_values", "person = {:p}", "", 0, 0, map[string]any{"p": gone})
	if err != nil || len(rows) != 1 {
		t.Fatalf("find gone's value: %v (%d rows)", err, len(rows))
	}
	if err := app.Delete(rows[0]); err != nil {
		t.Fatalf("delete value: %v", err)
	}

	s := faRun(t, app)
	if s.Stats.Deleted != 1 {
		t.Errorf("Stats.Deleted = %d, want 1", s.Stats.Deleted)
	}
	if _, err := app.FindFirstRecordByFilter("financial_aid_applications", "person = {:p}",
		map[string]any{"p": gone}); err == nil {
		t.Error("the application whose answers are gone was not swept")
	}
	faRow(t, app, kept)
}

// PocketBase refuses the whole row for one answer over its column's limit, so the camper would
// have no request, or an old one that never changes again. The answer is cut to fit instead, and a
// second run of the same answer still changes nothing.
func TestFASync_ALongAnswerIsCutAndTheRowKept(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	circumstances := faAddDef(t, app, 5, "FA-Special Financial Circumsta", true)
	income := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	limit := faTextMax["special_circumstances"]
	p := faAddPerson(t, app, 9200101)
	// Two bytes a letter: the limit counts letters.
	faAddValue(t, app, p, circumstances, strings.Repeat("\u00e9", limit)+"the rest", faSeasonalAt)
	faAddValue(t, app, p, income, "$60,000", faSeasonalAt)

	s := faRun(t, app)
	if s.Stats.Errors != 0 || s.Stats.Created != 1 {
		t.Fatalf("stats = %+v, want one row created and no error", s.Stats)
	}
	rec := faRow(t, app, p)
	if got := rec.GetString("special_circumstances"); got != strings.Repeat("\u00e9", limit) {
		t.Errorf("stored %d letters, want the first %d", len([]rune(got)), limit)
	}
	if got := rec.GetFloat("total_gross_income"); got != 60000 {
		t.Errorf("total_gross_income = %v, want 60000", got)
	}
	if s = faRun(t, app); s.Stats.Updated != 0 {
		t.Errorf("the same long answer again updated %d rows, want 0", s.Stats.Updated)
	}
}

// Every text column the job writes has its limit in faTextMax, and it is the database's own.
func TestFATextLimitsAreTheMigrations(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("../pb_migrations/1500000036_financial_aid_applications.js")
	if err != nil {
		t.Fatalf("read the migration: %v", err)
	}
	migrated := map[string]int{}
	for _, m := range regexp.MustCompile(
		`type: "text",\s+name: "(\w+)",[^}]*?max: (\d+)`).FindAllStringSubmatch(string(raw), -1) {
		limit, convErr := strconv.Atoi(m[2])
		if convErr != nil {
			t.Fatalf("%s: %v", m[1], convErr)
		}
		migrated[m[1]] = limit
	}
	for column, value := range (&faApplicationData{}).toRecordData(faTestYear) {
		if _, isText := value.(string); !isText || column == "carryover_last_updated" || column == "reported_income_fields" {
			continue // the last two are JSON columns
		}
		if column == "person" || column == "household" {
			continue // relations
		}
		if migrated[column] == 0 || faTextMax[column] != migrated[column] {
			t.Errorf("%s: limit %d, the migration says %d", column, faTextMax[column], migrated[column])
		}
	}
}

// A sweep covers only its own season.
func TestFASync_SweepLeavesOtherSeasonsAlone(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	p := faAddPerson(t, app, 9200061)
	faAddValue(t, app, p, interest, "Yes", faSeasonalAt)
	saveRecord(t, app, "financial_aid_applications", map[string]any{"person": "prior", "person_id": 9200062, "year": 2025})

	faRun(t, app)

	if _, err := app.FindFirstRecordByFilter("financial_aid_applications", "year = 2025"); err != nil {
		t.Error("a 2026 run swept a 2025 application")
	}
}

// No answers at all for a season with stored applications is a collapse, not a mass
// withdrawal: nothing is deleted and the run fails loudly.
func TestFASync_RefusesToSweepWhenNoAnswersLoad(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	for i := range 3 {
		saveRecord(t, app, "financial_aid_applications", map[string]any{
			"person": fmt.Sprintf("p%d", i), "person_id": 9200070 + i, "year": faTestYear,
		})
	}
	s := NewFinancialAidApplicationsSync(app)
	s.Season = faTestYear + 1 // pins faTestYear as an open season whatever the date (NOD-DB-6)
	s.Year = faTestYear
	err := s.Sync(context.Background())
	if err == nil || !strings.Contains(err.Error(), "refus") {
		t.Errorf("Sync = %v, want a refused-sweep error", err)
	}
	rows, _ := app.FindRecordsByFilter("financial_aid_applications", fmt.Sprintf("year = %d", faTestYear), "", 0, 0)
	if len(rows) != 3 {
		t.Errorf("rows = %d, want 3 (nothing deleted)", len(rows))
	}
}

// Review Focus 4: an unchanged season rewrites nothing, including the JSON column.
func TestFASync_SecondIdenticalRunUpdatesNothing(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	income := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	govSubsidies := faAddDef(t, app, 4, "FA-Gov Subsidies", false)
	confirmed := faAddDef(t, app, 7, "FA-confirmpretax income", true)
	p := faAddPerson(t, app, 9200081)
	faAddValue(t, app, p, income, "$60,000", faSeasonalAt)
	faAddValue(t, app, p, govSubsidies, "Yes", "2019-03-02T18:04:05.000+00:00")
	faAddValue(t, app, p, confirmed, "$60,000", faSeasonalAt)
	donorOnly := faAddPerson(t, app, 9200082)
	faAddValue(t, app, donorOnly, faAddDef(t, app, 3, "CA-Donation amount", true), "$25", faSeasonalAt)

	faRun(t, app)
	s := faRun(t, app)
	if s.Stats.Created != 0 || s.Stats.Updated != 0 || s.Stats.Deleted != 0 {
		t.Errorf("second run stats = %+v, want nothing created, updated or deleted", s.Stats)
	}
}

// Spec 2 item 22 / principle 5: a blank income is unknown, a reported 0 is real.
// The mirror stores both as 0, so it must record which ones the family answered.
func TestFASync_RecordsWhichIncomeFiguresWereAnswered(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	gross := faAddDef(t, app, 2, "FA-Total Gross Pre-Tax Income", true)
	expected := faAddDef(t, app, 9, "FA-Expected Gross Pre-Tax Inco", true)
	agi := faAddDef(t, app, 10, "FA-Total Adjusted Gross Income", true)
	medical := faAddDef(t, app, 11, "FA-TotaExpectedMedicalExpenses", true) // sic: CampMinder's spelling

	p := faAddPerson(t, app, 9200091)
	faAddValue(t, app, p, gross, "$0", faSeasonalAt)         // a reported zero
	faAddValue(t, app, p, expected, "$42,000", faSeasonalAt) // a figure
	faAddValue(t, app, p, agi, "unsure", faSeasonalAt)       // unparseable: not a reported number
	faAddValue(t, app, p, medical, "$900", faSeasonalAt)     // not an income figure: never tracked

	faRun(t, app)

	var reported []string
	if err := faRow(t, app, p).UnmarshalJSONField("reported_income_fields", &reported); err != nil {
		t.Fatalf("read reported_income_fields: %v", err)
	}
	want := []string{"expected_gross_income", "total_gross_income"}
	if fmt.Sprint(reported) != fmt.Sprint(want) {
		t.Errorf("reported_income_fields = %v, want %v", reported, want)
	}
	if got := faRow(t, app, p).GetFloat("total_gross_income"); got != 0 {
		t.Errorf("total_gross_income = %v, want 0 (the mirror's value is unchanged)", got)
	}
}

func TestFASync_ARowWithNoIncomeAnswerReportsNone(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	interest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	p := faAddPerson(t, app, 9200092)
	faAddValue(t, app, p, interest, "Yes", faSeasonalAt)

	faRun(t, app)
	s := faRun(t, app) // and a second identical run rewrites nothing

	var reported []string
	if err := faRow(t, app, p).UnmarshalJSONField("reported_income_fields", &reported); err != nil {
		t.Fatalf("read reported_income_fields: %v", err)
	}
	if len(reported) != 0 {
		t.Errorf("reported_income_fields = %v, want none", reported)
	}
	if s.Stats.Updated != 0 {
		t.Errorf("second run updated %d rows, want 0", s.Stats.Updated)
	}
}

// IN-BUCKETS (owner 2026-10-28): the camper registration ask (CA-) and the adult-weekend one (WW-) are separate
// buckets. They used to share interest_expressed / registration_request_amount, first value wins, so a person with
// both kept only one. Each program now has its own pair, and the legacy pair is written exactly as before (2026 and
// back-compat read it).
func TestFASync_KeepsTheCamperAndAdultWeekendAsksApart(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	caInterest := faAddDef(t, app, 1, "CA-FinancialAssistanceInterest", true)
	caAmount := faAddDef(t, app, 2, "CA-FinancialAssistanceAmount", true)
	wwInterest := faAddDef(t, app, 3, "WW-FA", true)
	wwAmount := faAddDef(t, app, 4, "WW-FA Amount", true)

	both := faAddPerson(t, app, 9200401)
	faAddValue(t, app, both, caInterest, "No", faSeasonalAt)
	faAddValue(t, app, both, caAmount, "$500", faSeasonalAt)
	faAddValue(t, app, both, wwInterest, "Yes", faSeasonalAt)
	faAddValue(t, app, both, wwAmount, "$300", faSeasonalAt)

	camperOnly := faAddPerson(t, app, 9200402)
	faAddValue(t, app, camperOnly, caInterest, "Yes", faSeasonalAt)
	faAddValue(t, app, camperOnly, caAmount, "$1,200", faSeasonalAt)

	weekendOnly := faAddPerson(t, app, 9200403)
	faAddValue(t, app, weekendOnly, wwInterest, "Yes", faSeasonalAt)
	faAddValue(t, app, weekendOnly, wwAmount, "$400", faSeasonalAt)

	faRun(t, app)

	type split struct {
		camperInterest bool
		camperAmount   float64
		weekendInt     bool
		weekendAmount  float64
	}
	for pb, want := range map[string]split{
		both:        {false, 500, true, 300},
		camperOnly:  {true, 1200, false, 0},
		weekendOnly: {false, 0, true, 400},
	} {
		row := faRow(t, app, pb)
		got := split{
			row.GetBool("camper_interest_expressed"),
			row.GetFloat("camper_registration_request_amount"),
			row.GetBool("adult_weekend_interest_expressed"),
			row.GetFloat("adult_weekend_registration_request_amount"),
		}
		if got != want {
			t.Errorf("%s: per-program asks = %+v, want %+v", pb, got, want)
		}
	}
	// The legacy pair, unchanged: any yes is interest; the first non-zero amount wins.
	if row := faRow(t, app, camperOnly); !row.GetBool("interest_expressed") ||
		row.GetFloat("registration_request_amount") != 1200 {
		t.Errorf("camper-only legacy pair = (%v, %v), want (true, 1200)",
			row.GetBool("interest_expressed"), row.GetFloat("registration_request_amount"))
	}
	if row := faRow(t, app, weekendOnly); !row.GetBool("interest_expressed") ||
		row.GetFloat("registration_request_amount") != 400 {
		t.Errorf("weekend-only legacy pair = (%v, %v), want (true, 400)",
			row.GetBool("interest_expressed"), row.GetFloat("registration_request_amount"))
	}
	if row := faRow(t, app, both); !row.GetBool("interest_expressed") {
		t.Error("a WW- yes beside a CA- no still sets the legacy interest_expressed")
	}

	if s := faRun(t, app); s.Stats.Updated != 0 || s.Stats.Created != 0 {
		t.Errorf("second run stats = %+v, want nothing created or updated (the new columns compare too)", s.Stats)
	}
}

// The legacy pair is first-value-wins across both prefixes, and the per-program pair is first-value-wins within its
// own prefix, whichever order the values arrive in.
func TestFAMapFieldRoutesEachAskToItsOwnProgram(t *testing.T) {
	t.Parallel()
	s := &FinancialAidApplicationsSync{}
	for _, order := range [][2][2]string{
		{{"WW-FA Amount", "$300"}, {"CA-FinancialAssistanceAmount", "$500"}},
		{{"CA-FinancialAssistanceAmount", "$500"}, {"WW-FA Amount", "$300"}},
	} {
		fa := &faApplicationData{}
		for _, v := range order {
			s.mapFieldToApplication(fa, v[0], v[1])
		}
		first := parseNumberValue(order[0][1])
		if fa.registrationRequestAmount != first {
			t.Errorf("legacy amount = %v, want the first value %v", fa.registrationRequestAmount, first)
		}
		if fa.camperRegistrationRequestAmount != 500 || fa.adultWeekendRegistrationRequestAmount != 300 {
			t.Errorf("per-program amounts = (%v, %v), want (500, 300)",
				fa.camperRegistrationRequestAmount, fa.adultWeekendRegistrationRequestAmount)
		}
	}
	fa := &faApplicationData{}
	s.mapFieldToApplication(fa, "CA-FinancialAssistanceInterest", "Yes")
	s.mapFieldToApplication(fa, "WW-FA", "No")
	if !fa.interestExpressed || !fa.camperInterestExpressed || fa.adultWeekendInterestExpressed {
		t.Errorf("interest (legacy, camper, weekend) = (%v, %v, %v), want (true, true, false)",
			fa.interestExpressed, fa.camperInterestExpressed, fa.adultWeekendInterestExpressed)
	}
}

// A figure no household has (non-finite, or past any real income) reads as unparsed (0), as text
// that is not a number does: one absurd answer must never reach the stored income.
func TestParseNumberValueAbsurdFiguresReadAsUnparsed(t *testing.T) {
	t.Parallel()
	absurd := []string{
		strings.Repeat("9", 307), strings.Repeat("9", 30), "1e29", "$" + strings.Repeat("9", 40), "Inf", "NaN",
	}
	for _, typed := range absurd {
		if got := parseNumberValue(typed); got != 0 {
			t.Errorf("parseNumberValue(%.20q) = %v, want 0", typed, got)
		}
	}
	if got := parseNumberValue("$85,000.50"); got != 85000.5 {
		t.Errorf("a normal figure read as %v", got)
	}
}

// An absurd income figure is not a reported one. parseNumberValue stores it as 0, so marking it
// reported would turn one typo into a reported income of $0, the figure that prices for the most aid.
func TestNoteReportedIncomeIgnoresAbsurdFigures(t *testing.T) {
	t.Parallel()
	for _, typed := range []string{strings.Repeat("9", 30), "1e13", "-1e13", "Inf", "NaN", "$" + strings.Repeat("9", 40)} {
		var fa faApplicationData
		fa.noteReportedIncome("FA-Total Gross Pre-Tax Income", typed)
		if fa.reportedIncome["total_gross_income"] {
			t.Errorf("noteReportedIncome(%.20q) marked the income reported", typed)
		}
	}
	for _, typed := range []string{"0", "$85,000.50"} {
		var fa faApplicationData
		fa.noteReportedIncome("FA-Total Gross Pre-Tax Income", typed)
		if !fa.reportedIncome["total_gross_income"] {
			t.Errorf("noteReportedIncome(%q) did not mark the income reported", typed)
		}
	}
}
