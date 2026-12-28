import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import { SnapshotDateSelector } from './SnapshotDateSelector'
import { pickedWeek, pickWeek, weekMenu } from '../../test/forecastWeekMenu'
import type { ForecastPoint, WeekOption } from '../../types/forecast'

function weekOption(overrides: Partial<WeekOption> = {}): WeekOption {
  return {
    week_number: 5,
    day_offset: 35,
    label: 'Week 5 · Nov 19',
    is_today: false,
    ...overrides,
  }
}

const show = (weekOptions: WeekOption[], point: ForecastPoint = null) => {
  const onPointChange = vi.fn()
  const menu = (at: ForecastPoint) => (
    <SnapshotDateSelector point={at} onPointChange={onPointChange} weekOptions={weekOptions} />
  )
  const { container, rerender } = render(menu(point))
  return { container, onPointChange, at: (next: ForecastPoint) => rerender(menu(next)) }
}

describe('SnapshotDateSelector', () => {
  const weekOptions: WeekOption[] = [
    weekOption({
      week_number: 22,
      day_offset: 154,
      label: 'Week 22 (Today)',
      is_today: true,
    }),
    weekOption({ week_number: 21, day_offset: 147, label: 'Week 21 · Mar 2' }),
    weekOption({ week_number: 20, day_offset: 140, label: 'Week 20 · Feb 23' }),
  ]

  it('renders nothing when no week options available', () => {
    expect(show([]).container.firstChild).toBeNull()
  })

  it('shows today option as default selection', async () => {
    show(weekOptions)
    expect(await pickedWeek()).toBe('Week 22 (Today)')
  })

  // Owner 12-28: at 220px the box cut labels like "Week 1 · Nov 12–18 (Priority Reg)"
  it('stands in a box wide enough for its longest label, which the button fills', async () => {
    show(weekOptions)
    const button = await weekMenu()
    expect(button.parentElement?.parentElement).toHaveClass('w-[284px]')
    expect(button).toHaveClass('w-full')
    expect(button.className).not.toContain('max-w-')
  })

  it('calls onPointChange with day_offset when week selected', async () => {
    const { onPointChange } = show(weekOptions)
    await pickWeek('Week 21 · Mar 2')
    expect(onPointChange).toHaveBeenCalledWith(147)
  })

  it('calls onPointChange with null when Today selected', async () => {
    const { onPointChange } = show(weekOptions, 147)
    await pickWeek('Week 22 (Today)')
    expect(onPointChange).toHaveBeenCalledWith(null)
  })

  it('shows selected day offset as current value', async () => {
    show(weekOptions, 147)
    expect(await pickedWeek()).toBe('Week 21 · Mar 2')
  })

  it('defaults to first historical option when no today option and no point is picked', async () => {
    show([
      weekOption({ week_number: 41, day_offset: 286, label: 'Week 41 · Aug 13–19' }),
      weekOption({ week_number: 40, day_offset: 279, label: 'Week 40 · Aug 6–12' }),
    ])
    // Should show first historical option, not a broken __today__ value
    expect(await pickedWeek()).toBe('Week 41 · Aug 13–19')
  })

  // An opening's Day 1 can fall on the same registration day as a week's end, so the day can't be its value
  it('tells Day 1 of an opening from the week that ends the same day', async () => {
    const { onPointChange, at } = show([
      weekOption({ label: 'Week 3 (Today)', day_offset: 15, week_number: 3, is_today: true }),
      weekOption({
        label: 'Early Day 1 · Mar 8',
        day_offset: 6,
        week_number: 1,
        opening: 'early',
      }),
      weekOption({ label: 'Week 1 · Mar 3–9', day_offset: 6, week_number: 1 }),
    ])
    await pickWeek('Early Day 1 · Mar 8')
    expect(onPointChange).toHaveBeenLastCalledWith('early')
    await pickWeek('Week 1 · Mar 3–9')
    expect(onPointChange).toHaveBeenLastCalledWith(6)

    at('early')
    expect(await pickedWeek()).toContain('Early Day 1')
    at(6)
    expect(await pickedWeek()).toContain('Week 1')
  })

  it('a past season with nothing picked shows its last week, not Day 1 of an opening', async () => {
    show([
      weekOption({ label: 'Open Day 1 · Mar 16', day_offset: 15, opening: 'open' }),
      weekOption({ label: 'Week 41 · Aug 13–19', day_offset: 286, week_number: 41 }),
    ])
    expect(await pickedWeek()).toBe('Week 41 · Aug 13–19')
  })

  it('picks Final by name, not by its day', async () => {
    const { onPointChange, at } = show(
      [
        weekOption({ label: 'Week 41 · Aug 13–19', day_offset: 286, week_number: 41 }),
        weekOption({
          label: 'Final',
          day_offset: 410,
          week_number: 41,
          is_final: true,
        }),
      ],
      286
    )
    await pickWeek('Final')
    expect(onPointChange).toHaveBeenLastCalledWith('final')

    at('final')
    expect(await pickedWeek()).toBe('Final')
  })
})

// Owner, 2026-12-27: the weeks scroll, and the key dates stay in view below them
describe('the open menu', () => {
  const day1 = weekOption({ label: 'Open Day 1 · Dec 10', day_offset: 29, opening: 'open' })
  const season: WeekOption[] = [
    weekOption({ label: 'Week 6 · Dec 17–23', day_offset: 41, month: 'December 2025' }),
    weekOption({
      label: 'Week 5 · Dec 10–16 (Open Reg)',
      day_offset: 34,
      month: 'December 2025',
      openings: [{ opening: 'open', label: 'Open Reg · Dec 10' }],
    }),
    day1,
    weekOption({ label: 'Week 2 · Nov 19–25', day_offset: 13, month: 'November 2025' }),
    weekOption({ label: 'Final', day_offset: 410, is_final: true }),
  ]
  const open = async () => {
    await userEvent.click(await weekMenu())
    const list = screen.getByRole('listbox')
    const scrolls = list.querySelector<HTMLElement>('.overflow-y-auto')
    if (!scrolls) throw new Error('Nothing scrolls')
    const kept = () =>
      within(list)
        .getAllByRole('option')
        .filter((o) => !scrolls.contains(o))
        .map((o) => o.getAttribute('aria-label') ?? words(o))
    return { list, scrolls, kept }
  }
  const words = (option: HTMLElement) => option.textContent.replace('✓', '')

  it('scrolls every week under the month it starts in, and only weeks', async () => {
    show(season)
    const { scrolls } = await open()
    expect(within(scrolls).getAllByRole('option').map(words)).toEqual([
      'Week 6 · Dec 17–23',
      'Week 5 · Dec 10–16 (Open Reg)',
      'Week 2 · Nov 19–25',
    ])
    expect(within(scrolls).getByText('December 2025')).toBeInTheDocument()
    expect(within(scrolls).getByText('November 2025')).toBeInTheDocument()
  })

  it('keeps each opening below them, its first day beside its week, and then Final', async () => {
    show(season)
    const { list, scrolls } = await open()
    const row = within(list).getByText('Open Reg · Dec 10').parentElement!
    expect(scrolls).not.toContainElement(row)
    expect(within(row).getAllByRole('option').map(words)).toEqual(['Day 1', 'Week 5'])
    const last = within(list).getAllByRole('option').at(-1)!
    expect(words(last)).toBe('Final')
    expect(scrolls).not.toContainElement(last)
  })

  it('keeps Today first of them, also as the week of an opening', async () => {
    const { onPointChange } = show(
      [
        weekOption({
          label: 'Week 5 · Dec 10–16 (Open Reg · Today)',
          day_offset: 28,
          is_today: true,
          openings: [{ opening: 'open', label: 'Open Reg · Dec 10' }],
        }),
        weekOption({ label: 'Week 4 · Dec 3–9', day_offset: 27, week_number: 4 }),
      ],
      27
    )
    const { list, kept } = await open()
    expect(kept()[0]).toBe('Week 5 · Dec 10–16 (Open Reg · Today)')
    const row = within(list).getByText('Open Reg · Dec 10').parentElement!
    // Its first day has not been counted yet
    expect(within(row).getAllByRole('option').map(words)).toEqual(['Week 5'])
    await userEvent.click(within(row).getByRole('option'))
    expect(onPointChange).toHaveBeenCalledWith(null)
  })

  it('leaves no choice out: a first day with no week of its own is a row', async () => {
    show([weekOption({ label: 'Week 6 · Dec 17–23', day_offset: 41 }), day1])
    expect((await open()).kept()).toEqual(['Open Day 1 · Dec 10'])
  })
})
