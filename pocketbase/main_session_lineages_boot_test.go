package main

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// sessionLineagesOnServeHook must let the boot continue and start the audit whatever the seeder
// did: with no file or a bad one the table is only empty, which the audit reports.
func TestSessionLineagesOnServeHook(t *testing.T) {
	origSeed, origAudit := loadSessionLineagesFn, startLineageAuditFn
	t.Cleanup(func() { loadSessionLineagesFn, startLineageAuditFn = origSeed, origAudit; resetBootFailure() })

	for name, seeded := range map[string]bool{"seeded": true, "not seeded": false} {
		t.Run(name, func(t *testing.T) {
			resetBootFailure()
			var calls []string
			loadSessionLineagesFn = func(core.App) bool { calls = append(calls, "seed"); return seeded }
			startLineageAuditFn = func(core.App) { calls = append(calls, "audit") }

			if err := sessionLineagesOnServeHook(&core.ServeEvent{}); err != nil {
				t.Fatalf("hook returned %v, want nil", err)
			}
			if err := bootFailure(); err != nil {
				t.Fatalf("bootFailure() = %v, want nil", err)
			}
			if len(calls) != 2 || calls[0] != "seed" || calls[1] != "audit" {
				t.Fatalf("calls = %v, want the seed and then one audit", calls)
			}
		})
	}
}
