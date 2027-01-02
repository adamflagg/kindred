/**
 * PickerMulti with `held` (Analytics' session picker, #3513): a click anywhere on a row adds or removes it, a row that
 * covers others ticks them all or clears them. The ticks count when the list closes, or by themselves once nothing was
 * clicked in the open list for 3 seconds (owner, 2027-01-01). Nothing ticked changes nothing, Esc drops what doesn't
 * count yet.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
/** What a row's box shows: ✓ ticked, – some of what it covers, nothing else. */
const shown = (option: HTMLElement) => {
  const box = within(option).getByTestId<HTMLInputElement>('tick')
  return box.checked ? '✓' : box.indeterminate ? '–' : ''
}
const tick = (name: string) => shown(row(name))
const ticks = () =>
  screen.getAllByRole('option').flatMap((o) => (shown(o) === '' ? [] : [o.textContent]))
const list = () => screen.queryByRole('listbox')

beforeEach(() => {
  changed.mockClear()
})

describe('PickerMulti, held', () => {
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

  it('takes a row away or adds it, and tells nobody while staff tick', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('First'))
    await userEvent.click(row('Group B'))
    expect(tick('Group A')).toBe('–')
    expect(tick('Third')).toBe('✓')
    expect(changed).not.toHaveBeenCalled()
    expect(button()).toHaveTextContent('2 picked')
    await userEvent.click(screen.getByText('elsewhere'))
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a2', 'b1'])
  })

  it.each([
    ['Tab', () => userEvent.tab()],
    ['its own button', () => userEvent.click(button())],
  ])('closes on %s the same way', async (_way, close) => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Everything'))
    await close()
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a1', 'a2', 'b1'])
  })

  it('takes a whole group away in one click', async () => {
    render(<Held start={['a1', 'a2', 'b1']} />)
    await userEvent.click(button())
    await userEvent.click(row('Group A'))
    await userEvent.click(screen.getByText('elsewhere'))
    expect(changed).toHaveBeenCalledExactlyOnceWith(['b1'])
  })

  it('says nothing changed when the ticks end where they began', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Third'))
    await userEvent.click(row('Third'))
    await userEvent.click(screen.getByText('elsewhere'))
    expect(changed).not.toHaveBeenCalled()
  })

  it('clears everything with a click on the heading, so the next click picks a single row', async () => {
    render(<Held />)
    await userEvent.click(button())
    await userEvent.click(row('Group A'))
    expect(ticks()).toEqual([])
    await userEvent.click(row('Second'))
    expect(ticks()).toEqual(['Everything', 'Group A2', 'Second'])
    await userEvent.click(screen.getByText('elsewhere'))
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

  it('changes nothing when it closes with nothing ticked', async () => {
    render(<Held start={['a1', 'a2', 'b1']} />)
    await userEvent.click(button())
    await userEvent.click(row('Everything'))
    expect(ticks()).toEqual([])
    // The button reads what closing now leaves
    expect(button()).toHaveTextContent('3 picked')
    expect(button()).toHaveAttribute('title', 'First, Second, Third')
    await userEvent.click(screen.getByText('elsewhere'))
    await waitFor(() => expect(list()).toBeNull())
    expect(changed).not.toHaveBeenCalled()
    await userEvent.click(button())
    expect(tick('Everything')).toBe('✓')
  })

  it('has its rows and nothing else: a tick and a name each, no words or button under them', async () => {
    render(<Held />)
    await userEvent.click(button())
    const open = screen.getByRole('listbox')
    expect(within(open).queryByRole('button')).toBeNull()
    // `data-label` keeps a bold name's room and is no text of its own
    expect(open.textContent).toBe('EverythingGroup A2FirstSecondGroup B1Third')
    expect(ticks()).toEqual(['Everything', 'Group A2', 'First', 'Second'])
    // Nor does the button widen it, which grows with each tick
    expect(open).not.toHaveClass('min-w-full')
  })

  it('ends on the screen in a low window', async () => {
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

describe('PickerMulti, held: the pause', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }

  it('reads the ticks 3 seconds after the last click, once, and the list stays open', async () => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    wait(2500)
    expect(changed).not.toHaveBeenCalled()
    await u.click(row('First'))
    wait(2500)
    expect(changed).not.toHaveBeenCalled()
    wait(600)
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a2', 'b1'])
    expect(list()).not.toBeNull()
    expect(ticks()).toEqual(['Everything', 'Group A2', 'Second', 'Group B1', 'Third'])
    wait(10_000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['scrolling', () => fireEvent.scroll(row('Third').parentElement as HTMLElement)],
    ['a button held down', () => fireEvent.pointerDown(row('First'))],
    ['typing', () => fireEvent.keyDown(screen.getByRole('listbox'), { key: 'S' })],
  ])('waits 3 seconds from %s in the list too', async (_what, use) => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    wait(2000)
    use()
    wait(2500)
    expect(changed).not.toHaveBeenCalled()
    wait(600)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('closing right after says nothing again, nor does a closed list later', async () => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    wait(3100)
    expect(changed).toHaveBeenCalledTimes(1)
    await u.click(screen.getByText('elsewhere'))
    wait(5000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('closing inside the pause reads at once, and the pause says nothing more', async () => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    await u.click(screen.getByText('elsewhere'))
    expect(changed).toHaveBeenCalledTimes(1)
    wait(5000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('says nothing for ticks that end where they began, in any order', async () => {
    const u = user()
    render(<Held start={['a2', 'a1']} />)
    await u.click(button())
    await u.click(row('First'))
    await u.click(row('First'))
    wait(5000)
    await u.click(screen.getByText('elsewhere'))
    expect(changed).not.toHaveBeenCalled()
  })

  it('reads nothing while nothing is ticked, and the next tick after it', async () => {
    const u = user()
    render(<Held start={['a1', 'a2', 'b1']} />)
    await u.click(button())
    await u.click(row('Everything'))
    wait(5000)
    expect(changed).not.toHaveBeenCalled()
    await u.click(row('Second'))
    wait(3100)
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a2'])
  })

  it('goes back to what it was when staff do, after the pause', async () => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    wait(3100)
    await u.click(row('Third'))
    wait(3100)
    expect(changed.mock.calls).toEqual([[['a1', 'a2', 'b1']], [['a1', 'a2']]])
  })

  it('Esc drops only the ticks the page does not show yet', async () => {
    const u = user()
    render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    wait(3100)
    await u.click(row('First'))
    await u.keyboard('{Escape}')
    await waitFor(() => expect(list()).toBeNull())
    wait(5000)
    expect(changed).toHaveBeenCalledExactlyOnceWith(['a1', 'a2', 'b1'])
    expect(button()).toHaveTextContent('3 picked')
  })

  it('a picker that is gone reads nothing', async () => {
    const u = user()
    const { unmount } = render(<Held />)
    await u.click(button())
    await u.click(row('Third'))
    unmount()
    wait(5000)
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('PickerMulti, held: the open list stays where it opened', () => {
  const at = { left: 400, top: 100 }
  beforeEach(() => {
    Object.assign(at, { left: 400, top: 100 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this === document.documentElement) return new DOMRect(0, 0, 1024, 768)
      return new DOMRect(at.left, at.top, 120, 30)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(130)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  })
  afterEach(() => vi.restoreAllMocks())
  const place = () => {
    const { left, top } = screen.getByRole('listbox').style
    return { left, top }
  }

  it('under its button, though the page behind it moves the button sideways', async () => {
    render(<Held />)
    await userEvent.click(button())
    expect(place()).toEqual({ left: '400px', top: '134px' })
    at.left = 330
    await userEvent.click(row('Third'))
    expect(place()).toEqual({ left: '400px', top: '134px' })
  })

  it('goes down with its button rather than cover it', async () => {
    render(<Held />)
    await userEvent.click(button())
    at.top = 120
    await userEvent.click(row('Third'))
    expect(place()).toEqual({ left: '400px', top: '154px' })
    // Back up again the list stays: it covers nothing
    at.top = 100
    await userEvent.click(row('Third'))
    expect(place()).toEqual({ left: '400px', top: '154px' })
  })
})
