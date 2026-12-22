import type { HTMLAttributes } from 'react'

/** Spread on a wrapper: a press inside it belongs to its own buttons, never to the drag. */
export const NO_DRAG = { 'data-no-drag': '' } as const

/**
 * A drag library's listeners, deaf to a press inside `NO_DRAG`. The event itself goes on: stopping it would also
 * keep it from the document, where an open menu waits for a press outside it.
 */
export function dragFrom(
  drag: HTMLAttributes<HTMLElement> | undefined
): HTMLAttributes<HTMLElement> | undefined {
  if (!drag) return undefined
  return Object.fromEntries(
    Object.entries(drag).map(([key, value]: [string, unknown]) => [
      key,
      typeof value === 'function'
        ? (e: { target: EventTarget }) => {
            if (!(e.target as Element).closest('[data-no-drag]')) (value as (e: unknown) => void)(e)
          }
        : value,
    ])
  )
}
