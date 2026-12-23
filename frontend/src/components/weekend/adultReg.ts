import type { RosterPartyRow } from '../../types/lodging'
import { namedAdults } from './householdIdentity'

/** The session label for an Adult Reg adult on a Family Camp board (OD-52). */
export function adultRegLabel(weekendName: string): string {
  return `Adult Reg: ${weekendName}`
}

/**
 * A card made up ENTIRELY of two or more Adult Reg adults, the one card whose
 * history splits into a box per adult (kindred#3648). A family's card never
 * does, an Adult Reg adult who joins it included (owner, 2026-12-22): that
 * party has children, or is not `adult_reg` itself.
 *
 * Every adult needs a CampMinder id to be looked up. The server fills it from
 * a required column for each adult on an own card, so the check is only a
 * guard: without it the household box stays rather than one adult going
 * missing.
 */
export function isSharedAdultRegCard(party: RosterPartyRow): boolean {
  const adults = namedAdults(party)
  return (
    party.grain === 'household' &&
    party.adult_reg === true &&
    (party.children ?? []).length === 0 &&
    adults.length >= 2 &&
    adults.every((adult) => adult.adult_reg === true && (adult.person_cm_id ?? 0) > 0)
  )
}
