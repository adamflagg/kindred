/**
 * The short and tiny names staff gave each session, every season's, for `sessionName` to look up. `SessionNamesGate`
 * fills it before a page draws, so a name can be printed anywhere, a file or a picture included, without a hook.
 */

/** A `camp_sessions` row, as far as its names go. */
export interface SessionNamesRow {
  readonly year: number
  readonly cm_id: number
  readonly name: string
  readonly session_type: string
  readonly parent_id: number
  readonly short_name: string
  readonly tiny_name: string
}

export interface StoredNames {
  readonly short: string
  readonly tiny: string
}

/** A page's entry: the names, its type, and whether it is a camp session (main or embedded). */
interface Entry extends StoredNames {
  readonly type: string
  readonly camp: boolean
}

const NONE: Entry = { short: '', tiny: '', type: '', camp: false }

let book: ReadonlyMap<string, Entry> = new Map()

/** By season and CampMinder name: no two sessions of a season share one, and every read has it. */
const page = (year: number, name: string) => `${String(year)} ${name}`

const adults = (name: string) => (name ? `${name} Adults` : '')

/** An Adult Reg session has no names of its own: it reads as its Family Camp weekend plus "Adults" (kindred#3213). */
function namesOf(row: SessionNamesRow, byId: ReadonlyMap<string, SessionNamesRow>): StoredNames {
  if (row.session_type !== 'family_adult') return { short: row.short_name, tiny: row.tiny_name }
  const weekend = byId.get(page(row.year, String(row.parent_id)))
  return { short: adults(weekend?.short_name ?? ''), tiny: adults(weekend?.tiny_name ?? '') }
}

export function setSessionNames(rows: readonly SessionNamesRow[]): void {
  const byId = new Map(rows.map((r) => [page(r.year, String(r.cm_id)), r]))
  book = new Map(
    rows
      .map((r) => {
        const camp = r.session_type === 'main' || r.session_type === 'embedded'
        return [page(r.year, r.name), { ...namesOf(r, byId), type: r.session_type, camp }] as const
      })
      .filter(([, names]) => names.short || names.tiny)
  )
}

/** The names a session has in its season; both '' where staff gave none. */
export const storedNames = (year: number, name: string): Entry => book.get(page(year, name)) ?? NONE
