package sync

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
)

// runWithHook runs svc under job on a fresh orchestrator whose after-run hook for
// hookFor counts its calls, and returns the count.
func runWithHook(t *testing.T, job, hookFor string, svc Service) int32 {
	t.Helper()
	o := NewOrchestrator(nil)
	var calls atomic.Int32
	o.RegisterAfterRunHook(hookFor, func() { calls.Add(1) })
	o.RegisterService(job, svc)
	_ = o.runSyncAndWait(context.Background(), job, newBatch(triggerHourly))
	return calls.Load()
}

func TestAfterRunHookRunsOnceAfterASuccessfulRun(t *testing.T) {
	t.Parallel()
	if got := runWithHook(t, "sessions", "sessions", &MockService{name: "sessions"}); got != 1 {
		t.Errorf("hook ran %d times, want 1", got)
	}
}

func TestAfterRunHookSkipsAFailedRun(t *testing.T) {
	t.Parallel()
	svc := &MockService{name: "sessions", shouldFail: true, failWith: errors.New("campminder timed out")}
	if got := runWithHook(t, "sessions", "sessions", svc); got != 0 {
		t.Errorf("hook ran %d times after a failed run, want 0", got)
	}
}

func TestAfterRunHookIgnoresOtherTypes(t *testing.T) {
	t.Parallel()
	if got := runWithHook(t, "attendees", "sessions", &MockService{name: "attendees"}); got != 0 {
		t.Errorf("a sessions hook ran %d times after an attendees run, want 0", got)
	}
}

func TestAfterRunHookPanicDoesNotFailTheRun(t *testing.T) {
	t.Parallel()
	o := NewOrchestrator(nil)
	o.RegisterAfterRunHook("sessions", func() { panic("audit blew up") })
	o.RegisterService("sessions", &MockService{name: "sessions"})
	_ = o.runSyncAndWait(context.Background(), "sessions", newBatch(triggerHourly))
	if st := o.GetStatus("sessions"); st == nil || st.Status != statusSuccess {
		t.Fatalf("published %+v; want the run published as a success", st)
	}
}
