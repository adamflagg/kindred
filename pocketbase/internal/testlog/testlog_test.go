package testlog_test

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/camp/kindred/pocketbase/internal/testlog"
)

// A test that looks for a short id in the captured log failed whenever the clock
// happened to read that number (.803 seconds). The records here carry that time
// themselves, so nothing waits for the real clock. Serial: Capture swaps slog's
// process-global default.
func TestCaptureLeavesTheTimeOut(t *testing.T) {
	var buf strings.Builder
	testlog.Capture(t, &buf)

	at := time.Date(2026, time.March, 4, 5, 6, 7, 803_000_000, time.UTC)
	rec := slog.NewRecord(at, slog.LevelWarn, "person not returned", 0)
	rec.AddAttrs(slog.Int("personID", 802))
	if err := slog.Default().Handler().Handle(context.Background(), rec); err != nil {
		t.Fatal(err)
	}

	if got, want := buf.String(), "level=WARN msg=\"person not returned\" personID=802\n"; got != want {
		t.Errorf("captured %q, want %q", got, want)
	}
}

// Only the record's own time goes: an attribute a test wants to read stays, even
// one named "time" inside a group, and Debug lines are captured too.
func TestCaptureKeepsWhatTheCodeLogged(t *testing.T) {
	var buf strings.Builder
	testlog.Capture(t, &buf)

	slog.Debug("window", slog.Group("run", slog.String("time", "10:02")), "count", 3)

	if got, want := buf.String(), "level=DEBUG msg=window run.time=10:02 count=3\n"; got != want {
		t.Errorf("captured %q, want %q", got, want)
	}
}

func TestCapturePutsTheDefaultLoggerBack(t *testing.T) {
	before := slog.Default()
	t.Run("capturing", func(t *testing.T) {
		testlog.Capture(t, &strings.Builder{})
		if slog.Default() == before {
			t.Fatal("Capture left the default logger in place")
		}
	})
	if slog.Default() != before {
		t.Error("the default logger was not put back when the test ended")
	}
}
