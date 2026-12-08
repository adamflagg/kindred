package sync

import (
	"slices"
	"testing"
)

// A season reads a fund's own terms row, else the latest earlier season's, else none -- never a later season's
// (bunking/financial_aid/payer.py terms_for, which this must match).
func TestFundTermsFallBackToLatestEarlierYear(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false, programFamilySummer)
	f.fundTerms("community_fund_a", 2026, fundSideOutside, false, programFamilyFamilyCamp)
	f.fundTerms("community_fund_a", 2028, fundSideOutside, false, programFamilyQuest, programFamilySummer)
	f.fundTerms(aidPayerOwnAid, 2017, fundSideCamp, true)

	ix, err := loadFundTerms(f.app)
	if err != nil {
		t.Fatalf("loadFundTerms: %v", err)
	}
	cases := []struct {
		fund  string
		year  int
		found bool
		want  int // the row's year
	}{
		{"community_fund_a", 2017, true, 2017},
		{"community_fund_a", 2025, true, 2017},
		{"community_fund_a", 2026, true, 2026},
		{"community_fund_a", 2027, true, 2026},
		{"community_fund_a", 2028, true, 2028},
		{"community_fund_a", 2031, true, 2028},
		{"community_fund_a", 2016, false, 0},
		{"community_fund_b", 2026, false, 0},
		{aidPayerOwnAid, 2027, true, 2017},
	}
	for _, c := range cases {
		got, ok := ix.For(c.fund, c.year)
		if ok != c.found || (ok && got.Year != c.want) {
			t.Errorf("For(%q, %d) = (year %d, %v), want (year %d, %v)", c.fund, c.year, got.Year, ok, c.want, c.found)
		}
	}
	if got, _ := ix.For("community_fund_a", 2027); got.Side != fundSideOutside ||
		!slices.Equal(got.ProgramFamilies, []string{programFamilyFamilyCamp}) {
		t.Errorf("2027 inherits 2026's terms, got %+v", got)
	}
}

// The families a line's fund pays for in a season: an outside fund's list; none for a by-request (camp-side) fund,
// for not_aid, for an undecided line, or for a fund with no terms by that season (payer.py LineMeaning).
func TestFundTermsFamiliesForAPayer(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false, programFamilyQuest, programFamilySummer)
	f.fundTerms(aidPayerOwnAid, 2017, fundSideCamp, true, programFamilySummer)
	ix, err := loadFundTerms(f.app)
	if err != nil {
		t.Fatalf("loadFundTerms: %v", err)
	}
	cases := map[string][]string{
		"community_fund_a": {programFamilyQuest, programFamilySummer},
		aidPayerOwnAid:     nil,
		aidPayerNotAid:     nil,
		"":                 nil,
		"community_fund_b": nil,
	}
	for payer, want := range cases {
		if got := ix.familiesFor(payer, 2026); !slices.Equal(got, want) {
			t.Errorf("familiesFor(%q) = %v, want %v", payer, got, want)
		}
	}
}
