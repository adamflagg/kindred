package sync

import (
	"net/http"
	"strings"
	"testing"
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
				resp := callHandler(t, nil, "/?year=2025&phase="+phase, func(e *core.RequestEvent) error {
					return handleRunPhase(e, scheduler)
				})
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
				o, _ := newRecordingOrchestrator(t, nil, client)
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, "/?year=2025&phase="+phase, func(e *core.RequestEvent) error {
					return handleRunPhase(e, scheduler)
				})
				if resp.Code != http.StatusOK && resp.Code != http.StatusAccepted {
					t.Fatalf("a closed-season %s phase got %d, want 200 or 202: %s", phase, resp.Code, resp.Body.String())
				}
				time.Sleep(time.Minute)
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
				o, _ := newRecordingOrchestrator(t, nil, client, "attendees")
				scheduler := &Scheduler{orchestrator: o}
				resp := callHandler(t, nil, "/?year="+year+"&phase=source", func(e *core.RequestEvent) error {
					return handleRunPhase(e, scheduler)
				})
				if resp.Code != http.StatusOK {
					t.Fatalf("a %s source phase got %d, want 200: %s", year, resp.Code, resp.Body.String())
				}
				time.Sleep(time.Minute)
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

		resp := callHandler(t, nil, "/?year=2025&phase=source", func(e *core.RequestEvent) error {
			return handleRunPhase(e, scheduler)
		})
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
