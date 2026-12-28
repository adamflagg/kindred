package testlog_test

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"log/slog"
	"os"
	"path/filepath"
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

// slog.SetDefault also points the log package at the new handler, and putting
// Go's built-in default back does not undo that: without its own restore, every
// line logged after the test ended still landed in the finished test's buffer.
func TestCaptureStopsWhenTheTestEnds(t *testing.T) {
	writer, flags := log.Writer(), log.Flags()
	var buf strings.Builder
	t.Run("capturing", func(t *testing.T) { testlog.Capture(t, &buf) })

	slog.Info("after the test")
	log.Print("after the test")

	if got := buf.String(); got != "" {
		t.Errorf("the finished test's buffer still captured %q", got)
	}
	if log.Writer() != writer || log.Flags() != flags {
		t.Error("the log package's writer or flags were not put back when the test ended")
	}
}

// A test file that swaps slog's default itself brings the time back, and with it
// the test that fails by the clock.
func TestEveryTestCapturesLogsThroughThisPackage(t *testing.T) {
	root := filepath.Join("..", "..")
	read := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if name := d.Name(); name == "testlog" || name == "pb_data" || name == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, "_test.go") {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read %s: %w", path, err)
		}
		read++
		if strings.Contains(string(src), "slog.SetDefault(") {
			t.Errorf("%s calls slog.SetDefault -- capture logs with testlog.Capture", path)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if read == 0 {
		t.Fatal("read no test files -- the walk is broken, and this guard would pass vacuously")
	}
}
