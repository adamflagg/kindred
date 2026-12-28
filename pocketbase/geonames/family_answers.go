package geonames

import (
	"cmp"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Some families wrote a sentence about themselves where a synagogue's name belongs. Someone without
// the Geo Data permission reads "Other answer" for it (owner rulings 219 and 265), unless staff settled it
// as a name on Geographic Data. api/services/other_answers.py does the same for the Analytics pages, whose
// one row for many campers says "Other answers"; change both together. Both run the cases in
// tests/fixtures/family_answer_cases.json.

const (
	permMetricsGeo   = "metrics.geo"
	congregationKind = "congregation"
	synagogueField   = "normalized_congregation"
	otherAnswer      = "Other answer" // a persons row is one camper
)

// aboutFamily has the words of bunking/geo_normalizer/family_answers.py. No synagogue on Kindred's own
// list has one of them; a Python test holds that. Not "sons", "brothers" or "children", which synagogues
// are named with ("Sons of ...").
var aboutFamily = regexp.MustCompile(`(?i)\b(` +
	`i|we|my|our|he|she|they|his|her|their` +
	`|moms?|mothers?|dads?|fathers?|parents?|husbands?|wife|wives|son|daughters?|brother|sisters?` +
	`|grandmothers?|grandfathers?|grandparents?|grandmas?|grandpas?|kids?` +
	`|members?|membership|attend\w*|particip\w*|belong\w*|affiliated|unaffiliated|enrolled` +
	`|previously|formerly|currently|moved|moving|join|joined|joining|part of` +
	`|none|not|did|\w+n['’]t|no longer|used to|looking for|occ?as\w*|active` +
	`)\b`)

// RegisterHooks keeps those sentences out of what PocketBase sends, on every persons row, expanded ones
// too. The column is not `hidden` in the schema: everybody still reads the synagogues' names.
func RegisterHooks(app core.App) {
	app.OnRecordEnrich("persons").BindFunc(func(e *core.RecordEnrichEvent) error {
		if e.RequestInfo == nil || !readsEveryAnswer(e.RequestInfo.Auth) {
			hideSentence(e.App, e.Record)
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
	// Asking who wrote a word would give a sentence away one guess at a time. Every collection: a sign-up
	// can be asked for by its person's synagogue.
	app.OnRecordsListRequest().BindFunc(func(e *core.RecordsListRequestEvent) error {
		query := e.Request.URL.Query()
		asked := strings.ToLower(query.Get("filter") + " " + query.Get("sort"))
		if strings.Contains(asked, synagogueField) && !readsEveryAnswer(e.Auth) {
			return e.BadRequestError("Filtering by synagogue needs the Geo Data permission.", nil)
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
}

// readsEveryAnswer: Kindred's own services sign in as a superuser.
func readsEveryAnswer(auth *core.Record) bool {
	return auth != nil && (auth.IsSuperuser() || auth.GetBool("is_admin") ||
		slices.Contains(auth.GetStringSlice("cached_permissions"), permMetricsGeo))
}

func hideSentence(app core.App, person *core.Record) {
	name := person.GetString(synagogueField)
	if !aboutFamily.MatchString(name) {
		return
	}
	settled, err := settledSynagogue(app, name, person.GetInt(yearField))
	if err != nil {
		slog.Error("synagogue answer hidden: the saved names could not be read", "person", person.Id, "error", err)
	}
	if !settled {
		person.Set(synagogueField, otherAnswer)
	}
}

// settledSynagogue reports whether the newest save about name that counts in the season makes it a name.
// A spot typed by staff does; one Auto-fill looked up chooses nothing. Which saves count, and in what
// order, is savesFor's rule in pocketbase/sync.
func settledSynagogue(app core.App, name string, season int) (bool, error) {
	rows, err := app.FindRecordsByFilter(overridesCollection,
		"category = {:category} && year <= {:year} && nominatim_status = '' && "+
			"(canonical_name = {:name} || merged_into = {:name} || raw_value = {:name})",
		"updated,@rowid", 0, 0,
		dbx.Params{"category": congregationKind, "year": season + 1, "name": name})
	if err != nil {
		return false, fmt.Errorf("reading what staff saved about a synagogue: %w", err)
	}
	slices.SortStableFunc(rows, func(a, b *core.Record) int {
		return cmp.Compare(min(a.GetInt(yearField), season), min(b.GetInt(yearField), season))
	})
	settled := false
	for _, row := range rows {
		switch row.GetString("override_type") {
		case typeMerge:
			settled = row.GetString(mergedField) == name
		case "rejected":
			settled = false
		default:
			settled = row.GetString(canonicalField) == name
		}
	}
	return settled, nil
}
