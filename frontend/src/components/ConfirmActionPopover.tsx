import { ConfirmPopover } from '../kit/ConfirmPopover'

// The popover's behaviour and look live in `kit/ConfirmPopover`; this file keeps the request-review words.
export interface ConfirmActionPopoverProps {
  isOpen: boolean
  anchorRect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
  action: 'approve' | 'decline'
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmActionPopover({
  isOpen,
  anchorRect,
  action,
  onConfirm,
  onCancel,
}: ConfirmActionPopoverProps) {
  const isApprove = action === 'approve'
  return (
    <ConfirmPopover
      isOpen={isOpen}
      anchorRect={anchorRect}
      message={isApprove ? 'Approve this request?' : 'Decline this request?'}
      confirmLabel={isApprove ? 'Approve' : 'Decline'}
      tone={action}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
