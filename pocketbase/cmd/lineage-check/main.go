// Command lineage-check validates a session lineage file the way the PocketBase boot
// loader does, so a maintainer finds a problem before it stops a server from starting:
//
//	cd pocketbase && go run ./cmd/lineage-check ../config/session_lineages.json
//
// It prints every validation problem and every unknown field, and exits 1 if there is
// any problem (an unknown field alone is a warning and exits 0). Like the loader it
// names a row index, a field and a rule and never a value from the file.
package main

import (
	"fmt"
	"io"
	"os"

	"github.com/camp/kindred/pocketbase/lineage"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run returns the exit code: 0 clean, 1 the file has a problem or cannot be read, 2 bad usage.
func run(args []string, stdout, stderr io.Writer) int {
	if len(args) != 1 {
		_, _ = fmt.Fprintln(stderr, "usage: lineage-check <session_lineages.json>")
		return 2
	}
	data, err := os.ReadFile(args[0]) //nolint:gosec // G304/G703: the maintainer names the file on the command line
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "cannot read the file: %v\n", err)
		return 1
	}
	file, err := lineage.ParseFile(data)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "problems:\n%v\n", err)
		return 1
	}
	for _, name := range file.UnknownFields {
		_, _ = fmt.Fprintf(stdout, "unknown field: %s\n", name)
	}
	if err := file.Validate(); err != nil {
		_, _ = fmt.Fprintf(stderr, "problems:\n%v\n", err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "ok: %d rows, %d themes\n", len(file.Rows), len(file.Themes))
	return 0
}
