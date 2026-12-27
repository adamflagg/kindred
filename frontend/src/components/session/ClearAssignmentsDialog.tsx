import { DialogFrame } from '../../kit/DialogFrame'
import { KIT_BTN2, KIT_BTN_DANGER } from '../../kit/tokens'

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
        <button onClick={onClose} className={KIT_BTN2}>
          Cancel
        </button>
        <button onClick={onConfirm} className={KIT_BTN_DANGER}>
          Clear Assignments
        </button>
      </div>
    </DialogFrame>
  )
}
