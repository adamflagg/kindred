/** The More menu's rows for a session : markers, and the winter retreat's season. */
import { refOf, type EditRequest, type Session } from './lineageIndex'

export interface MoreItem {
  kind: 'clear_marker' | 'mark_placeholder' | 'mark_duplicate' | 'winter'
  label: string
  detail: string
  /** It is what the session is now. */
  on: boolean
  /** The edit it sends; null for the one that asks which season first. */
  request: EditRequest | null
}

/**
 * A January or February start of the year it is filed under: a retreat of the winter before, filed a season late. One
 * filed under the year before its January is in its winter already.
 */
export const startsInWinter = (s: Session): boolean =>
  new RegExp(`^${String(s.year)}-0[12]\\b`).test(s.start_date ?? '')

export function moreItems(s: Session): MoreItem[] {
  const me = refOf(s.id)
  const items: MoreItem[] = []
  const add = (kind: Exclude<MoreItem['kind'], 'winter'>, label: string, detail: string) =>
    items.push({ kind, label, detail, on: false, request: { action: kind, ...me } })

  if (s.marker) {
    add(
      'clear_marker',
      'Clear marker',
      `It is a ${s.marker} now. Clearing puts it back in its lineage.`
    )
  }
  if (s.marker !== 'placeholder') {
    add('mark_placeholder', 'Mark placeholder', 'An empty shell made in advance. Asks for nothing.')
  }
  if (s.marker !== 'duplicate') {
    add('mark_duplicate', 'Mark duplicate', 'A second, empty copy of a session.')
  }
  const late = s.season !== s.year
  // The first season shown has none before it on the page: moved there, the session would be gone from it.
  if (!s.marker && (late || (s.state !== 'first' && startsInWinter(s)))) {
    items.push({
      kind: 'winter',
      label: late ? `Filed a season late: counts toward ${s.season}` : 'Filed a season late…',
      detail: late
        ? 'Change or clear which season it counts toward.'
        : `Count it toward ${s.year - 1}, the winter it belongs to.`,
      on: late,
      request: null,
    })
  }
  return items
}
