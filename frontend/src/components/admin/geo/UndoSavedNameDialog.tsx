/** Asks once before a saved choice about a name is undone, and says what that changes and when. */
import { useId, useRef } from 'react'
import { Undo2 } from 'lucide-react'
import { Card } from '../../../kit/CardSurface'
import { DialogHead } from '../../../kit/DialogHead'
import { Modal } from '../../../kit/Modal'
import { KIT_BTN, KIT_BTN2 } from '../../../kit/tokens'
import { movedOn, useUndoSavedName } from '../../../hooks/useGeoSavedNames'
import type { SavedNameItem } from '../../../types/api-generated'
import { undoWords } from './savedNameWords'

interface UndoSavedNameDialogProps {
  item: SavedNameItem
  onClose: () => void
}

export function UndoSavedNameDialog({ item, onClose }: UndoSavedNameDialogProps) {
  const titleId = useId()
  const undoRef = useRef<HTMLButtonElement>(null)
  const undo = useUndoSavedName()
  const words = undoWords(item)

  const handleUndo = () => {
    undo.mutate(item, {
      onSuccess: onClose,
      onError: (error) => {
        if (movedOn(error)) onClose()
      },
    })
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      closeDisabled={undo.isPending}
      noPadding
      size="md"
      closeAlign="top"
      ariaLabelledBy={titleId}
      initialFocusRef={undoRef}
      header={
        <DialogHead titleId={titleId} title={words.title} icon={Undo2} tone="note">
          {words.what}
        </DialogHead>
      }
      footer={
        <div className="border-border mx-5 mt-4 flex items-center justify-end gap-2 border-t pt-3 pb-4">
          <button type="button" className={KIT_BTN2} onClick={onClose} disabled={undo.isPending}>
            Cancel
          </button>
          <button
            ref={undoRef}
            type="button"
            className={KIT_BTN}
            onClick={handleUndo}
            disabled={undo.isPending}
          >
            {undo.isPending ? 'Undoing...' : 'Undo'}
          </button>
        </div>
      }
    >
      <div className="max-h-[calc(100vh-230px)] space-y-3 overflow-y-auto px-5 pt-3.5 text-[13px] leading-[1.45] [overflow-wrap:anywhere]">
        {words.changes.map((change) => (
          <Card key={change.when} surface="paper" pad="3">
            <p className="font-semibold">{change.when}</p>
            <ul className="mt-1 list-disc space-y-1 pl-[17px]">
              {change.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
        ))}
        <ul className="text-muted-foreground list-disc space-y-1 pl-[17px]">
          {words.also.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
