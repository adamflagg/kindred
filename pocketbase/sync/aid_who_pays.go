package sync

// Who pays a CampMinder aid line (who-pays spec §5): aid_sources.payer is a fund's key (aid_grantors.key), or one
// of two reserved values: empty (undecided) and aidPayerNotAid (never counted). No fund may take the key not_aid.
// Nothing in the sync reads payer yet (PR 1); the seed only keeps it in step with the old fields it writes.
const (
	aidPayerNotAid = "not_aid"
	aidPayerOwnAid = "own_aid"
)

// payerFromLegacy is the PR 1 backfill's per-line rule (1500000258_aid_who_pays.js decideWhoPays), ported from
// bunking/financial_aid/payer.py payer_from_legacy: the payer a line gets from its old funder_type, counts_as_aid
// and grantor_key. ok is false where the backfill STOPs (a counting outside or incentive line naming no grantor, or
// naming a reserved or camp-side key, or a funder type with no rule); a live write then leaves the line undecided.
func payerFromLegacy(funderType string, countsAsAid bool, grantorKey string) (payer string, ok bool) {
	switch funderType {
	case aidFunderUnknown:
		return "", true
	case aidFunderCamp:
		if countsAsAid {
			return aidPayerOwnAid, true
		}
		return aidPayerNotAid, true
	case aidFunderOutside, aidFunderIncentive:
		if !countsAsAid {
			return aidPayerNotAid, true
		}
		if grantorKey == "" || grantorKey == aidPayerNotAid || grantorKey == aidPayerOwnAid {
			return "", false
		}
		return grantorKey, true
	}
	return "", false
}
