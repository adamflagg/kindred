import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import {
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
  type ListPickerFace,
} from './ListPicker'
import { KIT_FIELD_SELECT, KIT_PICKER_CHECK, KIT_PICKER_OPTION, KIT_PICKER_OPTIONS } from './tokens'

const sorted = (s: string) => s.split(/\s+/).filter(Boolean).sort()

/** [face, button classes, words span class, chevron classes]. */
const FACES_TODAY: Array<[ListPickerFace, string, string, string]> = [
  [
    // On the green band of a board (owner 2026-12-28, question 287).
    'band',
    'flex h-[22px] max-w-full cursor-pointer items-center gap-[7px] rounded-[7px] border border-white/22 bg-white/12 px-[7px] transition-colors outline-current text-white hover:bg-white/20 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-70 dark:border-white/22 dark:bg-white/12 dark:text-white dark:hover:bg-white/20',
    'min-w-0',
    'h-3.5 w-3.5 flex-shrink-0 text-white/80 dark:text-white/80',
  ],
  [
    // Beside the write-in name field, so it is drawn as one (owner 2026-12-23, #3799).
    'row',
    `${KIT_FIELD_SELECT} flex items-center gap-2 text-left`,
    'min-w-0 flex-1 truncate',
    'text-muted-foreground h-4 w-4 flex-shrink-0',
  ],
]

function Harness({
  face = 'band',
  onPick,
}: {
  face?: ListPickerFace
  onPick?: (v: string) => void
}) {
  const [value, setValue] = useState('a')
  return (
    <ListPicker
      value={value}
      onChange={(v) => {
        setValue(v)
        onPick?.(v)
      }}
    >
      <ListPickerButton face={face} aria-label="Fictional">
        {value}
      </ListPickerButton>
      <ListPickerOptions>
        <ListPickerOption value="a">Emma Johnson</ListPickerOption>
        <ListPickerOption value="b">Liam Garcia</ListPickerOption>
        <ListPickerOption value="new" look="action">
          + New
        </ListPickerOption>
      </ListPickerOptions>
    </ListPicker>
  )
}

describe('ListPicker', () => {
  it.each(FACES_TODAY)(
    'face %s draws its button, words and chevron',
    (face, button, words, chevron) => {
      render(<Harness face={face} />)
      const btn = screen.getByRole('button', { name: 'Fictional' })
      expect(sorted(btn.className)).toEqual(sorted(button))
      expect(sorted(btn.querySelector('span')!.className)).toEqual(sorted(words))
      const own = (btn.querySelector('svg')!.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((c) => c && !c.startsWith('lucide'))
      expect(own.sort()).toEqual(sorted(chevron))
    }
  )

  it("opens Picker's white list with Picker's rows, and ticks only the selected one", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    expect(sorted(screen.getByRole('listbox').className)).toEqual(sorted(KIT_PICKER_OPTIONS))
    const liam = screen.getByRole('option', { name: 'Liam Garcia' })
    expect(sorted(liam.className)).toEqual(sorted(KIT_PICKER_OPTION))
    const ticks = screen.getAllByText('✓')
    expect(ticks).toHaveLength(1)
    expect(sorted(ticks[0]!.className)).toEqual(sorted(KIT_PICKER_CHECK))
    expect(screen.getByRole('option', { name: 'Emma Johnson' })).toContainElement(ticks[0]!)
  })

  it('stands the action row under a rule', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    const action = screen.getByRole('option', { name: '+ New' })
    expect(action).toHaveClass('text-primary', 'font-medium')
    expect(action.previousElementSibling).toHaveClass('border-t')
  })

  it('picks: onChange gets the value', async () => {
    const user = userEvent.setup()
    const picked: string[] = []
    render(<Harness onPick={(v) => picked.push(v)} />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    await user.click(screen.getByRole('option', { name: /Liam Garcia/ }))
    expect(picked).toEqual(['b'])
  })
})
