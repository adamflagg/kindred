package main

import (
	"os"
	"strings"
	"testing"
)

// A cancelled aid request can carry "the camp cancelled the session". Like the other aid migration tests, this asserts
// on the migration FILE, because tests.NewTestApp() does not run JS migrations.
const aidCancelReasonSessionMigration = "pb_migrations/1500000307_aid_cancellations_session_cancelled.js"

// D141's nine, in the picker's order; 1500000219 declares them.
var nineCancelReasons = []string{
	"aid_not_enough", "medical", "schedule", "not_ready", "did_not_want_to_appeal", "not_financially_related",
	"early_cancel", "another_reason", "not_known",
}

func cancelReasonsIn(t *testing.T, half string) []string {
	t.Helper()
	_, after, found := strings.Cut(half, `getByName("reason").values = [`)
	list, _, closed := strings.Cut(after, "]")
	if !found || !closed {
		t.Fatal("must set the values of the reason field itself: v0.23 ignores an options wrapper silently")
	}
	var out []string
	for _, value := range strings.Split(list, ",") {
		if value = strings.Trim(strings.TrimSpace(value), `"`); value != "" {
			out = append(out, value)
		}
	}
	return out
}

func TestAidCancelReasonSessionMigrationKeepsEveryOldReason(t *testing.T) {
	raw, err := os.ReadFile(aidCancelReasonSessionMigration)
	if err != nil {
		t.Fatal(err)
	}
	up := readAidMigrationUp(t, aidCancelReasonSessionMigration)
	_, down, _ := strings.Cut(string(raw), "}, (app) => {")

	// As api/services/financial_aid_cancellations.py CancelReason lists them.
	var ten []string
	for _, reason := range nineCancelReasons {
		if reason == "another_reason" {
			ten = append(ten, "session_cancelled")
		}
		ten = append(ten, reason)
	}
	if got := cancelReasonsIn(t, up); strings.Join(got, " ") != strings.Join(ten, " ") {
		t.Errorf("up sets %v, want %v", got, ten)
	}
	if got := cancelReasonsIn(t, down); strings.Join(got, " ") != strings.Join(nineCancelReasons, " ") {
		t.Errorf("down sets %v, want %v", got, nineCancelReasons)
	}
	// The code before this reason refuses to read it, so the rows that carry it get one it knows.
	if !strings.Contains(down, "WHERE reason = 'session_cancelled'") {
		t.Error("down must give the rows with the new reason an old one")
	}
}
