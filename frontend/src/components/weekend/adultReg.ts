import type { RosterPartyRow } from '../../types/lodging'
import { namedAdults } from './householdIdentity'

/** The session label for an Adult Reg adult on a Family Camp board (OD-52). */
export function adultRegLabel(weekendName: string): string {
  return `Adult Reg: ${weekendName}`
}

export interface AdultRegTally {
  /** Adult Reg adults joined onto a Family Camp household's card. */
  joined: number
  /** Adult Reg adults on their own cards. */
  onOwnCards: number
  /** Own cards (a lone adult, or an adults-only household). */
  ownCards: number
}

/** The stats line's Adult Reg figures, read off the board's parties. */
export function adultRegTally(parties: readonly RosterPartyRow[]): AdultRegTally {
  const tally: AdultRegTally = { joined: 0, onOwnCards: 0, ownCards: 0 }
  for (const party of parties) {
    const adults = namedAdults(party).filter((adult) => adult.adult_reg === true)
    if (party.adult_reg === true) {
      tally.ownCards += 1
      tally.onOwnCards += adults.length
    } else {
      tally.joined += adults.length
    }
  }
  return tally
}
