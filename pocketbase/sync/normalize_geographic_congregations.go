package sync

import (
	"context"
	"strings"
)

// "Temple Isaiah" is the listed synagogue only for a family near it: several towns have one of
// that name. Like a school without its level this needs the family's town, so it is asked after
// names and towns are known. The rule is in bunking/geo_normalizer/shared_congregations.py.

const congregationsNearPath = "/api/internal/congregations-near"

// placeSharedCongregations fills lookup.congregationByTown for every answer staff decided nothing about.
//
// A name staff rejected stays in it: without it the family would be under the listed synagogue far
// away again. The mapping step leaves a rejected name out.
func (n *NormalizeGeographicSync) placeSharedCongregations(
	ctx context.Context,
	lookup *normalizationLookup,
	data []attendeeGeoData,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	year int,
) error {
	decided, err := n.namesStaffDecided(categoryCongregation, year)
	if err != nil {
		return err
	}
	questions := townQuestions{stored: lookup.congregation, decided: decided, asked: make(map[answerTownKey]townAnswer)}
	for i := range data {
		questions.ask(data[i].Congregation, lookup.congregationTown(&data[i]))
	}
	lookup.congregationByTown, err = n.namesByTown(
		ctx, congregationsNearPath, categoryCongregation, &questions, aliasOverrides, mergeOverrides, nil)
	return err
}

// congregationTown is the town a family's synagogue answer is asked about with, or "" when its
// state would be a guess: "Lafayette" is Louisiana's.
//
// It is the address's own town, before staff renamed or merged it: the town is part of the stored
// name, and the registrar's merges of that name would be lost with a new one.
func (l *normalizationLookup) congregationTown(d *attendeeGeoData) string {
	if isNoState(d.AddressState) && isUSOrUnknown(d.AddressCountry) {
		return ""
	}
	return l.city[cityLookupKey(d.City, d.AddressState, d.AddressCountry)].Canonical
}

// isNoState reports whether the state box names no place (_clean_state in normalizer.py).
func isNoState(state string) bool {
	state = strings.ToLower(strings.Join(strings.Fields(state), " "))
	switch strings.ReplaceAll(state, ".", "") {
	case "", "please select", "not applicable", "n/a", "none", "null", "na", "---", "-", "no", "tba", "tbd", "unknown":
		return true
	}
	return false
}

// isUSOrUnknown reports whether an address is normalized as one in the US (normalize_values in normalizer.py).
func isUSOrUnknown(country string) bool {
	switch strings.ToUpper(strings.TrimSpace(country)) {
	case "", "US", "USA", "UNITED STATES":
		return true
	}
	return false
}

// congregationName is the name a typed synagogue is stored under for a family in this town (congregationTown).
func (l *normalizationLookup) congregationName(
	congregation, town string, aliasOverrides, mergeOverrides map[string]map[string]string,
) (name string, confidence float64) {
	if placed, ok := l.congregationByTown[answerTownKey{congregation, town}]; ok {
		return followOverrides(placed, categoryCongregation, aliasOverrides, mergeOverrides),
			l.congregation[congregation].Confidence
	}
	return resolveValue(congregation, categoryCongregation, l.congregation, aliasOverrides, mergeOverrides)
}
