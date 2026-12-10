package sync

import (
	"context"
	"errors"
	gosync "sync"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/camp/kindred/pocketbase/google"
)

// kindred#3197 fix 2. Every finished run used to tell FastAPI to clear its caches, and each
// clear starts a background re-warm (about 10 CPU-seconds an hour across the hourly queue).
// A run of one of the five hourly jobs that wrote nothing now skips that call -- but only when
// it succeeded, and only when every write it can make is counted. These tests pin both halves:
// each kind of write each job makes still tells the API, and a true no-op does not.

// notifiedAfter runs svc once under job, the way a queue runs it, and returns what FastAPI was
// told. A fresh orchestrator each time, so one run's answer cannot leak into the next.
func notifiedAfter(t *testing.T, job string, svc Service, origin runOrigin) []string {
	t.Helper()
	o := NewOrchestrator(nil)
	rec := &recordedNotifications{}
	o.runCompletedNotifier = rec.notify
	o.RegisterService(job, svc)
	_ = o.runSyncAndWait(context.Background(), job, origin)
	return rec.snapshot()
}

func assertTold(t *testing.T, got []string, job string, want bool) {
	t.Helper()
	told := len(got) == 1 && got[0] == job
	switch {
	case want && !told:
		t.Errorf("FastAPI was told %v; want [%s] -- the run wrote, so its caches may be stale", got, job)
	case !want && len(got) != 0:
		t.Errorf("FastAPI was told %v; want nothing -- the run wrote nothing, so a clear only "+
			"re-warms the same data", got)
	}
}

// stepService runs one real step of a sync service as the whole run, and reports that
// service's own GetStats. The write under test goes through the real code and the real
// completion path, not a stand-in Stats.
type stepService struct {
	step  func() error
	stats func() Stats
}

func (s stepService) Sync(context.Context) error { return s.step() }
func (s stepService) GetStats() Stats            { return s.stats() }

// ---------------------------------------------------------------------------------------------
// F1: IsNoOp reads the sub-entities too
// ---------------------------------------------------------------------------------------------

func TestIsNoOpCountsEverySubEntitysWrites(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name string
		sub  Stats
		want bool
	}{
		{"a household created", Stats{Created: 1}, false},
		{"a household updated", Stats{Updated: 1}, false},
		{"a household deleted", Stats{Deleted: 1}, false},
		{"a household save failed", Stats{Errors: 1}, false},
		{"households only skipped", Stats{Skipped: 40}, true},
		{"households only rejected", Stats{Rejected: 2}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			stats := Stats{Skipped: 300, SubStats: map[string]Stats{"households": tc.sub}}
			if got := stats.IsNoOp(); got != tc.want {
				t.Errorf("IsNoOp() = %v, want %v for %+v", got, tc.want, stats)
			}
		})
	}
}

// IsNoOp's one production caller before this change: recordBatchChange, which decides what the
// nightly Google Sheets export re-exports. A persons run whose only change was a household used
// to read as a no-op there, so the households sheet kept last night's data.
func TestAHouseholdsOnlyChangeMarksThePersonsCollectionsForExport(t *testing.T) {
	t.Parallel()
	o := newTestOrchestrator(t)
	o.registerBatch("nightly")

	o.recordBatchChange("nightly", "persons", Stats{
		Skipped:  300,
		SubStats: map[string]Stats{"households": {Updated: 1, Skipped: 120}},
	})

	got := o.batchChangedCollections("nightly")
	for _, c := range []string{"persons", "households"} {
		if !got[c] {
			t.Errorf("%s not marked changed after a households-only change; the export skips it", c)
		}
	}
}

// ---------------------------------------------------------------------------------------------
// The gate, per job and per write kind
// ---------------------------------------------------------------------------------------------

// Every write kind the audit found for each hourly job, as the Stats the job reports for it.
// The real-service tests below prove the previously uncounted kinds (G1-G5) report exactly
// these shapes; the counted kinds go through base_sync.go's ProcessSimpleRecord,
// ProcessCompositeRecord and orphan sweep, whose counting their own tests pin.
func TestEachHourlyJobTellsTheAPIAboutEveryKindOfWriteAndNothingElse(t *testing.T) {
	t.Parallel()
	sub := func(name string, s Stats) Stats {
		return Stats{Skipped: 50, SubStats: map[string]Stats{name: s}}
	}
	type writeKind struct {
		name  string
		stats Stats
		tell  bool
	}
	jobs := map[string][]writeKind{
		"sessions": {
			{"no-op: every session unchanged", Stats{Skipped: 40}, false},
			{"a session created", Stats{Created: 1}, true},
			{"a session updated, un-retired, or retired by the sweep", Stats{Updated: 1}, true},
			{"an unreferenced session deleted by the sweep", Stats{Deleted: 1}, true},
		},
		"attendees": {
			{"no-op: every enrollment unchanged", Stats{Skipped: 900}, false},
			{"an enrollment created", Stats{Created: 1}, true},
			// A status change also writes attendee_status_history; the same row's status then
			// differs, so the attendee update counts it.
			{"an enrollment updated, un-retired, or retired by the sweep", Stats{Updated: 1}, true},
			{"an enrollment deleted by the sweep", Stats{Deleted: 1}, true},
		},
		"persons": {
			{"no-op: every person and household unchanged",
				sub("households", Stats{Skipped: 120}), false},
			{"a person created", Stats{Created: 1}, true},
			{"a person updated or un-retired", Stats{Updated: 1}, true},
			{"a household retired by the sweep", sub("households_retired", Stats{Updated: 1}), true},
			{"G1: a household created", sub("households", Stats{Created: 1}), true},
			{"G1: a household updated or un-retired", sub("households", Stats{Updated: 1}), true},
			{"G2: a person's household relation re-pointed or filled",
				sub("person_household_relations", Stats{Updated: 1}), true},
			{"G3: a household's aid adults rewritten or cleared", sub("aid_household_adults", Stats{Updated: 1}), true},
			{"G4: an attendee's person relation back-filled",
				sub("attendee_person_relations", Stats{Updated: 1}), true},
		},
		"bunk_assignments": {
			{"no-op: every placement unchanged", Stats{Skipped: 700}, false},
			{"a placement created", Stats{Created: 1}, true},
			{"a placement updated", Stats{Updated: 1}, true},
			{"a placement deleted by the sweep", Stats{Deleted: 1}, true},
		},
		"aid_google_form_responses": {
			{"no-op: no pull this season (N-1, or no form configured)", Stats{}, false},
			{"a response created", Stats{Created: 1}, true},
			{"a response updated", Stats{Updated: 1}, true},
			{"a response marked deleted", Stats{Deleted: 1}, true},
			{"G5: the form row created on the first pull", sub("aid_google_forms", Stats{Created: 1}), true},
			{"G5: the form row stamped by a pull", sub("aid_google_forms", Stats{Updated: 1}), true},
		},
	}
	for job, kinds := range jobs {
		for _, kind := range kinds {
			t.Run(job+"/"+kind.name, func(t *testing.T) {
				t.Parallel()
				got := notifiedAfter(t, job, &MockService{name: job, stats: kind.stats}, newBatch(triggerHourly))
				assertTold(t, got, job, kind.tell)
			})
		}
	}
}

// The skip is scoped by job, not by trigger: the same five services run nightly, on a staff
// press and in the weekly all-seasons pass, through the same write sites, all counted.
func TestANoOpRunOfAnHourlyJobSkipsTheClearWhateverStartedIt(t *testing.T) {
	t.Parallel()
	for _, trigger := range []string{triggerHourly, triggerDaily, triggerManual, triggerHistorical} {
		t.Run(trigger, func(t *testing.T) {
			t.Parallel()
			got := notifiedAfter(t, "persons", &MockService{name: "persons", stats: Stats{Skipped: 10}},
				newBatch(trigger))
			assertTold(t, got, "persons", false)
		})
	}
}

// Any job outside the five keeps telling the API after every run. Their writes were not
// audited, and two are known to write something IsNoOp cannot see: aid_postings dates the
// Camperships ledger through its sync_runs row, and the Jotform pull stamps jotform_forms.
func TestAJobOutsideTheHourlyFiveTellsTheAPIEvenWhenItWroteNothing(t *testing.T) {
	t.Parallel()
	for _, job := range []string{"jotform_submissions", "aid_postings", "financial_transactions", "staff"} {
		t.Run(job, func(t *testing.T) {
			t.Parallel()
			got := notifiedAfter(t, job, &MockService{name: job}, newBatch(triggerHourly))
			assertTold(t, got, job, true)
		})
	}
}

// A run that failed may have written before it stopped (finishCompletedRun's own contract).
func TestAFailedHourlyRunTellsTheAPIEvenWithNothingCounted(t *testing.T) {
	t.Parallel()
	for _, job := range []string{"sessions", "attendees", "persons", "bunk_assignments", "aid_google_form_responses"} {
		t.Run(job, func(t *testing.T) {
			t.Parallel()
			svc := &MockService{name: job, shouldFail: true, failWith: errors.New("campminder timed out")}
			got := notifiedAfter(t, job, svc, newBatch(triggerHourly))
			assertTold(t, got, job, true)
		})
	}
}

// A households save that failed is counted in SubStats only; it fails the run
// (totalInfrastructureErrors), so the run tells the API.
func TestASubEntitySaveFailureTellsTheAPI(t *testing.T) {
	t.Parallel()
	svc := &MockService{name: "persons", stats: Stats{SubStats: map[string]Stats{"households": {Errors: 1}}}}
	got := notifiedAfter(t, "persons", svc, newBatch(triggerHourly))
	assertTold(t, got, "persons", true)
}

// G6. A panicked run keeps the empty Stats it started with, so it would read as a no-op. Both
// recover blocks now count the panic as an error, and the gate skips only a successful run.
func TestAPanickedHourlyRunTellsTheAPIAndCountsTheFailure(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	rec := &recordedNotifications{}
	o.runCompletedNotifier = rec.notify
	o.RegisterService("persons", panickingService{})

	_ = o.runSyncAndWait(context.Background(), "persons", newBatch(triggerHourly))

	assertTold(t, rec.snapshot(), "persons", true)
	st := o.GetStatus("persons")
	if st == nil || st.Status != statusFailed || st.Summary.Errors != 1 {
		t.Fatalf("published %+v; want a failed run with Errors = 1", st)
	}
}

func TestAPanickedRunOfACallerSuppliedServiceTellsTheAPIAndCountsTheFailure(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	rec := &recordedNotifications{}
	o.runCompletedNotifier = rec.notify

	if err := o.RunSingleSyncWithService(context.Background(), "attendees", panickingService{},
		newBatch(triggerManual)); err != nil {
		t.Fatalf("RunSingleSyncWithService: %v", err)
	}
	st := awaitPublished(t, o, "attendees")

	assertTold(t, rec.snapshot(), "attendees", true)
	if st.Status != statusFailed || st.Summary.Errors != 1 {
		t.Fatalf("published %+v; want a failed run with Errors = 1", st)
	}
}

// Skipping the clear changes nothing else about the run: its sync_runs row is written and it is
// published, exactly as a run that told the API.
func TestASkippedNoOpRunIsStillRecordedAndPublished(t *testing.T) {
	t.Parallel()
	app := newSyncRunsApp(t)
	o := newAppOrchestrator(t, app)
	rec := &recordedNotifications{}
	o.runCompletedNotifier = rec.notify
	o.RegisterService("bunk_assignments", &MockService{name: "bunk_assignments", stats: Stats{Skipped: 700}})

	if err := o.runSyncAndWait(context.Background(), "bunk_assignments", newBatch(triggerHourly)); err != nil {
		t.Fatalf("runSyncAndWait: %v", err)
	}

	assertTold(t, rec.snapshot(), "bunk_assignments", false)
	rows, err := app.FindAllRecords(syncRunsCollection)
	if err != nil {
		t.Fatalf("FindAllRecords: %v", err)
	}
	if len(rows) != 1 || rows[0].GetString("status") != statusSuccess || rows[0].GetInt("skipped_count") != 700 {
		t.Fatalf("sync_runs = %d rows; want the one successful run, recorded as before", len(rows))
	}
	if st := o.GetStatus("bunk_assignments"); st == nil || st.EndTime == nil || st.Status != statusSuccess {
		t.Fatalf("published %+v; want the finished run", st)
	}
}

// ---------------------------------------------------------------------------------------------
// The previously uncounted writes, through the real code
// ---------------------------------------------------------------------------------------------

// G1: a household CampMinder changed, with no person field changed. Counted only in
// SubStats["households"], which IsNoOp now reads.
func TestAPersonsRunThatOnlyChangesAHouseholdTellsTheAPI(t *testing.T) {
	t.Parallel()
	const year = 2026
	app := newHouseholdsTestApp(t)
	seedHousehold(t, app, 7001, year) // greeting "stored last run"
	s := NewPersonsSync(app, nil)
	existing := map[int]*core.Record{7001: findByCMID(t, app, "households", 7001, year)}
	payload := map[int]map[string]any{7001: {"ID": float64(7001), "Greeting": "The Johnson Family"}}
	svc := stepService{
		step: func() error {
			householdStats := s.processHouseholds(payload, existing, year)
			s.householdStats = &householdStats // as Sync does
			return nil
		},
		stats: s.GetStats,
	}

	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", true)
	// The same payload again: the household already holds it.
	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", false)
}

// G2: a person CampMinder moved to another household. updatePersonHouseholdRelations saved it
// and counted it nowhere.
func TestAPersonsRunThatOnlyRepointsAHouseholdRelationTellsTheAPI(t *testing.T) {
	t.Parallel()
	app, person, hh := repointFixture(t)
	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}
	moved := map[int]personHouseholdIDs{5001: {PrincipalID: 7002, PrimaryChildhoodID: 7002, AlternateChildhoodID: 7002}}
	svc := stepService{
		step:  func() error { return s.updatePersonHouseholdRelations(2026, hh, moved) },
		stats: s.GetStats,
	}

	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", true)
	if got := s.GetStats().SubStats["person_household_relations"].Updated; got != 1 {
		t.Errorf("person_household_relations.Updated = %d, want 1", got)
	}
	if got := reload(t, app, person.Id).GetString("household"); got != hh[7002].Id {
		t.Fatalf("household = %q, want the re-point saved", got)
	}
	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", false)
}

func TestAFailedHouseholdRelationSaveFailsThePersonsRun(t *testing.T) {
	t.Parallel()
	app, _, hh := repointFixture(t)
	app.OnRecordUpdate("persons").BindFunc(func(*core.RecordEvent) error { return errors.New("disk full") })
	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}
	moved := map[int]personHouseholdIDs{5001: {PrincipalID: 7002}}

	if err := s.updatePersonHouseholdRelations(2026, hh, moved); err != nil {
		t.Fatalf("update: %v", err)
	}
	stats := s.GetStats()
	if got := stats.SubStats["person_household_relations"].Errors; got != 1 {
		t.Errorf("person_household_relations.Errors = %d, want 1", got)
	}
	if totalInfrastructureErrors(&stats) != 1 {
		t.Errorf("a failed save must fail the run; stats = %+v", stats)
	}
}

// G4: an attendee whose person relation was empty, back-filled after the persons write.
func TestAPersonsRunThatOnlyBackfillsAnAttendeesPersonTellsTheAPI(t *testing.T) {
	t.Parallel()
	app, attendee := attendeeBackfillFixture(t)
	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}
	svc := stepService{
		step:  func() error { return s.updateAttendeeRelations(2026) },
		stats: s.GetStats,
	}

	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", true)
	if got := s.GetStats().SubStats["attendee_person_relations"].Updated; got != 1 {
		t.Errorf("attendee_person_relations.Updated = %d, want 1", got)
	}
	reloaded, err := app.FindRecordById("attendees", attendee.Id)
	if err != nil || reloaded.GetString("person") == "" {
		t.Fatalf("the back-fill was not saved (err %v)", err)
	}
	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", false)
}

func TestAFailedAttendeeBackfillSaveFailsThePersonsRun(t *testing.T) {
	t.Parallel()
	app, _ := attendeeBackfillFixture(t)
	app.OnRecordUpdate("attendees").BindFunc(func(*core.RecordEvent) error { return errors.New("disk full") })
	s := &PersonsSync{BaseSyncService: BaseSyncService{App: app}}

	if err := s.updateAttendeeRelations(2026); err != nil {
		t.Fatalf("update: %v", err)
	}
	stats := s.GetStats()
	if got := stats.SubStats["attendee_person_relations"].Errors; got != 1 {
		t.Errorf("attendee_person_relations.Errors = %d, want 1", got)
	}
	if totalInfrastructureErrors(&stats) != 1 {
		t.Errorf("a failed save must fail the run; stats = %+v", stats)
	}
}

// attendeeBackfillFixture seeds one person (CampMinder id 5001, 2026) and one attendee naming
// that person by CampMinder id with its person relation still empty.
func attendeeBackfillFixture(t *testing.T) (core.App, *core.Record) {
	t.Helper()
	app := newMinimalPersonsTestApp(t)
	saveRecord(t, app, "persons", map[string]any{"cm_id": 5001, "year": 2026})

	attendees := core.NewBaseCollection("attendees")
	attendees.Fields.Add(&core.DateField{Name: retiredAtField})
	attendees.Fields.Add(&core.NumberField{Name: "person_id"})
	attendees.Fields.Add(&core.TextField{Name: "person"})
	attendees.Fields.Add(&core.NumberField{Name: "year"})
	if err := app.Save(attendees); err != nil {
		t.Fatalf("create attendees: %v", err)
	}
	attendee := core.NewRecord(attendees)
	attendee.Set("person_id", 5001)
	attendee.Set("year", 2026)
	if err := app.Save(attendee); err != nil {
		t.Fatalf("seed attendee: %v", err)
	}
	return app, attendee
}

// G5: the adult aid form pull stamps its season row on every pull, which Form intake shows as
// "last pulled". It stays out of the top-level counts, which fire the intake rebuild.
func TestEveryAdultAidFormPullTellsTheAPIAndOnlyAResponseChangeRebuildsIntake(t *testing.T) {
	t.Parallel()
	app := newAidFormTestApp(t)
	seedAidFormWeekends(t, app)
	fake := &fakeGoogleForm{def: gfDefinition(), resp: []google.FormResponse{gfRachel()}}
	intakes := 0
	s := NewAidGoogleFormResponsesSync(app)
	s.Year, s.Fetcher = gfYear, fake
	s.FormIDs = func() (map[int]string, error) { return map[int]string{gfYear: gfFormID}, nil }
	s.PrimarySeason = func() (int, error) { return gfYear, nil }
	s.IntakeTrigger = func(context.Context, int) error { intakes++; return nil }

	assertTold(t, notifiedAfter(t, "aid_google_form_responses", s, newBatch(triggerHourly)),
		"aid_google_form_responses", true)
	if got := s.GetStats().SubStats["aid_google_forms"].Created; got != 1 {
		t.Errorf("first pull: aid_google_forms.Created = %d, want 1", got)
	}

	// Nothing in the responses changed; only the season row's stamp did.
	assertTold(t, notifiedAfter(t, "aid_google_form_responses", s, newBatch(triggerHourly)),
		"aid_google_form_responses", true)
	st := s.GetStats()
	if st.SubStats["aid_google_forms"].Updated != 1 || st.Created+st.Updated+st.Deleted != 0 {
		t.Errorf("second pull stats = %+v; want only the season row's stamp", st)
	}
	if intakes != 1 {
		t.Errorf("intake rebuilt %d times; want once, for the first pull's new response", intakes)
	}

	// The prior season pulls nothing and writes nothing.
	s.Year = gfYear - 1
	assertTold(t, notifiedAfter(t, "aid_google_form_responses", s, newBatch(triggerHourly)),
		"aid_google_form_responses", false)
}

// A persons run that returns early must not report the households of the run before it.
func TestAPersonsRunReportsOnlyItsOwnSubEntityCounts(t *testing.T) {
	t.Parallel()
	app := newMinimalPersonsTestApp(t) // no attendees collection: the run fails at its first read
	s := NewPersonsSync(app, &campminder.Client{})
	s.householdStats = &Stats{Created: 3}
	s.householdsRetiredStats = Stats{Updated: 2}

	if err := s.Sync(context.Background()); err == nil {
		t.Fatal("want the attendees read to fail")
	}
	if subs := s.GetStats().SubStats; subs != nil {
		t.Errorf("SubStats = %+v; want none -- this run wrote no household", subs)
	}
}

// G3: the Camperships aid step rewrote a household's adults (a name or a principal role
// changed in CampMinder). syncAidAdults counted it, and runAidAdults threw the count away.
func TestAPersonsRunThatOnlyRewritesAidAdultsTellsTheAPI(t *testing.T) {
	t.Parallel()
	app := aidAdultsTestApp(t)
	for _, h := range []int{9410001, 9410002, 9410003, 9410004} {
		aidAdultsHousehold(t, app, h, nil)
	}
	relatives, households, fetch := seedAidAdultsCohort(t, app)
	batch := &personBatchResult{relatives: relatives, personHouseholdMap: households}
	s := NewPersonsSync(app, nil)
	svc := stepService{
		step:  func() error { s.recordAidAdults(aidAdultsYear, batch, fetch.fetch); return nil },
		stats: s.GetStats,
	}

	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", true)
	if got := s.GetStats().SubStats["aid_household_adults"].Updated; got != 2 {
		t.Errorf("aid_household_adults.Updated = %d, want 2 (9410001 and 9410002 named)", got)
	}
	// The same relatives again: every household already holds its adults.
	assertTold(t, notifiedAfter(t, "persons", svc, newBatch(triggerHourly)), "persons", false)
}

// A failed relatives fetch writes nothing and is still counted as the run's error.
func TestAFailedAidAdultsStepFailsThePersonsRun(t *testing.T) {
	t.Parallel()
	app := aidAdultsTestApp(t)
	relatives, households, fetch := seedAidAdultsCohort(t, app)
	fetch.err = errors.New("campminder unavailable")
	s := NewPersonsSync(app, nil)

	s.recordAidAdults(aidAdultsYear, &personBatchResult{relatives: relatives, personHouseholdMap: households},
		fetch.fetch)

	stats := s.GetStats()
	if totalInfrastructureErrors(&stats) != 1 {
		t.Errorf("a failed aid step must fail the run; stats = %+v", stats)
	}
}

// ---------------------------------------------------------------------------------------------
// Review round: a clear that did not land is owed, and a panic still reaches the export
// ---------------------------------------------------------------------------------------------

// scriptedService reports the next Stats of its script on each run, so one orchestrator can run
// the same job several times with different results.
type scriptedService struct {
	mu     gosync.Mutex
	script []Stats
	runs   int
}

func (s *scriptedService) Sync(context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.runs++
	return nil
}

func (s *scriptedService) GetStats() Stats {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.script[s.runs-1]
}

// flakyNotifier records every call, fails the first `failures` of them as an API answering 5xx
// would, and sleeps `delay` on the first call as a wedged API would.
type flakyNotifier struct {
	recordedNotifications
	failures int
	delay    time.Duration
	calls    int
}

func (f *flakyNotifier) notify(syncType string) error {
	_ = f.recordedNotifications.notify(syncType)
	f.mu.Lock()
	f.calls++
	first, delay := f.calls == 1, f.delay
	fail := f.failures > 0
	if fail {
		f.failures--
	}
	f.mu.Unlock()
	if first && delay > 0 {
		time.Sleep(delay)
	}
	if fail {
		return errors.New("FastAPI answered 503")
	}
	return nil
}

// runPersonsScript runs persons once per Stats in script, hourly, on one orchestrator.
func runPersonsScript(t *testing.T, o *Orchestrator, script ...Stats) {
	t.Helper()
	svc := &scriptedService{script: script}
	o.RegisterService("persons", svc)
	for range script {
		if err := o.runSyncAndWait(context.Background(), "persons", newBatch(triggerHourly)); err != nil {
			t.Fatalf("runSyncAndWait: %v", err)
		}
	}
}

// A run that wrote but whose clear failed (a 5xx, a refused connection) leaves FastAPI stale.
// Before #3197 the next hourly run cleared again regardless, so that lasted at most an hour. The
// next quiet run must still clear, and only a confirmed clear lets the one after it skip.
func TestAClearThatFailedIsRetriedByTheNextQuietRun(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	api := &flakyNotifier{failures: 1}
	o.runCompletedNotifier = api.notify

	runPersonsScript(t, o, Stats{Updated: 3}, Stats{Skipped: 300}, Stats{Skipped: 300})

	assertNotified(t, &api.recordedNotifications, "persons", "persons")
}

// The same for a clear FastAPI did not confirm before the notify timeout: the run published
// without knowing the caches were cleared, so the next quiet run clears again.
func TestAClearThatTimedOutIsRetriedByTheNextQuietRun(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	o.runCompletedNotifyTimeout = 20 * time.Millisecond
	api := &flakyNotifier{delay: 200 * time.Millisecond}
	o.runCompletedNotifier = api.notify

	runPersonsScript(t, o, Stats{Updated: 3}, Stats{Skipped: 300}, Stats{Skipped: 300})

	assertNotified(t, &api.recordedNotifications, "persons", "persons")
}

// A clear owed by one job is not paid by, and does not hold up, another job's quiet run.
func TestAnOwedClearIsOwedByItsOwnJobOnly(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	api := &flakyNotifier{failures: 1}
	o.runCompletedNotifier = api.notify

	runPersonsScript(t, o, Stats{Updated: 3})
	o.RegisterService("sessions", &MockService{name: "sessions", stats: Stats{Skipped: 40}})
	if err := o.runSyncAndWait(context.Background(), "sessions", newBatch(triggerHourly)); err != nil {
		t.Fatalf("runSyncAndWait: %v", err)
	}

	assertNotified(t, &api.recordedNotifications, "persons")
}

// A panicked run now counts Errors = 1 because it may have saved rows before it stopped. The
// nightly export's changed-collections filter must hear the same, or the sheets of a job that
// wrote and then panicked keep last night's data.
func TestAPanickedRunMarksItsCollectionsForExport(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	origin := newBatch(triggerDaily)
	o.registerBatch(origin.batchID)
	o.RegisterService("persons", panickingService{})

	_ = o.runSyncAndWait(context.Background(), "persons", origin)

	got := o.batchChangedCollections(origin.batchID)
	for _, c := range []string{"persons", "households"} {
		if !got[c] {
			t.Errorf("%s not marked changed after a panicked persons run; the export skips it", c)
		}
	}
}

func TestAPanickedCallerSuppliedRunMarksItsCollectionsForExport(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	origin := newBatch(triggerDaily)
	o.registerBatch(origin.batchID)

	if err := o.RunSingleSyncWithService(context.Background(), "attendees", panickingService{},
		origin); err != nil {
		t.Fatalf("RunSingleSyncWithService: %v", err)
	}
	awaitPublished(t, o, "attendees")

	if !o.batchChangedCollections(origin.batchID)["attendees"] {
		t.Error("attendees not marked changed after a panicked attendees run; the export skips it")
	}
}

// TestPersonsWALCheckpointCountsEverySubEntityWrite pins the post-sweep checkpoint's trigger to the
// whole write census, not the persons counts alone: a run that only retired households (or only
// re-pointed links) writes rows, and BaseSyncService.ForceWALCheckpoint, which reads only the
// persons Created/Updated, would skip the flush (kindred#3197, after retirements moved out of
// persons Updated).
func TestPersonsWALCheckpointCountsEverySubEntityWrite(t *testing.T) {
	t.Parallel()

	quiet := &PersonsSync{}
	if quiet.walCheckpointNeeded() {
		t.Error("walCheckpointNeeded() = true on a run that wrote nothing, want false")
	}

	retiredOnly := &PersonsSync{householdsRetiredStats: Stats{Updated: 1}}
	if !retiredOnly.walCheckpointNeeded() {
		t.Error("walCheckpointNeeded() = false on a run that retired a household, want true")
	}

	linksOnly := &PersonsSync{householdRelationStats: Stats{Updated: 2}}
	if !linksOnly.walCheckpointNeeded() {
		t.Error("walCheckpointNeeded() = false on a run that re-pointed household links, want true")
	}
}
