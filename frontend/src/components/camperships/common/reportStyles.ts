import { AMBER_INK, DECIDED_FILL, TD_NUMBER, TH_SHAPE } from '../../../kit/reportStyles'

export const TH_DECIDED = `${DECIDED_FILL} ${TH_SHAPE} text-right`

export const TD_DECIDED = `${TD_NUMBER} ${DECIDED_FILL}`

export const TH_DECIDED_INK = `${TH_SHAPE.replace('text-muted-foreground', AMBER_INK)} bg-muted text-right`

export const TD_DECIDED_INK = `${TD_NUMBER} ${AMBER_INK}`

/** "P" or "r" beside a table's or a season's name (§9.7: every figure prints its basis). */
export const BASIS_BADGE =
  'ml-1.5 inline-block cursor-help rounded-full bg-sky-100 px-2 py-px text-[11.5px] leading-4 font-semibold text-sky-800 dark:bg-sky-900/40 dark:text-sky-200'

/** "Decided (not yet offered)": amber, never "awarded" (D130; S4-3). */
export const DECIDED_INK = 'text-amber-700 dark:text-amber-400'
