package main

import (
	"errors"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// sessionLineagesOnServeHook must record a boot failure when the loader fails (a present
// but broken private file) and stay quiet when there is no file, so a dev clone boots.
func TestSessionLineagesOnServeHook(t *testing.T) {
	orig, origAudit := loadSessionLineagesFn, startLineageAuditFn
	t.Cleanup(func() { loadSessionLineagesFn, startLineageAuditFn = orig, origAudit; resetBootFailure() })
	audits := 0
	startLineageAuditFn = func(core.App) { audits++ }

	t.Run("a loader error fails the boot", func(t *testing.T) {
		resetBootFailure()
		loadErr := errors.New("session lineage file invalid")
		loadSessionLineagesFn = func(core.App) (bool, error) { return false, loadErr }

		err := sessionLineagesOnServeHook(&core.ServeEvent{})
		if !errors.Is(err, loadErr) {
			t.Fatalf("hook returned %v, want the loader error", err)
		}
		if !errors.Is(bootFailure(), loadErr) {
			t.Fatalf("bootFailure() = %v, want the loader error recorded", bootFailure())
		}
		if audits != 0 {
			t.Fatalf("audit started after a failed load, want none")
		}
	})

	t.Run("an absent file does not fail the boot", func(t *testing.T) {
		resetBootFailure()
		loadSessionLineagesFn = func(core.App) (bool, error) { return false, nil }

		if err := sessionLineagesOnServeHook(&core.ServeEvent{}); err != nil {
			t.Fatalf("hook returned %v, want nil", err)
		}
		if bootFailure() != nil {
			t.Fatalf("bootFailure() = %v, want nil", bootFailure())
		}
		if audits != 1 {
			t.Fatalf("audit started %d times, want once (it also runs with no file: one not_loaded WARN)", audits)
		}
	})
}
