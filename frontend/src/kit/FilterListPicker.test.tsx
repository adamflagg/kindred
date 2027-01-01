/**
 * The list picker staff type into (kindred#2892): closed it is a `ListPicker`, open its box takes
 * the typing and the matches are listed underneath. Fictional names only.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import {
  FilterListPicker,
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
  type FilterListChoice,
} from './ListPicker'

const CHOICES: FilterListChoice[] = [
  { value: 'emma', label: 'Emma Johnson' },
  { value: 'liam', label: 'Liam Garcia' },
  { value: 'crew', label: 'Kitchen crew · Fern 1', alsoMatch: ['Olivia Chen'], detail: '2 beds' },
]

function Harness({ start = '', onPick }: { start?: string; onPick?: (v: string) => void }) {
  const [value, setValue] = useState(start)
  return (
    <FilterListPicker
      face="row"
      aria-label="Fictional"
      className="w-56"
      placeholder="Choose somebody…"
      noMatch="Nobody matches"
      value={value}
      choices={CHOICES}
      onChange={(v) => {
        setValue(v)
        onPick?.(v)
      }}
    />
  )
}

const button = () => screen.getByRole('button', { name: 'Fictional' })
const box = () => screen.getByRole('combobox', { name: 'Fictional' })
const listed = () => screen.getAllByRole('option').map((option) => option.textContent)

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button())
}

describe('FilterListPicker', () => {
  it('closed, draws exactly what ListPicker draws', () => {
    const { container, unmount } = render(<Harness start="liam" />)
    // The box typing goes into waits, hidden, over the words.
    expect(container.querySelector('input')).not.toBeVisible()
    const looks = (root: Element) =>
      [root.firstElementChild!, ...root.querySelectorAll('button, button *')].map((el) => [
        el.tagName,
        el.getAttribute('class'),
        el.childElementCount === 0 ? el.textContent : null,
      ])
    const mine = looks(container)
    unmount()
    const { container: today } = render(
      <div className="relative">
        <ListPicker value="liam" onChange={() => {}}>
          <ListPickerButton face="row" aria-label="Fictional" className="w-56">
            Liam Garcia
          </ListPickerButton>
          <ListPickerOptions>
            <ListPickerOption value="liam">Liam Garcia</ListPickerOption>
          </ListPickerOptions>
        </ListPicker>
      </div>
    )
    expect(mine).toEqual(looks(today))
  })

  it('opens ready to type, with the empty choice and every choice listed', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(button()).toHaveTextContent('Choose somebody…')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    await open(user)
    expect(box()).toHaveFocus()
    expect(box()).toHaveValue('')
    expect(listed()).toEqual([
      'Choose somebody…',
      'Emma Johnson',
      'Liam Garcia',
      'Kitchen crew · Fern 12 beds',
    ])
  })

  it('narrows to the choices holding what is typed, anywhere in the name and in any case', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await open(user)
    await user.keyboard('GARC')
    expect(listed()).toEqual(['Liam Garcia'])
  })

  it('matches the other names a choice goes by, but not its grey detail', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await open(user)
    await user.keyboard('olivia')
    expect(listed()).toEqual(['Kitchen crew · Fern 12 beds'])
    await user.clear(box())
    await user.keyboard('beds')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('says so when nothing matches', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await open(user)
    await user.keyboard('zzz')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByText('Nobody matches')).toBeInTheDocument()
  })

  it('clearing what was typed lists everybody again and keeps the pick', async () => {
    const user = userEvent.setup()
    const picked: string[] = []
    render(<Harness start="liam" onPick={(v) => picked.push(v)} />)
    await open(user)
    await user.keyboard('em')
    await user.clear(box())
    expect(listed()).toHaveLength(4)
    await user.keyboard('{Escape}')
    expect(picked).toEqual([])
    expect(button()).toHaveTextContent('Liam Garcia')
  })

  it('Enter picks the first match, and the next opening starts with an empty box', async () => {
    const user = userEvent.setup()
    const picked: string[] = []
    render(<Harness onPick={(v) => picked.push(v)} />)
    await open(user)
    await user.keyboard('chen{Enter}')
    expect(picked).toEqual(['crew'])
    expect(button()).toHaveTextContent('Kitchen crew · Fern 1')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    await open(user)
    expect(box()).toHaveValue('')
    expect(listed()).toHaveLength(4)
  })

  it('a click picks, the empty choice included', async () => {
    const user = userEvent.setup()
    const picked: string[] = []
    render(<Harness start="emma" onPick={(v) => picked.push(v)} />)
    await open(user)
    await user.click(screen.getByRole('option', { name: 'Choose somebody…' }))
    expect(picked).toEqual([''])
    expect(button()).toHaveTextContent('Choose somebody…')
  })

  it('is reached with Tab, opened with Enter, and hands focus back when it closes', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.tab()
    expect(button()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(box()).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(button()).toHaveFocus()
  })

  it('leaves the pick alone on Tab, as ListPicker does, whatever row is lit', async () => {
    const picks: string[] = []
    const user = userEvent.setup()
    render(<Harness start="liam" onPick={(v) => picks.push(v)} />)
    await open(user)
    await user.hover(screen.getByRole('option', { name: 'Emma Johnson' }))
    await user.tab()
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveFocus()
    await open(user)
    await user.keyboard('emma')
    await user.tab()
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveFocus()
    expect(picks).toEqual([])
    expect(button()).toHaveTextContent('Liam Garcia')
    // And the next pick still counts, by mouse alone too.
    await open(user)
    await user.click(screen.getByRole('option', { name: 'Emma Johnson' }))
    expect(picks).toEqual(['emma'])
  })

  it.each([
    ['jose', 'José Garcia'],
    ['emma johnson', 'Emma R. Johnson'],
  ])(
    'finds "%s" in %s: accents and what sits between the words do not matter',
    async (typed, name) => {
      const user = userEvent.setup()
      render(
        <FilterListPicker
          face="row"
          aria-label="Fictional"
          placeholder="Choose somebody…"
          noMatch="Nobody matches"
          value=""
          choices={['José Garcia', 'Emma R. Johnson'].map((label) => ({ value: label, label }))}
          onChange={() => {}}
        />
      )
      await open(user)
      await user.keyboard(typed)
      expect(listed()).toEqual([name])
    }
  )
})
