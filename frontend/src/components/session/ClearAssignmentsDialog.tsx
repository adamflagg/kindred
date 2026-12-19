import { DialogFrame } from '../../kit/DialogFrame'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

interface ClearAssignmentsDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
}

export default function ClearAssignmentsDialog({
  isOpen,
  onClose,
  onConfirm,
}: ClearAssignmentsDialogProps) {
  if (!isOpen) return null

  return (
    <DialogFrame variant="clear">
      <h2 className="font-display mb-4 text-xl font-bold">Clear All Assignments?</h2>
      <p className="text-muted-foreground mb-6">
        Are you sure you want to clear all assignments in this scenario? This action cannot be
        undone.
      </p>

      <div className="flex justify-end gap-3">
        <button onClick={onClose} className={BUTTON_LOOK.lodgeGhostPad}>
          Cancel
        </button>
        <button onClick={onConfirm} className={BUTTON_LOOK.dangerFillSm}>
          Clear Assignments
        </button>
      </div>
    </DialogFrame>
  )
}
