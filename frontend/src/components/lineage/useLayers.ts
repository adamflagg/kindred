/** Which session each layer over the book is open on (`BookLayers` draws them). */
import { useCallback, useState } from 'react'
import type { Session } from './lineageIndex'

export interface Layers {
  readonly historyId: string | null
  readonly pickId: string | null
  readonly more: { readonly id: string; readonly anchor: HTMLElement } | null
  readonly openHistory: (session: Session) => void
  readonly openPicker: (session: Session) => void
  /** Its button toggles it. */
  readonly toggleMore: (session: Session, anchor: HTMLElement) => void
  readonly setHistoryId: (id: string) => void
  readonly closeHistory: () => void
  readonly closePicker: () => void
  readonly closeMore: () => void
}

export function useLayers(): Layers {
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [pickId, setPickId] = useState<string | null>(null)
  const [more, setMore] = useState<Layers['more']>(null)
  return {
    historyId,
    pickId,
    more,
    openHistory: (s) => setHistoryId(s.id),
    openPicker: (s) => setPickId(s.id),
    toggleMore: (s, anchor) =>
      setMore((was) => (was?.anchor === anchor ? null : { id: s.id, anchor })),
    setHistoryId,
    closeHistory: useCallback(() => setHistoryId(null), []),
    closePicker: useCallback(() => setPickId(null), []),
    closeMore: useCallback(() => setMore(null), []),
  }
}
