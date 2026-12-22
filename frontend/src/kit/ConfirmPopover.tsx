import { useEffect, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

import { trapTab } from './focusTrap'
import { acquireOverlayToken, isTopOverlay, releaseOverlayToken } from './modalStack'
import { KIT_POPEN_META } from './tokens'
import { useAnchoredOverlay } from './useAnchoredOverlay'

export interface ConfirmPopoverProps {
  isOpen: boolean
  anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
  message: string // also the dialog's aria-label, as today
  confirmLabel: string // the visible confirm word
  tone: 'approve' | 'decline'
  /** What goes with it, one line each, under the message; the card is then 300px wide. */
  items?: readonly string[]
  /** What the items are, on a line of its own above them: "This also changes:". */
  itemsLabel?: string
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmPopover({
  isOpen,
  anchorRect,
  message,
  confirmLabel,
  tone,
  items = [],
  itemsLabel,
  onConfirm,
  onCancel,
}: ConfirmPopoverProps): ReactElement | null {
  const { ref: popoverRef, position } = useAnchoredOverlay<HTMLDivElement>({
    open: isOpen,
    getAnchorRect: () => anchorRect,
    placement: 'below',
    // The old arithmetic's padding, kept so placement does not move.
    edge: 10,
  })
  const confirmButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isOpen) return

    const previouslyFocused = document.activeElement as HTMLElement | null
    confirmButtonRef.current?.focus()
    // kindred#2205: this popover portals independently of `ui/Modal`, so a
    // host rendering `<Modal><ConfirmPopover /></Modal>`
    // (`AllCamperRequestsModal.tsx`, `RequestReviewPanel.tsx`) has two
    // separate `document` Escape listeners. Only the topmost overlay acts.
    const token = acquireOverlayToken()

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (!isTopOverlay(token)) return
        onCancel()
      } else {
        trapTab(e, popoverRef.current)
      }
    }

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        onCancel()
      }
    }

    // The anchor rect is a click-time snapshot, so a scroll OUTSIDE the
    // popover still dismisses it rather than leave it floating orphaned. A
    // scroll INSIDE it (a scrollable body) is the popover's own and must not.
    function handleScroll(e: Event) {
      if (popoverRef.current && e.target instanceof Node && popoverRef.current.contains(e.target))
        return
      onCancel()
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('scroll', handleScroll, true)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('scroll', handleScroll, true)
      releaseOverlayToken(token)
      previouslyFocused?.focus()
    }
  }, [isOpen, onCancel, popoverRef])

  if (!isOpen) return null

  const isApprove = tone === 'approve'

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-modal="true"
      aria-label={message}
      className="bg-popover fixed z-[200] rounded-lg border p-3 shadow-lg"
      style={{
        top: `${String(position?.top ?? -9999)}px`,
        left: `${String(position?.left ?? -9999)}px`,
        width: items.length > 0 ? '300px' : '220px',
      }}
    >
      <p
        className={
          items.length > 0
            ? 'text-foreground mb-1 text-sm font-medium [overflow-wrap:anywhere]'
            : 'text-foreground mb-3 text-sm font-medium'
        }
      >
        {message}
      </p>
      {items.length > 0 && itemsLabel && <p className={`${KIT_POPEN_META} mb-0.5`}>{itemsLabel}</p>}
      {items.length > 0 && (
        <ul
          className={`${KIT_POPEN_META} mb-3 max-h-[50vh] list-disc space-y-1 overflow-y-auto pl-4 [overflow-wrap:anywhere]`}
        >
          {items.map((item, i) => (
            <li key={`${String(i)}:${item}`}>{item}</li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          aria-label="Cancel"
          onClick={onCancel}
          className="text-muted-foreground hover:bg-muted rounded px-3 py-1.5 text-xs font-medium transition-colors"
        >
          Cancel
        </button>
        <button
          ref={confirmButtonRef}
          type="button"
          aria-label="Confirm"
          onClick={onConfirm}
          className={
            isApprove
              ? 'bg-forest-600 hover:bg-forest-700 dark:bg-forest-700 dark:hover:bg-forest-600 rounded px-3 py-1.5 text-xs font-medium text-white transition-colors'
              : 'rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600'
          }
        >
          {confirmLabel}
        </button>
      </div>
    </div>,
    document.body
  )
}
