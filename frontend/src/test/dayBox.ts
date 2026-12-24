/**
 * What Chrome fires on a date box, for tests (jsdom has no calendar, and `fireEvent.change` alone says nothing about
 * keys). Measured: each typed digit is keydown, `input`, `change`, keyup; a day picked from the calendar is `input` then
 * `change` with no key on the box; the arrow keys inside the open calendar fire `input` alone for each day they pass.
 */
import { fireEvent } from '@testing-library/react'

/** One digit typed (or erased) that leaves the box reading `day`. */
export function typeDay(box: HTMLElement, day: string) {
  fireEvent.keyDown(box, { key: '1' })
  pickDay(box, day)
  fireEvent.keyUp(box, { key: '1' })
}

/** `day` picked from the calendar; '' is the calendar's own Clear. */
export function pickDay(box: HTMLElement, day: string) {
  passDay(box, day)
  fireEvent.change(box)
}

/** `day` passed with the arrow keys in the open calendar, not picked. */
export function passDay(box: HTMLElement, day: string) {
  fireEvent.input(box, { target: { value: day } })
}
