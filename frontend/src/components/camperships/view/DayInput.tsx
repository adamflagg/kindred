import { useEffect, useEffectEvent, useRef } from 'react'
import type { ComponentPropsWithoutRef, KeyboardEvent } from 'react'

import { KIT_DATE } from '../../../kit/tokens'
import { isSeasonDay } from '../season/historyModel'
import { useDraftText } from './useDraftText'

/** Keys that open the calendar instead of editing the day. It takes their keyup, so the box only sees them go down. */
const opensCalendar = (event: KeyboardEvent) =>
  event.altKey || event.key === ' ' || event.key === 'Enter' || event.key === 'F4'

/**
 * A date box over a day kept in the URL (or by the page). A browser fires `change` on every digit once the box holds a
 * whole day (typing 15 into 04/20 passes through 04/01), a typed year passes through 0002-…, 0020-…, 0202-…, and a
 * leading 0 or a Backspace reads '' (badInput), so nothing is written per digit: writing would also reset the digits
 * the browser is still collecting. A typed day lands on leaving the box or Enter. A day picked from the calendar is
 * whole already, so it lands at once (owner 2026-12-23): it is the `change` that comes with no key down on the box.
 * Only a day in a season's year is kept (I4); a half-edited one goes back to the last date. A box emptied on purpose
 * goes back too, unless `onEmpty` says what no date means on that page.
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
  const ref = useRef<HTMLInputElement>(null)
  const typing = useRef(false)
  const commit = (box: HTMLInputElement) => {
    const day = box.value
    // A partly erased box reads '' too, but it is a half-edited day, not "no date".
    // Forced in the DOM: with '' on both sides React never rewrites the input's partial segments.
    if (box.validity.badInput) {
      box.value = value
      setText(value)
      return
    }
    if (day === value) return
    if (isSeasonDay(day)) {
      onDay(day)
      return
    }
    // The day kept shows again: `onEmpty` may leave it as it was, and a new one arrives with `value`.
    setText(value)
    if (day === '') onEmpty?.()
  }
  // The browser's own `change`: React's onChange is its `input`, which also fires for every day the arrow keys pass in
  // the open calendar.
  const onNativeChange = useEffectEvent((box: HTMLInputElement) => {
    if (!typing.current) commit(box)
  })
  useEffect(() => {
    const box = ref.current
    if (box === null) return
    const onChange = () => onNativeChange(box)
    box.addEventListener('change', onChange)
    return () => box.removeEventListener('change', onChange)
  }, [])
  return (
    <input
      {...input}
      ref={ref}
      type="date"
      className={KIT_DATE}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => {
        typing.current = false
        commit(event.currentTarget)
      }}
      onKeyDown={(event) => {
        typing.current = !opensCalendar(event)
        if (event.key === 'Enter') commit(event.currentTarget)
      }}
      onKeyUp={() => {
        typing.current = false
      }}
    />
  )
}
