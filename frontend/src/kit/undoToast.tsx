/* eslint-disable react-refresh/only-export-components -- the toast's body is a private component beside the function that shows it */
import { useRef, useState } from 'react'

import toast from './toast'

/** One fixed id: a newer undo toast replaces the older instead of stacking. */
const UNDO_TOAST_ID = 'kit-undo-toast'
/** A fresh key per call, so a replacing toast mounts a new body (its Undo is not spent). */
let shown = 0

function UndoBody({ message, onUndo }: { readonly message: string; readonly onUndo: () => void }) {
  const [spent, setSpent] = useState(false)
  const once = useRef(false)
  return (
    <span className="flex items-center gap-3">
      <span>{message}</span>
      <button
        type="button"
        disabled={spent}
        className="bg-primary text-primary-foreground box-border h-5 flex-none cursor-pointer rounded-md px-2.5 text-xs leading-4 font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => {
          if (once.current) return
          once.current = true
          setSpent(true)
          onUndo()
          toast.dismiss(UNDO_TOAST_ID)
        }}
      >
        Undo
      </button>
    </span>
  )
}

/**
 * A toast with an Undo button (design-language: Undo toast). One toast at a time; the Undo button
 * disables itself on its first click, so a double click undoes once.
 */
export function showUndoToast({
  message,
  onUndo,
  ms = 5000,
}: {
  readonly message: string
  readonly onUndo: () => void
  readonly ms?: number
}): void {
  shown += 1
  toast(<UndoBody key={shown} message={message} onUndo={onUndo} />, {
    id: UNDO_TOAST_ID,
    duration: ms,
  })
}
