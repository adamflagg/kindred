import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

import { Checkbox } from '../../kit/Checkbox'
import { LIST_LINE_OPEN, PART_LINE } from '../../kit/lineLooks'
import { SortableColumnHeader } from '../../kit/SortableColumnHeader'
import { EmptyPanel } from '../../kit/States'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { gradeOf, nameOf, type Ask, type Book, type Req } from './model'
import { ApprovedSign, Asked, DeclinedSign, StatusSign } from './signs'

const LOOK = TABLE_LOOK.list
const CELL = 'min-w-0 px-1.5 first:pl-3 last:pr-3'
/**
 * The same room above and below the words in every row, so they stand in the middle of the open row's green. The gap
 * between two campers is the line, never padding on one side.
 */
const ROW = 'py-[5px]'
const ROW_LINE = 'border-border/70 border-t pt-[5px] pb-[6px]'
const OPEN = `${LIST_LINE_OPEN} shadow-[inset_3px_0_0_var(--color-forest-600)] dark:shadow-[inset_3px_0_0_var(--color-forest-400)]`

/** One line of the list: a request, or a camper the search found who has none. */
export interface Item {
  /** The request's id, or `c` and the camper's number. */
  readonly id: string
  readonly who: number
  readonly r?: Req
}
export type Part = 'first' | 'notes'
const PART_TITLE: Readonly<Record<Part, string>> = {
  first: 'The form and “Do Not Share Bunk With”',
  notes: 'Notes',
}
export interface Sort {
  readonly by: 'camper' | 'target'
  readonly up: boolean
}

function PartHead({
  part,
  count,
  folded,
  onFold,
}: {
  readonly part: Part
  readonly count: number
  readonly folded: boolean
  readonly onFold: () => void
}) {
  return (
    <div className="bg-card sticky top-0 z-[2]">
      <button type="button" aria-expanded={!folded} onClick={onFold} className={PART_LINE}>
        <ChevronRight
          className={`text-muted-foreground -ml-1 h-3.5 w-3.5 ${folded ? '' : 'rotate-90'}`}
        />
        <span className="text-foreground">{PART_TITLE[part]}</span>
        <span className="text-muted-foreground tabular-nums">{count}</span>
      </button>
    </div>
  )
}

/** The list on the left: a camper's name once, then what was asked and where it stands. */
export function RequestList({
  items,
  at,
  book,
  asks,
  done,
  queue,
  partOf,
  partCounts,
  folded,
  onFold,
  sort,
  onSort,
  ticked,
  tickable,
  onTick,
  onTickAll,
  onOpen,
  empty,
}: {
  readonly items: readonly Item[]
  readonly at: string | undefined
  readonly book: Book
  readonly asks: ReadonlyMap<string, Ask>
  /** Answered since the list was opened: they stay, dimmed, until another list is. */
  readonly done: ReadonlySet<string>
  /** The Pending list: the row ends with what is unclear instead of where it stands. */
  readonly queue: boolean
  readonly partOf: (i: Item) => Part | undefined
  readonly partCounts: Readonly<Record<Part, number>>
  readonly folded: ReadonlySet<Part>
  readonly onFold: (part: Part) => void
  readonly sort: Sort
  readonly onSort: (by: Sort['by']) => void
  /** Undefined while staff are not selecting. */
  readonly ticked: ReadonlySet<string> | undefined
  /** What the box in the head ticks. */
  readonly tickable: readonly string[]
  readonly onTick: (id: string) => void
  readonly onTickAll: () => void
  readonly onOpen: (id: string) => void
  readonly empty: string
}) {
  const box = useRef<HTMLDivElement>(null)
  // Opened from somewhere else, the row stands a little below the top; after that the list moves only when it has to.
  const placed = useRef(false)
  useEffect(() => {
    const list = box.current
    const row = list?.querySelector<HTMLElement>('[data-open]')
    if (!list || !row) return
    const top = row.offsetTop - list.offsetTop
    const heads = 32
    if (!placed.current) {
      placed.current = true
      if (top + row.offsetHeight > list.clientHeight) list.scrollTop = top - 130
    } else if (top - heads < list.scrollTop) list.scrollTop = top - heads
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + row.offsetHeight - list.clientHeight
    }
  }, [at])

  const tail = `minmax(0,1fr) ${queue ? '76px' : '34px'}`
  // The boxes take their room from the two columns in front, so no name breaks onto a second line when they come.
  const grid = { gridTemplateColumns: `${ticked ? '26px 36px 148px' : '42px 168px'} ${tail}` }
  const direction = (by: Sort['by']) =>
    sort.by === by ? (sort.up ? 'ascending' : 'descending') : null
  const head = (by: Sort['by'], label: string, place = '') => (
    <SortableColumnHeader
      as="div"
      label={label}
      direction={direction(by)}
      onSort={() => onSort(by)}
      className={`${LOOK.th} ${CELL} relative ${place}`}
      buttonClassName="after:absolute after:inset-0"
    />
  )
  return (
    <>
      <div style={grid} className="grid flex-none">
        {ticked && (
          <span className={`${LOOK.th} ${CELL} flex items-center`}>
            <Checkbox
              aria-label="Select all"
              checked={tickable.length > 0 && tickable.every((id) => ticked.has(id))}
              onChange={onTickAll}
            />
          </span>
        )}
        <span className={`${LOOK.th} ${CELL}`} />
        {head('camper', 'Camper')}
        {head('target', 'Asked for', '!pl-[26px]')}
        <span className={`${LOOK.th} ${CELL}`} />
      </div>
      <div
        ref={box}
        data-testid="request-list"
        className="min-h-0 flex-1 [scrollbar-width:thin] overflow-y-auto text-[13.5px] leading-[18px]"
      >
        {items.map((i, n) => {
          const before = items[n - 1]
          const part = partOf(i)
          const opensPart = part && (!before || partOf(before) !== part)
          const headRow = opensPart && (
            <PartHead
              part={part}
              count={partCounts[part]}
              folded={folded.has(part)}
              onFold={() => onFold(part)}
            />
          )
          if (part && folded.has(part)) return headRow && <div key={i.id}>{headRow}</div>
          const again = sort.by === 'camper' && !opensPart && before?.who === i.who
          const on = i.id === at
          const answered = done.has(i.id) && i.r?.status !== 'pending'
          const person = book.people.get(i.who)
          let end: ReactNode = null
          if (i.r) {
            if (queue && answered) {
              end = i.r.status === 'declined' ? <DeclinedSign /> : <ApprovedSign />
            } else {
              end = queue ? asks.get(i.id)?.short : <StatusSign r={i.r} />
            }
          }
          return (
            <div key={i.id} className="contents">
              {headRow}
              <div
                data-request-row-id={i.id}
                data-open={on ? '' : undefined}
                style={grid}
                onClick={() => onOpen(i.id)}
                className={`grid cursor-pointer ${on || ticked?.has(i.id) ? OPEN : 'hover:bg-muted/30'} ${answered && !on ? 'opacity-50' : ''} ${again || n === 0 || opensPart ? ROW : ROW_LINE}`}
              >
                {ticked && (
                  <span className={`${CELL} self-center`} onClick={(e) => e.stopPropagation()}>
                    {i.r && (
                      <Checkbox
                        aria-label={`Select ${nameOf(i.who, book)}`}
                        checked={ticked.has(i.id)}
                        onChange={() => onTick(i.id)}
                      />
                    )}
                  </span>
                )}
                <span
                  className={`${CELL} text-muted-foreground text-xs leading-[18px] tabular-nums`}
                >
                  {again ? '' : gradeOf(person)}
                </span>
                <span className={`${CELL} text-foreground font-semibold`}>
                  {again ? '' : nameOf(i.who, book)}
                </span>
                {/* In one piece: beside a name on two lines it stands in the middle. */}
                <div
                  style={{ gridTemplateColumns: tail }}
                  className="col-span-2 grid items-start self-center"
                >
                  <span className="min-w-0 px-1.5">
                    {i.r ? (
                      <Asked r={i.r} book={book} tag={part === undefined} />
                    ) : (
                      <span className="text-muted-foreground pl-5">no requests</span>
                    )}
                  </span>
                  <span className="text-muted-foreground flex h-[18px] items-center justify-end pr-3 pl-1.5 text-right text-xs leading-[18px] whitespace-nowrap">
                    {end}
                  </span>
                </div>
              </div>
            </div>
          )
        })}
        {items.length === 0 && <EmptyPanel frame={false} title={empty} />}
      </div>
    </>
  )
}
