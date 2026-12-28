import { ConfirmPopover } from '../kit/ConfirmPopover'
import type { AgeAnswer } from './requestEditableHelpers'

// The popover's behaviour and look live in `kit/ConfirmPopover`; this file keeps the request-review words.
export interface ConfirmActionPopoverProps {
  isOpen: boolean
  anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
  action: 'approve' | 'decline'
  /** The request says neither older nor younger, so Approve asks which: one button for each. */
  asksAge?: boolean
  /** What the nightly sync will do to it once approved (`useNightlyDeclines`). */
  warning?: string | undefined
  onConfirm: (age?: AgeAnswer) => void
  onCancel: () => void
}

export function ConfirmActionPopover({
  isOpen,
  anchorRect,
  action,
  asksAge = false,
  warning,
  onConfirm,
  onCancel,
}: ConfirmActionPopoverProps) {
  const isApprove = action === 'approve'
  const asks = isApprove && asksAge
  return (
    <ConfirmPopover
      isOpen={isOpen}
      anchorRect={anchorRect}
      message={
        asks
          ? 'Approve as older or younger?'
          : isApprove
            ? 'Approve this request?'
            : 'Decline this request?'
      }
      confirmLabel={isApprove ? 'Approve' : 'Decline'}
      tone={action}
      {...(isApprove && warning && { items: [warning] })}
      {...(asks && {
        choices: [
          { label: 'Older', onPick: () => onConfirm('older') },
          { label: 'Younger', onPick: () => onConfirm('younger') },
        ],
      })}
      onConfirm={() => onConfirm()}
      onCancel={onCancel}
    />
  )
}
