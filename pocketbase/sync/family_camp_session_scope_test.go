package sync

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The bounded family-camp pass covers every family-camp weekend in the year (kindred#2482).
// kindred#2601 narrows ONE press of Refresh Housing to the weekend the operator is actually
// looking at, without disturbing the 3am cron's whole-cohort pass.
//
// The two behaviors are one branch apart and the tests below pin BOTH halves deliberately:
// the narrowing is the new feature, and the union is the cron's contract. Testing only the
// narrowing would let a later edit collapse the union case and go green -- which is exactly
// the regression that matters, because the cron is unattended and silent.
//
// Measured cost that motivates the narrowing (2026 production snapshot, any status): the
// union is 782 persons / 448 households across 9 attended weekends, while the largest single
// weekend is 175 persons. The two custom-values jobs are ~96% of the ~13.5 min chain, so one
// weekend is a ~4x saving at worst and ~5x typical.

// scopeSessionFixture builds two family-camp weekends, each with its own household and
// person, plus one summer session that must never appear in either cohort.
func scopeSessionFixture(t *testing.T, year int) (app core.App, weekendOneCMID int) {
	t.Helper()
	app = cadenceTestApp(t)

	fc1 := cadenceAddSession(t, app, 1001, sessionTypeFamily, year)
	fc2 := cadenceAddSession(t, app, 1002, sessionTypeFamily, year)
	summer := cadenceAddSession(t, app, 2001, sessionTypeMain, year)

	hh1 := cadenceAddHousehold(t, app, 701, year)
	hh2 := cadenceAddHousehold(t, app, 702, year)
	hhSummer := cadenceAddHousehold(t, app, 703, year)

	p1 := cadenceAddPerson(t, app, 801, 701, year, hh1)
	p2 := cadenceAddPerson(t, app, 802, 702, year, hh2)
	pSummer := cadenceAddPerson(t, app, 803, 703, year, hhSummer)

	// Non-enrolled on purpose: the bounded pass is any-status, and narrowing must not
	// quietly reintroduce an enrolled-only filter.
	cadenceAddAttendee(t, app, p1, fc1, "cancelled", 801, 32, year)
	cadenceAddAttendee(t, app, p2, fc2, "waitlisted", 802, 8, year)
	cadenceAddAttendee(t, app, pSummer, summer, "enrolled", 803, statusIDActiveEnrolled, year)

	return app, 1001
}

func TestScopeFamilyCamp_SessionNarrowsPersonCohort(t *testing.T) {
	t.Parallel()
	const year = 2026
	app, weekendOne := scopeSessionFixture(t, year)

	sync := NewPersonCustomFieldValuesSync(app, nil)
	sync.Scope = ScopeFamilyCamp
	sync.SetSession(strconv.Itoa(weekendOne))

	ids, err := sync.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{801}) {
		t.Errorf("getPersonIDsToSync (family-camp scope, session %d) = %v, want [801] -- "+
			"a session-scoped press must cover ONLY that weekend", weekendOne, ids)
	}
}

// TestScopeFamilyCamp_NoSessionKeepsPersonUnion is the cron's contract, and it is the half
// most likely to rot: the 3am pass sets no session, and must keep covering every weekend.
func TestScopeFamilyCamp_NoSessionKeepsPersonUnion(t *testing.T) {
	t.Parallel()
	const year = 2026
	app, _ := scopeSessionFixture(t, year)

	sync := NewPersonCustomFieldValuesSync(app, nil)
	sync.Scope = ScopeFamilyCamp
	// Session deliberately left at the constructor's default -- this is the cron's shape.

	ids, err := sync.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{801, 802}) {
		t.Errorf("getPersonIDsToSync (family-camp scope, no session) = %v, want [801 802] -- "+
			"the unattended daily pass must still span every family-camp weekend", ids)
	}
}

func TestScopeFamilyCamp_SessionNarrowsHouseholdCohort(t *testing.T) {
	t.Parallel()
	const year = 2026
	app, weekendOne := scopeSessionFixture(t, year)

	sync := NewHouseholdCustomFieldValuesSync(app, nil)
	sync.Scope = ScopeFamilyCamp
	sync.SetSession(strconv.Itoa(weekendOne))

	ids, err := sync.getHouseholdIDsToSync(year)
	if err != nil {
		t.Fatalf("getHouseholdIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{701}) {
		t.Errorf("getHouseholdIDsToSync (family-camp scope, session %d) = %v, want [701]",
			weekendOne, ids)
	}
}

func TestScopeFamilyCamp_NoSessionKeepsHouseholdUnion(t *testing.T) {
	t.Parallel()
	const year = 2026
	app, _ := scopeSessionFixture(t, year)

	sync := NewHouseholdCustomFieldValuesSync(app, nil)
	sync.Scope = ScopeFamilyCamp

	ids, err := sync.getHouseholdIDsToSync(year)
	if err != nil {
		t.Fatalf("getHouseholdIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{701, 702}) {
		t.Errorf("getHouseholdIDsToSync (family-camp scope, no session) = %v, want [701 702]", ids)
	}
}

// TestScopeAll_SessionStillHonored guards the branch that was ALREADY there: narrowing the
// family-camp case must not disturb the unrestricted instance's own session filter, which
// backs manual `?session=` runs and is enrolled-only by design.
func TestScopeAll_SessionStillHonored(t *testing.T) {
	t.Parallel()
	const year = 2026
	app := cadenceTestApp(t)

	summer := cadenceAddSession(t, app, 2001, sessionTypeMain, year)
	hh := cadenceAddHousehold(t, app, 703, year)
	p := cadenceAddPerson(t, app, 803, 703, year, hh)
	cadenceAddAttendee(t, app, p, summer, "enrolled", 803, statusIDActiveEnrolled, year)

	sync := NewPersonCustomFieldValuesSync(app, nil)
	sync.SetSession("2001")

	ids, err := sync.getPersonIDsToSync(year)
	if err != nil {
		t.Fatalf("getPersonIDsToSync: %v", err)
	}
	if !intsEqual(ids, []int{803}) {
		t.Errorf("getPersonIDsToSync (unscoped, session 2001) = %v, want [803]", ids)
	}
}

// sessionSpy is a minimal Service carrying a Session field, mirroring yearSetterSpy's shape
// for the identical reason: it distinguishes "never touched" from "touched with the default".
type sessionSpy struct {
	name    string
	session string
	ran     bool
}

func (s *sessionSpy) Sync(context.Context) error { s.ran = true; return nil }
func (s *sessionSpy) GetStats() Stats            { return Stats{} }
func (s *sessionSpy) SetSession(session string)  { s.session = session }

// TestRefreshHousingLeavesRegisteredSingletonUntouched is the kindred#2105 regression pin, and
// it is the most important test in this file.
//
// api.go's two on-demand custom-values handlers already carry the finding in a comment:
// mutating the SHARED registered singleton let a rejected (409) request's SetSession stick
// before MarkSyncRunning ever ran, "silently narrowing whichever request was actually in
// flight". A session-scoped Refresh Housing must therefore never write to the registered
// instance -- if it does, a second press (or the unattended 3am cron) inherits a weekend
// nobody asked for, and nothing crashes to say so.
//
// The assertion is deliberately on the SINGLETON rather than on the run's output: a test that
// only checked the scoped run's cohort would pass just as happily with the singleton
// corrupted underneath it.
func TestRefreshHousingLeavesRegisteredSingletonUntouched(t *testing.T) {
	t.Parallel()
	o := newTestOrchestrator(t)

	const jobID = "person_custom_values_family_camp"
	registered := &sessionSpy{name: jobID, session: DefaultSession}
	o.RegisterService(jobID, registered)

	scoped := &sessionSpy{name: jobID, session: "1001"}

	if err := o.RunSyncSequence(context.Background(),
		[]string{jobID}, map[string]Service{jobID: scoped}, newBatch(triggerManual)); err != nil {
		t.Fatalf("RunSyncSequence: %v", err)
	}

	if registered.session != DefaultSession {
		t.Errorf("registered singleton Session = %q after a session-scoped Refresh Housing, "+
			"want %q -- kindred#2105: a narrowed press must never reach the shared instance",
			registered.session, DefaultSession)
	}
	if registered.ran {
		t.Error("the registered singleton RAN -- the override was ignored and the press " +
			"silently covered every weekend")
	}
	if !scoped.ran {
		t.Error("the request-scoped instance never ran")
	}
}

// TestRunSyncSequenceNilOverridesUsesRegistry keeps the existing sequence behavior pinned:
// every caller that passes no overrides -- the crons, Refresh Bunking, Run Phase -- must be
// entirely unaffected by this change.
func TestRunSyncSequenceNilOverridesUsesRegistry(t *testing.T) {
	t.Parallel()
	o := newTestOrchestrator(t)

	registered := &sessionSpy{name: "spy", session: DefaultSession}
	o.RegisterService("spy", registered)

	if err := o.RunSyncSequence(context.Background(), []string{"spy"}, nil, newBatch(triggerManual)); err != nil {
		t.Fatalf("RunSyncSequence: %v", err)
	}
	if !registered.ran {
		t.Error("registered service did not run with nil overrides")
	}
}

// ── Refresh Housing's API surface (kindred#2601) ─────────────────────────────────────────

// TestRefreshFamilyCampOverridesEmptyForWholeCohort pins the compatibility half: with no
// weekend named, the handler must produce NO overrides, so the sequence is byte-identical to
// the one that shipped in kindred#2478/#2592. "all" and "" are the same answer.
func TestRefreshFamilyCampOverridesEmptyForWholeCohort(t *testing.T) {
	t.Parallel()

	for _, session := range []string{"", DefaultSession} {
		if got := refreshFamilyCampOverrides(nil, nil, session); len(got) != 0 {
			t.Errorf("refreshFamilyCampOverrides(%q) = %v, want empty -- an unscoped press "+
				"must run the registered services exactly as before", session, got)
		}
	}
}

// TestRefreshFamilyCampTimeoutCoversTheAidCohort: an unscoped press runs the registered
// bounded custom-values jobs, which since campership SP1 also carry the aid cohort (about
// 890 persons / 513 households on the prod snapshot, against the 782 / 448 family-camp
// union). That roughly doubles the ~96% of the chain those two jobs are, taking the worst
// observed 17m39s to about 35 minutes. The old 25-minute timeout would truncate it before
// family_camp_derived and lodging_assignments ran.
func TestRefreshFamilyCampTimeoutCoversTheAidCohort(t *testing.T) {
	t.Parallel()
	const doubledWorstObserved = 35 * time.Minute
	if refreshFamilyCampTimeout < doubledWorstObserved+doubledWorstObserved/5 {
		t.Errorf("refreshFamilyCampTimeout = %v, want at least ~20%% headroom over the ~%v an "+
			"unscoped press is estimated to take with the aid cohort", refreshFamilyCampTimeout, doubledWorstObserved)
	}
}

// TestRefreshFamilyCampOverridesScopeBothCustomValuesJobs pins WHICH jobs get narrowed.
// Scoping only the person job would be a silent half-fix: the household pass is 4.0 of the
// chain's 13.5 minutes and covers the same ten weekends.
func TestRefreshFamilyCampOverridesScopeBothCustomValuesJobs(t *testing.T) {
	t.Parallel()

	overrides := refreshFamilyCampOverrides(nil, nil, "1001")

	wantJobs := []string{
		scopedID(serviceNamePersonCustomValues, ScopeFamilyCamp),
		scopedID(serviceNameHouseholdCustomValues, ScopeFamilyCamp),
	}
	if len(overrides) != len(wantJobs) {
		t.Fatalf("refreshFamilyCampOverrides(\"1001\") covers %d jobs, want %d (%v) -- the four "+
			"cheap jobs in the chain are year-wide and must NOT be overridden",
			len(overrides), len(wantJobs), wantJobs)
	}

	for _, job := range wantJobs {
		svc, ok := overrides[job]
		if !ok {
			t.Errorf("no request-scoped instance for %q", job)
			continue
		}
		sessioned, ok := svc.(interface{ SetSession(string) })
		if !ok {
			t.Errorf("%q override cannot carry a session", job)
			continue
		}
		_ = sessioned

		switch v := svc.(type) {
		case *PersonCustomFieldValuesSync:
			if v.Session != "1001" || v.Scope != ScopeFamilyCamp {
				t.Errorf("%q override = {Session:%q Scope:%q}, want {\"1001\" %q}",
					job, v.Session, v.Scope, ScopeFamilyCamp)
			}
		case *HouseholdCustomFieldValuesSync:
			if v.Session != "1001" || v.Scope != ScopeFamilyCamp {
				t.Errorf("%q override = {Session:%q Scope:%q}, want {\"1001\" %q}",
					job, v.Session, v.Scope, ScopeFamilyCamp)
			}
		default:
			t.Errorf("%q override has unexpected type %T", job, svc)
		}
	}
}

// TestHandleRefreshFamilyCampRejectsInvalidSession keeps the parameter honest at the edge,
// the same way handleIndividualSync does. A junk weekend must not reach ResolveSessionCMIDs
// and surface as a mid-sequence failure after the handler has already answered 200.
func TestHandleRefreshFamilyCampRejectsInvalidSession(t *testing.T) {
	t.Parallel()

	scheduler := NewScheduler(nil)
	for _, job := range GetRefreshFamilyCampJobs() {
		scheduler.GetOrchestrator().RegisterService(job, &MockService{name: job})
	}

	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, "/?session=not-a-weekend", http.NoBody)
	rec := httptest.NewRecorder()
	re.Response = rec

	if err := handleRefreshFamilyCamp(re, scheduler); err != nil {
		t.Fatalf("handler returned error: %v", err)
	}
	if rec.Code != http.StatusBadRequest {
		t.Errorf("session=not-a-weekend got %d, want %d", rec.Code, http.StatusBadRequest)
	}
}

// TestHandleRefreshFamilyCampRejectsNonFamilySession closes the gap between the two cohort
// paths' definitions of "family camp".
//
// The unscoped branch resolves through `GetFamilyCampSessionCMIDs`, which filters
// `session_type = 'family'` exactly. The scoped branch resolves through
// `ResolveSessionCMIDs`, which applies NO session_type filter and, for a `main` session, fans
// out to its AG children as well. `IsValidSession` only checks the format. So without this
// guard a hand-crafted request can point the family-camp bounded jobs at a SUMMER cohort:
// they run under a job name and log label that say family camp, spend CampMinder calls on the
// wrong people, and leave the weekend the operator wanted untouched — while the handler has
// already answered 200 "started".
//
// Not reachable from the UI (`AppLayout` gates the button on a resolved non-adult weekend),
// which is why this is a guard rather than a bug report. The two paths disagreeing about what
// the scope MEANS is the defect; the endpoint is just where it shows.
func TestHandleRefreshFamilyCampRejectsNonFamilySession(t *testing.T) {
	// Not t.Parallel(): t.Setenv is incompatible with it.
	t.Setenv("CAMPMINDER_SEASON_ID", "2026")
	const year = 2026
	app, familyWeekend := scopeSessionFixture(t, year)

	scheduler := NewScheduler(nil)
	for _, job := range GetRefreshFamilyCampJobs() {
		scheduler.GetOrchestrator().RegisterService(job, &MockService{name: job})
	}

	t.Run("a summer session is refused", func(t *testing.T) {
		re := &core.RequestEvent{}
		re.App = app
		re.Request = httptest.NewRequest(http.MethodPost, "/?session=2001", http.NoBody)
		rec := httptest.NewRecorder()
		re.Response = rec

		if err := handleRefreshFamilyCamp(re, scheduler); err != nil {
			t.Fatalf("handler returned error: %v", err)
		}
		if rec.Code != http.StatusBadRequest {
			t.Errorf("session=2001 (a summer main session) got %d, want %d -- the family-camp "+
				"bounded jobs must not be pointed at a summer cohort", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("a real family weekend is accepted", func(t *testing.T) {
		re := &core.RequestEvent{}
		re.App = app
		re.Request = httptest.NewRequest(http.MethodPost,
			"/?session="+strconv.Itoa(familyWeekend), http.NoBody)
		rec := httptest.NewRecorder()
		re.Response = rec

		if err := handleRefreshFamilyCamp(re, scheduler); err != nil {
			t.Fatalf("handler returned error: %v", err)
		}
		if rec.Code != http.StatusOK {
			t.Errorf("session=%d (a real family weekend) got %d, want %d: %s",
				familyWeekend, rec.Code, http.StatusOK, rec.Body.String())
		}

		// The handler answers while its jobs run on. They stop at the first weekend-scoped one, which has no
		// CampMinder client here and panics: wait for that, or it logs its ERROR into whichever test runs next
		// (TestADevCheckoutWithSheetsOnNeitherRegistersNorQueuesTheExport reads every log line).
		o := scheduler.GetOrchestrator()
		stopped := func() bool {
			o.mu.RLock()
			defer o.mu.RUnlock()
			return o.lastCompletedStatus["person_custom_values_family_camp"] != nil
		}
		for deadline := time.Now().Add(10 * time.Second); !stopped(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatal("the refresh never reached its weekend-scoped job")
			}
		}
		o.runs.Wait()
	})
}

// ── Run attribution: which weekend is this run about? (kindred#2601) ─────────────────────

// TestScopedRunCarriesItsSession is what lets a surface ask "is the run I can see the one for
// MY weekend?".
//
// Before scoping, the answer was always yes — every press covered every weekend — so the
// status payload never needed a session and `useSyncSequenceRun` arms on job NAMES alone.
// Scoping made that assumption false: without this, pressing Refresh on weekend A makes
// weekend B's button show "Refreshing housing" and then fire B's success toast and cache
// invalidation for a run that never touched B.
//
// Deliberately in-memory only. `runningJobs` / `lastCompletedStatus` are what the payload is
// built from, and the question is only ever asked about a live or just-finished run, so
// nothing here needs persisting to sync_runs or a migration.
func TestScopedRunCarriesItsSession(t *testing.T) {
	t.Parallel()
	o := newTestOrchestrator(t)

	const jobID = "person_custom_values_family_camp"
	o.RegisterService(jobID, &sessionSpy{name: jobID, session: DefaultSession})

	scoped := &sessionSpy{name: jobID, session: "1001"}
	if err := o.RunSyncSequence(context.Background(),
		[]string{jobID}, map[string]Service{jobID: scoped}, newBatch(triggerManual).forSession("1001")); err != nil {
		t.Fatalf("RunSyncSequence: %v", err)
	}

	o.mu.RLock()
	got := o.lastCompletedStatus[jobID]
	o.mu.RUnlock()

	if got == nil {
		t.Fatal("no completed status recorded")
	}
	if got.Session != "1001" {
		t.Errorf("completed status Session = %q, want %q -- a surface cannot tell whose run "+
			"this was without it", got.Session, "1001")
	}
}

// TestUnscopedRunCarriesNoSession is the other half, and it is what keeps the daily cron
// arming every weekend's UI: an unscoped run genuinely covers all of them, so it must NOT
// look like it belongs to one. A frontend filter reads an empty session as "matches
// everybody".
func TestUnscopedRunCarriesNoSession(t *testing.T) {
	t.Parallel()
	o := newTestOrchestrator(t)

	const jobID = "person_custom_values_family_camp"
	o.RegisterService(jobID, &sessionSpy{name: jobID, session: DefaultSession})

	if err := o.RunSyncSequence(context.Background(), []string{jobID}, nil, newBatch(triggerManual)); err != nil {
		t.Fatalf("RunSyncSequence: %v", err)
	}

	o.mu.RLock()
	got := o.lastCompletedStatus[jobID]
	o.mu.RUnlock()

	if got == nil {
		t.Fatal("no completed status recorded")
	}
	if got.Session != "" {
		t.Errorf("unscoped run recorded Session = %q, want empty -- the nightly pass covers "+
			"every weekend and must not look like it belongs to one", got.Session)
	}
}
