import { CornerDownRight } from 'lucide-react'
import { PairCard, type PairCardTone } from '../../kit/PairedCards'
import { formatShortDate } from '../../kit/dates'
import { riderWords } from './bookWords'
import { CardActions, type CardActionProps } from './CardActions'
import { cardChips } from './cardFacts'
import { moreItems } from './moreItems'
import { isDue, isMarker, isUnlinked, needsCheck, nightsText, type Session } from './lineageIndex'
import { SessionChips } from './SessionChips'
import { useCardDrag } from './linkDragContext'

function toneOf(s: Session): PairCardTone {
  if (isMarker(s)) return 'quiet'
  if (isUnlinked(s)) return 'attention'
  return needsCheck(s) ? 'watch' : 'plain'
}

/** What its More menu holds, for the button's tooltip. */
const moreTitle = (s: Session) =>
  `More: ${moreItems(s)
    .map((i) => i.label.replace(/[:…].*$/, '').toLowerCase())
    .join(', ')}`

export interface SessionCardProps {
  /** Saves an edit; without it the card has no buttons. */
  readonly onEdit?: CardActionProps['onEdit'] | undefined
  readonly onPick?: CardActionProps['onPick']
  readonly saving?: boolean
  readonly session: Session
  readonly all: readonly Session[]
  /** The season on the left page: a card there that nothing continues says so. */
  readonly left: number
  readonly lit?: boolean
  /** Opens the session's history; without it the card is not clickable. */
  readonly onOpen?: ((session: Session) => void) | undefined
  /** Opens or closes the More menu at the card's own button; without it there is none. */
  readonly onMore?: ((session: Session, anchor: HTMLElement) => void) | undefined
  /** The session whose More menu hangs from its card. */
  readonly moreId?: string | null
  /** The session whose item beside the book is under the pointer. */
  readonly pointedId?: string | null
}

/** One session: its name, length and start date, the rules' chips, what rides with it, and its buttons when it asks. */
export function SessionCard({
  session: s,
  all,
  left,
  lit = false,
  onOpen,
  onEdit,
  onPick,
  onMore,
  moreId = null,
  pointedId = null,
  saving = false,
}: SessionCardProps) {
  const { drag, lifted, drop, ref } = useCardDrag(s)
  return (
    <PairCard
      title={s.name}
      aside={s.nights === null ? undefined : nightsText(s.nights)}
      tone={toneOf(s)}
      lit={lit}
      pointed={pointedId === s.id}
      onOpen={onOpen && (() => onOpen(s))}
      more={
        onMore && {
          title: moreTitle(s),
          open: moreId === s.id,
          disabled: saving,
          onClick: (button) => onMore(s, button),
        }
      }
      drag={drag}
      lifted={lifted ?? false}
      drop={drop}
      ref={ref ?? null}
      data={{ 'data-key': s.id, 'data-flip-id': s.id }}
      line={
        <>
          {s.start_date && (
            <span className="mr-0.5 whitespace-nowrap">{formatShortDate(s.start_date)}</span>
          )}
          <SessionChips chips={cardChips(s, all, { left })} />
        </>
      }
      note={
        s.riders.length > 0 ? (
          <>
            <CornerDownRight />
            <span className="truncate">{riderWords(s.riders, s.year)}</span>
          </>
        ) : undefined
      }
      noteTitle={s.riders.map((r) => r.name).join('\n')}
      foot={
        onEdit && isDue(s) ? (
          <CardActions session={s} all={all} onEdit={onEdit} onPick={onPick} saving={saving} />
        ) : undefined
      }
    />
  )
}
