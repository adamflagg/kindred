/**
 * SeasonEmptyState — what every Analytics page shows while the viewed season has no countable
 * summer rows (PR 4, board 9 option A, owner 2026-10-14). One line, a link to the prior season,
 * and an optional second line naming the priority date. No icon, no banner, no big number.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SeasonEmptyState } from './SeasonEmptyState'

describe('SeasonEmptyState', () => {
  // A browser east of camp, so a day read off the browser's own clock fails here too.
  beforeEach(() => void vi.stubEnv('TZ', 'America/New_York'))
  afterEach(() => void vi.unstubAllEnvs())

  it('says the season has no enrollments yet and links to the prior season', () => {
    render(<SeasonEmptyState year={2027} prior={2026} neverSynced={false} onViewPrior={vi.fn()} />)
    expect(screen.getByText(/No enrollments yet for 2027/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'view 2026' })).toBeInTheDocument()
  })

  it('says camp cancelled the season, not that its enrollments are still to come', () => {
    render(
      <SeasonEmptyState
        year={2020}
        prior={2019}
        neverSynced={false}
        allCancelled
        priorityDate="2026-11-10"
        today={new Date('2026-11-01T18:00:00Z')}
        onViewPrior={vi.fn()}
      />
    )
    expect(screen.getByText(/All of 2020’s sessions were cancelled/)).toBeInTheDocument()
    expect(screen.queryByText(/No enrollments yet|opens/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'view 2019' })).toBeInTheDocument()
  })

  it('says the season has not synced yet when its enrollment sync never ran', () => {
    render(<SeasonEmptyState year={2027} prior={2026} neverSynced onViewPrior={vi.fn()} />)
    expect(screen.getByText(/2027 hasn.t synced from CampMinder yet/)).toBeInTheDocument()
    expect(screen.queryByText(/No enrollments yet/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'view 2026' })).toBeInTheDocument()
  })

  it('calls onViewPrior when the link is clicked', () => {
    const onViewPrior = vi.fn()
    render(
      <SeasonEmptyState year={2027} prior={2026} neverSynced={false} onViewPrior={onViewPrior} />
    )
    fireEvent.click(screen.getByRole('button', { name: 'view 2026' }))
    expect(onViewPrior).toHaveBeenCalledTimes(1)
  })

  it('names the priority date on a second line when it is configured and still ahead', () => {
    render(
      <SeasonEmptyState
        year={2027}
        prior={2026}
        neverSynced={false}
        priorityDate="2026-11-11"
        today={new Date('2026-10-26T19:00:00Z')}
        onViewPrior={vi.fn()}
      />
    )
    expect(screen.getByText('Priority registration opens Wednesday, Nov 11.')).toBeInTheDocument()
  })

  it('shows the priority line on the day itself', () => {
    render(
      <SeasonEmptyState
        year={2027}
        prior={2026}
        neverSynced={false}
        priorityDate="2026-11-11"
        today={new Date('2026-11-12T07:59:00Z')} // 11:59pm Pacific on the day
        onViewPrior={vi.fn()}
      />
    )
    expect(screen.getByText(/Priority registration opens/)).toBeInTheDocument()
  })

  it('drops the priority line once the date has passed ("opens" would be wrong)', () => {
    render(
      <SeasonEmptyState
        year={2027}
        prior={2026}
        neverSynced={false}
        priorityDate="2026-11-11"
        today={new Date('2026-11-12T08:00:00Z')} // midnight Pacific
        onViewPrior={vi.fn()}
      />
    )
    expect(screen.queryByText(/Priority registration/)).not.toBeInTheDocument()
  })

  it('has no second line when no priority date is configured', () => {
    render(<SeasonEmptyState year={2027} prior={2026} neverSynced={false} onViewPrior={vi.fn()} />)
    expect(screen.queryByText(/Priority registration/)).not.toBeInTheDocument()
  })

  it('is the one empty panel of the app: centred, one semibold line (#3801)', () => {
    const { container } = render(
      <SeasonEmptyState year={2027} prior={2026} neverSynced={false} onViewPrior={vi.fn()} />
    )
    const card = container.firstElementChild
    expect(card).toHaveClass('border-dashed', 'px-6', 'py-12', 'text-center')
    expect(screen.getByText(/No enrollments yet/).closest('p')).toHaveClass(
      'text-foreground',
      'text-base',
      'font-semibold'
    )
  })
})
