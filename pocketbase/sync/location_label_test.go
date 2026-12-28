package sync

import "testing"

// TestPersonLocationCityOnly pins the city-without-state variant: the same
// rule TestRosterCleanCity already pins for rosterCleanCity, which now
// delegates here so a second caller (the adult per-cabin export, kindred#2770)
// doesn't reinvent the regex.
func TestPersonLocationCityOnly(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, normalizedCity, addressCity, want string
	}{
		{"prefers the normalized value", "Berkeley, CA", "berkeley", "Berkeley"},
		{"falls back to the raw value", "", "Oakland", "Oakland"},
		{"falls back when normalized is whitespace", "   ", "Oakland", "Oakland"},
		{"strips the state suffix", "San Francisco, CA", "", "San Francisco"},
		{"strips a suffix with no space", "Portland,OR", "", "Portland"},
		{"keeps a comma that is not a state", "Washington, District", "", "Washington, District"},
		{"keeps a lowercase two-letter tail", "Something, ca", "", "Something, ca"},
		{"both blank", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := PersonLocationCityOnly(tc.normalizedCity, tc.addressCity)
			if got != tc.want {
				t.Errorf("PersonLocationCityOnly(%q, %q) = %q, want %q",
					tc.normalizedCity, tc.addressCity, got, tc.want)
			}
		})
	}
}
