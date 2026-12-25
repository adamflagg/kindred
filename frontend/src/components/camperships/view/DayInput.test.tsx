/** The URL date box: a typed day is written on leaving the box or Enter, a day picked from the calendar at once. */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { passDay, pickDay, typeDay } from '../../../test/dayBox'
import { DayInput } from './DayInput'

const box = () => screen.getByLabelText<HTMLInputElement>('Day')
const type = (value: string) => typeDay(box(), value)
const pick = (value: string) => pickDay(box(), value)
/** What Chromium reports for a partly typed or partly erased date: an empty value with badInput set. */
const partlyTyped = (on: boolean) =>
  Object.defineProperty(box(), 'validity', { configurable: true, value: { badInput: on } })

function setup({ value = '2027-02-01', empties = false } = {}) {
  const onDay = vi.fn()
  const onEmpty = vi.fn()
  function Holder() {
    const [day, setDay] = useState(value)
    return (
      <>
        <DayInput
          aria-label="Day"
          value={day}
          onDay={(next) => {
            onDay(next)
            setDay(next)
          }}
          {...(empties ? { onEmpty } : {})}
        />
        <button type="button" onClick={() => setDay('2027-06-30')}>
          Elsewhere
        </button>
      </>
    )
  }
  render(<Holder />)
  return { onDay, onEmpty }
}

describe('DayInput', () => {
  it('holds a day while it is typed, and writes the last one on leaving the box', () => {
    const { onDay } = setup()
    // Typing 03/15/2027 over a whole day passes through these.
    for (const step of ['2027-03-01', '2027-03-15', '0002-03-15', '0202-03-15', '2027-03-15'])
      type(step)
    expect(onDay).not.toHaveBeenCalled()
    fireEvent.blur(box())
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
  })

  it('writes on Enter, once', () => {
    const { onDay } = setup()
    type('2027-03-15')
    fireEvent.keyDown(box(), { key: 'Enter' })
    fireEvent.blur(box())
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
  })

  it('goes back to the last date when a partly typed day is left', () => {
    const { onDay } = setup({ empties: true })
    type('')
    partlyTyped(true)
    fireEvent.blur(box())
    expect(box()).toHaveValue('2027-02-01')
    expect(onDay).not.toHaveBeenCalled()
  })

  it('goes back to the last date when it is emptied, unless the caller has a rule for it', () => {
    const { onDay } = setup()
    type('')
    fireEvent.blur(box())
    expect(box()).toHaveValue('2027-02-01')
    expect(onDay).not.toHaveBeenCalled()
  })

  it('tells a caller that has a rule for an emptied box', () => {
    const { onDay, onEmpty } = setup({ empties: true })
    type('')
    fireEvent.blur(box())
    expect(onEmpty).toHaveBeenCalledOnce()
    expect(onDay).not.toHaveBeenCalled()
  })

  it('shows the last date again when the rule for an emptied box keeps it', () => {
    const { onEmpty } = setup({ empties: true })
    type('')
    fireEvent.blur(box())
    expect(onEmpty).toHaveBeenCalledOnce()
    expect(box()).toHaveValue('2027-02-01')
  })

  it('refuses a day in no season (a year left half typed)', () => {
    const { onDay } = setup()
    type('0202-03-15')
    fireEvent.blur(box())
    expect(box()).toHaveValue('2027-02-01')
    expect(onDay).not.toHaveBeenCalled()
  })

  it('follows the date when it changes from elsewhere', () => {
    setup()
    type('2027-03-15')
    fireEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(box()).toHaveValue('2027-06-30')
  })

  it('writes a day picked from the calendar at once, and once', () => {
    const { onDay } = setup()
    pick('2027-03-15')
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
    fireEvent.blur(box())
    expect(onDay).toHaveBeenCalledOnce()
  })

  it('writes the day picked, not the days the arrow keys pass in the open calendar', () => {
    const { onDay } = setup()
    for (const day of ['2027-02-02', '2027-02-03']) passDay(box(), day)
    expect(onDay).not.toHaveBeenCalled()
    pick('2027-02-10')
    expect(onDay.mock.calls).toEqual([['2027-02-10']])
  })

  // The calendar takes the keyup of the key that opened it, so the box only ever sees the press.
  it.each([
    ['Space', { key: ' ' }],
    ['F4', { key: 'F4' }],
    ['Alt+Down', { key: 'ArrowDown', altKey: true }],
    ['Enter on the calendar icon', { key: 'Enter' }],
  ])('writes a picked day at once when %s opened the calendar', (_name, press) => {
    const { onDay } = setup()
    fireEvent.keyDown(box(), press)
    pick('2027-03-15')
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
  })

  it('writes a picked day at once after the box was left with Tab (its keyup goes to the next box)', () => {
    const { onDay } = setup()
    fireEvent.keyDown(box(), { key: 'Tab' })
    fireEvent.blur(box())
    pick('2027-03-15')
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
  })

  it('still waits for a day typed after one was picked', () => {
    const { onDay } = setup()
    pick('2027-03-15')
    type('2027-03-01')
    expect(onDay.mock.calls).toEqual([['2027-03-15']])
  })

  it('drops a day typed but not written when the last date is picked again', () => {
    const { onDay } = setup()
    type('2027-03-15')
    pick('2027-02-01')
    fireEvent.blur(box())
    expect(box()).toHaveValue('2027-02-01')
    expect(onDay).not.toHaveBeenCalled()
  })

  it("takes the calendar's Clear at once, by the caller's rule for no date", () => {
    const { onDay, onEmpty } = setup({ empties: true })
    pick('')
    expect(onEmpty).toHaveBeenCalledOnce()
    expect(onDay).not.toHaveBeenCalled()
  })

  it('goes back to the last date at once when the pick is no date or a day in no season', () => {
    const { onDay } = setup()
    for (const day of ['', '1999-03-15']) {
      pick(day)
      expect(box()).toHaveValue('2027-02-01')
    }
    expect(onDay).not.toHaveBeenCalled()
  })
})
