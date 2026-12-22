import type { BookLink } from './bookModel'

/**
 * Each kind of line, at rest, on the lit lineage, and behind it. The common case, a session continued by rule, is
 * the quietest, so the exceptions stand out.
 */
interface LineLook {
  readonly dash?: string
  readonly rest: string
  readonly lit: string
  readonly dim: string
}

const LIT = 'stroke-forest-600 dark:stroke-forest-300 [stroke-width:2.4]'
const HAND = 'stroke-forest-400 dark:stroke-forest-400 [stroke-width:1.7]'
const RULE = 'stroke-bark-400 dark:stroke-bark-400 [stroke-width:1.2]'
const SKIP = 'stroke-bark-400 dark:stroke-bark-400 [stroke-width:1.7]'
const LIKELY = 'stroke-amber-500 dark:stroke-amber-500 [stroke-width:1.6]'
const DIM = '[stroke-opacity:0.16]'

export const LINE: Readonly<Record<BookLink['kind'], LineLook>> = {
  rule: { rest: `${RULE} [stroke-opacity:0.55]`, lit: LIT, dim: `${RULE} ${DIM}` },
  hand: { rest: `${HAND} [stroke-opacity:0.7]`, lit: LIT, dim: `${HAND} ${DIM}` },
  skip: { dash: '4 5', rest: `${SKIP} [stroke-opacity:0.7]`, lit: LIT, dim: `${SKIP} ${DIM}` },
  likely: {
    dash: '3 5',
    rest: `${LIKELY} [stroke-opacity:0.9]`,
    lit: 'stroke-amber-600 dark:stroke-amber-400 [stroke-width:2.4]',
    dim: `${LIKELY} ${DIM}`,
  },
}
