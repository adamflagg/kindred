import { useContext } from 'react'
import type { DragSlotProps } from './DragSlot'
import { DragContext, useDragParts } from './linkDragContext'

/** The list drops what this gives where an item cannot be dragged. */
export function ItemDrag({ item, children }: DragSlotProps) {
  const { off } = useContext(DragContext)
  return children(useDragParts('item', item.session, off || !item.draggable))
}
export function ChipDrag({ item, children }: DragSlotProps) {
  const { off } = useContext(DragContext)
  return children(useDragParts('chip', item.session, off || !item.draggable))
}
