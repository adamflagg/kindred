package sync

import (
	"cmp"
	"context"
	"fmt"
	"slices"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// The kinds of knownName. What each one does is in bunking/geo_normalizer/normalizer.py.
const (
	nameApproved    = "approved"
	nameSaved       = "saved"
	nameLastSeason  = "last_season"
	nameOneSpelling = "one_spelling"
)

// knownName is a name a group of spellings may already go by, sent along with the season's values.
type knownName struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Country string `json:"country,omitempty"`
}

// knownNames is every name the season's groups may already go by, per category: staff's and last season's.
func (n *NormalizeGeographicSync) knownNames(ctx context.Context, year int) (map[string][]knownName, error) {
	names, err := n.lastSeasonNames(ctx, year-1)
	if err != nil {
		return nil, fmt.Errorf("naming the season before %d: %w", year, err)
	}
	if err := n.addSavedNames(names, year); err != nil {
		return nil, err
	}
	for category, all := range names {
		slices.SortFunc(all, func(a, b knownName) int {
			return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.Country, b.Country))
		})
		names[category] = slices.Compact(all)
	}
	return names, nil
}

// savesFor is every geo_overrides row that counts in a season, the one that decides last.
//
// A save counts from the season before its own: else a comparison of the two would say that a place is gone when it
// only has a new name. A later season's save beats an earlier one's. One for next season stands among this season's own
// by when it was saved, so staff who change only this season's name afterwards get what they chose. `updated`, not
// `created`: resolving a name again rewrites its row (geo_service.py).
//
// api/services/geo_saved_names.py reads the rows by the same rule; change both together.
func (n *NormalizeGeographicSync) savesFor(year int) ([]*core.Record, error) {
	records, err := n.App.FindRecordsByFilter(
		"geo_overrides", "year <= {:year}", "updated", 0, 0, dbx.Params{"year": year + 1})
	if err != nil {
		return nil, fmt.Errorf("loading geo_overrides: %w", err)
	}
	slices.SortStableFunc(records, func(a, b *core.Record) int {
		return cmp.Compare(min(a.GetInt("year"), year), min(b.GetInt("year"), year))
	})
	return records, nil
}

// addSavedNames adds the names in every choice of staff's that counts in this season.
func (n *NormalizeGeographicSync) addSavedNames(names map[string][]knownName, year int) error {
	records, err := n.savesFor(year)
	if err != nil {
		return err
	}
	for _, record := range records {
		if record.GetString("nominatim_status") != "" { // Auto-fill looked up a spot; nobody chose the name
			continue
		}
		category, country := record.GetString("category"), record.GetString("address_country")
		add := func(field, kind string) {
			if name := record.GetString(field); name != "" {
				names[category] = append(names[category], knownName{Name: name, Kind: kind, Country: country})
			}
		}
		raw, wholeGroup := record.GetString("raw_value"), record.GetString("merged_into") != ""
		switch {
		case record.GetString("override_type") == "canonical" && (raw == "" || raw == record.GetString("canonical_name")):
			add("canonical_name", nameApproved)
			continue
		case raw != "" && wholeGroup:
			add("raw_value", nameSaved)
		case raw != "":
			add("raw_value", nameOneSpelling)
		default:
			add("merged_into", nameSaved)
		}
		add("canonical_name", nameSaved)
	}
	return nil
}

// lastSeasonNames is every name the campers of a season ended up under.
//
// The nightly does this season before last season, so what last season has stored is a day old. Read from there, a name
// staff just undid would stay for one more day. While last season is still synced its names are worked out again
// instead, as its own run is about to. An older season is closed: what it has stored is what it ended with.
func (n *NormalizeGeographicSync) lastSeasonNames(ctx context.Context, year int) (map[string][]knownName, error) {
	names := make(map[string][]knownName)
	synced, err := SyncedSeasons(nowFn())
	if err != nil {
		return nil, err
	}
	if slices.Contains(synced, year) {
		season, seasonErr := n.nameSeason(ctx, year)
		if seasonErr != nil || season == nil {
			return names, seasonErr
		}
		for _, m := range season.mappings {
			names[m.category] = append(names[m.category],
				knownName{Name: m.normalizedValue, Kind: nameLastSeason, Country: m.addressCountry})
		}
		return names, nil
	}

	var stored []struct {
		Category string `db:"category"`
		Name     string `db:"normalized_value"`
		Country  string `db:"address_country"`
	}
	err = n.App.DB().
		Select("category", "normalized_value", "address_country").Distinct(true).
		From("normalized_mappings").
		Where(dbx.HashExp{"year": year}).
		WithContext(ctx).
		All(&stored)
	if err != nil {
		return nil, fmt.Errorf("loading the names of %d: %w", year, err)
	}
	for _, row := range stored {
		names[row.Category] = append(names[row.Category],
			knownName{Name: row.Name, Kind: nameLastSeason, Country: row.Country})
	}
	return names, nil
}
