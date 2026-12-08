package sync

// Who pays a CampMinder aid line (who-pays spec §5): aid_sources.payer is a fund's key (aid_grantors.key), or one
// of two reserved values: empty (undecided) and aidPayerNotAid (never counted). No fund may take the key not_aid.
// The sync reads payer from a line's effective description (effectiveAidSource) to decide which lines sync, the
// unclassified flag, and the fund's families in the posting's season (aid_fund_terms).
const (
	aidPayerNotAid = "not_aid"
	aidPayerOwnAid = "own_aid"
)
