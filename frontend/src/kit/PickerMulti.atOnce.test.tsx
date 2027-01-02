/**
 * PickerMulti with `held` and `atOnce` (the Campers list's session picker): the same rows and ticks as Analytics' one,
 * but the page already has what it filters, so every click counts at once: no pause, no waiting for the list to close.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PickerMulti } from './Picker'
import type { PickerOption } from './pickerWords'
import { KIT_PICKER } from './tokens'

const OPTIONS: ReadonlyArray<PickerOption<string>> = [
  { value: 'all', label: 'Everything', covers: ['a1', 'a2', 'b1'] },
  { value: 'a', label: 'Group A', level: 'heading', count: 2, covers: ['a1', 'a2'] },
  { value: 'a1', label: 'First', level: 'indent' },
  { value: 'a2', label: 'Second', level: 'indent' },
  { value: 'b', label: 'Group B', level: 'heading', count: 1, covers: ['b1'] },
  { value: 'b1', label: 'Third', level: 'indent' },
]
const changed = vi.fn()

function AtOnce() {
  const [values, setValues] = useState(['a1', 'a2', 'b1'])
  return (
    <PickerMulti
      label="Session"
      values={values}
      options={OPTIONS}
      held={{ face: (v) => `${String(v.length)} picked`, atOnce: true }}
      onChange={(v) => {
        changed(v)
        setValues(v)
      }}
    />
  )
}
const button = () => screen.getByRole('button', { name: /^Session/ })
const row = (name: string) => screen.getByRole('option', { name: new RegExp(`^.?${name}`) })

beforeEach(() => {
  changed.mockClear()
})

describe('PickerMulti, held, each tick at once', () => {
  it('tells the page every set of ticks as it is clicked, with the list still open', async () => {
    render(<AtOnce />)
    await userEvent.click(button())
    await userEvent.click(row('Group A'))
    expect(changed.mock.calls).toEqual([[['b1']]])
    await userEvent.click(row('Second'))
    expect(changed.mock.calls).toEqual([[['b1']], [['a2', 'b1']]])
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(changed).toHaveBeenCalledTimes(2)
    expect(button()).toHaveTextContent('2 picked')
  })

  it('keeps what was picked while nothing is ticked, so the next click picks a single one', async () => {
    render(<AtOnce />)
    await userEvent.click(button())
    await userEvent.click(row('Everything'))
    expect(changed).not.toHaveBeenCalled()
    expect(button()).toHaveTextContent('3 picked')
    await userEvent.click(row('First'))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a1'])
  })

  it("has the toolbar's own white button when it is not Analytics'", () => {
    render(<AtOnce />)
    expect(button().className).toBe(KIT_PICKER)
  })
})
