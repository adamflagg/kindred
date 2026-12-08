package sync

import (
	"fmt"
	"log/slog"
	"sort"

	"github.com/pocketbase/pocketbase/core"
)

// aid_fund_terms (who-pays spec §5): what a fund IS in a season, one row per fund per year. The sync reads only
// what it still decides with: the side and the program families a fund pays for, which place a household-level line.
const (
	colAidFundTerms = "aid_fund_terms"

	fundSideCamp    = "camp"
	fundSideOutside = "outside"
)

// fundTerms is one aid_fund_terms row, as far as the sync reads it.
type fundTerms struct {
	FundKey         string
	Year            int
	Side            string
	ByRequest       bool
	ProgramFamilies []string
}

// families is what the fund pays for in its season. A by-request fund (the camp's own aid) reports under the request
// it paid and carries no program list, so it has none (bunking/financial_aid/payer.py LineMeaning.program_families).
func (t fundTerms) families() []string {
	if t.ByRequest {
		return nil
	}
	return t.ProgramFamilies
}

// fundTermsIndex is every fund's terms rows, each fund's sorted by year. Loaded once per sync run (loadFundTerms),
// never per posting: the table is small (about twenty funds, a row each per season at most).
type fundTermsIndex struct {
	byFund map[string][]fundTerms
}

// loadFundTerms reads every aid_fund_terms row. A row whose program_families is unreadable is kept with no families
// and logged: a bad list must not stop the ledger, and no families is what a fund with no group has.
func loadFundTerms(app core.App) (fundTermsIndex, error) {
	rows, err := findAllRecords(app, colAidFundTerms, "")
	if err != nil {
		return fundTermsIndex{}, fmt.Errorf("loading %s: %w", colAidFundTerms, err)
	}
	ix := fundTermsIndex{byFund: make(map[string][]fundTerms, len(rows))}
	for _, r := range rows {
		var families []string
		if err := r.UnmarshalJSONField("program_families", &families); err != nil {
			slog.Warn("aid fund terms program_families unreadable; reading it as none",
				"fund_key", r.GetString("fund_key"), "year", r.GetInt("year"), "error", err)
			families = nil
		}
		t := fundTerms{FundKey: r.GetString("fund_key"), Year: r.GetInt("year"), Side: r.GetString("side"),
			ByRequest: r.GetBool("by_request"), ProgramFamilies: families}
		ix.byFund[t.FundKey] = append(ix.byFund[t.FundKey], t)
	}
	for _, list := range ix.byFund {
		sort.Slice(list, func(i, j int) bool { return list[i].Year < list[j].Year })
	}
	return ix, nil
}

// For is the terms fundKey has in year: its own row, else the latest earlier season's, else none -- never a later
// season's. The same fallback as bunking/financial_aid/payer.py terms_for.
func (ix fundTermsIndex) For(fundKey string, year int) (fundTerms, bool) {
	list := ix.byFund[fundKey]
	at := sort.Search(len(list), func(i int) bool { return list[i].Year > year })
	if at == 0 {
		return fundTerms{}, false
	}
	return list[at-1], true
}

// familiesFor is the program families a line paid by payer carries in year: its fund's, for that season. A not_aid
// or undecided line has no fund and so no families, nor does a payer naming a fund with no terms by that season
// (payer.py reads that line as undecided).
func (ix fundTermsIndex) familiesFor(payer string, year int) []string {
	if !aidPayerIsFund(payer) {
		return nil
	}
	t, ok := ix.For(payer, year)
	if !ok {
		return nil
	}
	return t.families()
}

// isFund reports whether payer reads as a fund in year: it names a fund (aidPayerIsFund) that has terms in or
// before that season. A payer naming a fund with no terms by then reads as undecided, as payer.py
// PayerIndex.meaning has it. (Python also reads a payer whose aid_grantors row is missing as undecided; the sync
// does not load aid_grantors, and a terms row exists only for a fund the server created, so the terms stand in.)
func (ix fundTermsIndex) isFund(payer string, year int) bool {
	if !aidPayerIsFund(payer) {
		return false
	}
	_, ok := ix.For(payer, year)
	return ok
}

// aidPayerIsFund reports whether a payer names a fund: neither undecided (empty) nor the reserved not_aid.
func aidPayerIsFund(payer string) bool {
	return payer != "" && payer != aidPayerNotAid
}
