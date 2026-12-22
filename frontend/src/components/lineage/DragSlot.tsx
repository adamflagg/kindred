/** Where the page puts dragging on a panel item or a rail chip. The list itself knows nothing about the drag library. */
import type { ComponentType, HTMLAttributes, ReactNode } from 'react'
import type { PanelItem } from './panelItems'

export interface DragParts {
  /** What the drag library listens with. */
  readonly drag?: HTMLAttributes<HTMLElement> | undefined
  /** It is being dragged. */
  readonly lifted?: boolean
  readonly ref?: (el: HTMLElement | null) => void
}

export interface DragSlotProps {
  readonly item: PanelItem
  readonly children: (parts: DragParts) => ReactNode
}

/** A component, so it can call the drag library's hook for its one item. */
export type DragSlot = ComponentType<DragSlotProps>

/** Draws one item through the slot. Its parts count only where the item can be dragged and nothing is saving. */
export function WithDrag({
  item,
  saving,
  slot: Slot,
  children,
}: DragSlotProps & { readonly saving: boolean; readonly slot: DragSlot | undefined }) {
  if (!Slot) return children({})
  return <Slot item={item}>{(parts) => children(item.draggable && !saving ? parts : {})}</Slot>
}
