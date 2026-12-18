import type { FeedMark } from '../../../kit/WeekCard'
import type { ApiAidWeekFeed } from '../../../types/api-types'

const GLYPH: Record<ApiAidWeekFeed['kind'], string> = {
  posted: '✓',
  accepted: '↩',
  approved: '✓',
  grant: '＋',
  overdue: '!',
  funder: '✎',
  section: '✎',
}

/** The mock's glyph inks: forest by default, sky for a grant, amber for something overdue. */
function toneOf(kind: ApiAidWeekFeed['kind']): FeedMark['tone'] {
  if (kind === 'overdue') return 'warn'
  if (kind === 'grant') return 'info'
  return 'up'
}

/** A Today feed line's glyph and tone; the kit WeekCard draws them. */
export function weekFeedMark(item: ApiAidWeekFeed): FeedMark {
  return { glyph: GLYPH[item.kind], tone: toneOf(item.kind) }
}
