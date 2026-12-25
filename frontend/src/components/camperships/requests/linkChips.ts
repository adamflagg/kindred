/**
 * The filters a link carries, as removable toolbar chips (design-language §6; answers 1a R3–R6). A chip is a word or
 * two and its count (owner 2026-12-24); the old sentence is its title. Pure: the page reads the URL and the id reads,
 * this words them.
 */
import { OP_MISSING } from './opFilter'
import { missingWords, REPORT_CHIPS, reportWords } from './reportFilter'
import { figureChipWords, figureWords, type SeasonFigure } from './seasonFigure'

export interface LinkChip {
  readonly key: 'live' | 'op' | 'report' | 'today' | 'figure'
  readonly label: string
  readonly title: string
  /** A failed read: the chip is amber. */
  readonly warn: boolean
  /** Its label runs the read again (Try Again). */
  readonly retry: boolean
}

type ReadState = 'ready' | 'reading' | 'missing' | 'failed'

export interface LinkChipInput {
  readonly live: boolean
  readonly figure: SeasonFigure | null
  readonly op: { readonly on: boolean; readonly state: ReadState; readonly count: number }
  readonly report: {
    readonly on: boolean
    readonly state: ReadState
    readonly kind: 'statistics' | 'programs'
    readonly count: number
    /** Ids the count holds that this list does not. */
    readonly missing: number
  }
  /** A Today line's requests: the chip's short name for it and the line's own words; null: no such filter. */
  readonly today: {
    readonly chip: string
    readonly label: string
    readonly state: ReadState
    readonly count: number
    /** Ids the line counts that this list does not hold (a past date's, say: Today is always now's). */
    readonly missing: number
  } | null
}

const SHOW_ALL = '✕ shows all.'
const RETRY_LABEL = "Couldn't read · Try Again"
const READING_LABEL = 'Reading…'

const chip = (
  key: LinkChip['key'],
  label: string,
  title: string,
  extra: { warn?: boolean; retry?: boolean } = {}
): LinkChip => ({ key, label, title, warn: extra.warn ?? false, retry: extra.retry ?? false })

export function linkChips(input: LinkChipInput): LinkChip[] {
  const out: LinkChip[] = []
  if (input.live) {
    out.push(
      chip(
        'live',
        'Live only',
        `Live requests only, as the budget counts them (from Season › Rounds & budget). ${SHOW_ALL}`
      )
    )
  }
  const { op, report, today, figure } = input
  if (op.on) {
    if (op.state === 'failed') {
      out.push(
        chip(
          'op',
          RETRY_LABEL,
          "Couldn't read that History operation. Try Again, or ✕ to show all.",
          {
            warn: true,
            retry: true,
          }
        )
      )
    } else if (op.state === 'missing') {
      out.push(chip('op', 'Not found', `${OP_MISSING}. ${SHOW_ALL}`))
    } else if (op.state === 'reading') {
      out.push(chip('op', READING_LABEL, `Reading that History operation. ${SHOW_ALL}`))
    } else {
      out.push(
        chip(
          'op',
          `History · ${String(op.count)}`,
          `The ${String(op.count)} ${op.count === 1 ? 'request' : 'requests'} in one History operation (from Season › History). ${SHOW_ALL}`
        )
      )
    }
  }
  if (report.on) {
    if (report.state === 'failed') {
      out.push(
        chip(
          'report',
          RETRY_LABEL,
          "Couldn't read the requests behind that Reports count. Try Again, or ✕ to show all.",
          { warn: true, retry: true }
        )
      )
    } else if (report.state === 'reading') {
      out.push(
        chip('report', READING_LABEL, `Reading the requests behind one Reports count. ${SHOW_ALL}`)
      )
    } else {
      const words = reportWords(report.count, report.kind)
      const gap = missingWords(report.missing)
      const missing = gap === null ? '' : ` · ${gap}`
      out.push(
        chip(
          'report',
          `${REPORT_CHIPS[report.kind]} · ${String(report.count)}`,
          `${words}${missing}. ${SHOW_ALL}`
        )
      )
    }
  }
  if (today !== null) {
    const { chip: name, label, state, count, missing } = today
    if (state === 'failed') {
      out.push(
        chip(
          'today',
          RETRY_LABEL,
          `Couldn't read Today's “${label}”. Try Again, or ✕ to show all.`,
          { warn: true, retry: true }
        )
      )
    } else if (state === 'missing') {
      out.push(chip('today', 'Not on Today', `Your Today has no “${label}” line. ${SHOW_ALL}`))
    } else if (state === 'reading') {
      out.push(chip('today', READING_LABEL, `Reading Today's “${label}”. ${SHOW_ALL}`))
    } else {
      const gap = missingWords(missing)
      out.push(
        chip(
          'today',
          `${name} · ${String(count)}`,
          `The ${String(count)} ${count === 1 ? 'request' : 'requests'} Today counts under “${label}”${gap === null ? '' : ` · ${gap}`}. ${SHOW_ALL}`
        )
      )
    }
  }
  if (figure !== null) {
    const words = figureWords(figure)
    out.push(
      chip(
        'figure',
        figureChipWords(figure),
        `${words}: the requests behind one Season figure. ${SHOW_ALL}`
      )
    )
  }
  return out
}
