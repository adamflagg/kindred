import { ChevronRight, ExternalLink, Plus } from 'lucide-react'

import { LIST_LINE, LIST_LINE_IDLE, LIST_LINE_OPEN } from '../../kit/lineLooks'
import { KIT_LINK_SM } from '../../kit/tokens'
import {
  bare,
  gradeOf,
  isAge,
  isApart,
  isFriend,
  isKnown,
  name,
  nameOf,
  noteWord,
  target,
  type Book,
  type Req,
} from './model'
import { inkOf, RED_INK } from './ink'
import { ApartSign, Grade, KindSign, NoteWord, StatusSign } from './signs'

/** One other camper, or a name nobody fits yet: what this camper asked about them, and what they asked about this one. */
interface Line {
  readonly key: string
  readonly id: number
  readonly out: Req[]
  readonly back: Req[]
}

const counts = (r: Req) => r.status !== 'declined'

function linesOf(cmId: number, book: Book): Line[] {
  const lines = new Map<string, Line>()
  const lineOf = (key: string, id: number) => {
    const line = lines.get(key) ?? { key, id, out: [], back: [] }
    lines.set(key, line)
    return line
  }
  for (const r of book.requests) {
    if (isAge(r)) continue
    if (r.requester_id === cmId) {
      const written = bare(r.requested_person_name).toLowerCase() || r.id
      lineOf(
        isKnown(r) ? `#${String(r.requestee_id)}` : written,
        isKnown(r) ? r.requestee_id : 0
      ).out.push(r)
    } else if (r.requestee_id === cmId) {
      lineOf(`#${String(r.requester_id)}`, r.requester_id).back.push(r)
    }
  }
  /** What waits first, then both asked, asked for, asked by; notes and declined ones last. */
  const rank = ({ out, back }: Line) => {
    if (out.some((r) => r.status === 'pending')) return 0
    if (out.length > 0 && !out.some(counts)) return 6
    if ([...out, ...back].every((r) => noteWord(r))) return 5
    return out.length > 0 ? (back.length > 0 ? 2 : 3) : 4
  }
  return [...lines.values()].toSorted(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.id && b.id ? nameOf(a.id, book).localeCompare(nameOf(b.id, book)) : b.id - a.id)
  )
}

/** One sign for what was asked to be together and one for apart: the one that waits, else the one that counts. */
function Signs({ rows }: { readonly rows: readonly Req[] }) {
  const one = (of: readonly Req[]) =>
    of.find((r) => r.status === 'pending') ?? of.find((r) => r.status === 'resolved') ?? of[0]
  const friend = one(rows.filter(isFriend))
  const apart = one(rows.filter(isApart))
  return (
    <span className="flex h-[18px] items-center justify-center gap-0.5">
      {friend && <StatusSign r={friend} both={false} />}
      {apart && (
        <span className="flex items-center gap-px">
          <ApartSign off={apart.status === 'declined'} note={noteWord(apart) !== ''} size={13} />
          {apart.status === 'pending' && <StatusSign r={apart} both={false} />}
        </span>
      )}
    </span>
  )
}

const GRID = 'grid grid-cols-[minmax(0,1fr)_50px_50px] items-start gap-x-1 px-3'

function ink(rows: readonly Req[]): string {
  const live = rows.filter(counts)
  if (live.length === 0) return 'text-muted-foreground'
  if (live.every((r) => noteWord(r))) return 'text-foreground/65'
  return live.some(isApart) && !live.some(isFriend) ? RED_INK : 'text-foreground'
}

/** The camper on the right: everybody they asked for and everybody who asked for them, one line each. */
export function CamperRail({
  cmId,
  at,
  book,
  year,
  onRequest,
  onCamper,
  onPanel,
  onAdd,
}: {
  readonly cmId: number
  /** The request open in the middle. */
  readonly at: string | undefined
  readonly book: Book
  readonly year: number
  readonly onRequest: (id: string) => void
  readonly onCamper: (cmId: number) => void
  readonly onPanel: () => void
  readonly onAdd: () => void
}) {
  const person = book.people.get(cmId)
  const lines = linesOf(cmId, book)
  const ages = book.requests.filter((r) => r.requester_id === cmId && isAge(r))
  return (
    <div className="py-3" data-testid="camper-rail">
      <div className="px-3">
        <p className="font-display text-foreground text-[16px] leading-5 font-semibold">
          {name(person) || nameOf(cmId, book)}
          <span className="text-muted-foreground font-sans text-xs font-normal">
            {' '}
            {gradeOf(person)}
          </span>
        </p>
        <p className="mt-0.5 flex items-center gap-3">
          <button
            type="button"
            className={`${KIT_LINK_SM} inline-flex items-center gap-0.5 whitespace-nowrap`}
            onClick={onPanel}
          >
            Camper&apos;s page
            <ChevronRight className="h-3 w-3" />
          </button>
          <a
            href={`https://system.campminder.com/ui/person/Record#${String(cmId)}:${String(year)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`${KIT_LINK_SM} inline-flex items-center gap-1 whitespace-nowrap`}
          >
            CampMinder
            <ExternalLink className="h-3 w-3" />
          </a>
        </p>
      </div>
      <div className={`${GRID} text-table-head mt-3 pb-1 text-[11px] leading-[14px]`}>
        <span />
        <span className="text-center whitespace-nowrap">asked for</span>
        <span className="text-center whitespace-nowrap">asked by</span>
      </div>
      <ul className="border-border border-y text-[13px] leading-[18px]">
        {lines.map(({ key, id, out, back }) => {
          const rows = [...out, ...back]
          const live = rows.filter(counts)
          const opens = out.find((r) => r.status === 'pending') ?? out[0]
          const note = live.length > 0 && live.every((r) => noteWord(r)) ? live[0] : undefined
          return (
            <li key={key} className="border-border/60 border-b last:border-b-0">
              <button
                type="button"
                onClick={() => (opens ? onRequest(opens.id) : onCamper(id))}
                className={`${GRID} ${LIST_LINE} ${rows.some((r) => r.id === at) ? LIST_LINE_OPEN : LIST_LINE_IDLE}`}
              >
                <span className={ink(rows)}>
                  {out[0] && !id ? target(out[0], book) : nameOf(id, book)}
                  <Grade p={book.people.get(id)} />
                  {note && <NoteWord r={note} />}
                </span>
                <Signs rows={out} />
                <Signs rows={back} />
              </button>
            </li>
          )
        })}
        {ages.map((r) => (
          <li key={r.id} className="border-border/60 border-b last:border-b-0">
            <button
              type="button"
              onClick={() => onRequest(r.id)}
              className={`${GRID} ${LIST_LINE} ${r.id === at ? LIST_LINE_OPEN : LIST_LINE_IDLE}`}
            >
              <span className={`flex items-center gap-1 ${inkOf(r, book)}`}>
                <KindSign r={r} />
                {target(r, book)}
                <NoteWord r={r} />
              </span>
              <span className="flex h-[18px] items-center justify-center">
                <StatusSign r={r} both={false} />
              </span>
            </button>
          </li>
        ))}
        {lines.length === 0 && ages.length === 0 && (
          <li className="text-muted-foreground px-3 py-2">No requests</li>
        )}
      </ul>
      <button
        type="button"
        className={`${KIT_LINK_SM} mt-2 ml-3 flex items-center gap-1.5`}
        onClick={onAdd}
      >
        <Plus className="h-3 w-3" />
        Add a request
      </button>
    </div>
  )
}
