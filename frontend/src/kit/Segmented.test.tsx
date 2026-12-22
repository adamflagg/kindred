/**
 * Segmented (design-language §18; kit .cf-seg / CF.seg): every single-choice view filter is the
 * grey segmented well, 26px, its buttons 12px/500, primary fill when on, and a choice's count inside
 * its own segment ("All 16", "Needs a group 0").
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Segmented } from './Segmented'

const CHOICES = [
  { value: 'all', label: 'All', count: 16 },
  { value: 'group', label: 'Needs a group', count: 0 },
  { value: 'none', label: 'No funder yet' },
] as const

describe('Segmented', () => {
  it('draws a 26px tinted well with each count inside its segment', () => {
    render(<Segmented label="Show" value="all" options={CHOICES} onChange={vi.fn()} />)
    const well = screen.getByRole('group', { name: 'Show' })
    expect(well).toHaveClass('h-[26px]')
    expect(screen.getByRole('button', { name: 'All 16' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs a group 0' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'No funder yet' })).toBeInTheDocument()
  })

  // The button is a flex box, so the space between the label and its count is dropped: the mock's
  // `.ct { margin-left: 3px }` is what keeps "All 16" from reading "All16".
  it('sets each count 3px off its label, since a flex button drops the space', () => {
    render(<Segmented label="Show" value="all" options={CHOICES} onChange={vi.fn()} />)
    const count = screen.getByRole('button', { name: 'All 16' }).querySelector('span')
    expect(count).toHaveClass('ml-[3px]')
  })

  it('fills the picked segment with primary and marks it pressed', () => {
    render(<Segmented label="Show" value="group" options={CHOICES} onChange={vi.fn()} />)
    const on = screen.getByRole('button', { name: 'Needs a group 0' })
    expect(on).toHaveClass('bg-primary')
    expect(on).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'All 16' })).not.toHaveClass('bg-primary')
  })

  it('reports the choice clicked', async () => {
    const onChange = vi.fn()
    render(<Segmented label="Show" value="all" options={CHOICES} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'No funder yet' }))
    expect(onChange).toHaveBeenCalledWith('none')
  })

  it('carries a title on a choice that has one', () => {
    render(
      <Segmented
        label="Round"
        value="r1"
        options={[{ value: 'r1', label: 'R1', title: 'Round 1' }]}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'R1' })).toHaveAttribute('title', 'Round 1')
  })

  // Approved final mock reports-statistics.html (seg): a choice can be off, its title saying why.
  it('draws a disabled choice off, says why in its title, and never reports it', async () => {
    const onChange = vi.fn()
    render(
      <Segmented
        label="Round"
        value="all"
        options={[
          { value: 'r1', label: 'R1', disabled: true, title: 'Every round is a column here' },
          { value: 'all', label: 'All' },
        ]}
        onChange={onChange}
      />
    )
    const off = screen.getByRole('button', { name: 'R1' })
    expect(off).toBeDisabled()
    expect(off).toHaveAttribute('title', 'Every round is a column here')
    expect(off).toHaveClass('opacity-45', 'cursor-not-allowed')
    await userEvent.click(off)
    expect(onChange).not.toHaveBeenCalled()
  })

  describe('flagged', () => {
    it('draws the second, amber count with its title', () => {
      render(
        <Segmented
          label="Show"
          value="a"
          options={[
            { value: 'a', label: 'All', count: 9, flagged: { count: 2, title: '2 to link' } },
            { value: 'b', label: 'Other', count: 1 },
          ]}
          onChange={vi.fn()}
        />
      )
      const flag = screen.getByTitle('2 to link')
      expect(flag).toHaveTextContent('2')
      expect(screen.getAllByTitle(/to link/)).toHaveLength(1)
    })

    it('draws nothing at 0', () => {
      render(
        <Segmented
          label="Show"
          value="a"
          options={[{ value: 'a', label: 'All', flagged: { count: 0, title: 'none to link' } }]}
          onChange={vi.fn()}
        />
      )
      expect(screen.queryByTitle('none to link')).toBeNull()
      expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument()
    })

    it('renders options without it exactly as before', () => {
      // The markup this part drew before `flagged` existed, pinned as a literal.
      const { container } = render(
        <Segmented
          label="Show"
          value="a"
          options={[
            { value: 'a', label: 'All', count: 3 },
            { value: 'b', label: 'Other' },
          ]}
          onChange={vi.fn()}
        />
      )
      expect(container.innerHTML).toBe(
        '<div role="group" aria-label="Show" class="border-border box-border inline-flex h-[26px] flex-none gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 dark:bg-[color-mix(in_oklab,var(--color-muted)_35%,transparent)]"><button type="button" aria-pressed="true" class="inline-flex h-5 cursor-pointer items-center rounded-md px-2.5 text-xs leading-4 font-medium whitespace-nowrap bg-primary text-primary-foreground ">All <span class="ml-[3px] tabular-nums opacity-75">3</span></button><button type="button" aria-pressed="false" class="inline-flex h-5 cursor-pointer items-center rounded-md px-2.5 text-xs leading-4 font-medium whitespace-nowrap text-muted-foreground hover:text-foreground bg-transparent ">Other</button></div>'
      )
    })
  })
})
