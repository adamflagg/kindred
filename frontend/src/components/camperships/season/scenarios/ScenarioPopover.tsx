import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

import { MenuPanel } from '../../../../kit/MenuPanel'
import { useOverlayEscape } from '../../../../hooks/useOverlayEscape'

/**
 * One popover, anchored under its trigger (§S5 A, E, H): Esc or a click outside closes it. The trigger toggles on
 * its own click, so a press on it is not "outside". The caller keeps one open at a time.
 * It holds a kit EditorForm (§24): the editor is the card, so the shell draws only the float.
 */
export function ScenarioPopover({
  open,
  onClose,
  anchor,
  align = 'left',
  width,
  testId,
  children,
}: {
  open: boolean
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
  align?: 'left' | 'right'
  width?: number
  testId: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useOverlayEscape(open, onClose)
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (ref.current?.contains(target) || anchor.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open, onClose, anchor])
  if (!open) return null
  return (
    <MenuPanel
      ref={ref}
      data-testid={testId}
      variant="scenario-editor"
      align={align}
      {...(width === undefined ? {} : { style: { width: `${String(width)}px` } })}
    >
      {children}
    </MenuPanel>
  )
}
