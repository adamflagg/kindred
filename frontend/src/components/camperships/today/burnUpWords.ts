import type { BurnUpWords } from '../../../kit/BurnUp'

/** The burn-up chart's aid vocabulary; the kit chart takes it as a prop and imports no module. */
export const BURN_UP_WORDS = {
  empty: 'Nothing posted yet this season.',
  budget: 'Budget',
  committed: 'committed',
  committedAfter: 'once waiting is offered',
  posted: 'posted',
} as const satisfies BurnUpWords
