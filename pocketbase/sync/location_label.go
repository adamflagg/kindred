package sync

import (
	"regexp"
	"strings"
)

// locationStateSuffix matches the trailing ", CA" that normalized_city
// carries when the geo-normalization sync (normalize_geographic.go) has
// written it. Two uppercase letters only: "Washington, District" is a city,
// not a state suffix.
var locationStateSuffix = regexp.MustCompile(`,\s*[A-Z]{2}$`)

// PersonLocationCityOnly returns a person's city with no state suffix, for a
// caller (the family-camp roster) that wants the city alone. It prefers
// normalized_city -- which also fixes casing, e.g. "berkeley" -> "Berkeley"
// -- falling back to the raw address_city, and strips a trailing ", ST"
// rather than composing with address_state at all.
func PersonLocationCityOnly(normalizedCity, addressCity string) string {
	value := strings.TrimSpace(normalizedCity)
	if value == "" {
		value = strings.TrimSpace(addressCity)
	}
	return strings.TrimSpace(locationStateSuffix.ReplaceAllString(value, ""))
}
