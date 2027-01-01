/**
 * PickerMulti read when it closes (`held`; Analytics' session picker, #3513, owner's look 1): a click anywhere on a row
 * adds or removes it, a row that covers others ticks them all or clears them, nothing ticked changes nothing, Esc drops the ticks.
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

function Held({ start = ['a1', 'a2'] }: { start?: string[] }) {
  const [values, setValues] = useState(start)
  return (
    <>
      <PickerMulti
        label="Sessions"
        look="analytics"
        values={values}
        options={OPTIONS}
        held={{ face: (v) => `${String(v.length)} picked` }}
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
const ticks = () =>
  screen
    .getAllByRole('option')
    .map((o) => o.textContent)
    .flatMap((words) => (/^[✓–]/.test(words) ? [words.slice(1)] : []))
const list = () => screen.queryByRole('listbox')

beforeEach(() => {
  changed.mockClear()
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

  it('clears everything with a click on the heading, so the next click picks a single row', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Group A'))
    expect(ticks()).toEqual([])
    await userEvent.click(row('Second'))
    expect(ticks()).toEqual(['Everything', 'Group A2', 'Second'])
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a2'])
  })

  it('goes from one row to another: untick, tick, close', async () => {
    render(<Held start={['a1']} />)
    await userEvent.click(button())
    await userEvent.click(row('First'))
    await userEvent.click(row('Third'))
    await userEvent.click(screen.getByText('elsewhere'))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['b1'])
  })

  it.each(['Done', 'elsewhere'])(
    'changes nothing when it closes with nothing ticked (%s), and says so before',
    async (way) => {
      render(<Held start={['a1', 'a2', 'b1']} />)
      await userEvent.click(button())
      expect(screen.getByText('Click rows to add or remove.')).toBeInTheDocument()
      await userEvent.click(row('Everything'))
      expect(ticks()).toEqual([])
      expect(screen.getByText('Tick one, or nothing changes.')).toBeInTheDocument()
      // The button reads what closing now leaves
      expect(button()).toHaveTextContent('3 picked')
      expect(button()).toHaveAttribute('title', 'First, Second, Third')
      await userEvent.click(screen.getByText(way))
      await waitFor(() => expect(list()).toBeNull())
      expect(changed).not.toHaveBeenCalled()
      await userEvent.click(button())
      expect(tick('Everything')).toBe('✓')
      expect(screen.getByText('Click rows to add or remove.')).toBeInTheDocument()
    }
  )

  it('has nothing on a row but its tick and its name, and its foot does not widen the list', async () => {
    render(<Held />)
    await userEvent.click(button())
    for (const option of screen.getAllByRole('option'))
      expect(within(option).queryByRole('button')).toBeNull()
    expect(screen.getByText('Click rows to add or remove.').parentElement).toHaveClass(
      'w-0',
      'min-w-full'
    )
    // Nor does the button, which grows with each tick
    expect(screen.getByRole('listbox')).not.toHaveClass('min-w-full')
  })

  it('keeps its foot on the screen in a low window', async () => {
    const box = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(40, 230, 120, 30))
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(610)
    vi.stubGlobal('innerHeight', 700)
    try {
      render(<Held />)
      await userEvent.click(button())
      // Under the button (260) and its gap of 4, and 8 clear of the window's foot
      expect(screen.getByRole('listbox').style.maxHeight).toBe('428px')
    } finally {
      vi.unstubAllGlobals()
      box.mockRestore()
      height.mockRestore()
    }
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
