import type { ComponentPropsWithoutRef } from 'react'

import { KIT_DATE } from '../../../kit/tokens'
import { isSeasonDay } from '../season/historyModel'
import { useDraftText } from './useDraftText'

/**
 * A date box over a day kept in the URL (or by the page). A browser fires `change` on every digit once the box holds a
 * whole day (typing 15 into 04/20 passes through 04/01), a typed year passes through 0002-…, 0020-…, 0202-…, and a
 * leading 0 or a Backspace reads '' (badInput), so nothing is written per change: writing would also reset the digits
 * the browser is still collecting. The day lands on leaving the box or Enter. Only a day in a season's year is kept
 * (I4); a half-edited one goes back to the last date. A box emptied on purpose goes back too, unless `onEmpty` says
 * what no date means on that page.
 *
 * A popover holding one must close on `click`, not `mousedown`: leaving the box comes with the press, and unmounting
 * it first would lose the day.
 */
export function DayInput({
  value,
  onDay,
  onEmpty,
  ...input
}: {
  /** The day kept now, or '' for none. */
  value: string
  onDay: (day: string) => void
  onEmpty?: () => void
} & Pick<ComponentPropsWithoutRef<'input'>, 'aria-label' | 'title' | 'disabled'>) {
  const [text, setText] = useDraftText(value)
  const commit = (box: HTMLInputElement) => {
    // A partly erased box reads '' too, but it is a half-edited day, not "no date".
    // Forced in the DOM: with '' on both sides React never rewrites the input's partial segments.
    if (box.validity.badInput) {
      box.value = value
      setText(value)
      return
    }
    if (text === value) return
    if (text === '' && onEmpty !== undefined) onEmpty()
    else if (isSeasonDay(text)) onDay(text)
    else setText(value)
  }
  return (
    <input
      {...input}
      type="date"
      className={KIT_DATE}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit(event.currentTarget)
      }}
    />
  )
}
