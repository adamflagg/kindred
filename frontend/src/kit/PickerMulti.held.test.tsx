/**
 * PickerMulti read when it closes (`held`; Analytics' session picker, #3513, owner's look 1): a click anywhere on a row
 * adds or removes it, a row that covers others ticks them all, "only" leaves one, the last can't go, Esc drops the ticks.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PickerMulti } from './Picker'
import type { PickerOption } from './pickerWords'

const OPTIONS: ReadonlyArray<PickerOption<string>> = [
  { value: 'all', label: 'Everything', covers: ['a1', 'a2', 'b1'] },
  { value: 'a', label: 'Group A', level: 'heading', count: 2, covers: ['a1', 'a2'] },
  { value: 'a1', label: 'First', level: 'indent' },
  { value: 'a2', label: 'Second', level: 'indent' },
  { value: 'b', label: 'Group B', level: 'heading', count: 1, covers: ['b1'] },
  { value: 'b1', label: 'Third', level: 'indent' },
]
const changed = vi.fn()
const only = vi.fn()

function Held({ start = ['a1', 'a2'] }: { start?: string[] }) {
  const [values, setValues] = useState(start)
  return (
    <>
      <PickerMulti
        label="Sessions"
        look="analytics"
        values={values}
        options={OPTIONS}
        held={{ face: (v) => `${String(v.length)} picked`, onOnly: only }}
        onChange={(v) => {
          changed(v)
          setValues(v)
        }}
      />
      <p>elsewhere</p>
    </>
  )
}
const button = () => screen.getByRole('button', { name: /^Sessions/ })
const row = (name: string) => screen.getByRole('option', { name: new RegExp(`^.?${name}`) })
const tick = (name: string) => within(row(name)).getByTestId('tick').textContent
const list = () => screen.queryByRole('listbox')

beforeEach(() => {
  changed.mockClear()
  only.mockClear()
})

describe('PickerMulti, held until it closes', () => {
  it('names every pick in the title, and with no row of its own picked says what the button says', () => {
    const { unmount } = render(<Held />)
    expect(button()).toHaveAttribute('title', 'First, Second')
    unmount()
    render(<Held start={['a']} />)
    expect(button()).toHaveAttribute('title', '1 picked')
  })

  it('ticks every row picked, a row whose own are all ticked, and marks one with some', async () => {
    render(<Held />)
    await userEvent.click(button())
    expect(tick('First')).toBe('✓')
    expect(tick('Second')).toBe('✓')
    expect(tick('Third')).toBe('')
    expect(tick('Group A')).toBe('✓')
    expect(tick('Group B')).toBe('')
    expect(tick('Everything')).toBe('–')
  })

  it('takes a row away or adds it, and tells nobody until the list closes', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('First'))
    await userEvent.click(row('Group B'))
    expect(tick('Group A')).toBe('–')
    expect(tick('Third')).toBe('✓')
    expect(changed).not.toHaveBeenCalled()
    expect(button()).toHaveTextContent('2 picked')
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a2', 'b1'])
  })

  it('closes on a click elsewhere the same way', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Everything'))
    await userEvent.click(screen.getByText('elsewhere'))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a1', 'a2', 'b1'])
  })

  it('takes a whole group away in one click', async () => {
    render(<Held start={['a1', 'a2', 'b1']} />)
    await userEvent.click(button())
    await userEvent.click(row('Group A'))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['b1'])
  })

  it('says nothing changed when the ticks end where they began', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Third'))
    await userEvent.click(row('Third'))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(changed).not.toHaveBeenCalled()
  })

  it('keeps the last one, and says why', async () => {
    render(<Held start={['a1']} />)
    await userEvent.click(button())
    expect(screen.getByText('Click rows to add or remove.')).toBeInTheDocument()
    await userEvent.click(row('First'))
    expect(tick('First')).toBe('✓')
    expect(screen.getByText('One has to stay picked.')).toBeInTheDocument()
    await userEvent.click(row('Second'))
    expect(screen.queryByText('One has to stay picked.')).toBeNull()
  })

  it('leaves just one with "only", in one click', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Third'))
    await userEvent.click(within(row('Second')).getByRole('button', { name: 'only' }))
    expect(only).toHaveBeenCalledExactlyOnceWith('a2')
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).not.toHaveBeenCalled()
  })

  it('drops the ticks on Esc', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Third'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).not.toHaveBeenCalled()
    expect(button()).toHaveTextContent('2 picked')
    await userEvent.click(button())
    expect(tick('Third')).toBe('')
  })

  it('reads the ticks after an Esc pressed on the closed button', async () => {
    render(<Held />)
    button().focus()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(button())
    await userEvent.click(row('Third'))
    await userEvent.click(screen.getByText('elsewhere'))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a1', 'a2', 'b1'])
  })
})
