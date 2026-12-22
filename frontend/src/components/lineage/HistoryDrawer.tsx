/**
 * One session's history, over the page: what it is, what it continues, its edits, and every season it ran. A click on a
 * season opens that session in the same drawer. It reads without `onEdit`; then it has no edits.
 */
import { BookOpen, Link2, MoreHorizontal, Pencil, TreePine, Unlink } from 'lucide-react'
import { useRef, useState, type MouseEvent } from 'react'
import { Card } from '../../kit/CardSurface'
import { Chip } from '../../kit/Chip'
import { formatLongDate, formatShortDate } from '../../kit/dates'
import { StatusPill } from '../../kit/Pills'
import { SlideInPanel } from '../../kit/SlideInPanel'
import { SeasonTimeline } from '../../kit/Timeline'
import { KIT_BTN2, KIT_SMALL } from '../../kit/tokens'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { CardActions, type CardActionProps } from './CardActions'
import { statusSentence } from './cardFacts'
import { historyOf, type HistoryItem } from './historyFacts'
import {
  isDue,
  isUnlinked,
  needsCheck,
  newestSeason,
  nightsText,
  tabLabel,
  type Session,
} from './lineageIndex'
import { lightLayerOpen } from './lightLayer'
import { SessionChips } from './SessionChips'
import { useLiveSession } from './useLiveSession'

type Data = Pick<SessionLineageExplorerResponse, 'sessions' | 'tabs'>

export interface HistoryDrawerProps {
  readonly data: Data
  /** The session it is open on. The drawer closes when the data no longer has it. */
  readonly id: string
  /** The season and tab the book shows (its right page): any other session offers to be shown there. */
  readonly right: number
  readonly tab: string
  readonly saving: boolean
  readonly onEdit?: CardActionProps['onEdit'] | undefined
  /** Opens the picker for a session. */
  readonly onPick: (session: Session) => void
  /** Opens or closes the More menu at its button. */
  readonly onMore: (session: Session, anchor: HTMLElement) => void
  /** Opens another session of the history: give its id back as `id`. */
  readonly onOpen: (id: string) => void
  /** Brings a session's card into view, whatever its tab and season. The drawer slides away by itself. */
  readonly onShow: (session: Session) => void
  /** Once it has slid away. */
  readonly onClose: () => void
}

export function HistoryDrawer(props: HistoryDrawerProps) {
  const { data, id, onClose } = props
  const session = useLiveSession(data.sessions, id, onClose)
  return session ? <Drawer {...props} session={session} /> : null
}

function Drawer({
  data: { sessions: all, tabs },
  session: s,
  right,
  tab,
  saving,
  onEdit,
  onPick,
  onMore,
  onOpen,
  onShow,
  onClose,
}: HistoryDrawerProps & { readonly session: Session }) {
  const { rows, facts } = historyOf(s, all)
  const shown = s.tab === tab && (s.season === right || s.season === right - 1)
  // The session it is sliding away from: opening another one stops the slide.
  const [leaving, setLeaving] = useState<string | null>(null)

  // A menu or a small confirm over the drawer goes on the mousedown: the click after it is not the drawer's.
  const spent = useRef(false)
  const onMouseDownCapture = () => {
    spent.current = lightLayerOpen()
  }
  const onClickCapture = (e: MouseEvent) => {
    const onScrim = !(e.target as Element).closest('[role="dialog"]')
    if (spent.current && onScrim) e.stopPropagation()
    spent.current = false
  }

  return (
    <div
      className="contents"
      onMouseDownCapture={onMouseDownCapture}
      onClickCapture={onClickCapture}
    >
      <SlideInPanel
        identity={s.id}
        kicker={`${tabLabel(tabs, s.tab)}${s.group ? `, part of ${s.group}` : ''}`}
        title={
          <span className="flex items-center gap-2">
            <TreePine className="h-5 w-5 flex-none" />
            Session history
          </span>
        }
        subtitle={facts}
        ariaLabel="Session history"
        sansTitle
        wide
        scrim
        testId="history-drawer"
        backdropTestId="history-scrim"
        requestClose={leaving === s.id}
        onClose={onClose}
      >
        <div className="flex h-full flex-col">
          <section
            data-testid="history-session"
            className="border-border flex-none border-b px-5 py-3.5"
          >
            <About session={s} />
            <Status session={s} all={all} />
            <div className="mt-3 flex flex-wrap gap-1.5 empty:hidden">
              {onEdit && (
                <CardActions
                  session={s}
                  all={all}
                  onEdit={onEdit}
                  onPick={onPick}
                  saving={saving}
                  wide
                />
              )}
              {!shown && (
                <button
                  type="button"
                  className={KIT_BTN2}
                  onClick={() => {
                    setLeaving(s.id)
                    onShow(s)
                  }}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {`Open ${s.season} in the book`}
                </button>
              )}
              {onEdit && (
                <button
                  type="button"
                  disabled={saving}
                  className={KIT_BTN2}
                  onClick={(e) => onMore(s, e.currentTarget)}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                  More
                </button>
              )}
            </div>
          </section>
          <div className="bg-background min-h-0 flex-1 overflow-y-auto px-5 pt-[18px] pb-[30px]">
            <Card surface="panel" pad="4" testId="history-rows">
              <SeasonTimeline
                currentId={s.id}
                onOpen={onOpen}
                rows={rows.map(({ season, items }) => ({
                  season,
                  items: items.map((item) => ({
                    id: item.session.id,
                    name: item.session.name,
                    detail: detailOf(item.session, s, tabs),
                    chips:
                      item.chips.length > 0 ? (
                        // The words that are no chip ("was …") take their size from here.
                        <span className={`${KIT_SMALL} contents`}>
                          <SessionChips chips={item.chips} />
                        </span>
                      ) : null,
                    badge: <Badge of={item.badge} />,
                    tone: isUnlinked(item.session)
                      ? 'flagged'
                      : season === newestSeason(all)
                        ? 'current'
                        : 'pastFull',
                  })),
                }))}
              />
            </Card>
            <div className={`${KIT_SMALL} [overflow-wrap:anywhere]`}>
              {s.riders.length > 0 && (
                <div className="mt-3">
                  Rides along with it (not lineages):
                  <ul className="mt-1 list-disc space-y-0.5 pl-[18px]">
                    {s.riders.map((r, i) => (
                      <li key={`${String(i)}:${r.name}`}>{r.name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {s.note.trim() && <p className="mt-3">{`Row note: ${s.note}`}</p>}
              <p className="mt-3">Click any season to open that session.</p>
            </div>
          </div>
        </div>
      </SlideInPanel>
    </div>
  )
}

/** Its name, then the season it counts toward, its length, its dates and its two ids. */
function About({ session: s }: { readonly session: Session }) {
  const said = [
    `${s.season}${s.year === s.season ? '' : ` (filed under ${s.year})`}`,
    ...(s.nights === null ? [] : [nightsText(s.nights)]),
    s.start_date
      ? `${formatLongDate(s.start_date)}${s.end_date ? ` to ${formatLongDate(s.end_date)}` : ''}`
      : 'no dates',
    `CampMinder id ${s.cm_id}`,
  ]
  return (
    <>
      <p className="text-foreground text-lg leading-[1.2] font-bold [overflow-wrap:anywhere]">
        {s.name}
      </p>
      <p className={`${KIT_SMALL} mt-0.5 font-medium`}>
        {said.join(', ')}{' '}
        <StatusPill tone="muted" title="Lineage key">
          {s.key}
        </StatusPill>
      </p>
    </>
  )
}

function Status({
  session: s,
  all,
}: {
  readonly session: Session
  readonly all: Data['sessions']
}) {
  const Icon = isUnlinked(s) ? Unlink : needsCheck(s) || s.link === 'hand' ? Pencil : Link2
  const ink = isDue(s) ? 'text-amber-700 dark:text-amber-300' : 'text-bark-600 dark:text-bark-300'
  return (
    <p className={`${ink} mt-1.5 flex items-start gap-[7px] text-[13px] leading-[1.45]`}>
      <Icon className="mt-0.5 h-[15px] w-[15px] flex-none" />
      <span className="[overflow-wrap:anywhere]">{statusSentence(s, all)}</span>
    </p>
  )
}

const BADGE = {
  now: { words: 'Now', tone: 'forest-600.white.nodark' },
  open: { words: 'Open', tone: 'forest-100.forest-700.d-forest-900_30.forest-300' },
  to_link: { words: 'To link', tone: 'amber-100.amber-700.d-amber-900_30.amber-300' },
} as const

/** Shaped as the camper journey's "Now". */
function Badge({ of }: { readonly of: HistoryItem['badge'] }) {
  if (of === null) return null
  const { words, tone } = BADGE[of]
  return (
    <Chip shape="r-1.5x0.5-10-b" tone={tone}>
      {words}
    </Chip>
  )
}

/** "Jun 13, 5 nights", and the tab when it is not the open session's. */
function detailOf(x: Session, open: Session, tabs: Data['tabs']): string {
  return [
    ...(x.start_date ? [formatShortDate(x.start_date)] : []),
    ...(x.nights === null ? [] : [nightsText(x.nights)]),
    ...(x.tab === open.tab ? [] : [tabLabel(tabs, x.tab)]),
  ].join(', ')
}
