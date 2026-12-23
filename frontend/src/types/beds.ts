/**
 * Bed inventory vocabulary.
 *
 * This is POLICY, not site reality, so it lives in code — unlike the unit,
 * area and alias lists, which are rows (spec §3.8). "How many people does a
 * queen sleep" does not change when a yurt gets a bathroom.
 *
 * The arithmetic produces a SUGGESTION only. `sleeps` on the unit row stays
 * the authoritative number every consumer reads (the roster's fit note, the
 * `units_capacity_unknown` count), because real capacity depends on bed size
 * AND on who can share a bed — a judgement staff make, not a sum.
 */

export interface BedTypeDef {
  id: string
  label: string
  /** People this bed is assumed to sleep. */
  sleeps: number
  /** `[one, several]`, as the board says it: "1 bunk", "6 bunks". */
  words: readonly [string, string]
}

export const BED_TYPES = [
  { id: 'twin', label: 'Twin', sleeps: 1, words: ['twin', 'twins'] },
  { id: 'twin_bunk', label: 'Bunk (twin over twin)', sleeps: 2, words: ['bunk', 'bunks'] },
  {
    id: 'full_twin_bunk',
    label: 'Bunk (twin over full)',
    sleeps: 3,
    words: ['twin-over-full bunk', 'twin-over-full bunks'],
  },
  { id: 'full', label: 'Full', sleeps: 2, words: ['full', 'fulls'] },
  { id: 'queen', label: 'Queen', sleeps: 2, words: ['queen', 'queens'] },
  { id: 'king', label: 'King', sleeps: 2, words: ['king', 'kings'] },
  { id: 'futon', label: 'Futon', sleeps: 2, words: ['futon', 'futons'] },
  { id: 'cot', label: 'Cot', sleeps: 1, words: ['cot', 'cots'] },
  { id: 'trundle', label: 'Trundle', sleeps: 1, words: ['trundle', 'trundles'] },
] as const satisfies readonly BedTypeDef[]

export type BedType = (typeof BED_TYPES)[number]['id']

export interface BedEntry {
  type: BedType
  count: number
}

export type BedInventory = BedEntry[]

const BY_ID = new Map<string, BedTypeDef>(BED_TYPES.map((b) => [b.id, b]))

export function bedTypeLabel(type: string): string {
  return BY_ID.get(type)?.label ?? type
}

/**
 * People the inventory suggests, ignoring types it does not recognise.
 *
 * Returns 0 for an empty inventory. Callers must treat 0 as UNKNOWN, matching
 * `sleeps` — it never means "sleeps nobody".
 */
export function suggestedSleeps(beds: BedInventory): number {
  return beds.reduce((total, entry) => {
    const def = BY_ID.get(entry.type)
    return def ? total + def.sleeps * entry.count : total
  }, 0)
}

/** Physical beds, not sleepers. A bunk is one bed that sleeps two. */
export function totalBedCount(beds: BedInventory): number {
  return beds.reduce((total, entry) => total + entry.count, 0)
}

/**
 * The inventory in words, for a reader rather than an editor: "6 bunks · 3
 * twins" (kindred#2858). Kinds come in recorded order, and two entries of one
 * kind are added up, which is how a combined house's rooms read as one line.
 * Empty when nothing is recorded.
 */
export function bedWords(beds: BedInventory, separator = ' · '): string {
  const counts = new Map<BedType, number>()
  for (const { type, count } of beds) counts.set(type, (counts.get(type) ?? 0) + count)
  return [...counts]
    .map(
      ([type, count]) => `${String(count)} ${BY_ID.get(type)?.words[count === 1 ? 0 : 1] ?? type}`
    )
    .join(separator)
}

/**
 * Coerce whatever PocketBase returns into a usable inventory.
 *
 * The column is JSON and was added after rows already existed, so a row can
 * carry null. Some PocketBase clients also hand back a JSON column as a
 * string. Neither should reach a render as a crash.
 */
export function normaliseBeds(value: unknown): BedInventory {
  let raw = value
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(raw)) return []

  const out: BedInventory = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const type = record['type']
    const count = record['count']
    if (typeof type !== 'string' || !BY_ID.has(type)) continue
    if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue
    out.push({ type: type as BedType, count: Math.floor(count) })
  }
  return out
}
