// Package testlog captures what the code under test logs.
package testlog

import (
	"io"
	"log/slog"
	"testing"
)

// Capture sends slog's default logger, Debug and up, to w until the test ends.
//
// The lines carry no time. With one, a test that looks for a short id also reads
// the clock: "803" was found in a log written at 00:03:43.803.
//
// slog's default is process-global, so a test that calls this must not run in
// parallel.
func Capture(tb testing.TB, w io.Writer) {
	tb.Helper()
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(w, &slog.HandlerOptions{
		Level: slog.LevelDebug,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	})))
	tb.Cleanup(func() { slog.SetDefault(prev) })
}
