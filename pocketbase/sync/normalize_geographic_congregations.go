package sync

import "context"

// "Temple Isaiah" is the listed synagogue only for a family near it: several towns have one of
// that name. Like a school without its level this needs the family's town, so it is asked after
// names and towns are known. The rule is in bunking/geo_normalizer/shared_congregations.py.

const congregationsNearPath = "/api/internal/congregations-near"

// placeSharedCongregations fills lookup.congregationByTown for every answer staff decided nothing about.
func (n *NormalizeGeographicSync) placeSharedCongregations(
	ctx context.Context,
	lookup *normalizationLookup,
	data []attendeeGeoData,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	rejectedOverrides map[string]map[string]bool,
	year int,
) error {
	decided, err := n.namesStaffDecided(categoryCongregation, year)
	if err != nil {
		return err
	}
	questions := townQuestions{stored: lookup.congregation, decided: decided, asked: make(map[answerTownKey]townAnswer)}
	for i := range data {
		d := &data[i]
		town := lookup.cityName(d.City, d.AddressState, d.AddressCountry, aliasOverrides, mergeOverrides)
		questions.ask(d.Congregation, town)
	}
	lookup.congregationByTown, err = n.namesByTown(
		ctx, congregationsNearPath, categoryCongregation, &questions, aliasOverrides, mergeOverrides, rejectedOverrides)
	return err
}

// congregationName is the name a typed synagogue is stored under for a family in this town.
func (l *normalizationLookup) congregationName(
	congregation, town string, aliasOverrides, mergeOverrides map[string]map[string]string,
) (name string, confidence float64) {
	if placed, ok := l.congregationByTown[answerTownKey{congregation, town}]; ok {
		return followOverrides(placed, categoryCongregation, aliasOverrides, mergeOverrides),
			l.congregation[congregation].Confidence
	}
	return resolveValue(congregation, categoryCongregation, l.congregation, aliasOverrides, mergeOverrides)
}
