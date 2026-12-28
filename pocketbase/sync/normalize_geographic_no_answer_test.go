package sync

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

// "n/a", "TBA" or an e-mail address names no place. What counts as one is decided in Python
// (is_no_answer in bunking/geo_normalizer/normalizer.py), which leaves it out of its reply.

func TestNoAnswer_EmptiesWhatAnEarlierRunStored(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, map[string]string{"Tba": ""})
	camper := s.camper(map[string]any{
		"school": "Tba", "normalized_school": "Tba", "address_city": "Ambervale", "address_state": "CA",
	})
	sibling := s.relative(map[string]any{"school": "Tba", "normalized_school": "Tba"})
	parent := s.relative(map[string]any{"school": "Never Asked", "normalized_school": "Kept"})
	s.congregation(camper, "Tba")
	camper.Set("normalized_congregation", "Tba")
	if err := s.app.Save(camper); err != nil {
		t.Fatal(err)
	}
	other := s.camper(map[string]any{"school": "Oakwood Academy"})
	noTown := map[string]any{"address_city": "Tba", "address_state": "CA", "normalized_city": "Tba, CA"}
	noTownCamper := s.camper(noTown)
	noTownParent := s.relative(noTown)

	s.mustSync()

	s.expect("camper", camper, "normalized_school", "")
	s.expect("camper", camper, "normalized_congregation", "")
	if rows, err := s.app.FindRecordsByFilter("normalized_mappings", "original_value = 'Tba'", "", 0, 0); err != nil ||
		len(rows) != 0 {
		t.Errorf("mapped a no-answer: %d rows (%v)", len(rows), err)
	}
	s.expect("sibling with no enrollment", sibling, "normalized_school", "")
	s.expect("parent whose answer nobody asked about", parent, "normalized_school", "Kept")
	s.expect("another camper", other, "normalized_school", "Oakwood Academy")
	s.expect("camper with no town", noTownCamper, "normalized_city", "")
	s.expect("parent with no town", noTownParent, "normalized_city", "")
	if len(s.asked) != 0 || len(s.askedOf) != 0 {
		t.Errorf("asked about a no-answer with its town: %v %v", s.asked, s.askedOf)
	}
}

func TestTownsAbroad_ACountryIsOneRequest(t *testing.T) {
	t.Parallel()
	var requests [][]string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req geoNormalizeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("decoding request: %v", err)
		}
		values := make([]string, 0, len(req.Values))
		resp := map[string]pythonNormalizedResult{}
		for _, v := range req.Values {
			values = append(values, v.Value+"|"+v.State+"|"+v.Country)
			resp[v.Value] = pythonNormalizedResult{Canonical: req.Values[0].Value + "+", Confidence: 1}
		}
		requests = append(requests, values)
		_ = json.NewEncoder(w).Encode(resp)
	}))
	t.Cleanup(server.Close)
	data := []attendeeGeoData{
		{City: "Tel Aviv", AddressCountry: "IL"},
		{City: "tel aviv", AddressState: "Israel", AddressCountry: "IL"},
		{City: "Tel Aviv", AddressState: "Israel", AddressCountry: "IL"},
		{City: "London", AddressCountry: "GB"},
		{City: "Ambervale", AddressState: "CA", AddressCountry: "US"},
		{City: "Ambervale", AddressState: "OR"},
	}

	lookup, err := (&NormalizeGeographicSync{APIURL: server.URL}).buildNormalizationLookup(context.Background(), data, nil)
	if err != nil {
		t.Fatal(err)
	}

	want := [][]string{
		{"London||GB"},
		{"Tel Aviv||IL", "Tel Aviv|Israel|IL", "tel aviv|Israel|IL"},
		{"Ambervale|CA|US"},
		{"Ambervale|OR|"},
	}
	if !reflect.DeepEqual(requests, want) {
		t.Errorf("requests = %v, want %v", requests, want)
	}
	for _, d := range data[:3] {
		if got := lookup.city[cityLookupKey(d.City, d.AddressState, d.AddressCountry)].Canonical; got != "Tel Aviv+" {
			t.Errorf("%s (%s): %q", d.City, d.AddressState, got)
		}
	}
}
