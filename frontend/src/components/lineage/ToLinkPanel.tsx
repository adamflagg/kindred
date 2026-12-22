/** The to-link list beside the book: what the season on show still needs, with the buttons to do it. */
import { History, ListTodo, Pencil } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { QueueDone, QueueItem, QueuePanel, QueueSection } from '../../kit/SideQueue'
import { KIT_SMALL } from '../../kit/tokens'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { CardActions, type CardActionProps } from './CardActions'
import { WithDrag, type DragSlot } from './DragSlot'
import { named, priorsOf, type Session } from './lineageIndex'
import { panelItems, panelLabel, panelLede, type PanelItem } from './panelItems'
import { useListMotion } from './useListMotion'

/** What the panel and its rail are both about. */
export interface ToLinkProps {
  readonly data: Pick<SessionLineageExplorerResponse, 'sessions' | 'tabs'>
  /** The season on show: the book's right page. */
  readonly right: number
  /** The tab on show: only its items can be dragged. */
  readonly tab: string
  /** As tall as the book beside it. */
  readonly maxHeight: number
  /** A save is running: every edit is off, dragging too. */
  readonly saving: boolean
  /** Puts dragging on each item. Without it nothing can be dragged. */
  readonly Drag?: DragSlot | undefined
}

export interface ToLinkPanelProps extends ToLinkProps, Pick<CardActionProps, 'onEdit'> {
  /** Opens the picker for a session. */
  readonly onPick: (session: Session) => void
  /** Brings a session's card into view, whatever its tab and season. */
  readonly onShow: (session: Session) => void
  readonly onFold: () => void
  /** The item a rail chip named: brought into view and flashed when this changes. */
  readonly ping?: string | null
}

/** The rules' sentence, with the session it names in bold. */
function Suggestion({ item, all }: { readonly item: PanelItem; readonly all: readonly Session[] }) {
  const { sentence, session, suggestion } = item
  const target = suggestion?.target ?? priorsOf(session, all)[0]
  const at = target ? sentence.indexOf(named(target)) : -1
  if (!target || at < 0) return sentence
  const from = at + named(target).indexOf(target.name)
  return (
    <>
      {sentence.slice(0, from)}
      <b>{target.name}</b>
      {sentence.slice(from + target.name.length)}
    </>
  )
}

export function ToLinkPanel({
  data,
  right,
  tab,
  maxHeight,
  saving,
  Drag,
  onEdit,
  onPick,
  onShow,
  onFold,
  ping = null,
}: ToLinkPanelProps) {
  const all = data.sessions
  const { due, leftOver } = panelItems(all, right, tab, data.tabs)
  const list = useRef<HTMLDivElement>(null)
  useListMotion(list, right)

  useEffect(() => {
    if (ping === null) return
    const el = [...(list.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])].find(
      (li) => li.dataset['item'] === ping
    )
    if (!el) return
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
    if (typeof el.animate !== 'function') return
    el.animate(
      [
        { boxShadow: '0 0 0 5px color-mix(in oklab, var(--color-amber-500) 45%, transparent)' },
        { boxShadow: '0 0 0 0 transparent' },
      ],
      { duration: 900, easing: 'ease-out' }
    )
  }, [ping])

  const itemsOf = (items: readonly PanelItem[]) => (
    <ul className="flex flex-col gap-[7px]">
      {items.map((item) => (
        <WithDrag key={item.session.id} item={item} saving={saving} slot={Drag}>
          {(parts) => (
            <QueueItem
              name={item.session.name}
              meta={item.meta}
              kick={item.kick}
              kickIcon={Pencil}
              tone={item.old ? 'quiet' : item.kind === 'check' ? 'watch' : 'attention'}
              hint={item.hint}
              drag={parts.drag}
              lifted={parts.lifted ?? false}
              ref={parts.ref ?? null}
              data={{ 'data-item': item.session.id, 'data-moves': item.session.id }}
              onName={() => onShow(item.session)}
              actions={
                <CardActions
                  session={item.session}
                  all={all}
                  onEdit={onEdit}
                  onPick={onPick}
                  saving={saving}
                  labelOf={(action) => panelLabel(action, item)}
                />
              }
            >
              <Suggestion item={item} all={all} />
            </QueueItem>
          )}
        </WithDrag>
      ))}
    </ul>
  )

  return (
    <QueuePanel
      icon={ListTodo}
      title={`To link in ${right}`}
      count={due.length}
      maxHeight={maxHeight}
      onFold={onFold}
    >
      <div ref={list} className="relative">
        {due.length > 0 ? (
          <>
            <p className={`${KIT_SMALL} mt-[5px] mb-2.5 leading-[1.45]`}>{panelLede(due, right)}</p>
            {itemsOf(due)}
          </>
        ) : (
          <QueueDone>{`Every ${right} session is linked or marked new.`}</QueueDone>
        )}
        {leftOver.length > 0 && (
          <QueueSection
            icon={History}
            title="Left over from earlier seasons"
            note={
              leftOver.some((i) => i.kind === 'check')
                ? 'Still to link or to check in an earlier season.'
                : 'Still unlinked in an earlier season.'
            }
          >
            {itemsOf(leftOver)}
          </QueueSection>
        )}
      </div>
    </QueuePanel>
  )
}
