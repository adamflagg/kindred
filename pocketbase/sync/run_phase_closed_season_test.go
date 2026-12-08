package sync

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Run Phase for a CLOSED season (older than the synced pair [N, N-1]). CampMinder answers a
// closed season with today's data, so the phases that read it (source, expensive) would file
// today's CampMinder state under a past year. Those are refused with a 400 before the busy
// check, so the queued path refuses too. Transform, process and export make no CampMinder call
// and stay open: transform is how a closed season's stored custom values are re-derived.
//
// Every test runs at afterRollover (2026-10-20): the primary is 2027, the synced pair is
// [2027, 2026], and 2025 is the newest closed season.

const closedSeason = 2025

// beforeRollover is the day before the Oct 15 rollover: the primary is 2026, and 2025 is still
// the synced N-1.
var beforeRollover = time.Date(2026, time.October, 14, 12, 0, 0, 0, time.UTC)

// TestRunPhaseRefusesAClosedSeasonsCampMinderPhases is spec cases (a) and (b).
func TestRunPhaseRefusesAClosedSeasonsCampMinderPhases(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	for _, phase := range []string{"source", "expensive"} {
		t.Run(phase, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRecordingOrchestrator(t, nil, client)
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, fmt.Sprintf("/?year=%d&phase=%s", closedSeason, phase),
					func(e *core.RequestEvent) error { return handleRunPhase(e, scheduler) })
				if resp.Code != http.StatusBadRequest {
					t.Fatalf("a closed-season %s phase got %d, want 400: %s", phase, resp.Code, resp.Body.String())
				}
				body := resp.Body.String()
				if !strings.Contains(body, "CampMinder") || !strings.Contains(body, "2025") {
					t.Errorf("the refusal must say why and name the season, got %s", body)
				}
				time.Sleep(time.Minute)
				if runs := rec.Runs(); len(runs) != 0 {
					t.Errorf("a refused phase must start nothing, ran %v", runs)
				}
				if n := o.GetQueueLength(); n != 0 {
					t.Errorf("a refused phase must enqueue nothing, queue length %d", n)
				}
			})
		})
	}
}

// TestRunPhaseAllowsAClosedSeasonsLocalPhases is spec case (c), and the per-phase outcome for
// process and export: none of their jobs calls CampMinder.
func TestRunPhaseAllowsAClosedSeasonsLocalPhases(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	for _, phase := range []string{"transform", "process", "export"} {
		t.Run(phase, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRecordingOrchestrator(t, nil, client)
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, fmt.Sprintf("/?year=%d&phase=%s", closedSeason, phase),
					func(e *core.RequestEvent) error { return handleRunPhase(e, scheduler) })
				if resp.Code != http.StatusOK && resp.Code != http.StatusAccepted {
					t.Fatalf("a closed-season %s phase got %d, want 200 or 202: %s", phase, resp.Code, resp.Body.String())
				}
				time.Sleep(time.Minute)
				if len(rec.Runs()) == 0 {
					t.Errorf("an allowed closed-season %s phase must run its jobs, ran none", phase)
				}
			})
		})
	}
}

// TestRunPhaseAllowsTheSyncedSeasonsSourcePhase is spec case (d): N and N-1 are untouched.
func TestRunPhaseAllowsTheSyncedSeasonsSourcePhase(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	for _, year := range []string{"2027", "2026"} {
		t.Run(year, func(t *testing.T) {
			runInBubble(t, func(t *testing.T) {
				o, rec := newRecordingOrchestrator(t, nil, client, "attendees")
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, "/?year="+year+"&phase=source", func(e *core.RequestEvent) error {
					return handleRunPhase(e, scheduler)
				})
				if resp.Code != http.StatusOK {
					t.Fatalf("a %s source phase got %d, want 200: %s", year, resp.Code, resp.Body.String())
				}
				time.Sleep(time.Minute)
				if runs := rec.Runs(); len(runs) != 1 || fmt.Sprint(runs[0].Year) != year {
					t.Errorf("a %s source phase must run attendees for %s, ran %v", year, year, runs)
				}
			})
		})
	}
}

// TestRunPhaseRefusesAClosedSeasonWhileTheQueueIsBusy is spec case (e): the refusal comes
// before the busy check, so a closed-season press is not queued behind a running job.
func TestRunPhaseRefusesAClosedSeasonWhileTheQueueIsBusy(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	runInBubble(t, func(t *testing.T) {
		o, _ := newRecordingOrchestrator(t, nil, client, "attendees", "bunks")
		scheduler := &Scheduler{orchestrator: o}
		if err := o.MarkSyncRunning("bunks"); err != nil {
			t.Fatal(err)
		}
		defer o.FinalizeSyncStatus("bunks", Stats{}, nil)
		if !o.IsAnyQueueBusy() {
			t.Fatal("setup: the queue must be busy")
		}
		before := o.GetQueueLength()

		resp := callHandler(t, nil, fmt.Sprintf("/?year=%d&phase=source", closedSeason),
			func(e *core.RequestEvent) error { return handleRunPhase(e, scheduler) })
		if resp.Code != http.StatusBadRequest {
			t.Fatalf("a closed-season source phase on a busy queue got %d, want 400: %s", resp.Code, resp.Body.String())
		}
		if after := o.GetQueueLength(); after != before {
			t.Errorf("a refused phase must not be queued: queue length %d -> %d", before, after)
		}
	})
}

// TestQueuedRunPhaseForAClosedSeasonIsDropped covers an item queued while its season was still
// synced (just before the Oct 15 rollover) that is dequeued after it: the queue runner checks
// again at run time and runs nothing.
func TestQueuedRunPhaseForAClosedSeasonIsDropped(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	runInBubble(t, func(t *testing.T) {
		o, rec := newRecordingOrchestrator(t, nil, client, "attendees")
		if _, err := o.EnqueuePhaseSync(closedSeason, PhaseSource, false, ""); err != nil {
			t.Fatal(err)
		}

		processQueuedSyncs(o)

		if runs := rec.Runs(); len(runs) != 0 {
			t.Errorf("a queued closed-season source phase must run nothing, ran %v", runs)
		}
		if n := o.GetQueueLength(); n != 0 {
			t.Errorf("the dropped item must leave the queue, length %d", n)
		}
	})
}

// TestQueuedRunPhaseRefusedWhenTheRolloverLandsWhileItWaits: the queue runner's check must come
// after the phase has its queue slot. An item dequeued before the Oct 15 rollover can wait for
// the all-seasons hold past it; checked before that wait, it would pass and then run its
// CampMinder jobs for a season that has since closed.
func TestQueuedRunPhaseRefusedWhenTheRolloverLandsWhileItWaits(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, beforeRollover)
	client := newTestCampMinderClient(t, 2026)

	runInBubble(t, func(t *testing.T) {
		o, rec := newRecordingOrchestrator(t, nil, client, "attendees")
		releaseHold, err := o.holdQueuesForAllSeasons(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := o.EnqueuePhaseSync(closedSeason, PhaseSource, false, ""); err != nil {
			t.Fatal(err)
		}

		drained := make(chan struct{})
		go func() {
			processQueuedSyncs(o)
			close(drained)
		}()
		synctest.Wait()

		// The rollover lands while the item waits; letting the hold go publishes the new clock.
		nowFn = func() time.Time { return afterRollover }
		releaseHold()
		<-drained

		if runs := rec.Runs(); len(runs) != 0 {
			t.Errorf("a phase whose season closed while it waited must run nothing, ran %v", runs)
		}
	})
}

// TestRunPhaseRefusesAFutureSeasonsCampMinderPhases: a season after the synced pair has no
// season instance either, so its CampMinder jobs would run on the primary's client and file the
// primary's data under the requested year. Refused like a closed season.
func TestRunPhaseRefusesAFutureSeasonsCampMinderPhases(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	runInBubble(t, func(t *testing.T) {
		o, rec := newRecordingOrchestrator(t, nil, client, "attendees")
		scheduler := &Scheduler{orchestrator: o}
		resp := callHandler(t, nil, "/?year=2028&phase=source", func(e *core.RequestEvent) error {
			return handleRunPhase(e, scheduler)
		})
		if resp.Code != http.StatusBadRequest {
			t.Fatalf("a future-season source phase got %d, want 400: %s", resp.Code, resp.Body.String())
		}
		time.Sleep(time.Minute)
		if runs := rec.Runs(); len(runs) != 0 {
			t.Errorf("a refused phase must start nothing, ran %v", runs)
		}
	})
}

// TestRunPhaseRefusalNamesABadSeasonSetting: with an invalid CAMPMINDER_SEASON_ID no season can
// be placed, so the CampMinder phases are refused for every year. The refusal must name the
// setting, not call the current season closed.
func TestRunPhaseRefusalNamesABadSeasonSetting(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "abc")
	withNow(t, afterRollover)
	client := newTestCampMinderClient(t, 2027)

	runInBubble(t, func(t *testing.T) {
		o, _ := newRecordingOrchestrator(t, nil, client, "attendees")
		scheduler := &Scheduler{orchestrator: o}
		resp := callHandler(t, nil, "/?year=2027&phase=source", func(e *core.RequestEvent) error {
			return handleRunPhase(e, scheduler)
		})
		if resp.Code == http.StatusOK || resp.Code == http.StatusAccepted {
			t.Fatalf("with no resolvable season the source phase got %d, want a refusal", resp.Code)
		}
		body := resp.Body.String()
		if !strings.Contains(body, "CAMPMINDER_SEASON_ID") {
			t.Errorf("the refusal must name the bad setting, got %s", body)
		}
		if strings.Contains(body, "closed") {
			t.Errorf("the current season is not closed; the refusal must not say so, got %s", body)
		}
	})
}
