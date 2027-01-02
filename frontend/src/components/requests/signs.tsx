/** The small signs and the one way to write a request, the same in the list, the middle and on the right. */
import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown, Check } from 'lucide-react'

import { inkOf } from './ink'
import {
  gradeOf,
  isAge,
  isApart,
  noteWord,
  target,
  type Book,
  type Person,
  type Req,
} from './model'

const SQUARE =
  'inline-flex h-[15px] w-[15px] flex-none items-center justify-center text-[10px] leading-none font-bold'
const OFF = 'text-stone-400 dark:text-stone-500'

/** Keep apart: a no-entry sign. Filled where it counts first, a ring from a note, grey once it is declined. */
export function ApartSign({
  off = false,
  note = false,
  size = 14,
}: {
  readonly off?: boolean
  readonly note?: boolean
  readonly size?: number
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={`flex-none ${off ? OFF : 'text-red-600 dark:text-red-500'}`}
    >
      <title>{note ? 'Keep apart, from a note' : 'Keep apart'}</title>
      {note ? (
        <>
          <circle cx="8" cy="8" r="6.7" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <rect x="4.4" y="7.1" width="7.2" height="1.8" rx=".5" fill="currentColor" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="7.5" fill="currentColor" />
          <rect x="3.4" y="6.5" width="9.2" height="3" rx=".7" fill="#fff" />
        </>
      )}
    </svg>
  )
}

export function AgeSign({ way, off = false }: { readonly way: string; readonly off?: boolean }) {
  const Arrow = way === 'older' ? ArrowUp : way === 'younger' ? ArrowDown : ArrowUpDown
  return (
    <Arrow
      strokeWidth={2.5}
      className={`h-3.5 w-3.5 flex-none ${off ? OFF : 'text-sky-700 dark:text-sky-400'}`}
    />
  )
}

/** What kind of request. One to be together has no sign: nine of ten are. */
export function KindSign({ r }: { readonly r: Req }) {
  const off = r.status === 'declined'
  if (isApart(r)) return <ApartSign off={off} note={noteWord(r) !== ''} />
  return isAge(r) ? <AgeSign way={r.age_preference_target} off={off} /> : null
}

/** Where it stands. `both` = two arrows when each asked for the other. */
export function StatusSign({ r, both = true }: { readonly r: Req; readonly both?: boolean }) {
  if (r.status === 'pending') {
    return (
      <span
        title="Pending"
        className={`${SQUARE} rounded-[3px] bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200`}
      >
        ?
      </span>
    )
  }
  if (r.status === 'declined') return <DeclinedSign />
  if (!both || !r.is_reciprocal) return <ApprovedSign />
  return (
    <ArrowLeftRight
      strokeWidth={2.5}
      className="text-forest-600 dark:text-forest-300 h-3.5 w-3.5 flex-none"
    >
      <title>Approved, both asked</title>
    </ArrowLeftRight>
  )
}
export const DeclinedSign = () => (
  <span
    title="Declined"
    className={`${SQUARE} rounded-full bg-stone-200 text-stone-600 dark:bg-stone-700 dark:text-stone-300`}
  >
    ✕
  </span>
)
export const ApprovedSign = () => (
  <Check strokeWidth={2.5} className="text-forest-500 dark:text-forest-300 h-3.5 w-3.5 flex-none">
    <title>Approved</title>
  </Check>
)

const GREY = 'text-muted-foreground text-xs font-normal whitespace-nowrap'
export const Grade = ({ p }: { readonly p: Person | undefined }) => {
  const grade = gradeOf(p)
  return grade ? <span className={GREY}> {grade}</span> : null
}
export const NoteWord = ({ r }: { readonly r: Req }) =>
  noteWord(r) ? <span className={GREY}> {noteWord(r)}</span> : null

/** A request the short way: sign, name, grade, and "note" where it is one and no heading says so. */
export function Asked({
  r,
  book,
  tag = true,
}: {
  readonly r: Req
  readonly book: Book
  readonly tag?: boolean
}) {
  return (
    <span className="flex min-w-0 items-start gap-1.5">
      <span className="flex h-[18px] w-3.5 flex-none items-center justify-end">
        <KindSign r={r} />
      </span>
      <span className={`min-w-0 ${inkOf(r, book)}`}>
        {target(r, book)}
        {r.requestee_id > 0 && <Grade p={book.people.get(r.requestee_id)} />}
        {tag && <NoteWord r={r} />}
      </span>
    </span>
  )
}
