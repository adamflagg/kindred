/** The URL date box: a day is written on leaving the box or Enter, never while it is typed. */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { DayInput } from './DayInput'

const box = () => screen.getByLabelText<HTMLInputElement>('Day')
const type = (value: string) => fireEvent.change(box(), { target: { value } })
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
})
