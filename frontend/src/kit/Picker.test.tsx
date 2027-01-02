/**
 * Picker (design-language §3; kit .cf-picker / CF.picker / CF.pickerMulti): every select in
 * Camperships is this white stylized picker, a Headless UI Listbox. A toolbar picker is 26px at
 * 12.5px on card white; inside an editor (`size="field"`) it is 30px at 13.5px. A multi-choice
 * picker names its picks while they fit and counts them past that, with every name in the title.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Picker, PickerMulti } from './Picker'
import { multiPickerWords, type PickerOption, type PinnedRow } from './pickerWords'

const PROGRAMS: ReadonlyArray<PickerOption<string>> = [
  { value: 'all', label: 'All' },
  { value: 'summer', label: 'Summer', group: 'Camp & Quest' },
  { value: 'quest', label: 'Quest', group: 'Camp & Quest' },
  { value: 'family', label: 'Family Camp', group: 'Weekend' },
]

function Single({ onChange = vi.fn() }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState('all')
  return (
    <Picker
      label="Program"
      value={value}
      options={PROGRAMS}
      onChange={(v) => {
        setValue(v)
        onChange(v)
      }}
    />
  )
}

describe('Picker (single)', () => {
  it('shows the picked label on a white, 26px, 12.5px button with a chevron', () => {
    render(<Single />)
    const button = screen.getByRole('button', { name: /Program/ })
    expect(button).toHaveTextContent('All')
    expect(button).toHaveClass('bg-card', 'h-[26px]', 'text-[12.5px]')
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('opens a white card list with group headings and a tick on the picked option', async () => {
    render(<Single />)
    await userEvent.click(screen.getByRole('button', { name: /Program/ }))
    const list = screen.getByRole('listbox')
    expect(list).toHaveClass('bg-card')
    expect(screen.getByText('Camp & Quest')).toBeInTheDocument()
    expect(screen.getByText('Weekend')).toBeInTheDocument()
    const picked = screen.getByRole('option', { name: /All/ })
    expect(picked).toHaveTextContent('✓')
    expect(screen.getByRole('option', { name: /Summer/ })).not.toHaveTextContent('✓')
  })

  it('picks an option and reads it on the button', async () => {
    const onChange = vi.fn()
    render(<Single onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /Program/ }))
    await userEvent.click(screen.getByRole('option', { name: /Family Camp/ }))
    expect(onChange).toHaveBeenCalledWith('family')
    expect(screen.getByRole('button', { name: /Program/ })).toHaveTextContent('Family Camp')
  })

  it('carries the picked label as the button title, so a cut label reads whole', () => {
    render(<Picker label="Program" value="family" options={PROGRAMS} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Program/ })).toHaveAttribute('title', 'Family Camp')
  })

  it('is 30px at 13.5px inside an editor (size="field")', () => {
    render(
      <Picker label="Program" size="field" value="all" options={PROGRAMS} onChange={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: /Program/ })).toHaveClass('h-[30px]', 'text-[13.5px]')
  })

  // Owner 10-10 (conformance gap 1): a name picker (household or camper names) fills its column in the
  // editor and cuts only beyond it; the other pickers stay compact, sized to what they hold.
  it('fills its column when asked (`fill`), the label cut only past it; compact otherwise', () => {
    const { rerender } = render(
      <Picker label="Program" size="field" fill value="all" options={PROGRAMS} onChange={vi.fn()} />
    )
    const button = screen.getByRole('button', { name: /Program/ })
    expect(button).toHaveClass('w-full', 'min-w-0', 'justify-between')
    expect(button.parentElement).toHaveClass('flex', 'w-full', 'min-w-0')
    expect(button.querySelector('span')).toHaveClass('truncate')
    rerender(
      <Picker label="Program" size="field" value="all" options={PROGRAMS} onChange={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: /Program/ })).not.toHaveClass('w-full')
    expect(screen.getByRole('button', { name: /Program/ }).parentElement).toHaveClass('inline-flex')
  })

  // Owner 12-28 (Forecast's weeks): the toolbar's `fill` is as wide as its box; only the one sized to its words is capped
  it('caps the toolbar picker at 220px, but not where it fills its box', () => {
    const { rerender } = render(
      <Picker label="Program" value="all" options={PROGRAMS} onChange={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: /Program/ })).toHaveClass('max-w-[220px]')
    rerender(<Picker label="Program" fill value="all" options={PROGRAMS} onChange={vi.fn()} />)
    const button = screen.getByRole('button', { name: /Program/ })
    expect(button).toHaveClass('h-[26px]', 'w-full')
    expect(button.className).not.toContain('max-w-')
  })

  it('can be switched off', () => {
    render(<Picker label="Program" disabled value="all" options={PROGRAMS} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Program/ })).toBeDisabled()
  })
})

// Forecast's week menu (question 260, owner 2026-12-27): the key dates stay in view under a list that scrolls.
describe('Picker with choices kept in view (`pinned`)', () => {
  const WEEKS: ReadonlyArray<PickerOption<string>> = [
    { value: 'w7', label: 'Week 7', group: 'December' },
    { value: 'w6', label: 'Week 6 (Opening)', group: 'December', short: 'Week 6' },
    { value: 'w5', label: 'Week 5', group: 'November' },
  ]
  const KEY: ReadonlyArray<PinnedRow<string>> = [
    { choices: [{ value: 'today', label: 'Today' }] },
    {
      label: 'Opening · Dec 3',
      choices: [
        { value: 'day1', label: 'Opening Day 1 · Dec 3', short: 'Day 1' },
        { value: 'w6', label: 'Week 6 (Opening)', short: 'Week 6' },
      ],
    },
    { choices: [{ value: 'final', label: 'Final' }] },
  ]

  function Weeks({ start = 'w7', weeks = WEEKS }: { start?: string; weeks?: typeof WEEKS }) {
    const [value, setValue] = useState(start)
    return <Picker label="Week" value={value} options={weeks} pinned={KEY} onChange={setValue} />
  }
  const face = () => screen.getByRole('button', { name: /^Week/ })
  const open = async () => {
    await userEvent.click(face())
    return screen.getByRole('listbox')
  }
  /** The list has faded out. */
  const closed = () => waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  /** The part of the list that scrolls. */
  const scroller = (list: HTMLElement) => list.querySelector<HTMLElement>('.overflow-y-auto')

  it('lists them under the options, outside the part that scrolls', async () => {
    render(<Weeks />)
    const list = await open()
    expect(screen.getAllByRole('option').map((o) => o.textContent.replace('✓', ''))).toEqual([
      'Week 7',
      'Week 6 (Opening)',
      'Week 5',
      'Today',
      'Day 1',
      'Week 6',
      'Final',
    ])
    expect(list).not.toHaveClass('overflow-auto')
    expect(scroller(list)).toHaveTextContent('Week 5')
    expect(scroller(list)).not.toHaveTextContent('Today')
  })

  it('puts the choices of a labelled row side by side, by their short names', async () => {
    render(<Weeks />)
    await open()
    const row = screen.getByText('Opening · Dec 3').parentElement!
    expect(within(row).getAllByRole('option')).toHaveLength(2)
    // The words the button will read are the choice's title and name
    const day = within(row).getByRole('option', { name: 'Opening Day 1 · Dec 3' })
    expect(day).toHaveTextContent('Day 1')
    await userEvent.click(day)
    expect(face()).toHaveTextContent('Opening Day 1 · Dec 3')
  })

  it('picks one, reads it on the button and ticks it', async () => {
    render(<Weeks />)
    await open()
    await userEvent.click(screen.getByRole('option', { name: 'Final' }))
    expect(face()).toHaveTextContent('Final')
    await closed()
    await open()
    expect(screen.getByRole('option', { name: /Final/ })).toHaveTextContent('✓')
  })

  it('ticks a choice in both places when it is in both', async () => {
    render(<Weeks start="w6" />)
    await open()
    const ticked = screen.getAllByRole('option').filter((o) => o.textContent.includes('✓'))
    expect(ticked.map((o) => o.textContent)).toEqual(['✓Week 6 (Opening)', '✓Week 6'])
  })

  it('goes from the last option on to them by key, and closes on Esc', async () => {
    render(<Weeks start="w5" />)
    await open()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(face()).toHaveTextContent('Today')
    await closed()
    await open()
    await userEvent.keyboard('{End}{Enter}')
    expect(face()).toHaveTextContent('Final')
    await closed()
    await open()
    await userEvent.keyboard('{Escape}')
    await closed()
  })

  describe('as it opens', () => {
    /** The scrolling part starts at 400 with `room` pixels of window below that; the rest is as tall as a row each. */
    const layout = (room: number) => {
      vi.stubGlobal('innerHeight', 400 + room)
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 400, 200, 300)
      )
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(26)
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(260)
    }
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('has the picked option in the middle of the part that scrolls', async () => {
      layout(600)
      render(<Weeks start="w5" />)
      expect(scroller(await open())?.scrollTop).toBe(900 - (260 - 26) / 2)
    })

    it.each([
      ['a tall window: no more than its own height', 600, '312px'],
      // 200 less the pinned part (26) and a margin (12)
      ['a low one: what is left above the pinned part', 200, '162px'],
      ['hardly any: a few rows all the same', 60, '104px'],
    ])('fits %s', async (_what, room, height) => {
      layout(room)
      render(<Weeks />)
      expect(scroller(await open())?.style.maxHeight).toBe(height)
    })
  })

  it('shows only them when there is nothing else to list', async () => {
    render(<Weeks start="today" weeks={[]} />)
    expect(scroller(await open())).toBeNull()
    expect(screen.getAllByRole('option')).toHaveLength(4)
  })
})

const GROUPS: ReadonlyArray<PickerOption<string>> = [
  { value: 'cq', label: 'Camp & Quest' },
  { value: 'tbm', label: 'TBM' },
  { value: 'wk', label: 'Weekend Programs' },
]

function Multi({ start = [] as string[] }) {
  const [values, setValues] = useState<string[]>(start)
  return (
    <PickerMulti
      label="Reporting group"
      values={values}
      options={GROUPS}
      noun="groups"
      none="Needs a group"
      onChange={setValues}
    />
  )
}

describe('PickerMulti (rev1: "the funds reporting group picker needs to support multi select")', () => {
  it('names the picks while they fit, else counts them; nothing picked reads its none words', () => {
    expect(multiPickerWords([], GROUPS, 'groups', 'Needs a group')).toBe('Needs a group')
    expect(multiPickerWords(['cq', 'tbm'], GROUPS, 'groups', 'Needs a group')).toBe(
      'Camp & Quest, TBM'
    )
    expect(multiPickerWords(['cq', 'tbm', 'wk'], GROUPS, 'groups', 'Needs a group')).toBe(
      '3 groups'
    )
  })

  it('draws a checkbox per option and stays open while staff check several', async () => {
    render(<Multi />)
    const button = screen.getByRole('button', { name: /Reporting group/ })
    expect(button).toHaveTextContent('Needs a group')
    await userEvent.click(button)
    await userEvent.click(screen.getByRole('option', { name: /Camp & Quest/ }))
    await userEvent.click(screen.getByRole('option', { name: /TBM/ }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    const boxes = within(screen.getByRole('listbox')).getAllByTestId<HTMLInputElement>('tick')
    expect(boxes.length).toBe(screen.getAllByRole('option').length)
    expect(boxes.filter((b) => b.checked)).toHaveLength(2)
    expect(button).toHaveTextContent('Camp & Quest, TBM')
    expect(button).toHaveAttribute('title', 'Camp & Quest, TBM')
  })

  it('counts past the room, with every name still in the title', () => {
    render(<Multi start={['cq', 'tbm', 'wk']} />)
    const button = screen.getByRole('button', { name: /Reporting group/ })
    expect(button).toHaveTextContent('3 groups')
    expect(button).toHaveAttribute('title', 'Camp & Quest, TBM, Weekend Programs')
  })
})

// Requests' Program picker (mock PROG_OPTS): a pool is a pickable bold heading, its programs indented.
describe('PickerMulti face words (Scenarios: "Columns · 5")', () => {
  it('reads the caller’s own words on the button, the picks still in the title', () => {
    render(
      <PickerMulti
        label="Columns"
        values={['cq', 'tbm']}
        options={GROUPS}
        noun="columns"
        none="Columns"
        faceText="Columns · 2"
        onChange={vi.fn()}
      />
    )
    const button = screen.getByRole('button', { name: /^Columns/ })
    expect(button).toHaveTextContent('Columns · 2')
    expect(button).toHaveAttribute('title', 'Camp & Quest, TBM')
  })
})

describe('Picker option levels', () => {
  it('draws a heading option bold and an indented one pushed in', async () => {
    render(
      <Picker
        label="Program"
        value="all"
        onChange={() => undefined}
        options={[
          { value: 'all', label: 'All programs' },
          { value: 'pool:cq', label: 'Camp & Quest', level: 'heading' },
          { value: 'summer', label: 'Summer', level: 'indent' },
        ]}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /Program/ }))
    expect(screen.getByRole('option', { name: /Camp & Quest/ })).toHaveClass('font-bold')
    expect(screen.getByRole('option', { name: /Summer/ }).style.paddingLeft).toBe('34px')
    expect(screen.getByRole('option', { name: /All programs/ })).not.toHaveClass('font-bold')
  })
})

// Analytics' session picker (PR 4, board 5 option i): a heading carries a count of what sits under it.
describe('Picker heading count', () => {
  it('writes the count on the heading row, after its label', async () => {
    render(
      <Picker
        label="Sessions"
        value="all"
        onChange={() => undefined}
        options={[
          { value: 'all', label: 'All Summer' },
          { value: 'camp', label: 'At Camp', level: 'heading', count: 7 },
          { value: 's1', label: 'Session 1', level: 'indent' },
        ]}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /Sessions/ }))
    const heading = screen.getByRole('option', { name: /At Camp/ })
    expect(heading).toHaveTextContent(/^At Camp7$/)
    expect(screen.getByText('7')).toHaveClass('text-muted-foreground', 'ml-auto', 'tabular-nums')
    // A plain option has no count (the picked one carries only its ✓).
    expect(screen.getByRole('option', { name: /All Summer/ })).toHaveTextContent(/^✓All Summer$/)
  })
})

describe('Picker analytics look (summer’s button at the Season picker’s compact size, a ~10-row list)', () => {
  function Analytics() {
    return (
      <Picker
        label="Sessions"
        value="all"
        onChange={() => undefined}
        look="analytics"
        faceText="All Summer · not used here"
        options={[{ value: 'all', label: 'All Summer' }]}
      />
    )
  }

  it('draws the .listbox-button face compact (14px, 10px side padding), not the kit face', () => {
    render(<Analytics />)
    const button = screen.getByRole('button', { name: /Sessions/ })
    expect(button).toHaveClass(
      'listbox-button',
      'px-2.5',
      'py-2',
      'text-sm',
      'font-medium',
      'disabled:cursor-not-allowed',
      'disabled:opacity-50'
    )
    expect(button).not.toHaveClass('min-w-[180px]')
    expect(button).not.toHaveClass('h-[26px]')
    expect(button).toHaveTextContent('All Summer · not used here')
  })

  it('opens a list 270px tall, otherwise the kit list', async () => {
    render(<Analytics />)
    await userEvent.click(screen.getByRole('button', { name: /Sessions/ }))
    const list = screen.getByRole('listbox')
    expect(list).toHaveClass('max-h-[270px]', 'bg-card')
    expect(list).not.toHaveClass('max-h-[260px]')
  })
})

describe('Picker: what `pinned` does not go with', () => {
  const props = { label: 'Week', value: 'all', options: PROGRAMS, onChange: () => undefined }

  // Checked by tsc: the analytics list scrolls as a whole, and a footnote's height is not kept in view
  it('refuses the analytics look and a footnote', () => {
    // @ts-expect-error pinned with look
    const look = <Picker {...props} pinned={[]} look="analytics" />
    // @ts-expect-error pinned with footnote
    const footnote = <Picker {...props} pinned={[]} footnote="Under the list" />
    expect([look, footnote]).toHaveLength(2)
  })
})

describe('Picker: notes and a footnote in the list (not choices)', () => {
  function WithNotes({ align }: { align?: 'end' }) {
    return (
      <Picker
        label="Length"
        value="all"
        onChange={() => undefined}
        look="analytics"
        {...(align ? { align } : {})}
        footnote="Compares with every 2026 session of the same length"
        options={[
          { value: 'all', label: 'All lengths', note: 'Each session compares with its own match' },
          { value: 'w1', label: '1 Week' },
        ]}
      />
    )
  }

  it('draws a muted note under its option and a muted footnote under a rule, neither a choice', async () => {
    render(<WithNotes />)
    await userEvent.click(screen.getByRole('button', { name: /Length/ }))
    expect(screen.getAllByRole('option')).toHaveLength(2)
    const note = screen.getByText('Each session compares with its own match')
    expect(note).toHaveClass('text-muted-foreground')
    expect(note).toHaveAttribute('role', 'presentation')
    expect(screen.getByRole('option', { name: /All lengths/ }).compareDocumentPosition(note)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    const foot = screen.getByText('Compares with every 2026 session of the same length')
    expect(foot).toHaveClass('text-muted-foreground')
    expect(foot.previousElementSibling).toHaveClass('border-t')
  })

  it('keyboard still walks the two options only', async () => {
    const user = userEvent.setup()
    render(<WithNotes />)
    await user.click(screen.getByRole('button', { name: /Length/ }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { name: /1 Week/ })).toHaveAttribute('data-focus')
  })

  it('opens from its right edge with align="end", so a list at the row end stays on the page', async () => {
    render(<WithNotes align="end" />)
    await userEvent.click(screen.getByRole('button', { name: /Length/ }))
    const list = screen.getByRole('listbox')
    expect(list).toHaveClass('right-0')
    expect(list).not.toHaveClass('left-0')
  })
})

describe('Picker placeholder', () => {
  it('reads the placeholder while the value matches no option', () => {
    render(
      <Picker
        label="Add a session"
        value=""
        placeholder="Add a session"
        options={PROGRAMS}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Add a session: Add a session' })).toHaveTextContent(
      'Add a session'
    )
  })
})

describe('Picker: a switched-off option (design rule 14: shown switched off, never hidden)', () => {
  it('draws a disabled option muted, so it reads as switched off beside the live ones', async () => {
    render(
      <Picker
        label="Session"
        value="twr"
        options={[
          { value: 'twr', label: 'Teen Winter Retreat' },
          { value: 'tli', label: 'Teen Leadership Institute · holds a request', disabled: true },
        ]}
        onChange={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /Session/ }))
    const off = await screen.findByRole('option', { name: /holds a request/ })
    expect(off).toHaveAttribute('aria-disabled', 'true')
    expect(off.className).toContain('data-[disabled]:text-muted-foreground')
    expect(off.className).toContain('data-[disabled]:cursor-default')
  })
})
