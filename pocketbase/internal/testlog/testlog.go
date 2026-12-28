// Package testlog captures what the code under test logs.
package testlog

import (
	"io"
	"log"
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
	// SetDefault points the log package at the new handler too, and does not point
	// it back when prev is Go's built-in default.
	prev, prevWriter, prevFlags := slog.Default(), log.Writer(), log.Flags()
	slog.SetDefault(slog.New(slog.NewTextHandler(w, &slog.HandlerOptions{
		Level: slog.LevelDebug,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	})))
	tb.Cleanup(func() {
		slog.SetDefault(prev)
		log.SetOutput(prevWriter)
		log.SetFlags(prevFlags)
	})
}
