package sync

// uncollectedFieldCMIDs are the CampMinder questions Kindred no longer collects
// (kindred#2624). The custom value syncs, for people and households on every
// kind of run, neither store nor update an answer to one.
//
// Not collecting is not deleting. Answers stored before the ruling stay until
// the owner orders them purged, so the same syncs keep them out of the orphan
// sweep (see uncollectedDefIDs), and the definitions sync never sweeps the
// question itself.
//
// Each id needs an owner ruling and a check that nothing reads it. "Family
// Camp-POC" (165525) and "Folks of Color" (209079) look like natural entries
// and are not: the financial aid intake reads both.
var uncollectedFieldCMIDs = map[int]bool{
	165529: true, // "Family Camp-Race" (owner, 2026-08-30)

	// Twelve old staff fields, each a position and what it paid that summer (owner, 2026-12-23).
	34183: true, // "2001 History"
	34184: true, // "2002 History"
	34141: true, // "2003 History"
	34142: true, // "2004 History"
	34143: true, // "2005 History"
	34144: true, // "2006 History"
	34145: true, // "2007 History"
	34146: true, // "2008 History"
	34147: true, // "2009 History"
	34148: true, // "2010 History"
	34149: true, // "2011 History"
	34150: true, // "2012 History"

	// Nine demographic questions (owner, 2026-12-23). The gender identity Kindred does use is
	// CampMinder's own field on the person (persons.gender_identity_name), not one of these.
	209082: true, // "Race"
	181973: true, // "Race/Ethnicity"
	168951: true, // "Staff- Ethnicity"
	248675: true, // "Staff- Ethnicity other explain"
	234636: true, // "2023 - Gender Identity"
	168949: true, // "Staff- Gender Identity"
	209061: true, // "Gender Identity"
	209062: true, // "Gender Identity-Elaborate"
	165532: true, // "Parent Questions gender identity-elaborate"
}

// uncollectedDefIDs returns the custom_field_defs ids behind uncollectedFieldCMIDs, from a value
// sync's own cm_id -> id mapping. The value sweeps need them because a stored value names its
// question by that id, not by the CampMinder one.
func uncollectedDefIDs(fieldDefMapping map[int]string) map[string]bool {
	ids := make(map[string]bool, len(uncollectedFieldCMIDs))
	for cmID := range uncollectedFieldCMIDs {
		if id, ok := fieldDefMapping[cmID]; ok {
			ids[id] = true
		}
	}
	return ids
}
