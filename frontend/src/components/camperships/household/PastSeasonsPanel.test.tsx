/** The Past seasons tab's panel (#3526): its four states, the table and the link to earlier seasons. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IGWE, MARCHETTI, pastSeasons, THORNQUIST } from './pastSeasonsFixtures'
import { PastSeasonsPanel } from './PastSeasonsPanel'

const read = vi.hoisted((): { answer: Record<string, unknown> } => ({ answer: {} }))
vi.mock('../../../hooks/camperships/useAidPastSeasons', () => ({
  useAidPastSeasons: () => read.answer,
}))
const answer = (over: Record<string, unknown>) => {
  read.answer = { data: undefined, isLoading: false, error: null, refetch: vi.fn(), ...over }
}
beforeEach(() => answer({ data: THORNQUIST }))

const NAMES = { summer: 'At Camp', family_camp: 'Family Camp' }
const draw = () => render(<PastSeasonsPanel householdCmId={1000001} programNames={NAMES} />)
/** A row's cells, read left to right. */
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((c) => c.textContent)
const rowOf = (name: RegExp) => screen.getAllByRole('row', { name })[0]!

describe('PastSeasonsPanel', () => {
  it('waits, then says a failed read and tries again', async () => {
    answer({ isLoading: true })
    const { unmount } = draw()
    expect(screen.getByText(/Loading past seasons/)).toBeInTheDocument()
    unmount()
    const refetch = vi.fn()
    answer({ error: new Error('busy'), refetch })
    draw()
    const failed = screen.getByText(/Failed to load past seasons/)
    // The household's tab card draws the box, so the failed panel inside it has none of its own.
    expect(failed.closest('[data-kit-state="error"]')).not.toHaveClass('border')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the table it had when a background refresh fails', () => {
    answer({ data: THORNQUIST, error: new Error('busy') })
    draw()
    expect(screen.getByRole('table', { name: 'Past seasons' })).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load/)).toBeNull()
  })

  it('has one line, and no table, for a first season', () => {
    answer({ data: IGWE })
    draw()
    expect(screen.getByText(/^Nothing to compare yet/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('still says the money no figure holds when there is no table', () => {
    answer({ data: pastSeasons({ undecided: [{ year: 2024, amount: 300 }] }) })
    draw()
    expect(screen.getByText(/In no figure here: \$300 in 2024/)).toBeInTheDocument()
  })

  it('draws this season first, marked so far, with its campers under it', () => {
    draw()
    expect(cells(rowOf(/^2027/))).toEqual([
      '2027so far',
      '2 campers',
      '$10,000',
      '$5,200',
      '$4,000',
      '—',
      '—',
      '$4,000',
      '$0',
      '$6,000',
      '',
      '40%',
      '0%',
      '60%',
    ])
    expect(cells(rowOf(/Barnaby/)).slice(1, 4)).toEqual([
      'Barnaby · Session 2 · 12 nights',
      '$5,000',
      '$2,600',
    ])
  })

  it('draws the share bar as the camp’s green, then the grants’ amber, over the family’s track', () => {
    draw()
    const [camp, grants] = rowOf(/^2025/).querySelectorAll('i')
    expect(camp).toHaveStyle({ left: '0%', width: '49%' })
    expect(grants).toHaveStyle({ left: '49%', width: '8%' })
    expect(grants).toHaveClass('bg-amber-500')
  })

  it('says rounds not recorded before 2026, never a dash as if none were posted', () => {
    draw()
    expect(cells(rowOf(/^2025/)).slice(4, 6)).toEqual(['rounds not recorded', '$3,200'])
  })

  it('opens the earlier seasons from a link that names them, and shuts them again', async () => {
    draw()
    expect(screen.queryByRole('row', { name: /^2023/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Show 2023 and 2022 ▾' }))
    expect(rowOf(/^2022/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show Only the Last Three ▴' }))
    expect(screen.queryByRole('row', { name: /^2023/ })).toBeNull()
  })

  it('draws no link when nothing is earlier', () => {
    answer({
      data: {
        ...THORNQUIST,
        programs: THORNQUIST.programs.map((p) => ({ ...p, seasons: p.seasons.slice(0, 3) })),
      },
    })
    draw()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('points a season whose aid named no program to its one line under Across programs', async () => {
    answer({ data: MARCHETTI })
    draw()
    expect(cells(rowOf(/^2025/))).toEqual([
      '2025',
      '2 campers',
      '$10,980',
      '$4,900',
      'aid shown under Across programs, below',
    ])
    expect(cells(rowOf(/At Camp and Family Camp together/)).slice(2, 8)).toEqual([
      '$13,840',
      '$5,800',
      'rounds not recorded',
      '$5,000',
      '$750',
      '$8,090',
    ])
    expect(screen.getByRole('cell', { name: 'Across programs' })).toHaveAttribute('colspan', '14')
  })

  it('tells nothing posted yet, no aid, and a split nobody recorded apart', async () => {
    answer({ data: MARCHETTI })
    draw()
    const weekend = rowOf(/^2027.*Family of 5/)
    expect(cells(weekend).slice(2)).toEqual([
      '$3,000',
      '$1,000',
      'nothing posted yet',
      '$0',
      '—',
      '',
      '—',
      '—',
      '—',
    ])
    const kid = rowOf(/Tamsin.*Taste of Camp/)
    expect(cells(kid).slice(4)).toEqual(['not recorded by camper', '$0', '—', '', '—', '—', '—'])
    await userEvent.click(screen.getByRole('button', { name: /^Show 2023/ }))
    expect(cells(rowOf(/^2023/)).slice(3, 6)).toEqual(['none', 'no aid', '$0'])
  })
})
