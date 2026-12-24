package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	gosync "sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The tests in this file pin what Manage > Sync's controls promise: Cancel finishes the job that
// is running and starts nothing else, a dry run never writes, a run that stops early says which
// jobs never ran, a queued sync starts when the run it waited for ends (and never between two
// steps of Refresh Bunking or Refresh Housing), and a run syncs the season staff asked for.

// rowJob is a job that handles one row a minute, reading its dry-run and debug switches for each
// row as the real services do.
type rowJob struct {
	minutes int
	tail    time.Duration // after the last row, so the job does not end on its waiter's poll

	mu     gosync.Mutex
	dryRun bool
	debug  bool
	dry    int // rows computed without writing
	wrote  int
	quiet  int // rows handled with debug off
	runs   int
}

func (s *rowJob) SetDryRun(v bool) { s.mu.Lock(); defer s.mu.Unlock(); s.dryRun = v }
func (s *rowJob) SetDebug(v bool)  { s.mu.Lock(); defer s.mu.Unlock(); s.debug = v }
func (s *rowJob) GetStats() Stats  { return Stats{} }

func (s *rowJob) Sync(_ context.Context) error {
	s.mu.Lock()
	s.runs++
	s.mu.Unlock()
	for range s.minutes {
		time.Sleep(time.Minute)
		s.mu.Lock()
		if s.dryRun {
			s.dry++
		} else {
			s.wrote++
		}
		if !s.debug {
			s.quiet++
		}
		s.mu.Unlock()
	}
	time.Sleep(s.tail)
	return nil
}

func (s *rowJob) counts() (runs, dry, wrote, quiet int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.runs, s.dry, s.wrote, s.quiet
}

// newRowJobOrchestrator is an orchestrator whose registered jobs are the given rowJobs.
func newRowJobOrchestrator(t *testing.T, jobs map[string]*rowJob) *Orchestrator {
	t.Helper()
	o := newAppOrchestrator(t, nil)
	o.SetJobSpacing(0)
	for id, job := range jobs {
		o.RegisterService(id, job)
	}
	return o
}

// newRunControls is a recording orchestrator with the primary at 2027 (so 2026 is the other
// synced season), with only the given jobs registered.
func newRunControls(t *testing.T, only ...string) (*Orchestrator, *seasonRecorder) {
	t.Helper()
	return newRecordingOrchestrator(t, nil, newTestCampMinderClient(t, 2027), only...)
}

// enqueueCard queues one Manage > Sync card for the primary, as a press during another run does.
func enqueueCard(t *testing.T, o *Orchestrator, job string) {
	t.Helper()
	if _, err := o.EnqueueIndividualSync(2027, job, nil, false, "staff@example.com"); err != nil {
		t.Fatal(err)
	}
}

// ── A dry run stays dry ────────────────────────────────────────────────────────────────────

// TestADryRunStaysDryWhenItsContextEnds: a run's context can end (its time limit, or Cancel)
// while a job is part-way through. The job goes on to its end, and it must go on dry: it reads
// the switch for every row, so a switch turned off under it starts saving rows.
func TestADryRunStaysDryWhenItsContextEnds(t *testing.T) {
	t.Parallel()
	runInBubble(t, func(t *testing.T) {
		first, second := &rowJob{minutes: 36}, &rowJob{minutes: 29}
		o := newRowJobOrchestrator(t, map[string]*rowJob{"first": first, "second": second})
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Minute)
		defer cancel()

		_ = o.RunSyncWithOptions(ctx, Options{Services: []string{"first", "second"}, DryRun: true, Debug: true})
		time.Sleep(3 * time.Hour)

		for name, job := range map[string]*rowJob{"first": first, "second": second} {
			runs, dry, wrote, quiet := job.counts()
			if runs != 1 || dry != job.minutes || wrote != 0 {
				t.Errorf("%s: %d run(s), %d rows dry and %d written; want one run, every row dry", name, runs, dry, wrote)
			}
			if quiet != 0 {
				t.Errorf("%s: debug went off under the running job for %d rows", name, quiet)
			}
		}

		// The switches belong to that run only: the next one writes, with debug off.
		if err := o.RunSyncWithOptions(context.Background(), Options{Services: []string{"second"}}); err != nil {
			t.Fatal(err)
		}
		if _, _, wrote, quiet := second.counts(); wrote != second.minutes || quiet != second.minutes {
			t.Errorf("the next run wrote %d rows, %d with debug off; want %d of each", wrote, quiet, second.minutes)
		}
	})
}

// ── Time limits, and a run that stops early ────────────────────────────────────────────────

// TestRunSyncWithCustomValuesHasTimeToFinish: the full custom-values passes take over an hour
// between them, and the jobs built from those answers come after them. Pressed directly or
// queued, the run must reach them.
func TestRunSyncWithCustomValuesHasTimeToFinish(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	start := map[string]func(t *testing.T, o *Orchestrator){
		"pressed": func(t *testing.T, o *Orchestrator) {
			scheduler := &Scheduler{orchestrator: o}
			resp := callHandler(t, nil, "/?year=2027&service=all&includeCustomValues=true",
				func(e *core.RequestEvent) error { return handleUnifiedSync(e, scheduler) })
			if resp.Code != http.StatusOK {
				t.Fatalf("got %d: %s", resp.Code, resp.Body.String())
			}
		},
		"queued": func(t *testing.T, o *Orchestrator) {
			if _, err := o.EnqueueUnifiedSync(2027, DefaultService, true, false, false, ""); err != nil {
				t.Fatal(err)
			}
			go processQueuedSyncs(o)
		},
	}
	for name, press := range start {
		t.Run(name, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				derived := &rowJob{minutes: 1}
				o := newRowJobOrchestrator(t, map[string]*rowJob{
					"person_custom_values":    {minutes: 45},
					"household_custom_values": {minutes: 40},
					"family_camp_derived":     derived,
				})
				press(t, o)
				time.Sleep(4 * time.Hour)
				if runs, _, _, _ := derived.counts(); runs != 1 {
					t.Errorf("family_camp_derived ran %d time(s), want 1: the run stopped before it", runs)
				}
			})
		})
	}
}

// TestAQueuedPhaseHasTheSameTimeAsAPressedOne: Run Phase > Custom Values gets two hours when
// pressed, and must get them when it was queued behind another run too.
func TestAQueuedPhaseHasTheSameTimeAsAPressedOne(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		household := &rowJob{minutes: 1}
		o := newRowJobOrchestrator(t, map[string]*rowJob{
			"person_custom_values": {minutes: 70}, "household_custom_values": household,
		})
		if _, err := o.EnqueuePhaseSync(2027, PhaseExpensive, false, ""); err != nil {
			t.Fatal(err)
		}
		processQueuedSyncs(o)
		if runs, _, _, _ := household.counts(); runs != 1 {
			t.Errorf("household_custom_values ran %d time(s), want 1", runs)
		}
	})
}

// TestARunThatStopsEarlySaysWhatNeverRan: a full run that is cancelled or runs out of time is
// remembered for its season, with the jobs that never started, until a later run of that season
// finishes. A job that was running when it stopped did run.
func TestARunThatStopsEarlySaysWhatNeverRan(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	for _, year := range []int{2027, 2026, 2019} {
		optsYear := year
		if year == 2027 {
			optsYear = 0 // the primary, as handleUnifiedSync passes it
		}
		for name, tc := range map[string]struct {
			limit time.Duration
			want  string
		}{
			"cancelled":  {want: "cancelled"},
			"time limit": {limit: 30 * time.Minute, want: "time_limit"},
		} {
			t.Run(fmt.Sprintf("%d %s", year, name), func(t *testing.T) {
				runInBubble(t, func(t *testing.T) {
					jobs := []string{"sessions", "attendees", "persons", "bunks"}
					o, rec := newRunControls(t, jobs...)
					release := make(chan struct{})
					rec.blockDuring("attendees", year, release)
					ctx, cancel := context.WithCancel(context.Background())
					if tc.limit > 0 {
						ctx, cancel = context.WithTimeout(context.Background(), tc.limit)
					}
					defer cancel()
					done := make(chan error, 1)
					opts := Options{Year: optsYear, Services: jobs}
					go func() { done <- o.RunSyncWithOptions(ctx, opts) }()
					rec.waitUntilBlocked(t)
					if tc.limit > 0 {
						time.Sleep(tc.limit)
					} else {
						cancel()
					}
					synctest.Wait()
					close(release)
					if err := <-done; err == nil {
						t.Error("a run that stopped early reported success")
					}

					stopped := o.StoppedRuns()
					if len(stopped) != 1 {
						t.Fatalf("remembered %+v, want one stopped run", stopped)
					}
					if got := stopped[0]; got.Year != year || got.Reason != tc.want ||
						!slices.Equal(got.NeverRan, []string{"persons", "bunks"}) {
						t.Errorf("remembered %+v, want %d %s with persons and bunks never run", got, year, tc.want)
					}

					// A run of another season says nothing about this one; its own finished run does.
					if err := o.RunSyncWithOptions(context.Background(), Options{Year: 2018, Services: jobs}); err != nil {
						t.Fatal(err)
					}
					// Nor does one job on its own, or a dry run.
					if err := o.RunSyncWithOptions(context.Background(), Options{Year: optsYear, Services: jobs[:1]}); err != nil {
						t.Fatal(err)
					}
					if len(o.StoppedRuns()) != 1 {
						t.Error("another season's run, or one job on its own, cleared the stopped run")
					}
					if err := o.RunSyncWithOptions(context.Background(), opts); err != nil {
						t.Fatal(err)
					}
					if left := o.StoppedRuns(); len(left) != 0 {
						t.Errorf("a finished run left %+v", left)
					}
				})
			})
		}
	}
}

// TestCancellingDuringTheLastJobLeavesNothingBehind: the last job finishes, so nothing is
// missing and there is nothing to report.
func TestCancellingDuringTheLastJobLeavesNothingBehind(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRunControls(t, "sessions", "attendees")
		release := make(chan struct{})
		rec.blockDuring("attendees", 2027, release)
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() {
			done <- o.RunSyncWithOptions(ctx, Options{Services: []string{"sessions", "attendees"}})
		}()
		rec.waitUntilBlocked(t)
		cancel()
		synctest.Wait()
		close(release)
		if err := <-done; err != nil {
			t.Errorf("every job ran, but the run reported %v", err)
		}
		if left := o.StoppedRuns(); len(left) != 0 {
			t.Errorf("every job ran, but %+v is remembered", left)
		}
	})
}

// ── Cancel ─────────────────────────────────────────────────────────────────────────────────

// TestCancelStopsTheNightly: Cancel works while the nightly runs. The job in flight finishes and
// is waited for; no later job and no job of last season's pass starts; both seasons are
// remembered as cut short; and there is nothing left to cancel afterwards.
func TestCancelStopsTheNightly(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		jobs := []string{"sessions", "attendees", "persons"}
		o, rec := newRunControls(t, jobs...)
		if o.IsCancelable() || o.CancelRunningSync() {
			t.Fatal("nothing runs, but there is something to cancel")
		}
		release := make(chan struct{})
		rec.blockDuring("attendees", 2027, release)
		done := make(chan error, 1)
		go func() { done <- o.RunDailySync(context.Background()) }()
		rec.waitUntilBlocked(t)

		if !o.IsCancelable() {
			t.Error("the nightly runs but reads as not cancelable")
		}
		if !o.CancelRunningSync() {
			t.Fatal("Cancel found nothing to cancel during the nightly")
		}
		if o.IsCancelable() {
			t.Error("the button must go once Cancel is pressed")
		}
		enqueueCard(t, o, "persons")
		time.Sleep(10 * time.Minute)
		processQueuedSyncs(o) // another run ending meanwhile must not start the queue either
		if !o.IsDailySyncRunning() || !o.IsRunning("attendees") {
			t.Error("the job in flight is still going, so the nightly must still read as running")
		}
		if n := o.GetQueueLength(); n != 1 {
			t.Errorf("the staff queue started beside the job still running (length %d)", n)
		}

		close(release)
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Errorf("err = %v, want context.Canceled", err)
		}
		want := []seasonRun{{ID: "sessions", Year: 2027}, {ID: "attendees", Year: 2027}}
		if runs := rec.Runs(); !slices.Equal(runs, want) {
			t.Errorf("ran %v, want %v", runs, want)
		}
		if o.IsCancelable() || o.IsDailySyncRunning() {
			t.Error("the nightly ended but still reads as running or cancelable")
		}
		stopped := o.StoppedRuns()
		if len(stopped) != 2 || stopped[0].Year != 2027 || stopped[1].Year != 2026 {
			t.Fatalf("remembered %+v, want 2027 and 2026", stopped)
		}
		if !slices.Contains(stopped[0].NeverRan, "persons") || slices.Contains(stopped[0].NeverRan, "attendees") {
			t.Errorf("2027 never ran %v, want persons in it and attendees not", stopped[0].NeverRan)
		}
		if !slices.Equal(stopped[1].NeverRan, orderQueue(secondarySeasonQueue(CadenceDaily))) {
			t.Errorf("2026 never ran %v, want its whole queue", stopped[1].NeverRan)
		}

		// The next nightly finishes, and clears both.
		if err := o.RunDailySync(context.Background()); err != nil {
			t.Fatal(err)
		}
		if left := o.StoppedRuns(); len(left) != 0 {
			t.Errorf("a finished nightly left %+v", left)
		}
	})
}

// TestACancelledNightlyIsNotLoggedAsAFailure: pressing Cancel is not an error, and the staff queue
// starts once the nightly has ended.
func TestACancelledNightlyIsNotLoggedAsAFailure(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	logs := captureSweepLogs(t)
	app := newSyncRunsApp(t)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRunControls(t, "sessions", "attendees", "bunks")
		release := make(chan struct{})
		rec.blockDuring("attendees", 2027, release)
		done := make(chan struct{})
		go func() {
			(&Scheduler{app: app, orchestrator: o}).runDailySync()
			close(done)
		}()
		rec.waitUntilBlocked(t)
		enqueueCard(t, o, "bunks")
		o.CancelRunningSync()
		close(release)
		<-done
		if rec.count("bunks", 2027) != 1 || rec.count("bunks", 2026) != 0 {
			t.Errorf("want only the queued card's bunks after Cancel, got %v", rec.Runs())
		}
	})
	if out := logs.String(); strings.Contains(out, "Daily sync failed") || !strings.Contains(out, "Daily sync canceled") {
		t.Error("a cancelled nightly must be logged as canceled, not failed")
	}
}

// TestAfterCancelTheJobsThatWillNotRunStopReadingAsNext: while the last job finishes, the pipeline
// must not list the others as next, nor their cards spin as pending.
func TestAfterCancelTheJobsThatWillNotRunStopReadingAsNext(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	for name, optsYear := range map[string]int{"this season": 0, "last season": 2026} {
		t.Run(name, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				jobs := []string{"sessions", "attendees", "persons"}
				o, rec := newRunControls(t, jobs...)
				release := make(chan struct{})
				rec.blockDuring("attendees", 2026, release)
				rec.blockDuring("attendees", 2027, release)
				ctx, cancel := context.WithCancel(context.Background())
				defer o.SetActiveSyncCancel(cancel)()
				done := make(chan error, 1)
				go func() { done <- o.RunSyncWithOptions(ctx, Options{Year: optsYear, Services: jobs}) }()
				rec.waitUntilBlocked(t)
				if _, remaining, _, _ := o.GetCurrentRunProgress(); !slices.Equal(remaining, []string{"persons"}) {
					t.Fatalf("setup: next = %v, want persons", remaining)
				}

				o.CancelRunningSync()
				if _, remaining, _, _ := o.GetCurrentRunProgress(); len(remaining) != 0 {
					t.Errorf("next = %v after Cancel, want nothing", remaining)
				}
				if st := o.GetStatus("persons"); st != nil {
					t.Errorf("persons reads as %q after Cancel, but it will not run", st.Status)
				}
				if st := o.GetStatus("attendees"); st == nil || st.Status != statusRunning {
					t.Errorf("attendees reads as %+v, want running", st)
				}
				close(release)
				<-done
			})
		})
	}
}

// TestCancelDuringLastSeasonsPassLeavesThisSeasonComplete: this season's jobs had all run, so
// only last season's are reported.
func TestCancelDuringLastSeasonsPassLeavesThisSeasonComplete(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRunControls(t, "sessions", "attendees", "persons")
		release := make(chan struct{})
		rec.blockDuring("attendees", 2026, release)
		done := make(chan error, 1)
		go func() { done <- o.RunDailySync(context.Background()) }()
		rec.waitUntilBlocked(t)
		o.CancelRunningSync()
		synctest.Wait()
		close(release)
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Errorf("err = %v, want context.Canceled", err)
		}
		if rec.Ran("persons", 2026) {
			t.Error("a job started after Cancel")
		}
		stopped := o.StoppedRuns()
		if len(stopped) != 1 || stopped[0].Year != 2026 || slices.Contains(stopped[0].NeverRan, "attendees") ||
			!slices.Contains(stopped[0].NeverRan, "persons") {
			t.Errorf("remembered %+v, want 2026 alone, from persons on", stopped)
		}
	})
}

// TestCancelledStaffRunHoldsTheQueueUntilItsJobEnds is the same promise for Run Sync: a staff
// sync queued behind it starts only when the job in flight has ended.
func TestCancelledStaffRunHoldsTheQueueUntilItsJobEnds(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRunControls(t, "sessions", "attendees", "bunks")
		scheduler := &Scheduler{orchestrator: o}
		release := make(chan struct{})
		rec.blockDuring("attendees", 2026, release)
		resp := callHandler(t, nil, "/?year=2026&service=all",
			func(e *core.RequestEvent) error { return handleUnifiedSync(e, scheduler) })
		if resp.Code != http.StatusOK {
			t.Fatalf("got %d: %s", resp.Code, resp.Body.String())
		}
		rec.waitUntilBlocked(t)
		enqueueCard(t, o, "bunks")

		resp = callHandler(t, nil, "/", func(e *core.RequestEvent) error { return handleCancelRunningSync(e, scheduler) })
		if resp.Code != http.StatusOK {
			t.Fatalf("Cancel got %d: %s", resp.Code, resp.Body.String())
		}
		time.Sleep(5 * time.Minute)
		if rec.count("bunks", 2027) != 0 || !o.IsAnyQueueBusy() {
			t.Error("the queued sync started while the cancelled run's job was still going")
		}
		close(release)
		time.Sleep(5 * time.Minute)
		if rec.count("bunks", 2026) != 0 || rec.count("bunks", 2027) != 1 {
			t.Errorf("want the cancelled run's bunks never run and the queued one run once, got %v", rec.Runs())
		}
	})
}

// TestCancelDuringTheFirstTimeSetupWaitsForItsJob: on a database with no person tag definitions a
// full run first fills the shared definition tables, and Cancel is offered by then. It keeps the
// same promise there: the setup job that is running ends first, no later one starts, and a queued
// sync can start as soon as the run is over.
func TestCancelDuringTheFirstTimeSetupWaitsForItsJob(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		setup := GetJobsForPhase(PhaseGlobal)
		first, second, card := &rowJob{minutes: 10}, &rowJob{minutes: 10}, &rowJob{minutes: 1}
		o := newRowJobOrchestrator(t, map[string]*rowJob{setup[0]: first, setup[1]: second, "bunks": card})
		enqueueCard(t, o, "bunks")
		ctx, cancel := context.WithCancel(context.Background())
		time.AfterFunc(2*time.Minute, cancel)

		if err := o.runGlobalTableBootstrap(ctx); !errors.Is(err, context.Canceled) {
			t.Errorf("the setup returned %v, want context.Canceled", err)
		}
		if _, _, wrote, _ := first.counts(); wrote != first.minutes {
			t.Errorf("the setup ended with its job %d of %d minutes in", wrote, first.minutes)
		}
		if qs, release := o.takeQueuedSync(); qs == nil {
			t.Error("the queued sync could not start when the cancelled setup ended")
		} else {
			release()
		}
		time.Sleep(time.Hour)
		if runs, _, _, _ := second.counts(); runs != 0 {
			t.Error("a later setup job started after Cancel")
		}
	})
}

// TestARunClearsOnlyItsOwnCancel: the nightly can start beside a staff full run. Whichever ends
// first must not take the other's Cancel with it, and one press stops both.
func TestARunClearsOnlyItsOwnCancel(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	staff, cancelStaff := context.WithCancel(context.Background())
	defer cancelStaff()
	nightly, cancelNightly := context.WithCancel(context.Background())
	defer cancelNightly()

	clearStaff := o.SetActiveSyncCancel(cancelStaff)
	clearNightly := o.SetActiveSyncCancel(cancelNightly)
	clearStaff()
	if !o.IsCancelable() {
		t.Fatal("the staff run ended and took the nightly's Cancel with it")
	}
	clearStaff() // twice is harmless
	if !o.CancelRunningSync() || nightly.Err() == nil {
		t.Error("the nightly could not be cancelled after the staff run ended")
	}
	if staff.Err() != nil {
		t.Error("a run that had ended was cancelled")
	}
	clearNightly()

	clearStaff = o.SetActiveSyncCancel(cancelStaff)
	defer clearStaff()
	second, cancelSecond := context.WithCancel(context.Background())
	defer o.SetActiveSyncCancel(cancelSecond)()
	if !o.CancelRunningSync() || staff.Err() == nil || second.Err() == nil {
		t.Error("one press must stop every run that can be cancelled")
	}
	if o.IsCancelable() {
		t.Error("still cancelable after Cancel")
	}
}

// TestARunThatEndsBesideAnotherLeavesItRunning: the nightly can start beside a staff full run, and
// both read as the season's full run. Whichever ends first must leave the other reading as
// running: Cancel shows only then, and the staff queue must not start in the gap between two of
// its jobs.
func TestARunThatEndsBesideAnotherLeavesItRunning(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	for name, staffFirst := range map[string]bool{"the staff run ends first": true, "the nightly ends first": false} {
		t.Run(name, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRunControls(t, "sessions", "attendees", "bunks")
				releaseStaff, releaseNightly := make(chan struct{}), make(chan struct{})
				rec.blockDuring("bunks", 2027, releaseStaff)
				rec.blockDuring("attendees", 2027, releaseNightly)
				staff, nightly := make(chan error, 1), make(chan error, 1)
				go func() {
					staff <- o.RunSyncWithOptions(context.Background(), Options{Services: []string{"sessions", "bunks"}})
				}()
				rec.waitUntilBlocked(t)
				go func() { nightly <- o.RunDailySync(context.Background()) }()
				rec.waitUntilBlocked(t)

				first, second := staff, nightly
				releaseFirst, releaseSecond := releaseStaff, releaseNightly
				if !staffFirst {
					first, second = nightly, staff
					releaseFirst, releaseSecond = releaseNightly, releaseStaff
				}
				close(releaseFirst)
				if err := <-first; err != nil {
					t.Fatal(err)
				}
				if !o.IsDailySyncRunning() {
					t.Error("the run that ended took the other's running flag with it")
				}
				o.mu.RLock()
				queue := slices.Clone(o.dailySyncQueue)
				o.mu.RUnlock()
				// Only the nightly's queue has attendees in it.
				if len(queue) == 0 || slices.Contains(queue, "attendees") != staffFirst {
					t.Errorf("the page lists %v, want the jobs of the run still going", queue)
				}

				close(releaseSecond)
				if err := <-second; err != nil {
					t.Fatal(err)
				}
				if o.IsDailySyncRunning() || o.IsAnyQueueBusy() {
					t.Error("both runs ended, but one still reads as running")
				}
			})
		})
	}
}

// TestSyncStatusCarriesCancelAndTheStoppedRuns: Manage > Sync draws its Cancel button and its
// "never ran" line from the status payload.
func TestSyncStatusCarriesCancelAndTheStoppedRuns(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	app := newSyncRunsApp(t)
	o, _ := newRunControls(t, "sessions")
	scheduler := &Scheduler{app: app, orchestrator: o}
	status := func() map[string]any {
		resp := callHandler(t, app, "/", func(e *core.RequestEvent) error { return handleSyncStatus(e, scheduler) })
		var body map[string]any
		if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body
	}
	if got := status(); got["_cancelable"] != false || fmt.Sprint(got["_stopped_runs"]) != "[]" {
		t.Errorf("idle: _cancelable %v, _stopped_runs %v; want false and an empty list",
			got["_cancelable"], got["_stopped_runs"])
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer o.SetActiveSyncCancel(cancel)()
	if got := status()["_cancelable"]; got != true {
		t.Errorf("_cancelable = %v while a run can be cancelled", got)
	}
	cancel()
	_ = o.RunSyncWithOptions(ctx, Options{Year: 2026, Services: []string{"sessions", "attendees"}})
	runs, _ := status()["_stopped_runs"].([]any)
	if len(runs) != 1 {
		t.Fatalf("_stopped_runs = %v, want one run", runs)
	}
	run, _ := runs[0].(map[string]any)
	if run["year"] != 2026.0 || run["reason"] != "cancelled" || fmt.Sprint(run["never_ran"]) != "[sessions attendees]" ||
		run["stopped_at"] == "" {
		t.Errorf("_stopped_runs[0] = %v", run)
	}
}

// ── The queue starts when the run it waited for ends ───────────────────────────────────────

// TestAQueuedSyncStartsWhenTheCardAheadOfItEnds: press one card, then another while it runs.
func TestAQueuedSyncStartsWhenTheCardAheadOfItEnds(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	for _, query := range []string{"/", "/?year=2027", "/?year=2026"} {
		t.Run(query, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				year := 2027
				if query == "/?year=2026" {
					year = 2026
				}
				o, rec := newRunControls(t, "persons", "attendees")
				scheduler := &Scheduler{orchestrator: o}
				release := make(chan struct{})
				rec.blockDuring("persons", year, release)
				press := func(job string) int {
					return callHandler(t, nil, query, func(e *core.RequestEvent) error {
						return handleIndividualSync(e, scheduler, job)
					}).Code
				}
				if code := press("persons"); code != http.StatusOK {
					t.Fatalf("persons got %d", code)
				}
				rec.waitUntilBlocked(t)
				if code := press("attendees"); code != http.StatusAccepted {
					t.Fatalf("attendees got %d, want 202: persons is running", code)
				}
				time.Sleep(time.Minute)
				if rec.Ran("attendees", year) {
					t.Error("attendees started while persons was running")
				}
				close(release)
				time.Sleep(time.Minute)
				if !rec.Ran("attendees", year) || o.GetQueueLength() != 0 || o.IsAnyQueueBusy() {
					t.Errorf("attendees never started after persons ended: ran %v, %d queued", rec.Runs(), o.GetQueueLength())
				}
			})
		})
	}
}

// TestACardsDebugLastsForItsRun: the card's Debug box covers the run, not the instant it starts.
func TestACardsDebugLastsForItsRun(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		job := &rowJob{minutes: 5}
		o := newRowJobOrchestrator(t, map[string]*rowJob{"persons": job})
		scheduler := &Scheduler{orchestrator: o}
		press := func(query string) {
			callHandler(t, nil, query, func(e *core.RequestEvent) error {
				return handleIndividualSync(e, scheduler, "persons")
			})
			time.Sleep(10 * time.Minute)
		}
		press("/?debug=true")
		if _, _, _, quiet := job.counts(); quiet != 0 {
			t.Errorf("debug was off for %d of 5 rows", quiet)
		}
		press("/")
		if _, _, _, quiet := job.counts(); quiet != 5 {
			t.Errorf("debug stayed on for the next run (%d of 5 rows without it)", quiet)
		}
	})
}

// TestAQueuedSyncStartsAfterADerivedOrCustomValuesCard: those cards run through
// RunSingleSyncWithService, which returns at once.
func TestAQueuedSyncStartsAfterADerivedOrCustomValuesCard(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		o, rec := newRunControls(t, "staff_skills", "attendees")
		job := &rowJob{minutes: 5}
		if err := o.RunSingleSyncWithService(context.Background(), "staff_skills", job, newBatch(triggerManual)); err != nil {
			t.Fatal(err)
		}
		enqueueCard(t, o, "attendees")
		time.Sleep(2 * time.Minute)
		if rec.Ran("attendees", 2027) {
			t.Error("the queued sync started while the card's job was running")
		}
		time.Sleep(10 * time.Minute)
		if !rec.Ran("attendees", 2027) {
			t.Error("the queued sync never started after the card's job ended")
		}
	})
}

// refreshPresses are the two buttons that run several jobs in order as one press.
func refreshPresses() map[string]struct {
	jobs  []string
	press func(*core.RequestEvent, *Scheduler) error
} {
	return map[string]struct {
		jobs  []string
		press func(*core.RequestEvent, *Scheduler) error
	}{
		"Refresh Bunking": {GetRefreshBunkingJobs(), handleRefreshBunking},
		"Refresh Housing": {GetRefreshFamilyCampJobs(), handleRefreshFamilyCamp},
	}
}

// TestNoQueuedSyncStartsBetweenARefreshsSteps: a refresh holds the queue for its whole length.
// Every time one of its steps starts, another run ends and tries the queue; nothing may start
// until the last step is done, and then the queued sync does.
func TestNoQueuedSyncStartsBetweenARefreshsSteps(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	for name, refresh := range refreshPresses() {
		t.Run(name, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRunControls(t, append(slices.Clone(refresh.jobs), "session_groups")...)
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, "/", func(e *core.RequestEvent) error { return refresh.press(e, scheduler) })
				if resp.Code != http.StatusOK {
					t.Fatalf("got %d: %s", resp.Code, resp.Body.String())
				}
				if !o.IsAnyQueueBusy() {
					t.Error("the refresh was accepted but reads idle, so a card pressed now would run beside it")
				}
				enqueueCard(t, o, "session_groups")
				// Between two steps no job runs: try the queue far more often than the steps change.
				for range 400 {
					time.Sleep(10 * time.Millisecond)
					processQueuedSyncs(o)
				}
				time.Sleep(time.Minute)

				runs := rec.Runs()
				got := make([]string, 0, len(runs))
				for _, run := range runs {
					got = append(got, run.ID)
				}
				if want := append(slices.Clone(refresh.jobs), "session_groups"); !slices.Equal(got, want) {
					t.Errorf("ran %v, want the refresh's steps and then the queued sync %v", got, want)
				}
			})
		})
	}
}

// TestARefreshIsNeverMadeToWait: holding the queue must not cost the press what it can do today,
// which is start at once beside the nightly, the hourly run or the all-seasons re-sync.
func TestARefreshIsNeverMadeToWait(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	busy := map[string]func(o *Orchestrator){
		"nightly":     func(o *Orchestrator) { o.dailySyncRunning = true },
		"hourly":      func(o *Orchestrator) { o.hourlySyncRunning = true },
		"all seasons": func(o *Orchestrator) { o.allSeasonsHold = make(chan struct{}) },
	}
	for name, refresh := range refreshPresses() {
		for beside, set := range busy {
			t.Run(name+" beside "+beside, func(t *testing.T) {
				runInBubble(t, func(t *testing.T) {
					o, rec := newRunControls(t, refresh.jobs...)
					scheduler := &Scheduler{orchestrator: o}
					o.mu.Lock()
					set(o)
					o.mu.Unlock()
					resp := callHandler(t, nil, "/", func(e *core.RequestEvent) error { return refresh.press(e, scheduler) })
					if resp.Code != http.StatusOK {
						t.Fatalf("got %d: %s", resp.Code, resp.Body.String())
					}
					time.Sleep(time.Minute)
					if got := len(rec.Runs()); got != len(refresh.jobs) {
						t.Errorf("%d of %d steps ran", got, len(refresh.jobs))
					}
				})
			})
		}
	}
}

// TestAQueuedSyncStartsAfterAPhaseRunOutOfTime: a phase that hits its two hours still hands over.
func TestAQueuedSyncStartsAfterAPhaseRunOutOfTime(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		next := &rowJob{minutes: 1}
		household := &rowJob{minutes: 1}
		o := newRowJobOrchestrator(t, map[string]*rowJob{
			"person_custom_values": {minutes: 125}, "household_custom_values": household, "sessions": next,
		})
		scheduler := &Scheduler{orchestrator: o}
		resp := callHandler(t, nil, "/?year=2027&phase=expensive",
			func(e *core.RequestEvent) error { return handleRunPhase(e, scheduler) })
		if resp.Code != http.StatusOK {
			t.Fatalf("got %d: %s", resp.Code, resp.Body.String())
		}
		enqueueCard(t, o, "sessions")
		time.Sleep(4 * time.Hour)
		if runs, _, _, _ := household.counts(); runs != 0 {
			t.Error("setup: the phase was meant to run out of time before its second job")
		}
		if runs, _, _, _ := next.counts(); runs != 1 {
			t.Errorf("the queued sync ran %d time(s) after the phase ended, want 1", runs)
		}
	})
}

// TestTheSundayCustomValuesPassHoldsTheQueue: the pass is two long jobs in a row. A run that
// ends meanwhile must not start the staff queue beside or between them.
func TestTheSundayCustomValuesPassHoldsTheQueue(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	runInBubble(t, func(t *testing.T) {
		// The tail leaves a gap between the two jobs: the pass notices the first one's end later.
		person, household := &rowJob{minutes: 70, tail: 200 * time.Millisecond}, &rowJob{minutes: 30}
		next := &rowJob{minutes: 1}
		o := newRowJobOrchestrator(t, map[string]*rowJob{
			"person_custom_values": person, "household_custom_values": household, "sessions": next,
		})
		go (&Scheduler{orchestrator: o}).runCustomValuesSync()
		synctest.Wait()
		enqueueCard(t, o, "sessions")
		for range 100 * 600 { // the pass's 100 minutes, ten tries a second
			time.Sleep(100 * time.Millisecond)
			processQueuedSyncs(o)
			if runs, _, _, _ := next.counts(); runs != 0 {
				if _, _, wrote, _ := household.counts(); wrote < household.minutes {
					t.Fatal("the staff queue started before the pass ended")
				}
			}
		}
		time.Sleep(10 * time.Minute)
		if runs, _, _, _ := household.counts(); runs != 1 {
			t.Errorf("household_custom_values ran %d time(s), want 1: a long person pass must not cost it", runs)
		}
		if runs, _, _, _ := next.counts(); runs != 1 {
			t.Errorf("the queued sync ran %d time(s) after the pass, want 1", runs)
		}
	})
}

// postBunkRequestsUpload sends one small requests CSV to the upload route.
func postBunkRequestsUpload(t *testing.T, app core.App, o *Orchestrator, target string) {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", "requests.csv")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("PersonID,Last Name,First Name\n1000001,Doe,Pat\n"))
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, target, &body)
	re.Request.Header.Set("Content-Type", form.FormDataContentType())
	resp := httptest.NewRecorder()
	re.Response = resp
	if err := handleBunkRequestsUpload(re, &Scheduler{app: app, orchestrator: o}); err != nil {
		t.Fatal(err)
	}
	if resp.Code != http.StatusOK {
		t.Fatalf("upload got %d: %s", resp.Code, resp.Body.String())
	}
}

// TestAQueuedSyncStartsAfterProcessRequestsOrAnUpload: both process requests outside the
// orchestrator's own runner. The upload is two jobs, and the queue waits for both.
func TestAQueuedSyncStartsAfterProcessRequestsOrAnUpload(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	waitForQueue := func(t *testing.T, o *Orchestrator, rec *seasonRecorder) {
		t.Helper()
		deadline := time.Now().Add(30 * time.Second)
		for !rec.Ran("attendees", 2027) || o.IsAnyQueueBusy() {
			if time.Now().After(deadline) {
				t.Fatalf("the queued sync never started: ran %v, %d queued", rec.Runs(), o.GetQueueLength())
			}
			time.Sleep(20 * time.Millisecond)
		}
	}

	t.Run("process requests", func(t *testing.T) {
		capture := &processorCapture{}
		capture.serve(t)
		o, rec := newRunControls(t, "process_requests", "attendees")
		enqueueCard(t, o, "attendees")
		callHandler(t, nil, "/", func(e *core.RequestEvent) error {
			return handleProcessRequests(e, &Scheduler{orchestrator: o})
		})
		waitForQueue(t, o, rec)
	})

	t.Run("an upload", func(t *testing.T) {
		capture := &processorCapture{}
		capture.serve(t)
		app := newSyncRunsApp(t)
		o, rec := newRunControls(t, "bunk_requests", "process_requests", "attendees")
		release := make(chan struct{})
		rec.blockDuring("bunk_requests", 2027, release)
		enqueueCard(t, o, "attendees")
		postBunkRequestsUpload(t, app, o, "/?year=2027&run_sync=true&run_process_requests=true")
		rec.waitUntilBlocked(t)
		processQueuedSyncs(o)
		if rec.Ran("attendees", 2027) {
			t.Error("the queued sync started during the upload's import")
		}
		close(release)
		capture.waitFor(t, 1)
		waitForQueue(t, o, rec)
	})
}

// ── Each button runs the season on screen ──────────────────────────────────────────────────

// TestRefreshBunkingRunsTheSeasonOnScreen: after the rollover staff still work last season's
// boards, and the button must refresh those.
func TestRefreshBunkingRunsTheSeasonOnScreen(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	press := func(t *testing.T, o *Orchestrator, query string) int {
		t.Helper()
		return callHandler(t, nil, query, func(e *core.RequestEvent) error {
			return handleRefreshBunking(e, &Scheduler{orchestrator: o})
		}).Code
	}

	for query, year := range map[string]int{"/": 2027, "/?year=2027": 2027, "/?year=2026": 2026} {
		t.Run(query, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRunControls(t, GetRefreshBunkingJobs()...)
				if code := press(t, o, query); code != http.StatusOK {
					t.Fatalf("got %d", code)
				}
				time.Sleep(time.Minute)
				want := make([]seasonRun, 0, 4)
				for _, job := range GetRefreshBunkingJobs() {
					want = append(want, seasonRun{ID: job, Year: year})
				}
				if runs := rec.Runs(); !slices.Equal(runs, want) {
					t.Errorf("ran %v, want %v", runs, want)
				}
				filed := 0 // the primary
				if year != 2027 {
					filed = year
				}
				if got := o.GetStatus("bunk_assignments"); got == nil || got.Year != filed {
					t.Errorf("filed as %+v, want year %d", got, filed)
				}
			})
		})
	}

	t.Run("a job with no instance for the season", func(t *testing.T) {
		runInBubble(t, func(t *testing.T) {
			o, rec := newRunControls(t, GetRefreshBunkingJobs()...)
			factory := o.yearServicesFn
			o.yearServicesFn = func(year int, debug bool) map[string]Service {
				out := factory(year, debug)
				delete(out, "stranded_assignment_cleanup")
				return out
			}
			if code := press(t, o, "/?year=2026"); code != http.StatusInternalServerError {
				t.Errorf("got %d, want 500", code)
			}
			time.Sleep(time.Minute)
			if runs := rec.Runs(); len(runs) != 0 || o.IsAnyQueueBusy() {
				t.Errorf("a refused refresh ran %v, or left the queue held", runs)
			}
		})
	})

	t.Run("a season no sync covers", func(t *testing.T) {
		runInBubble(t, func(t *testing.T) {
			o, rec := newRunControls(t, GetRefreshBunkingJobs()...)
			if code := press(t, o, "/?year=2024"); code != http.StatusBadRequest {
				t.Errorf("got %d, want 400", code)
			}
			time.Sleep(time.Minute)
			if runs := rec.Runs(); len(runs) != 0 || o.IsAnyQueueBusy() {
				t.Errorf("a refused refresh ran %v, or left the queue held", runs)
			}
		})
	})
}

// TestTheFinancialTransactionsCardLeavesARecordForLastSeason: pressed while viewing 2026 it runs
// like every other card: it shows as running, is filed under 2026, and queues when another job
// is running.
func TestTheFinancialTransactionsCardLeavesARecordForLastSeason(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	const job = serviceNameFinancialTransactions
	press := func(t *testing.T, o *Orchestrator, query string) int {
		t.Helper()
		return callHandler(t, nil, query, func(e *core.RequestEvent) error {
			return handleFinancialTransactionsSync(e, &Scheduler{orchestrator: o})
		}).Code
	}

	for query, year := range map[string]int{"/": 2027, "/?year=2026": 2026} {
		t.Run(query, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRunControls(t, job, "attendees")
				release := make(chan struct{})
				rec.blockDuring(job, year, release)
				if code := press(t, o, query); code != http.StatusOK {
					t.Fatalf("got %d", code)
				}
				synctest.Wait()
				if !o.IsRunning(job) {
					t.Error("the card's job is running but does not show as running")
				}
				if code := press(t, o, query); code != http.StatusConflict {
					t.Errorf("a second press got %d, want 409", code)
				}
				close(release)
				time.Sleep(time.Minute)
				got := o.GetStatusForSeason(job, year, 2027)
				if got == nil || got.Status != statusSuccess || got.Trigger != triggerManual || got.DryRun {
					t.Errorf("no manual run on record for %d: %+v", year, got)
				}

				if err := o.MarkSyncRunning("attendees"); err != nil {
					t.Fatal(err)
				}
				if code := press(t, o, query); code != http.StatusAccepted {
					t.Errorf("a press beside another job got %d, want 202", code)
				}
				o.FinalizeSyncStatus("attendees", Stats{}, nil)
				processQueuedSyncs(o)
				if n := rec.count(job, year); n != 2 {
					t.Errorf("ran %d time(s) for %d, want 2", n, year)
				}
			})
		})
	}

	// A closed season, or the one after the primary, is no synced season: the one-season
	// re-read stays as it was, outside the run records.
	for _, query := range []string{"/?year=2022", "/?year=2028"} {
		t.Run(query, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRunControls(t, job)
				o.baseClient = nil // the re-read stops here, before it would call CampMinder
				if code := press(t, o, query); code != http.StatusOK {
					t.Errorf("got %d, want 200", code)
				}
				time.Sleep(time.Minute)
				if runs := rec.Runs(); len(runs) != 0 || o.GetStatus(job) != nil {
					t.Errorf("ran %v with status %+v, want no run on record", runs, o.GetStatus(job))
				}
			})
		})
	}
}
