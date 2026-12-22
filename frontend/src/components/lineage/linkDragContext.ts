/** What a card, an item and a chip know of the drag (`useLinkDrag` runs it). Outside it, nothing can be dragged. */
import { useDraggable } from '@dnd-kit/core'
import { createContext, useContext } from 'react'
import type { DragParts } from './DragSlot'
import type { Session } from './lineageIndex'
import { mayDrag, takesLink } from './linkDrop'

export interface LinkDragState {
  /** The session being dragged. */
  readonly dragged: Session | null
  /** The card a drop would link it to. */
  readonly over: Session | null
}

interface Dragging extends LinkDragState {
  readonly right: number
  readonly off: boolean
}

export const DragContext = createContext<Dragging>({
  dragged: null,
  over: null,
  right: 0,
  off: true,
})

export function useDragParts(kind: 'card' | 'item' | 'chip', session: Session, disabled: boolean) {
  const { dragged } = useContext(DragContext)
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `${kind}:${session.id}`,
    data: { session: session.id },
    disabled,
  })
  const parts: DragParts = disabled
    ? {}
    : { drag: listeners, lifted: isDragging && dragged !== null, ref: setNodeRef }
  return parts
}

/** A card's part in it: how it is picked up, and whether it may take what is being dragged. */
export function useCardDrag(session: Session): DragParts & { drop?: 'open' | 'over' | undefined } {
  const { dragged, over, right, off } = useContext(DragContext)
  const parts = useDragParts('card', session, off || !mayDrag(session, right))
  const drop =
    dragged && takesLink(session, dragged) ? (over?.id === session.id ? 'over' : 'open') : undefined
  return { ...parts, drop }
}
