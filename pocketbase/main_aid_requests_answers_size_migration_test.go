package main

import (
	"os"
	"strings"
	"testing"
)

// aid_requests.answers holds the same answer set as aid_applications.answers (100,000 bytes), so
// one adult's long note can never be the write the collection refuses. Asserted on the FILE, as
// the other aid migration tests are.
const aidRequestsAnswersSizeMigration = "pb_migrations/1500000283_aid_requests_answers_size.js"

func TestAidRequestsAnswersSizeMigrationRaisesTheLimit(t *testing.T) {
	raw, err := os.ReadFile(aidRequestsAnswersSizeMigration)
	if err != nil {
		t.Fatal(err)
	}
	up, down, _ := strings.Cut(string(raw), "}, (app) => {")
	if strings.Contains(up, "options:") {
		t.Error("uses an options wrapper, which PocketBase v0.23 ignores silently")
	}
	if !strings.Contains(up, `getByName("answers")`) || !strings.Contains(up, "maxSize = 100000") {
		t.Errorf("up must set answers.maxSize to 100000: %s", up)
	}
	if strings.Contains(up, "Rule") {
		t.Error("must not touch a rule: the collection stays locked")
	}
	if !strings.Contains(down, "maxSize = 20000") {
		t.Errorf("down must restore 20000: %s", down)
	}
}
