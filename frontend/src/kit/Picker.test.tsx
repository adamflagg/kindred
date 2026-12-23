/**
 * Picker (design-language §3; kit .cf-picker / CF.picker / CF.pickerMulti): every select in
 * Camperships is this white stylized picker, a Headless UI Listbox. A toolbar picker is 26px at
 * 12.5px on card white; inside an editor (`size="field"`) it is 30px at 13.5px. A multi-choice
 * picker names its picks while they fit and counts them past that, with every name in the title.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Picker, PickerMulti } from './Picker'
import { multiPickerWords, type PickerOption } from './pickerWords'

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

  it('can be switched off', () => {
    render(<Picker label="Program" disabled value="all" options={PROGRAMS} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Program/ })).toBeDisabled()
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
