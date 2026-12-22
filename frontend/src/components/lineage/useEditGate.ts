/**
 * One edit at a time. Every control on the page sends through this, so two quick clicks, or a drop during a save, send
 * one. It opens again however the edit ends, and never hides a failure: whoever supplies `onEdit` reports its own.
 */
import { useRef, useState } from 'react'
import type { EditRequest } from './lineageIndex'

type OnEdit = (request: EditRequest) => Promise<void>

export function useEditGate(
  onEdit: OnEdit | undefined,
  saving: boolean,
  /** What to wait for before it asks: a small confirm would take a scroll of the page itself for a "no". */
  settle: () => Promise<void> | null
): {
  readonly edit: OnEdit | undefined
  /** An edit is on its way: every edit control is off. */
  readonly busy: boolean
} {
  const running = useRef(false)
  const [asked, setAsked] = useState(false)
  const busy = saving || asked

  const edit: OnEdit | undefined =
    onEdit &&
    (async (request) => {
      if (running.current || saving) return
      running.current = true
      setAsked(true)
      try {
        const scrolling = settle()
        if (scrolling) await scrolling
        await onEdit(request)
      } finally {
        running.current = false
        setAsked(false)
      }
    })
  return { edit, busy }
}
