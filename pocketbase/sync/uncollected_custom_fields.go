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
// Camp-POC" (165525) looks like the natural second entry and is not: the
// financial aid intake reads it.
var uncollectedFieldCMIDs = map[int]bool{
	165529: true, // "Family Camp-Race" (owner, 2026-08-30)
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
