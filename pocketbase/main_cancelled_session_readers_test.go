package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// A cancelled session and its people are left out everywhere but Manage > Registration. What keeps that true is this
// list: every Go file that reads camp_sessions or attendees either filters with sync/session_cancelled.go or is named
// below, with why. The Python half is tests/unit/api/test_cancelled_session_readers.py and the screens' is
// frontend/src/utils/cancelledSessionReaders.test.ts.
//
// workLeft is work left: a lane filters the file and takes it off (the test fails when a filtered file is still on it).
// A file that must go on seeing a cancelled session moves to readsOnPurpose with the reason.

var workLeft = map[string]map[string]string{
	"lane 4: boards, lists, Geo Data, Sheets": {
		"enrolledcounts/handler.go":        "campers per session, in the session pickers",
		"sync/bunk_requests.go":            "when a camper's summer is over; whose answers are kept stays as it is",
		"sync/family_camp_roster_build.go": "the roster sheet of one weekend",
		"sync/missing_cabins.go":           "the summer sessions listed as missing cabins",
		"sync/multi_workbook_export.go":    "the Sheets export: a session's own workbook and its name",
		"sync/normalize_geographic.go":     "the people counted on Geo Data",
		"sync/session_resolver.go":         "the session a sync button is asked to run for",
		"sync/table_exporter.go":           "the Sheets export: the sessions and sign-ups tabs",
	},
}

// The sync copies CampMinder and works out what the pages read from it. It goes on doing so for a cancelled session,
// or taking the mark off would bring back a session with stale people, cabins, aid and forms.
var readsOnPurpose = map[string]string{
	"audit/label.go":                            "the Audit Log names the session a line is about",
	"lineage/audit.go":                          "a link may lead to a cancelled session, and a chain runs on over it",
	"lodging/session_cancelled.go":              "writes the mark",
	"rbac/session_max_guard.go":                 "is this one session an all-gender one",
	"seasonfacts/cancelled.go":                  "writes the mark",
	"seasonfacts/names.go":                      "saves the names of the sessions it is given",
	"seasonfacts/save.go":                       "saves the fees of the sessions it is given",
	"sync/aid_google_form_responses.go":         "the weekend a family's aid answer is about",
	"sync/aid_postings.go":                      "aid CampMinder posted keeps counting",
	"sync/api.go":                               "the years Kindred holds",
	"sync/attendees.go":                         "writes the sign-ups",
	"sync/base_sync.go":                         "finds a session's row by its CampMinder id for every job",
	"sync/bunk_assignments.go":                  "writes the cabin assignments",
	"sync/bunk_plans.go":                        "writes the cabin plans",
	"sync/bunk_upload_guard.go":                 "how many answers a file should hold",
	"sync/camper_dietary.go":                    "a camper's answers for the year",
	"sync/camper_transportation.go":             "a camper's answers for the year",
	"sync/enrollment_snapshots.go":              "each night's counts cannot be made afterward",
	"sync/family_camp_adult_weekend_answers.go": "a guest's answers for the weekend",
	"sync/family_camp_roster_adult_reg.go":      "the adults of a weekend asked for by its id",
	"sync/financial_transactions.go":            "the session money was paid for",
	"sync/jotform_submissions.go":               "matches a form to the weekend's guests",
	"sync/lodging_assignments_sync.go":          "places families as CampMinder has them",
	"sync/lodging_cancelled_parties.go":         "families who cancelled, for the cabins they held",
	"sync/lodging_session_attribution.go":       "the weekend a cabin answer is about",
	"sync/persons.go":                           "the people CampMinder is asked for",
	"sync/quest_registrations.go":               "a camper's answers for the year",
	"sync/reconcile_request_lifecycle.go":       "closes the requests of a camper who left",
	"sync/sessions.go":                          "writes the sessions",
	"sync/stranded_assignment_cleanup.go":       "deletes the cabin assignments of nobody signed up",
}

// The table's name as a word: a job of the same name, what a job writes, a column's table.
var namesOnly = map[string]string{
	"audit/actor.go":                 "the writes the Audit Log keeps",
	"campminder/client.go":           "a CampMinder address",
	"sync/all_seasons_resync.go":     "the job",
	"sync/api_cache_invalidation.go": "the job",
	"sync/enrollment_hold_notice.go": "the job",
	"sync/grain.go":                  "what a job writes",
	"sync/orchestrator.go":           "the job",
}

var cancelledFilters = []string{"SessionIsCancelled", "RunningFilter", "RunningSessionsFilter", "RunningSignUpsFilter"}

var readsATable = regexp.MustCompile("(?i)\\b(?:from|join)\\s+[`{\\[\"]*(?:camp_sessions|attendees)\\b|" +
	"collections/(?:camp_sessions|attendees)\\b")

func isTable(name string) bool { return name == "camp_sessions" || name == "attendees" }

func literal(e ast.Expr) (string, bool) {
	lit, ok := e.(*ast.BasicLit)
	if !ok || lit.Kind != token.STRING {
		return "", false
	}
	s, err := strconv.Unquote(lit.Value)
	return s, err == nil
}

// tableConstants are the constants of one package that hold one of the two names.
func tableConstants(files []*ast.File) map[string]bool {
	names := map[string]bool{}
	for _, f := range files {
		ast.Inspect(f, func(n ast.Node) bool {
			spec, ok := n.(*ast.ValueSpec)
			if !ok {
				return true
			}
			for i, v := range spec.Values {
				if s, isString := literal(v); isString && isTable(s) {
					names[spec.Names[i].Name] = true
				}
			}
			return true
		})
	}
	return names
}

// scanForReads is whether a file reads one of the two tables, by name or by an expanded relation, and whether it asks
// if a session is cancelled.
func scanForReads(f *ast.File, constants map[string]bool) (reads, filters bool) {
	ast.Inspect(f, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.BasicLit:
			if s, ok := literal(n); ok && (isTable(s) || readsATable.MatchString(s)) {
				reads = true
			}
		case *ast.Ident:
			reads = reads || constants[n.Name]
			filters = filters || slices.Contains(cancelledFilters, n.Name)
		case *ast.CallExpr:
			fn, ok := n.Fun.(*ast.SelectorExpr)
			if !ok || !strings.HasPrefix(fn.Sel.Name, "ExpandRecord") {
				return true
			}
			for _, arg := range n.Args {
				ast.Inspect(arg, func(a ast.Node) bool {
					if e, isExpr := a.(ast.Expr); isExpr {
						s, _ := literal(e)
						reads = reads || slices.ContainsFunc(strings.Split(s, "."),
							func(relation string) bool { return relation == "session" || relation == "attendee" })
					}
					return true
				})
			}
		}
		return true
	})
	return reads, filters
}

func TestEveryReaderOfSessionsLeavesCancelledOnesOutOrSaysWhy(t *testing.T) {
	packages := map[string]map[string]*ast.File{}
	err := filepath.WalkDir(".", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (d.Name() == "node_modules" || d.Name() == "pb_data") {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		f, parseErr := parser.ParseFile(token.NewFileSet(), path, nil, parser.SkipObjectResolution)
		if parseErr != nil {
			return fmt.Errorf("parsing %s: %w", path, parseErr)
		}
		dir := filepath.Dir(path)
		if packages[dir] == nil {
			packages[dir] = map[string]*ast.File{}
		}
		packages[dir][filepath.ToSlash(path)] = f
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	listed := map[string]int{}
	for _, group := range append(slices.Collect(maps.Values(workLeft)), readsOnPurpose, namesOnly) {
		for path := range group {
			listed[path]++
		}
	}
	read := map[string]bool{}
	for _, files := range packages {
		constants := tableConstants(slices.Collect(maps.Values(files)))
		for path, f := range files {
			reads, filters := scanForReads(f, constants)
			if !reads {
				continue
			}
			read[path] = true
			if !filters && listed[path] == 0 {
				t.Errorf("%s reads camp_sessions or attendees and never asks whether the session was cancelled. Filter with "+
					"sync/session_cancelled.go, or add it to readsOnPurpose with the reason", path)
			}
			for lane, group := range workLeft {
				if _, left := group[path]; left && filters {
					t.Errorf("%s filters now: take it off %q", path, lane)
				}
			}
		}
	}
	for path, lists := range listed {
		if !read[path] {
			t.Errorf("%s no longer reads either table, or moved: take it off the list", path)
		}
		if lists > 1 {
			t.Errorf("%s is on two lists", path)
		}
	}
}

func TestTheReaderScanSeesEveryShapeOfARead(t *testing.T) {
	for source, want := range map[string][2]bool{
		`app.FindRecordsByFilter("camp_sessions", "year = 2026", "", 0, 0)`:                {true, false},
		`app.FindRecordsByFilter(signUps, "year = 2026", "", 0, 0)`:                        {true, false},
		"app.DB().NewQuery(`SELECT 1 FROM persons p JOIN {{attendees}} a ON 1`)":           {true, false},
		`app.ExpandRecords(plans, []string{"bunk", "session"}, nil)`:                       {true, false},
		`app.FindRecordsByFilter("attendees", sync.RunningSignUpsFilter(""), "", 0, 0)`:    {true, true},
		`app.FindRecordsByFilter("bunks", "session = 'x'", "", 0, 0) // not camp_sessions`: {false, false},
	} {
		file := "package x\nconst signUps = \"attendees\"\nfunc f() {\n" + source + "\n}"
		f, err := parser.ParseFile(token.NewFileSet(), "x.go", file, 0)
		if err != nil {
			t.Fatal(err)
		}
		// The declaration holds the name too, so only the function is scanned.
		constants := tableConstants([]*ast.File{f})
		f.Decls = f.Decls[1:]
		if reads, filters := scanForReads(f, constants); reads != want[0] || filters != want[1] {
			t.Errorf("%s: reads %v, filters %v; want %v", source, reads, filters, want)
		}
	}
}
