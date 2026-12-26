package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// A school typed without its level ("Rosa Parks") is the one on the state's list only where
// exactly one school of that name is near the camper. That needs the camper's town, which the
// first call to the API does not have, so it is a second one, after names and towns are known.
// The rule itself is in bunking/geo_normalizer/school_levels.py.

const schoolLevelsPath = "/api/internal/school-levels"

// schoolAnswer is one typed school from one town, and the name it is stored under so far.
type schoolAnswer struct {
	Value string `json:"value"`
	Name  string `json:"name"`
	Town  string `json:"town"`
}

type schoolLevelsRequest struct {
	Answers []schoolAnswer `json:"answers"`
}

// schoolJoin is an answer that is a listed school near its town.
type schoolJoin struct {
	Value string `json:"value"`
	Town  string `json:"town"`
	Name  string `json:"name"`
}

type schoolLevelsResponse struct {
	Joins []schoolJoin `json:"joins"`
}

type schoolTownKey struct{ school, town string }

// joinSchoolLevels fills lookup.schoolByTown for every answer staff decided nothing about.
func (n *NormalizeGeographicSync) joinSchoolLevels(
	ctx context.Context,
	lookup *normalizationLookup,
	data []attendeeGeoData,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	rejectedOverrides map[string]map[string]bool,
	year int,
) error {
	decided, err := n.schoolNamesStaffDecided(year)
	if err != nil {
		return err
	}

	asked := make(map[schoolTownKey]schoolAnswer)
	ask := func(school, town string) {
		entry, ok := lookup.school[school]
		if !ok || town == "" || decided[strings.ToLower(school)] || decided[strings.ToLower(entry.Canonical)] {
			return
		}
		asked[schoolTownKey{school, town}] = schoolAnswer{Value: school, Name: entry.Canonical, Town: town}
	}
	for i := range data {
		d := &data[i]
		ask(d.School, lookup.cityName(d.City, d.AddressState, d.AddressCountry, aliasOverrides, mergeOverrides))
	}
	// A parent or a sibling with no enrollment, whose column is written too
	var people []struct {
		School string `db:"school"`
		City   string `db:"address_city"`
		State  string `db:"address_state"`
	}
	err = n.App.DB().
		Select("school", "address_city", "address_state").Distinct(true).
		From("persons").
		Where(dbx.HashExp{"year": year}).
		WithContext(ctx).
		All(&people)
	if err != nil {
		return fmt.Errorf("loading the season's schools by town: %w", err)
	}
	for _, p := range people {
		ask(p.School, lookup.cityNameAnyCountry(p.City, p.State, aliasOverrides, mergeOverrides))
	}
	if len(asked) == 0 {
		return nil
	}

	answers := make([]schoolAnswer, 0, len(asked))
	for _, a := range asked {
		answers = append(answers, a)
	}
	slices.SortFunc(answers, func(a, b schoolAnswer) int {
		return strings.Compare(a.Value+"\x00"+a.Town, b.Value+"\x00"+b.Town)
	})
	joins, err := callSchoolLevelsAPI(ctx, n.apiBaseURL(), answers)
	if err != nil {
		return err
	}

	rejected := rejectedOverrides[categorySchool]
	lookup.schoolByTown = make(map[schoolTownKey]string, len(joins))
	for _, j := range joins {
		stored := followOverrides(j.Name, categorySchool, aliasOverrides, mergeOverrides)
		if !rejected[strings.ToLower(j.Name)] && !rejected[strings.ToLower(stored)] {
			lookup.schoolByTown[schoolTownKey{j.Value, j.Town}] = j.Name
		}
	}
	slog.Info("Joined schools typed without their level", "answers", len(answers), "joined", len(lookup.schoolByTown))
	return nil
}

// schoolNamesStaffDecided is every school name in a decision saved up to this season, in lower
// case: renamed, merged, approved or rejected, from either end. Staff's word is the last one.
func (n *NormalizeGeographicSync) schoolNamesStaffDecided(year int) (map[string]bool, error) {
	records, err := n.App.FindRecordsByFilter(
		"geo_overrides", "category = {:category} && year <= {:year}", "", 0, 0,
		dbx.Params{"category": categorySchool, "year": year},
	)
	if err != nil {
		return nil, fmt.Errorf("loading the school names staff decided: %w", err)
	}
	decided := make(map[string]bool)
	for _, record := range records {
		for _, field := range []string{"raw_value", "canonical_name", "merged_into"} {
			if name := record.GetString(field); name != "" {
				decided[strings.ToLower(name)] = true
			}
		}
	}
	return decided, nil
}

// cityName is the town an address is stored under, or "" when the run has not seen it.
func (l *normalizationLookup) cityName(
	city, state, country string, aliasOverrides, mergeOverrides map[string]map[string]string,
) string {
	key := cityLookupKey(city, state, country)
	name, _ := resolveValueKeyed(city, key, categoryCity, l.city, aliasOverrides, mergeOverrides)
	return name
}

// cityNameAnyCountry is cityName for an address whose country isn't known: the name every country agrees on.
func (l *normalizationLookup) cityNameAnyCountry(
	city, state string, aliasOverrides, mergeOverrides map[string]map[string]string,
) string {
	key := cityLookupKey(city, state, "")
	name, _ := resolveValueKeyed(city, key, categoryCity, l.cityByState, aliasOverrides, mergeOverrides)
	return name
}

// schoolName is the name a typed school is stored under for a family in this town.
func (l *normalizationLookup) schoolName(
	school, town string, aliasOverrides, mergeOverrides map[string]map[string]string,
) (name string, confidence float64) {
	if joined, ok := l.schoolByTown[schoolTownKey{school, town}]; ok {
		return followOverrides(joined, categorySchool, aliasOverrides, mergeOverrides), l.school[school].Confidence
	}
	return resolveValue(school, categorySchool, l.school, aliasOverrides, mergeOverrides)
}

func callSchoolLevelsAPI(ctx context.Context, apiURL string, answers []schoolAnswer) ([]schoolJoin, error) {
	body, err := json.Marshal(schoolLevelsRequest{Answers: answers})
	if err != nil {
		return nil, fmt.Errorf("marshaling request: %w", err)
	}
	req, err := fastapi.NewInternalRequest(ctx, http.MethodPost, apiURL+schoolLevelsPath, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("building school-levels request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := geoNormalizeClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("calling school-levels API: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("school-levels API returned %d: %s", resp.StatusCode, string(respBody))
	}
	var result schoolLevelsResponse
	if err := json.Unmarshal(respBody, &result); err != nil {
		return nil, fmt.Errorf("parsing school-levels response: %w", err)
	}
	return result.Joins, nil
}
