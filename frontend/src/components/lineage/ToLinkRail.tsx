/** The to-link list folded beside the book: its count, two letters for each item, and what waits from earlier. */
import { History, ListTodo } from 'lucide-react'
import { QueueChip, QueueRail } from '../../kit/SideQueue'
import { WithDrag } from './DragSlot'
import { panelItems, railInitials, type PanelItem } from './panelItems'
import type { ToLinkProps } from './ToLinkPanel'

export interface ToLinkRailProps extends ToLinkProps {
  /** Opens the panel. A chip gives its session's id, for the panel's `ping`. */
  readonly onOpen: (sessionId?: string) => void
}

const titleOf = ({ session, kick }: PanelItem) =>
  `${session.name}, ${session.season}${kick ? `: ${kick.toLowerCase()}` : ''}`

export function ToLinkRail({ data, right, tab, maxHeight, saving, Drag, onOpen }: ToLinkRailProps) {
  const { due, leftOver } = panelItems(data.sessions, right, tab, data.tabs)
  const n = due.length
  return (
    <QueueRail
      icon={ListTodo}
      count={n}
      label={n > 0 ? 'to link' : 'linked'}
      sub={String(right)}
      title={`${n > 0 ? `${n} to link in ${right}` : `Every ${right} session is linked or marked new`}. Click to open the list.`}
      maxHeight={maxHeight}
      earlier={leftOver.length}
      earlierIcon={History}
      earlierTitle={`${leftOver.length} left over from earlier seasons`}
      onOpen={() => onOpen()}
    >
      {due.map((item) => (
        <WithDrag key={item.session.id} item={item} saving={saving} slot={Drag}>
          {(parts) => (
            <QueueChip
              short={railInitials(item.session.name)}
              title={titleOf(item)}
              tone={item.kind === 'check' ? 'watch' : 'attention'}
              drag={parts.drag}
              lifted={parts.lifted ?? false}
              ref={parts.ref ?? null}
              data={{ 'data-item': item.session.id }}
              onOpen={() => onOpen(item.session.id)}
            />
          )}
        </WithDrag>
      ))}
    </QueueRail>
  )
}
