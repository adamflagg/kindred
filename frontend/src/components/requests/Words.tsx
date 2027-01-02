import { useState, type ReactNode } from 'react'

import { useJoinedAnswers } from '../../hooks/requests/useRequestSources'
import { FailedLine } from '../../kit/QueryGuard'
import { StateLine } from '../../kit/States'
import { KIT_LINK_SM } from '../../kit/tokens'
import { formatSourceField } from '../../utils/formatSourceField'
import { isApart, isJoined, shortDay, sourcesOf, type Book, type Req } from './model'
import { RED_INK } from './ink'
import { around, spot } from './spot'

const MARK =
  'bg-amber-200 dark:bg-amber-800/60 text-foreground dark:text-amber-50 rounded px-0.5 box-decoration-clone'
const LONG = 300

/** The text with this request's name marked, and the camper's other names in the ink they have in every list. */
function marked(text: string, r: Req | undefined, others: readonly Req[], book: Book): ReactNode {
  const spans: Array<{ from: number; to: number; of: Req }> = []
  for (const of of [...(r ? [r] : []), ...others]) {
    const at = spot(text, of, book)
    if (!at || spans.some((s) => at[0] < s.to && at[1] > s.from)) continue
    spans.push({ from: at[0], to: at[1], of })
  }
  const out: ReactNode[] = []
  let done = 0
  for (const { from, to, of } of spans.toSorted((a, b) => a.from - b.from)) {
    const piece = text.slice(from, to)
    out.push(text.slice(done, from))
    const ink =
      of.status === 'declined' ? 'text-muted-foreground' : isApart(of) ? RED_INK : undefined
    out.push(
      of === r ? (
        <mark key={from} className={MARK}>
          {piece}
        </mark>
      ) : (
        <span key={from} className={ink}>
          {piece}
        </span>
      )
    )
    done = to
  }
  out.push(text.slice(done))
  return out
}

/** What somebody wrote. A long one is cut to what stands around the name, with a button for the rest. */
export function Text({
  text,
  r,
  others = [],
  book,
  small = false,
  max = LONG,
}: {
  readonly text: string
  readonly r?: Req
  readonly others?: readonly Req[]
  readonly book: Book
  readonly small?: boolean
  readonly max?: number
}) {
  const [whole, setWhole] = useState(false)
  const long = text.length > max
  const at = (r && spot(text, r, book)?.[0]) ?? 0
  return (
    <>
      <p
        className={`text-foreground [overflow-wrap:anywhere] whitespace-pre-line ${small ? 'text-[13px] leading-[18px]' : 'text-[15px] leading-[22px]'}`}
      >
        {marked(long && !whole ? around(text, at, 20) : text, r, others, book)}
      </p>
      {long && (
        <button type="button" className={`${KIT_LINK_SM} mt-0.5`} onClick={() => setWhole(!whole)}>
          {whole ? 'Show less' : 'Show all of it'}
        </button>
      )}
    </>
  )
}

/** Where it was written, and when. */
export const Where = ({ field, day }: { readonly field: string; readonly day: string }) => (
  <p className="text-muted-foreground mt-0.5 text-xs">
    {formatSourceField(field)}
    {day && `, ${shortDay(day)}`}
  </p>
)

const QUOTE = 'border-forest-400 dark:border-forest-600 border-l-[3px] pl-3'
const COUNTED = ['', 'One answer', 'Two answers', 'Three answers', 'Four answers']

/** What was written for one request: one answer, or each of those joined in it, with Split under them. */
export function Words({
  r,
  others,
  book,
  onSplit,
}: {
  readonly r: Req
  readonly others: readonly Req[]
  readonly book: Book
  readonly onSplit: () => void
}) {
  const joined = isJoined(r)
  const read = useJoinedAnswers(r, joined)
  const own = { id: r.id, field: r.source_field, text: r.original_text, day: r.created }
  const answers = joined && read.answers.length > 0 ? read.answers : [own]
  const count = Math.max(sourcesOf(r).length, 2)
  return (
    <div className="space-y-2">
      {joined && read.isLoading ? (
        <StateLine loading as="div">
          Loading what was written...
        </StateLine>
      ) : (
        answers.map((a) => (
          <div key={a.id} className={QUOTE}>
            {a.text ? (
              <Text text={a.text} r={r} others={others} book={book} />
            ) : (
              <p className="text-muted-foreground text-sm italic">Nothing written down.</p>
            )}
            <Where field={a.field} day={a.day} />
          </div>
        ))
      )}
      {joined && read.isLoadingError && (
        <FailedLine onRetry={() => void read.refetch()}>
          Couldn&apos;t load what each answer said.
        </FailedLine>
      )}
      {joined && read.isRefetchError && <FailedLine onRetry={() => void read.refetch()} />}
      {joined && (
        <p className="text-muted-foreground pl-[15px] text-[13px] leading-[18px]">
          {COUNTED[count] ?? `${String(count)} answers`}, one request.{' '}
          <button type="button" className={KIT_LINK_SM} onClick={onSplit}>
            Split…
          </button>
        </p>
      )}
    </div>
  )
}
