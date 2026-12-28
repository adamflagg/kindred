/**
 * Segmented (design-language §18; kit .cf-seg / CF.seg): every single-choice view filter is the
 * grey segmented well, 26px, its buttons 12px/500, primary fill when on, and a choice's count inside
 * its own segment ("All 16", "Needs a group 0").
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Info } from 'lucide-react'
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

  it('gives a choice its tour name, for a tour that opens it', () => {
    render(
      <Segmented
        label="Show"
        value="a"
        options={[
          { value: 'a', label: 'A', tour: 'show-a' },
          { value: 'b', label: 'B' },
        ]}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('data-tour', 'show-a')
    expect(screen.getByRole('button', { name: 'B' })).not.toHaveAttribute('data-tour')
  })

  it('writes a count over a thousand with its comma, as every count in the app', () => {
    render(
      <Segmented
        label="Show"
        value="all"
        options={[{ value: 'all', label: 'All', count: 1350 }]}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'All 1,350' })).toBeInTheDocument()
  })

  it('draws a dash for a count nobody knows, never 0', () => {
    render(
      <Segmented
        label="Show"
        value={null}
        options={[{ value: 'all', label: 'All', count: null }]}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'All —' })).toBeInTheDocument()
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
    // The `disabled:` form: every choice is `cursor-pointer`, and that outranks a plain `cursor-not-allowed`.
    expect(off).toHaveClass('opacity-45', 'disabled:cursor-not-allowed')
    await userEvent.click(off)
    expect(onChange).not.toHaveBeenCalled()
  })

  // C2 of the switch family (#3800): what the captured pick-one switches needed of the one strip.
  describe('what the other modules pick with', () => {
    it('fills nothing when nothing is picked yet, or the pick was taken back', () => {
      render(<Segmented label="Show" value={null} options={CHOICES} onChange={vi.fn()} />)
      for (const button of screen.getAllByRole('button')) {
        expect(button).toHaveAttribute('aria-pressed', 'false')
        expect(button).not.toHaveClass('bg-primary')
      }
    })

    it('reports a click on the picked choice too, so a page can take the pick back', async () => {
      const onChange = vi.fn()
      render(<Segmented label="Show" value="all" options={CHOICES} onChange={onChange} />)
      await userEvent.click(screen.getByRole('button', { name: 'All 16' }))
      expect(onChange).toHaveBeenCalledWith('all')
    })

    it('takes its name from a caption already on the page', () => {
      render(
        <>
          <span id="cap">Category</span>
          <Segmented
            label="Show"
            labelledBy="cap"
            value="all"
            options={CHOICES}
            onChange={vi.fn()}
          />
        </>
      )
      const well = screen.getByRole('group', { name: 'Category' })
      expect(well).toHaveAttribute('aria-labelledby', 'cap')
      expect(well).not.toHaveAttribute('aria-label')
    })

    // Parse Analysis: the one source a camper has is picked and has nothing to switch to.
    it('keeps the picked choice at full strength when it cannot be clicked', () => {
      render(
        <Segmented
          label="Source"
          value="prod"
          options={[
            { value: 'debug', label: 'Debug', disabled: true },
            { value: 'prod', label: 'Prod', disabled: true },
          ]}
          onChange={vi.fn()}
        />
      )
      const picked = screen.getByRole('button', { name: 'Prod' })
      expect(picked).toBeDisabled()
      expect(picked).toHaveClass('bg-primary', 'disabled:cursor-not-allowed')
      expect(picked).not.toHaveClass('opacity-45')
      expect(screen.getByRole('button', { name: 'Debug' })).toHaveClass('opacity-45')
    })

    it('grows a second row instead of overflowing when it may wrap', () => {
      const { rerender } = render(
        <Segmented label="Show" value="all" options={CHOICES} onChange={vi.fn()} wrap />
      )
      const well = () => screen.getByRole('group', { name: 'Show' })
      expect(well()).toHaveClass('min-h-[26px]', 'flex-wrap', 'max-w-full')
      expect(well()).not.toHaveClass('h-[26px]')
      rerender(<Segmented label="Show" value="all" options={CHOICES} onChange={vi.fn()} />)
      expect(well()).toHaveClass('h-[26px]')
      expect(well()).not.toHaveClass('flex-wrap')
    })

    // index.css makes every button 44px tall on a phone: a strip held at 26px let them hang over the page.
    it('grows around its taller buttons on a phone, and wraps before the edge of the screen', () => {
      render(<Segmented label="Show" value="all" options={CHOICES} onChange={vi.fn()} />)
      expect(screen.getByRole('group', { name: 'Show' })).toHaveClass(
        'max-sm:h-auto',
        'max-sm:max-w-full',
        'max-sm:flex-wrap'
      )
    })

    it('draws an icon before the label, in its own colour until the choice is picked', () => {
      const options = [
        { value: 'a', label: 'Popular', icon: Info, iconTone: 'text-pink-500' },
        { value: 'b', label: 'A-Z', icon: Info, iconTone: 'text-pink-500' },
      ] as const
      render(<Segmented label="Sort" value="a" options={options} onChange={vi.fn()} />)
      const icon = (name: string) => screen.getByRole('button', { name }).querySelector('svg')
      expect(icon('Popular')).toHaveClass('h-3.5', 'w-3.5')
      expect(icon('Popular')).not.toHaveClass('text-pink-500')
      expect(icon('A-Z')).toHaveClass('text-pink-500')
    })

    it('draws an icon and its count alone, named by the label it does not print', () => {
      render(
        <Segmented
          label="Need"
          value={null}
          options={[{ value: 'power', label: 'Needs power', icon: Info, iconOnly: true, count: 4 }]}
          onChange={vi.fn()}
        />
      )
      const button = screen.getByRole('button', { name: 'Needs power' })
      expect(button.textContent.trim()).toBe('4')
      expect(button.querySelector('span')).not.toHaveClass('opacity-75')
    })

    // Three icon filters beside Youngest and Oldest: with counts of 10 and up the row must still fit the
    // 292px Unplaced list.
    it('holds an icon and its count closer than a worded choice', () => {
      render(
        <Segmented
          label="Need"
          value={null}
          options={[
            { value: 'power', label: 'Needs power', icon: Info, iconOnly: true, count: 24 },
            { value: 'reg', label: 'Adult Reg', icon: Info, count: 24 },
          ]}
          onChange={vi.fn()}
        />
      )
      const icon = screen.getByRole('button', { name: 'Needs power' })
      expect(icon).toHaveClass('px-1.5', 'h-5')
      expect(icon).not.toHaveClass('px-2.5')
      expect(screen.getByRole('button', { name: 'Adult Reg' })).toHaveClass('px-2.5')
    })

    it('draws a choice of several parts as a bold name, then its details', () => {
      render(
        <Segmented
          label="Version"
          value="r1"
          options={[
            { value: 'r1', label: 'Round 1', details: ['Mar 9', '$1,200'] },
            { value: 'now', label: 'Current', details: [] },
          ]}
          onChange={vi.fn()}
        />
      )
      const picked = screen.getByRole('button', { name: /Round 1/ })
      expect(picked.querySelector('b')).toHaveTextContent('Round 1')
      expect([...picked.querySelectorAll('span')].map((s) => s.textContent)).toEqual([
        'Mar 9',
        '$1,200',
      ])
    })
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
        '<div role="group" aria-label="Show" class="border-border box-border inline-flex h-[26px] flex-none gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 dark:bg-[color-mix(in_oklab,var(--color-muted)_35%,transparent)] max-sm:h-auto max-sm:max-w-full max-sm:flex-wrap"><button type="button" aria-pressed="true" class="inline-flex h-5 cursor-pointer items-center rounded-md px-2.5 text-xs leading-4 font-medium whitespace-nowrap bg-primary text-primary-foreground ">All <span class="ml-[3px] tabular-nums opacity-75">3</span></button><button type="button" aria-pressed="false" class="inline-flex h-5 cursor-pointer items-center rounded-md px-2.5 text-xs leading-4 font-medium whitespace-nowrap text-muted-foreground hover:text-foreground bg-transparent ">Other</button></div>'
      )
    })
  })
})
