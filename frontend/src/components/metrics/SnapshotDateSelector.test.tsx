import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import { SnapshotDateSelector } from './SnapshotDateSelector'
import type { WeekOption } from '../../types/forecast'

function weekOption(overrides: Partial<WeekOption> = {}): WeekOption {
  return {
    week_number: 5,
    day_offset: 35,
    label: 'Week 5 · Nov 19',
    is_today: false,
    ...overrides,
  }
}

describe('SnapshotDateSelector', () => {
  const weekOptions: WeekOption[] = [
    weekOption({ week_number: 22, day_offset: 154, label: 'Week 22 (Today)', is_today: true }),
    weekOption({ week_number: 21, day_offset: 147, label: 'Week 21 · Mar 2' }),
    weekOption({ week_number: 20, day_offset: 140, label: 'Week 20 · Feb 23' }),
  ]

  it('renders nothing when no week options available', () => {
    const { container } = render(
      <SnapshotDateSelector point={null} onPointChange={vi.fn()} weekOptions={[]} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows today option as default selection', () => {
    render(<SnapshotDateSelector point={null} onPointChange={vi.fn()} weekOptions={weekOptions} />)
    const select = screen.getByRole<HTMLSelectElement>('combobox')
    expect(select.value).toBe('__today__')
  })

  it('calls onPointChange with day_offset when week selected', async () => {
    const onPointChange = vi.fn()
    render(
      <SnapshotDateSelector point={null} onPointChange={onPointChange} weekOptions={weekOptions} />
    )
    const select = screen.getByRole('combobox')
    await userEvent.selectOptions(select, '147')
    expect(onPointChange).toHaveBeenCalledWith(147)
  })

  it('calls onPointChange with null when Today selected', async () => {
    const onPointChange = vi.fn()
    render(
      <SnapshotDateSelector point={147} onPointChange={onPointChange} weekOptions={weekOptions} />
    )
    const select = screen.getByRole('combobox')
    await userEvent.selectOptions(select, '__today__')
    expect(onPointChange).toHaveBeenCalledWith(null)
  })

  it('shows selected day offset as current value', () => {
    render(<SnapshotDateSelector point={147} onPointChange={vi.fn()} weekOptions={weekOptions} />)
    const select = screen.getByRole<HTMLSelectElement>('combobox')
    expect(select.value).toBe('147')
  })

  it('defaults to first historical option when no today option and no point is picked', () => {
    const pastSeasonOptions: WeekOption[] = [
      weekOption({
        week_number: 41,
        day_offset: 286,
        label: 'Week 41 · Aug 13–19',
        is_today: false,
      }),
      weekOption({
        week_number: 40,
        day_offset: 279,
        label: 'Week 40 · Aug 6–12',
        is_today: false,
      }),
    ]

    const onPointChange = vi.fn()
    render(
      <SnapshotDateSelector
        point={null}
        onPointChange={onPointChange}
        weekOptions={pastSeasonOptions}
      />
    )

    const select = screen.getByRole<HTMLSelectElement>('combobox')
    // Should show first historical option, not a broken __today__ value
    expect(select.value).toBe('286')
  })

  // An opening's Day 1 can fall on the same registration day as a week's end, so the day can't be its value
  it('tells Day 1 of an opening from the week that ends the same day', async () => {
    const onPointChange = vi.fn()
    const options = [
      weekOption({ label: 'Week 3 (Today)', day_offset: 15, week_number: 3, is_today: true }),
      weekOption({
        label: 'Early Day 1 · Mar 8',
        day_offset: 6,
        week_number: 1,
        opening: 'early',
      }),
      weekOption({ label: 'Week 1 · Mar 3–9', day_offset: 6, week_number: 1 }),
    ]
    const { rerender } = render(
      <SnapshotDateSelector point={null} onPointChange={onPointChange} weekOptions={options} />
    )
    const select = screen.getByRole<HTMLSelectElement>('combobox')
    await userEvent.selectOptions(select, 'Early Day 1 · Mar 8')
    expect(onPointChange).toHaveBeenLastCalledWith('early')
    await userEvent.selectOptions(select, 'Week 1 · Mar 3–9')
    expect(onPointChange).toHaveBeenLastCalledWith(6)

    rerender(
      <SnapshotDateSelector point="early" onPointChange={onPointChange} weekOptions={options} />
    )
    expect(select.selectedOptions[0]).toHaveTextContent('Early Day 1')
    rerender(<SnapshotDateSelector point={6} onPointChange={onPointChange} weekOptions={options} />)
    expect(select.selectedOptions[0]).toHaveTextContent('Week 1')
  })

  it('a past season with nothing picked shows its last week, not Day 1 of an opening', () => {
    render(
      <SnapshotDateSelector
        point={null}
        onPointChange={vi.fn()}
        weekOptions={[
          weekOption({
            label: 'Open Day 1 · Mar 16',
            day_offset: 15,
            opening: 'open',
          }),
          weekOption({ label: 'Week 41 · Aug 13–19', day_offset: 286, week_number: 41 }),
        ]}
      />
    )
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('286')
  })

  it('picks Final by name, not by its day', async () => {
    const onPointChange = vi.fn()
    const options = [
      weekOption({ label: 'Week 41 · Aug 13–19', day_offset: 286, week_number: 41 }),
      weekOption({ label: 'Final', day_offset: 410, week_number: 41, is_final: true }),
    ]
    const { rerender } = render(
      <SnapshotDateSelector point={286} onPointChange={onPointChange} weekOptions={options} />
    )
    const select = screen.getByRole<HTMLSelectElement>('combobox')
    await userEvent.selectOptions(select, 'Final')
    expect(onPointChange).toHaveBeenLastCalledWith('final')

    rerender(
      <SnapshotDateSelector point="final" onPointChange={onPointChange} weekOptions={options} />
    )
    expect(select.selectedOptions[0]).toHaveTextContent('Final')
  })
})
