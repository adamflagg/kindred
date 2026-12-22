import type { ApiTodayPriorPart } from '../../types/api-types'

/** A folded session's name in the tooltip (wording A): "Session 3" reads "3". */
export function foldName(name: string): string {
  return name.replace(/^Session /, '')
}

/** The tooltip's line (#50, wording A): the matched session(s) as named, then each folded one, shortened. */
export function foldedLine(parts: readonly ApiTodayPriorPart[]): Array<[string, number]> {
  return parts.map((p) => [p.folded ? foldName(p.name) : p.name, p.prior])
}
