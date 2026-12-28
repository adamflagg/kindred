import { useEffect, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

import { trapTab } from './focusTrap'
import { acquireOverlayToken, isTopOverlay, releaseOverlayToken } from './modalStack'
import { KIT_BTN, KIT_BTN2, KIT_BTN_DANGER, KIT_POPEN_META } from './tokens'
import { useAnchoredOverlay } from './useAnchoredOverlay'

export interface ConfirmPopoverProps {
  isOpen: boolean
  anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
  message: string // also the dialog's aria-label, as today
  confirmLabel: string // the visible confirm word
  tone: 'approve' | 'decline'
  /** One sentence to know before confirming, under the message; the card is then 300px wide. */
  note?: string
  /** What goes with it, one line each, under the message; the card is then 300px wide. */
  items?: readonly string[]
  /** What the items are, on a line of its own above them: "This also changes:". */
  itemsLabel?: string
  /** One button per answer in place of the confirm button, for a question that isn't yes or no. Cancel then has the focus. */
  choices?: ReadonlyArray<{ readonly label: string; readonly onPick: () => void }>
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmPopover({
  isOpen,
  anchorRect,
  message,
  confirmLabel,
  tone,
  note,
  items = [],
  itemsLabel,
  choices = [],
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
  // Confirm, or Cancel when there are choices: Enter must not pick one of them by itself.
  const firstFocusRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isOpen) return

    const previouslyFocused = document.activeElement as HTMLElement | null
    firstFocusRef.current?.focus()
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
        width: items.length > 0 || note ? '300px' : choices.length > 0 ? '250px' : '220px',
      }}
    >
      <p
        className={
          items.length > 0 || note
            ? 'text-foreground mb-1 text-sm font-medium [overflow-wrap:anywhere]'
            : 'text-foreground mb-3 text-sm font-medium'
        }
      >
        {message}
      </p>
      {note && <p className={`${KIT_POPEN_META} mb-3`}>{note}</p>}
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
          ref={choices.length > 0 ? firstFocusRef : undefined}
          type="button"
          aria-label="Cancel"
          onClick={onCancel}
          className={KIT_BTN2}
        >
          Cancel
        </button>
        {choices.map((choice) => (
          <button
            key={choice.label}
            type="button"
            onClick={choice.onPick}
            className={tone === 'approve' ? KIT_BTN : KIT_BTN_DANGER}
          >
            {choice.label}
          </button>
        ))}
        {choices.length === 0 && (
          <button
            ref={firstFocusRef}
            type="button"
            aria-label="Confirm"
            onClick={onConfirm}
            className={tone === 'approve' ? KIT_BTN : KIT_BTN_DANGER}
          >
            {confirmLabel}
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}
