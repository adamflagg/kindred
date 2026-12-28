import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import {
  ListPicker,
  ListPickerButton,
  ListPickerGroup,
  ListPickerHeading,
  ListPickerOption,
  ListPickerOptions,
  type ListPickerFace,
  type ListPickerOptionLook,
} from './ListPicker'
import {
  KIT_FIELD_SELECT,
  KIT_PICKER,
  KIT_PICKER_CHECK,
  KIT_PICKER_OPTION,
  KIT_PICKER_OPTIONS,
} from './tokens'

const sorted = (s: string) => s.split(/\s+/).filter(Boolean).sort()

/** [face, button classes, words span class (undefined = no class attribute), chevron classes] copied from today's call sites. */
const FACES_TODAY: Array<[ListPickerFace, string, string | undefined, string]> = [
  ['filter', 'listbox-button-compact', 'truncate', 'text-muted-foreground h-4 w-4 flex-shrink-0'],
  ['filterPlain', 'listbox-button-compact', undefined, 'text-muted-foreground h-4 w-4'],
  [
    'season',
    'listbox-button-compact disabled:cursor-wait disabled:opacity-50',
    undefined,
    'text-muted-foreground h-4 w-4',
  ],
  [
    // On the green band of a board (owner 2026-12-28, question 287).
    'band',
    'flex h-[22px] max-w-full cursor-pointer items-center gap-[7px] rounded-[7px] border border-white/22 bg-white/12 px-[7px] transition-colors outline-current text-white hover:bg-white/20 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-70 dark:border-white/22 dark:bg-white/12 dark:text-white dark:hover:bg-white/20',
    'min-w-0',
    'h-3.5 w-3.5 flex-shrink-0 text-white/80 dark:text-white/80',
  ],
  [
    'compare',
    'listbox-button font-medium',
    'truncate',
    'text-muted-foreground h-5 w-5 flex-shrink-0',
  ],
  [
    // Beside the write-in name field, so it is drawn as one (owner 2026-12-23, #3799).
    'row',
    `${KIT_FIELD_SELECT} flex items-center gap-2 text-left`,
    'min-w-0 flex-1 truncate',
    'text-muted-foreground h-4 w-4 flex-shrink-0',
  ],
  [
    'kitSeason',
    `${KIT_PICKER} disabled:cursor-wait`,
    undefined,
    'text-muted-foreground h-3.5 w-3.5',
  ],
]

const OPTION_LOOKS_TODAY: Array<[ListPickerOptionLook, string]> = [
  ['snug', 'listbox-option py-1.5'],
  ['roomy', 'listbox-option'],
  ['action', 'listbox-option text-primary border-border mt-1 border-t py-1.5 pt-2 font-medium'],
  [
    'draft',
    'listbox-option border-2 border-dashed border-amber-400 bg-amber-50/40 font-semibold dark:bg-amber-900/20',
  ],
  ['rich', 'listbox-option flex items-center gap-1.5 py-1.5'],
  ['kit', KIT_PICKER_OPTION],
]

function Harness({
  face = 'filter',
  look = 'snug',
  list = 'app',
  wrap,
  caption,
  muted,
  title,
  buttonClassName,
  listClassName,
  onPick,
}: {
  face?: ListPickerFace
  look?: ListPickerOptionLook
  list?: 'app' | 'kit'
  wrap?: boolean
  caption?: string
  muted?: boolean
  title?: string
  buttonClassName?: string
  listClassName?: string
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
      wrap={wrap}
      caption={caption}
    >
      <ListPickerButton
        face={face}
        muted={muted}
        title={title}
        aria-label="Fictional"
        className={buttonClassName}
      >
        {value}
      </ListPickerButton>
      <ListPickerOptions look={list} className={listClassName}>
        <ListPickerOption value="a" look={look} {...(title === undefined ? {} : { title })}>
          Emma Johnson
        </ListPickerOption>
        <ListPickerOption value="b" look={look} {...(muted ? { muted } : {})}>
          Liam Garcia
        </ListPickerOption>
        <ListPickerOption value="c" look={look} disabled>
          Olivia Chen
        </ListPickerOption>
      </ListPickerOptions>
    </ListPicker>
  )
}

describe('ListPicker', () => {
  it.each(FACES_TODAY)(
    'face %s draws today’s button, words and chevron',
    (face, button, words, chevron) => {
      render(<Harness face={face} />)
      const btn = screen.getByRole('button', { name: 'Fictional' })
      expect(sorted(btn.className)).toEqual(sorted(button))
      const span = btn.querySelector('span')!
      if (words === undefined) expect(span.hasAttribute('class')).toBe(false)
      else expect(sorted(span.className)).toEqual(sorted(words))
      const svg = btn.querySelector('svg')!
      const own = (svg.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((c) => c && !c.startsWith('lucide'))
      expect(own.sort()).toEqual(sorted(chevron))
    }
  )

  it('mutes the compare words when asked', () => {
    render(<Harness face="compare" muted />)
    const span = screen.getByRole('button', { name: 'Fictional' }).querySelector('span')!
    expect(sorted(span.className)).toEqual(sorted('truncate text-muted-foreground'))
  })

  it('wraps in a relative box by default and not when wrap is false', () => {
    const { container, rerender } = render(<Harness />)
    expect(container.firstElementChild).toHaveClass('relative')
    rerender(<Harness wrap={false} />)
    expect(container.firstElementChild?.tagName).toBe('BUTTON')
  })

  it('draws a caption as the listbox label, outside the relative box', () => {
    const { container } = render(<Harness caption="Compare From (Before)" />)
    const label = container.firstElementChild!
    expect(label.tagName).toBe('LABEL')
    expect(sorted(label.className)).toEqual(
      sorted('text-muted-foreground mb-2 block text-xs font-semibold tracking-wider uppercase')
    )
    expect(label.nextElementSibling).toHaveClass('relative')
    expect(screen.getByRole('button', { name: /Compare From/ })).toBeInTheDocument()
  })

  it('opens the app list with its width classes, and the kit list with KIT_PICKER_OPTIONS', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Harness listClassName="w-auto min-w-[180px]" />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    const app = screen.getByRole('listbox')
    expect(sorted(app.className)).toEqual(sorted('listbox-options w-auto min-w-[180px]'))
    unmount()
    render(<Harness list="kit" listClassName="ignored" />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    expect(sorted(screen.getByRole('listbox').className)).toEqual(sorted(KIT_PICKER_OPTIONS))
  })

  it.each(OPTION_LOOKS_TODAY)('option look %s carries today’s classes', async (look, classes) => {
    const user = userEvent.setup()
    render(<Harness look={look} />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    const option = screen.getByRole('option', { name: /Liam Garcia/ })
    expect(sorted(option.className)).toEqual(sorted(classes))
  })

  it('kit option ticks only the selected option', async () => {
    const user = userEvent.setup()
    render(<Harness look="kit" list="kit" />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    const ticks = document.querySelectorAll('[aria-hidden="true"]')
    const checks = Array.from(ticks).filter((t) => t.textContent === '✓')
    expect(checks).toHaveLength(1)
    expect(sorted(checks[0]!.className)).toEqual(sorted(KIT_PICKER_CHECK))
    expect(screen.getByRole('option', { name: /Emma Johnson/ })).toContainElement(
      checks[0] as HTMLElement
    )
  })

  it('muted appends text-muted-foreground; title is set only when given', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Harness muted title="closed" />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    expect(screen.getByRole('option', { name: /Liam Garcia/ })).toHaveClass('text-muted-foreground')
    expect(screen.getByRole('option', { name: /Emma Johnson/ })).toHaveAttribute('title', 'closed')
    expect(screen.getByRole('option', { name: /Liam Garcia/ }).hasAttribute('title')).toBe(false)
    unmount()
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Fictional' }).hasAttribute('title')).toBe(false)
  })

  it('a group is a labelled role=group with a rule, its label, then its options', () => {
    render(
      <ListPicker value="a" onChange={() => {}}>
        <ListPickerButton face="filter">a</ListPickerButton>
        <ListPickerOptions static>
          <ListPickerGroup id="grp-label" label="Quests">
            <ListPickerOption value="a">Emma Johnson</ListPickerOption>
          </ListPickerGroup>
        </ListPickerOptions>
      </ListPicker>
    )
    const group = screen.getByRole('group')
    expect(group).toHaveAttribute('aria-labelledby', 'grp-label')
    const [rule, label, option] = Array.from(group.children)
    expect(sorted(rule!.className)).toEqual(sorted('border-border my-1 border-t'))
    expect(label).toHaveAttribute('id', 'grp-label')
    expect(label!.textContent).toBe('Quests')
    expect(sorted(label!.className)).toEqual(
      sorted('text-muted-foreground px-3 py-1 text-[10px] font-semibold tracking-wider uppercase')
    )
    expect(option).toHaveAttribute('role', 'option')
  })

  it('a heading row carries the Draft Scenarios classes', () => {
    render(
      <ListPicker value="a" onChange={() => {}}>
        <ListPickerButton face="compare">a</ListPickerButton>
        <ListPickerOptions static>
          <ListPickerHeading>Draft Scenarios</ListPickerHeading>
        </ListPickerOptions>
      </ListPicker>
    )
    const heading = screen.getByText('Draft Scenarios')
    expect(sorted(heading.className)).toEqual(
      sorted(
        'text-muted-foreground border-border mt-1 border-t px-4 py-1.5 text-xs font-semibold tracking-wider uppercase'
      )
    )
  })

  it('picks: onChange gets the value; a disabled option cannot be picked', async () => {
    const user = userEvent.setup()
    const picked: string[] = []
    render(<Harness onPick={(v) => picked.push(v)} />)
    await user.click(screen.getByRole('button', { name: 'Fictional' }))
    await user.click(screen.getByRole('option', { name: /Olivia Chen/ }))
    expect(picked).toEqual([])
    await user.click(screen.getByRole('option', { name: /Liam Garcia/ }))
    expect(picked).toEqual(['b'])
  })
})
