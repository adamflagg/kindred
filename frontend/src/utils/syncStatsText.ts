import type { SubStats } from '../hooks/useSyncStatusAPI'

// One entity's counts as toast segments, in reading order. `retired` is the persons run's
// retired-household count (sub_stats.households_retired), shown beside the households' own
// counts rather than in any persons number (owner ruling 2026-12-09, kindred#3197).
function statsParts(stats: SubStats, retired = 0): string[] {
  const parts: string[] = []
  if (stats.created > 0) parts.push(`${stats.created} created`)
  if (stats.updated > 0) parts.push(`${stats.updated} updated`)
  if (retired > 0) parts.push(`${retired} retired`)
  if (stats.skipped > 0) parts.push(`${stats.skipped} skipped`)
  if (stats.skipped_values && stats.skipped_values > 0) {
    parts.push(`${stats.skipped_values} values skipped`)
  }
  if (stats.errors > 0) parts.push(`${stats.errors} errors`)
  return parts
}

function labelled(label: string, parts: string[]): string {
  if (parts.length === 0) return ''
  return label ? `${label}: ${parts.join(', ')}` : parts.join(', ')
}

// Helper to format stats for a single entity. Exported so kindred#2356's fix can be
// pinned against the real production function rather than a test-local reimplementation.
//
// `skipped` and `skipped_values` are deliberately separate segments, never merged: `skipped`
// is a RECORD count (matches `created`/`updated`/`errors`' unit), while `skipped_values`
// counts discarded custom-field VALUES. Usually those values belong to a record that WAS
// still created (an unmapped field, camper_transportation/staff_applications/
// staff_vehicle_info); staff_applications also has one gate (kindred#2277) where the
// record was NEVER created and the person's dropped answers still land here, alongside
// their own single `skipped` increment for the record. Only those three services ever
// set `skipped_values` -- collapsing the two made "274 created, 557 skipped" read as 557
// dropped applications when it was really 557 dropped field answers across a smaller set
// of rows, some created and some not.
export function formatStatsText(stats: SubStats, label: string): string {
  return labelled(label, statsParts(stats))
}

const NO_STATS: SubStats = { created: 0, updated: 0, skipped: 0, errors: 0 }

// The persons run's other writes, each a sub_stats entry (pocketbase/sync/persons.go GetStats),
// with the label staff read. households_retired is not here: it joins the Households line.
const PERSONS_LINKED_ENTITIES: ReadonlyArray<readonly [key: string, label: string]> = [
  ['person_household_relations', 'Household links'],
  ['attendee_person_relations', 'Attendee links'],
  ['aid_household_adults', 'Aid adults'],
]

/**
 * What a persons run changed beyond persons, one line per sub-entity, for the completion toast
 * and the Persons card on Manage > Sync (kindred#3197). Lines with nothing to say are dropped.
 *
 * The card passes `includeSkipped: false`: nearly every household is skipped on every run, and a
 * card line that says so all day would bury the line that matters.
 */
export function personsSubEntityLines(
  subStats: Record<string, SubStats>,
  { includeSkipped }: { includeSkipped: boolean }
): string[] {
  const shown = (stats: SubStats | undefined): SubStats => {
    const s = stats ?? NO_STATS
    return includeSkipped ? s : { ...s, skipped: 0, skipped_values: 0 }
  }
  const lines = [
    labelled(
      'Households',
      statsParts(shown(subStats['households']), subStats['households_retired']?.updated ?? 0)
    ),
    ...PERSONS_LINKED_ENTITIES.map(([key, label]) =>
      labelled(label, statsParts(shown(subStats[key])))
    ),
  ]
  return lines.filter((line) => line !== '')
}
