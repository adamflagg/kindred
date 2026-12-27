import { Link } from 'react-router'

import { POOL_NEGATIVE_INK } from './moneyInk'
import { KIT_BODY, KIT_CARD_HEADING, KIT_SMALL } from './tokens'
import { campToday, formatCampTime, formatShortDate } from './dates'
import { formatMoneyFigure } from './money'

const CAMP_TIME_ZONE = 'America/Los_Angeles'
/** The column holds the latest six items; the server sends no more, and the cap keeps it from growing if it did. */
const FEED_CAP = 6
const UP_INK = 'text-forest-700 dark:text-forest-300'
const SKY_INK = 'text-sky-700 dark:text-sky-300'

export interface WeekFigure {
  readonly key: string
  readonly label: string
  readonly value: number
  readonly previous: number
  readonly unit: 'count' | 'dollars'
  readonly title?: string | undefined
  readonly note?: string | undefined
  readonly blank?: boolean | undefined
}

export interface WeekFeedItem {
  readonly at: string
  /** The item has a day and no hour: `at` is that day's midnight, never a time to show. */
  readonly day_only?: boolean | undefined
  readonly words: string
  readonly name?: string | undefined
}

/** A feed line's mark: the glyph and which ink. up = UP_INK (forest), info = SKY_INK, warn = POOL_NEGATIVE_INK. */
export interface FeedMark {
  readonly glyph: string
  readonly tone: 'up' | 'info' | 'warn'
}

/** The mock's glyph inks: forest by default, sky for a grant, amber for something overdue. */
const MARK_INK: Record<FeedMark['tone'], string> = {
  up: UP_INK,
  info: SKY_INK,
  warn: POOL_NEGATIVE_INK,
}

function figureValue(f: WeekFigure): string {
  if (f.blank) return '—' // owner ruling 20: nothing could be counted; the title says why
  return f.unit === 'dollars' ? formatMoneyFigure(f.value) : f.value.toLocaleString('en-US')
}

/** The change against last week, beside the figure. None when it did not move, or when last week had nothing to
 *  compare with (audit F20: "▲ 54" against an empty week reads as a gain). */
function Change({ figure }: { readonly figure: WeekFigure }) {
  const delta = figure.value - figure.previous
  if (delta === 0 || figure.previous === 0) return null
  const size = Math.abs(delta)
  const words = figure.unit === 'dollars' ? formatMoneyFigure(size) : size.toLocaleString('en-US')
  return (
    <span
      className={`ml-1 text-xs font-semibold tabular-nums ${delta > 0 ? UP_INK : POOL_NEGATIVE_INK}`}
    >
      {delta > 0 ? '▲' : '▼'} {words}
    </span>
  )
}

/** An item's words with only its marked name as the link, bold in foreground ink (audit R23, the mock's feed). */
function FeedWords({ item, href }: { readonly item: WeekFeedItem; readonly href: string | null }) {
  const name = item.name ?? ''
  const at = name === '' ? -1 : item.words.indexOf(name)
  if (at < 0 || href === null) return <>{item.words}</>
  return (
    <>
      {item.words.slice(0, at)}
      <Link to={href} className="text-foreground font-semibold hover:underline">
        {name}
      </Link>
      {item.words.slice(at + name.length)}
    </>
  )
}

/** The clock for an item from today (camp time), "Today" when it has no hour, else its short weekday. */
function feedTime({ at, day_only }: WeekFeedItem, today: string): string {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return ''
  if (campToday(when) === today) return day_only ? 'Today' : formatCampTime(at)
  return new Intl.DateTimeFormat('en-US', { timeZone: CAMP_TIME_ZONE, weekday: 'short' }).format(
    when
  )
}

/**
 * Today's movement column (design-language §13): this week's figures against last week's, then the feed.
 * `hrefOf` decides where an item's words go; null leaves them plain.
 */
export function WeekCard<T extends WeekFeedItem>({
  weekOf,
  figures,
  feed,
  hrefOf,
  markOf,
}: {
  readonly weekOf: string
  readonly figures: readonly WeekFigure[]
  readonly feed: readonly T[]
  readonly hrefOf: (item: T) => string | null
  readonly markOf: (item: T) => FeedMark
}) {
  const today = campToday()
  return (
    <section className="border-border bg-card overflow-hidden rounded-xl border">
      <div className="flex items-baseline gap-2 px-3.5 pt-[9px]">
        <h2 className={KIT_CARD_HEADING}>This week</h2>
        <span className={KIT_SMALL}>{`Mon ${formatShortDate(weekOf)} – today`}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 px-3.5 pt-2 pb-2.5">
        {figures.map((f) => (
          <div key={f.key} className="min-w-0" title={f.title === '' ? undefined : f.title}>
            <span className={`${KIT_SMALL} block whitespace-nowrap`}>{f.label}</span>
            <span className="whitespace-nowrap">
              <span className="text-[20px] leading-[26px] font-bold tabular-nums">
                {figureValue(f)}
              </span>
              {f.blank ? null : f.note ? (
                <span className="text-muted-foreground ml-1 text-xs font-semibold tabular-nums">
                  {f.note}
                </span>
              ) : (
                <Change figure={f} />
              )}
            </span>
          </div>
        ))}
      </div>
      {feed.length === 0 ? (
        // Ruling W6: the feed is this week only, so a quiet week says so in one muted line.
        <p
          className={`border-border text-muted-foreground border-t px-3.5 pt-1.5 pb-2.5 ${KIT_BODY}`}
        >
          Nothing yet this week
        </p>
      ) : (
        <ul className="border-border flex flex-col border-t px-3.5 pt-1.5 pb-2.5">
          {feed.slice(0, FEED_CAP).map((item, i) => {
            const mark = markOf(item)
            return (
              <li
                key={`${item.at}-${String(i)}`}
                // Audit N3: the kit's card text size (KIT_BODY's 13.5px) on the mock's 17px lines, so a row is ~25px.
                className="border-border grid grid-cols-[18px_minmax(0,1fr)_auto] items-baseline gap-x-2 border-b border-dashed py-1 text-[13.5px] leading-[17px] last:border-b-0"
              >
                <span className={`text-center font-bold ${MARK_INK[mark.tone]}`}>{mark.glyph}</span>
                <span className="min-w-0 truncate" title={item.words}>
                  <FeedWords item={item} href={hrefOf(item)} />
                </span>
                <span className={`${KIT_SMALL} whitespace-nowrap tabular-nums`}>
                  {feedTime(item, today)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
