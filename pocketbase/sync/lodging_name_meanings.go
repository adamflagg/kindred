package sync

import (
	"fmt"
	"log/slog"
	"maps"
	"slices"

	"github.com/pocketbase/pocketbase/core"
)

const collectionNameMeanings = "lodging_name_meanings"

// NameMeaning is one line of a season's list: which cabin a typed name means.
type NameMeaning struct {
	// LookupKey is AliasLookupKey's answer for the name, stored unchanged.
	LookupKey string `json:"lookup_key"`
	// Kind is units, building or ambiguous (see nameMeansUnits). Only `units`
	// may place a party.
	Kind string `json:"kind"`
	// UnitCodes are the units' codes, never record ids or names, so a page
	// shows today's name for an old season too. In the alias's own member
	// order, because the page joins the names in that order. Empty when
	// ambiguous.
	UnitCodes []string `json:"unit_codes"`
	// BuildingCode is the house whose own name or code this is, when an alias
	// maps it to rooms of that house. Empty for every other line.
	BuildingCode string `json:"building_code"`
}

// NameMeaningsResult is what one season's preview, fill or refresh found. The
// preview and the write answer the same shape.
type NameMeaningsResult struct {
	Year int `json:"year"`
	// CabinsYear is the season whose cabins were used (cabinsSeason); 0 when
	// the registry is empty.
	CabinsYear int `json:"cabins_year"`
	Created    int `json:"created"`
	Changed    int `json:"changed"`
	Deleted    int `json:"deleted"`
	Same       int `json:"same"`
	// UnresolvedAliases are the aliases that cover the season and mean nothing
	// in it: a member is gone or has no row among the cabins used.
	UnresolvedAliases []string      `json:"unresolved_aliases"`
	Lines             []NameMeaning `json:"lines"`
}

// cabinsSeason is whose cabins a season's names are looked up in: its own, else
// the next LATER season that has any, else the newest EARLIER one, else 0.
func (r *AliasResolver) cabinsSeason(year int) int {
	later, earlier := 0, 0
	for key := range r.idByCodeYear {
		switch {
		case key.year == year:
			return year
		case key.year > year && (later == 0 || key.year < later):
			later = key.year
		case key.year < year && key.year > earlier:
			earlier = key.year
		}
	}
	if later != 0 {
		return later
	}
	return earlier
}

// seasonMeanings is the whole list of one season: every alias that covers it,
// and every name and code of the cabins it uses. A name nobody knows is not in
// it, so nothing has to be collected from the tables that hold typed names.
func (r *AliasResolver) seasonMeanings(year int) (lines []NameMeaning, broken []string, cabinsYear int) {
	cabinsYear = r.cabinsSeason(year)
	keys := map[string]bool{}
	for key := range r.byString {
		keys[key] = true
	}
	for dk := range r.directByKey {
		if dk.year == cabinsYear {
			keys[dk.key] = true
		}
	}
	delete(keys, "")

	lines, broken = []NameMeaning{}, []string{}
	for _, key := range slices.Sorted(maps.Keys(keys)) {
		got := r.answer(key, year, cabinsYear)
		if got.brokenAlias {
			for _, row := range r.byString[key] {
				if row.covers(year) {
					broken = append(broken, row.AliasString)
				}
			}
		}
		if got.kind == "" {
			continue
		}
		lines = append(lines, NameMeaning{
			LookupKey: key, Kind: got.kind, UnitCodes: r.codes(got.unitIDs), BuildingCode: r.UnitCode(got.buildingID),
		})
	}
	return lines, broken, cabinsYear
}

// PreviewNameMeanings reports what FillNameMeanings would do, without writing.
func PreviewNameMeanings(app core.App, year int) (NameMeaningsResult, error) {
	resolver, err := NewAliasResolver(app)
	if err != nil {
		return NameMeaningsResult{}, err
	}
	return applyNameMeanings(app, resolver, year, false)
}

// FillNameMeanings writes one season's list, and is the only way a season older
// than the synced two gets one. From then on RefreshNameMeanings keeps it.
func FillNameMeanings(app core.App, year int) (NameMeaningsResult, error) {
	var out NameMeaningsResult
	err := app.RunInTransaction(func(txApp core.App) error {
		resolver, err := NewAliasResolver(txApp)
		if err != nil {
			return err
		}
		out, err = applyNameMeanings(txApp, resolver, year, true)
		return err
	})
	if err != nil {
		return NameMeaningsResult{}, fmt.Errorf("filling the cabin name list of %d: %w", year, err)
	}
	return out, nil
}

// RefreshNameMeanings brings the lists of the given seasons, and of every
// season that already has lines, in step with the cabins and aliases.
//
// Reading and writing share ONE transaction: two saves at the same moment would
// otherwise both find a line missing and collide on the unique index.
func RefreshNameMeanings(app core.App, seasons []int) ([]NameMeaningsResult, error) {
	var out []NameMeaningsResult
	err := app.RunInTransaction(func(txApp core.App) error {
		resolver, err := NewAliasResolver(txApp)
		if err != nil {
			return err
		}
		var stored []int
		if err := txApp.DB().Select("year").Distinct(true).From(collectionNameMeanings).Column(&stored); err != nil {
			return fmt.Errorf("reading the seasons of %s: %w", collectionNameMeanings, err)
		}
		years := slices.Concat(seasons, stored)
		slices.Sort(years)
		for _, year := range slices.Compact(years) {
			result, err := applyNameMeanings(txApp, resolver, year, true)
			if err != nil {
				return err
			}
			out = append(out, result)
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("refreshing the cabin name lists: %w", err)
	}
	for i := range out {
		if r := &out[i]; r.Created+r.Changed+r.Deleted > 0 {
			slog.Info("Cabin name list refreshed", "year", r.Year, "cabins_year", r.CabinsYear,
				"lines_created", r.Created, "lines_changed", r.Changed, "lines_deleted", r.Deleted,
				"lines_same", r.Same, "unresolved_aliases", len(r.UnresolvedAliases))
		}
	}
	return out, nil
}

// applyNameMeanings compares one season's stored lines with what the rule says
// now and, with write, saves only what differs.
//
// It is the only place a line may be deleted, and only because the name means
// nothing any more. Never clear a season: the pages have no other source, so
// its cabins would show as they were typed.
func applyNameMeanings(app core.App, resolver *AliasResolver, year int, write bool) (NameMeaningsResult, error) {
	lines, broken, cabinsYear := resolver.seasonMeanings(year)
	out := NameMeaningsResult{Year: year, CabinsYear: cabinsYear, UnresolvedAliases: broken, Lines: lines}

	rows, err := app.FindRecordsByFilter(collectionNameMeanings, "year = {:y}", "", 0, 0, map[string]any{"y": year})
	if err != nil {
		return out, fmt.Errorf("loading the %d lines of %s: %w", year, collectionNameMeanings, err)
	}
	stored := make(map[string]*core.Record, len(rows))
	for _, row := range rows {
		stored[row.GetString("lookup_key")] = row
	}
	col, err := app.FindCollectionByNameOrId(collectionNameMeanings)
	if err != nil {
		return out, fmt.Errorf("%s collection: %w", collectionNameMeanings, err)
	}

	for _, line := range lines {
		row := stored[line.LookupKey]
		delete(stored, line.LookupKey)
		switch {
		case row == nil:
			out.Created++
			row = core.NewRecord(col)
			row.Set("year", year)
			row.Set("lookup_key", line.LookupKey)
		case sameMeaning(row, line):
			out.Same++
			continue
		default:
			out.Changed++
		}
		if !write {
			continue
		}
		row.Set("kind", line.Kind)
		row.Set("unit_codes", line.UnitCodes)
		row.Set("building_code", line.BuildingCode)
		if err := app.Save(row); err != nil {
			return out, fmt.Errorf("saving the %d line for %q: %w", year, line.LookupKey, err)
		}
	}

	out.Deleted = len(stored)
	if !write {
		return out, nil
	}
	for key, row := range stored {
		if err := app.Delete(row); err != nil {
			return out, fmt.Errorf("deleting the %d line for %q: %w", year, key, err)
		}
	}
	return out, nil
}

func sameMeaning(row *core.Record, line NameMeaning) bool {
	var codes []string
	if err := row.UnmarshalJSONField("unit_codes", &codes); err != nil {
		return false
	}
	return row.GetString("kind") == line.Kind &&
		row.GetString("building_code") == line.BuildingCode &&
		slices.Equal(codes, line.UnitCodes)
}
