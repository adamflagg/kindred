import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { WorkingRequestCard } from './WorkingRequestCard'

const quiet = {
  isPending: false,
  error: null,
  mutate: vi.fn(),
  mutateAsync: vi.fn(() => Promise.resolve({})),
}
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidCancellation: () => quiet,
  useAidManualHold: () => quiet,
  useAidKeyAsk: () => quiet,
  useAidHoldRelease: () => quiet,
  useAidTickPosted: () => quiet,
  useAidTickAccepted: () => quiet,
  useAidUndoPosted: () => quiet,
  useAidRound3Decision: () => quiet,
  useAidRound3Amount: () => quiet,
  useAidHouseholdShare: () => quiet,
  useAidSessionResolve: () => quiet,
  useAidDuplicate: () => quiet,
  useAidHeadcount: () => quiet,
  useAidCostOverride: () => quiet,
  useAidCorrection: () => quiet,
  useAidRecordMatch: () => quiet,
  useAidAwardType: () => quiet,
}))
vi.mock('../../../hooks/camperships/useAidAwardTypePreview', () => ({
  useAidAwardTypePreview: () => ({ isPending: true, error: null, data: undefined }),
}))
vi.mock('../../../hooks/camperships/useAidIntakeWrites', () => ({
  useAidRetireAddition: () => quiet,
}))
vi.mock('../../../hooks/camperships/useAidApplication', () => ({
  useAidApplication: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../../hooks/camperships/useAidGrid', () => ({
  useAidGrid: () => ({ data: { rows: [] }, isLoading: false, error: null }),
}))
vi.mock('../../../hooks/camperships/useAidEditorPreview', () => ({
  useAidEditorPreview: () => ({ preview: { status: 'idle' }, onAmountChange: () => undefined }),
  usePrefetchAidPreview: () => undefined,
}))

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const
const TYPES = [
  {
    key: 'full_cost_type',
    label: 'Full-cost type',
    extra_amount: 75,
    allows_appeal: false,
    counts_toward_budget: true,
  },
]

function renderCard(row = gridRow(), page = householdPage({ award_types: TYPES })) {
  render(
    <MemoryRouter>
      <WorkingRequestCard
        request={householdRequest(row)}
        page={page}
        view={VIEW}
        canWork
        canApprove={false}
      />
    </MemoryRouter>
  )
}

describe('Award Type… on a request card', () => {
  it('sits beside Set Match… on a 2027 summer request and opens its editor', async () => {
    renderCard(
      gridRow(),
      householdPage({ award_types: TYPES, match_funds: [{ key: 'm', name: 'M' }] })
    )
    const buttons = screen.getAllByRole('button').map((b) => b.textContent)
    const match = buttons.indexOf('Set Match…')
    expect(match).toBeGreaterThan(-1)
    expect(buttons[match + 1]).toBe('Award Type…')
    await userEvent.click(screen.getByRole('button', { name: 'Award Type…' }))
    expect(screen.getByRole('button', { name: 'Save the Award Type' })).toBeInTheDocument()
  })

  it('is the same button, so the same height, as Set Cost… and Set Match… beside it', () => {
    renderCard(
      gridRow(),
      householdPage({ award_types: TYPES, match_funds: [{ key: 'm', name: 'M' }] })
    )
    const look = (name: string) => screen.getByRole('button', { name }).className.split(' ')
    expect(look('Award Type…')).toEqual(expect.arrayContaining(look('Set Match…')))
    expect(look('Award Type…')).toEqual(expect.arrayContaining(look('Set Cost…')))
    expect(look('Award Type…')).not.toContain('h-5')
  })

  it('is not offered on a request that is not a summer one', () => {
    renderCard(gridRow({ program_family: 'family_camp' }))
    expect(screen.queryByRole('button', { name: 'Award Type…' })).toBeNull()
  })

  it('is not offered before 2027', () => {
    renderCard(gridRow(), householdPage({ year: 2026, award_types: TYPES }))
    expect(screen.queryByRole('button', { name: 'Award Type…' })).toBeNull()
  })

  it('is not offered when the season’s rules have no such type', () => {
    renderCard(gridRow(), householdPage({ award_types: [] }))
    expect(screen.queryByRole('button', { name: 'Award Type…' })).toBeNull()
  })

  it('is disabled once Round 1 is posted, with the reason in one line', () => {
    renderCard(
      gridRow({
        rounds: [roundOut(1, 'posted', { decided: 1420, posted: 1420, posted_on: '2027-03-09' })],
      })
    )
    const button = screen.getByRole('button', { name: 'Award Type…' })
    expect(button).toBeDisabled()
    expect(button.className).toContain('disabled:opacity-45')
    expect(button.className).toContain('disabled:cursor-not-allowed')
    expect(button.className).toContain('disabled:hover:bg-card')
    expect(button).toHaveAttribute(
      'title',
      'Round 1 is posted: undo its Posted to change the award type'
    )
  })
})
