package sync

import "testing"

// The seed's who-pays rule is the PR 1 backfill's per-line rule (1500000258_aid_who_pays.js decideWhoPays, and
// bunking/financial_aid/payer.py payer_from_legacy): every branch, including the ones the backfill STOPs on.
func TestPayerFromLegacyFollowsTheBackfillRule(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name       string
		funderType string
		counts     bool
		grantorKey string
		want       string
		decidable  bool
	}{
		{"unknown is undecided", "unknown", true, "", "", true},
		{"camp that counts is the camp's own aid", "camp", true, "", aidPayerOwnAid, true},
		{"camp that does not count is never aid", "camp", false, "", aidPayerNotAid, true},
		{"outside that does not count is never aid", "outside", false, "community_fund_a", aidPayerNotAid, true},
		{"incentive that does not count is never aid", "incentive", false, "", aidPayerNotAid, true},
		{"outside with a grantor is that fund", "outside", true, "community_fund_a", "community_fund_a", true},
		{"incentive with a grantor is that fund", "incentive", true, "community_fund_a", "community_fund_a", true},
		{"outside with no grantor cannot be decided", "outside", true, "", "", false},
		{"a grantor holding the reserved key cannot be decided", "outside", true, aidPayerNotAid, "", false},
		{"a grantor naming the camp-side fund cannot be decided", "incentive", true, aidPayerOwnAid, "", false},
		{"a funder type with no rule cannot be decided", "other", true, "", "", false},
	}
	for _, c := range cases {
		got, ok := payerFromLegacy(c.funderType, c.counts, c.grantorKey)
		if ok != c.decidable || got != c.want {
			t.Errorf("%s: payerFromLegacy(%q, %v, %q) = (%q, %v), want (%q, %v)",
				c.name, c.funderType, c.counts, c.grantorKey, got, ok, c.want, c.decidable)
		}
	}
}

// A description the config file seeds gets its payer by the legacy rule when the seed creates its row (PR 1 must
// not drift while nothing reads payer yet; an existing row is never rewritten). The file names no grantor, so a
// counting outside or incentive line is undecided (empty payer). decided_at is set only when the seed decided
// something: an undecided line, like a sync-created unclassified one, has never been decided.
func TestSeededSourceGetsPayerByTheLegacyRule(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.run(f.writeConfig(`{"sources": [
  {"description": "Example Camp Financial Assistance", "source_name": "Camp aid", "source_family": "camp_fa",
   "funder_type": "camp", "counts_as_aid": true, "counts_toward_budget": true},
  {"description": "Application Marker", "source_name": "Marker", "source_family": "camp_fa",
   "funder_type": "camp", "counts_as_aid": false},
  {"description": "Declined Regional Grant", "source_name": "Declined grant", "source_family": "other_outside",
   "funder_type": "outside", "counts_as_aid": false},
  {"description": "Legacy Regional Grant", "source_name": "Legacy grant", "source_family": "other_outside",
   "funder_type": "outside", "counts_as_aid": true},
  {"description": "Family Incentive Grant", "source_name": "Family incentive", "source_family": "jfam_incentive",
   "funder_type": "incentive", "counts_as_aid": true, "implied_program_families": ["family_camp"]}
]}`), 2026)

	want := map[string]string{
		"example camp financial assistance": aidPayerOwnAid,
		"application marker":                aidPayerNotAid,
		"declined regional grant":           aidPayerNotAid,
		"legacy regional grant":             "",
		"family incentive grant":            "",
	}
	for key, payer := range want {
		rec := f.source(key)
		if got := rec.GetString("payer"); got != payer {
			t.Errorf("%s: payer = %q, want %q", key, got, payer)
		}
		decided := !rec.GetDateTime("decided_at").IsZero()
		if decided != (payer != "") {
			t.Errorf("%s: decided_at = %q; it is set exactly when the seed decides a payer",
				key, rec.GetString("decided_at"))
		}
	}
}
