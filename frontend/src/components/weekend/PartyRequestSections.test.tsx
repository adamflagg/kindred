import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { RosterPartyRow } from '../../types/lodging'
import { PartyRequestSections } from './PartyRequestSections'

let canManage = false
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ isAdmin: false, permissions: [], hasPermission: () => canManage }),
}))
const useHouseholdMedical = vi.fn(
  (_year: number, _household: number | null, _enabled: boolean) => ({
    data: undefined,
    isLoading: false,
    error: null,
  })
)
const usePersonNeedNarrative = vi.fn(
  (_year: number, _person: number | null, _enabled: boolean) => ({
    data: undefined,
    isLoading: false,
    error: null,
  })
)
vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: (year: number, household: number | null, enabled: boolean) =>
    useHouseholdMedical(year, household, enabled),
  usePersonNeedNarrative: (year: number, person: number | null, enabled: boolean) =>
    usePersonNeedNarrative(year, person, enabled),
}))

beforeEach(() => {
  canManage = false
  useHouseholdMedical.mockClear()
  usePersonNeedNarrative.mockClear()
})

const household: RosterPartyRow = {
  grain: 'household',
  household_cm_id: 1000001,
  display_name: 'Johnson',
  share: { preference: 'yes_share' },
  flags: { needs_power: true },
}

/** Every section folds (kindred#2754, kindred#2756), so each title is its fold's button. */
const folds = () =>
  [...document.querySelectorAll('section > button')].map((button) => button.textContent)

describe('PartyRequestSections', () => {
  it('draws Share request then Housing needs for a household', () => {
    render(<PartyRequestSections party={household} year={2026} householdCmId={1000001} />)
    expect(folds()).toEqual(['Share request', 'Housing needs'])
  })

  it('folds each of them on its own', async () => {
    render(<PartyRequestSections party={household} year={2026} householdCmId={1000001} />)
    await userEvent.click(screen.getByRole('button', { name: 'Housing needs' }))
    expect(screen.queryByTestId('need-row-power')).toBeNull()
    expect(screen.getByText('Yes, Share Cabin')).toBeInTheDocument()
  })

  it('draws no empty Housing needs heading for a household with no needs', () => {
    render(
      <PartyRequestSections
        party={{ ...household, flags: {} }}
        year={2026}
        householdCmId={1000001}
      />
    )
    expect(folds()).toEqual(['Share request'])
  })
})

/** kindred#2857: the Family Camp registration's "Anything else" answer. */
describe('PartyRequestSections — Anything else', () => {
  const block = (source_field: string, authorship: 'family' | 'staff') => ({
    source_field,
    authorship,
    entries: [{ text: `Text of ${source_field}`, contributors: ['Emma Johnson'] }],
  })
  const WORDS = 'The kids may roll off a bunk bed'
  const family = (share: NonNullable<RosterPartyRow['share']>): RosterPartyRow => ({
    ...household,
    share,
  })
  const renderFamily = (party: RosterPartyRow) =>
    render(<PartyRequestSections party={party} year={2026} householdCmId={1000001} />)
  const rowLabels = () =>
    screen
      .getAllByRole('listitem')
      .map((row) => row.querySelector('.font-semibold')?.textContent ?? '')

  it('is one row after the family’s bunk notes and before the staff’s', () => {
    renderFamily(
      family({
        preference: 'yes_share',
        anything_else: WORDS,
        request_blocks: [
          block('Shared-request', 'family'),
          block('COVID-19 Bunking Requests', 'family'),
          block('BunkingNotes Notes', 'staff'),
          block('Internal Bunk Notes', 'staff'),
          block('Share Bunk With', 'family'),
        ],
      })
    )
    expect(rowLabels().slice(1, 7)).toEqual([
      'Reg Form Bunk Notes',
      'Fam Info Form Bunk Notes',
      'Anything else',
      'Bunking Notes',
      'Internal Bunk Notes',
      'Bunk Request Form',
    ])
    const row = screen.getByTestId('anything-else-row')
    expect(row).toHaveTextContent(/^Anything elseThe kids may roll off a bunk bed$/)
  })

  it('folds like the rows beside it, and opens again for the next family', async () => {
    const { rerender } = renderFamily(family({ anything_else: WORDS }))
    const toggle = () => screen.getByRole('button', { name: 'Anything else' })
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle())
    expect(screen.queryByText(WORDS)).toBeNull()

    rerender(
      <PartyRequestSections
        party={family({ anything_else: 'Arriving after dinner' })}
        year={2026}
        householdCmId={1000001}
      />
    )
    expect(screen.getByText('Arriving after dinner')).toBeInTheDocument()
  })

  it('does not hide a joined request that came without its split', () => {
    renderFamily(family({ anything_else: WORDS, request_text: 'Near the Garcias' }))
    expect(screen.getByText('Near the Garcias')).toBeInTheDocument()
    expect(screen.getByText(WORDS)).toBeInTheDocument()
  })

  it('draws nothing when the server sends none, and nothing on an Adult Reg card', () => {
    const { unmount } = renderFamily(family({ anything_else: '' }))
    expect(screen.queryByTestId('anything-else-row')).toBeNull()
    unmount()
    renderFamily({ ...family({ anything_else: WORDS }), adult_reg: true })
    expect(screen.queryByTestId('anything-else-row')).toBeNull()
  })
})

/** The registration's "Additional Adults" answer, directly after "Anything else". */
describe('PartyRequestSections — Additional adults', () => {
  const WORDS = 'Riley Sam is coming too'
  const family = (share: NonNullable<RosterPartyRow['share']>): RosterPartyRow => ({
    ...household,
    share,
  })
  const renderFamily = (party: RosterPartyRow) =>
    render(<PartyRequestSections party={party} year={2026} householdCmId={1000001} />)

  it('is its own row directly after Anything else, before the staff’s notes', () => {
    renderFamily(
      family({
        anything_else: 'Arriving late',
        additional_adults: WORDS,
        request_blocks: [
          {
            source_field: 'Internal Bunk Notes',
            authorship: 'staff',
            entries: [{ text: 'Staff text' }],
          },
        ],
      })
    )
    const labels = screen
      .getAllByRole('listitem')
      .map((row) => row.querySelector('.font-semibold')?.textContent ?? '')
    const at = labels.indexOf('Anything else')
    expect(labels.slice(at, at + 3)).toEqual([
      'Anything else',
      'Additional adults',
      'Internal Bunk Notes',
    ])
    expect(screen.getByTestId('additional-adults-row')).toHaveTextContent(
      /^Additional adultsRiley Sam is coming too$/
    )
  })

  it('shows without an Anything else answer, and folds on its own', async () => {
    renderFamily(family({ anything_else: '', additional_adults: WORDS }))
    const toggle = screen.getByRole('button', { name: 'Additional adults' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle)
    expect(screen.queryByText(WORDS)).toBeNull()
  })

  it('draws nothing when the server sends none', () => {
    renderFamily(family({ anything_else: 'Arriving late', additional_adults: '' }))
    expect(screen.queryByTestId('additional-adults-row')).toBeNull()
  })
})

const guest: RosterPartyRow = {
  grain: 'person',
  household_cm_id: 0,
  person_cm_id: 1000004,
  display_name: 'Olivia Chen',
  flags: { needs_power: true },
  bunking_request: { state: 'request', current_text: 'Emma Johnson' },
}

describe('PartyRequestSections — adult guest (kindred#2759)', () => {
  it('draws Bunking request (Jotform) BEFORE Housing needs', () => {
    // Owner ruling 2026-10-07: "Housing needs", as on the family panel. Every
    // row carries its own Registration / Jotform tag now that both sit here.
    render(<PartyRequestSections party={guest} year={2026} householdCmId={0} sessionType="adult" />)
    expect(folds()).toEqual(['Bunking request (Jotform)', 'Housing needs'])
  })

  it('draws no empty Housing needs heading for a guest with nothing to show', () => {
    render(
      <PartyRequestSections
        party={{ ...guest, flags: {} }}
        year={2026}
        householdCmId={0}
        sessionType="adult"
      />
    )
    expect(folds()).toEqual(['Bunking request (Jotform)'])
  })

  it('shows a guest’s Jotform accommodation comment with no registration need', () => {
    render(
      <PartyRequestSections
        party={{
          ...guest,
          flags: {},
          bunking_request: {
            state: 'none',
            accommodation: {
              answer: 'No',
              registration: 'No',
              details: 'Light sleeper, a quiet cabin please',
              submitted_at: '2026-09-10 09:00:00',
            },
          },
        }}
        year={2026}
        householdCmId={0}
        sessionType="adult"
      />
    )
    expect(folds()).toEqual(['Bunking request (Jotform)', 'Housing needs'])
    expect(screen.getByTestId('jotform-details-accommodation')).toHaveTextContent(
      'Light sleeper, a quiet cabin please'
    )
  })

  it('omits the Jotform section when the payload withholds it, and never shows "Share request"', () => {
    render(
      <PartyRequestSections
        party={{ ...guest, bunking_request: null }}
        year={2026}
        householdCmId={0}
        sessionType="adult"
      />
    )
    expect(folds()).toEqual(['Housing needs'])
  })

  it('keeps the family sections unless the WEEKEND is adult, whatever the grain', () => {
    render(<PartyRequestSections party={guest} year={2026} householdCmId={0} />)
    expect(folds()).toEqual(['Share request', 'Housing needs'])
  })
})

describe('PartyRequestSections — Adult Reg needs text (OD-52)', () => {
  it('folds the needs of an Adult Reg own card, which has no Share request', () => {
    render(
      <PartyRequestSections
        party={{ ...household, adult_reg: true }}
        year={2026}
        householdCmId={1000001}
      />
    )
    expect(folds()).toEqual(['Housing needs'])
  })

  it('reads an adults-only Adult Reg card’s adults by person, never its household row', () => {
    canManage = true
    render(
      <PartyRequestSections
        party={{
          grain: 'household',
          household_cm_id: 2000007,
          adult_reg: true,
          display_name: 'Emma · Samuel Garcia',
          adults: [
            {
              adult_number: 1,
              display_name: 'Emma Garcia',
              adult_reg: true,
              person_cm_id: 1000070,
            },
            {
              adult_number: 2,
              display_name: 'Samuel Garcia',
              adult_reg: true,
              person_cm_id: 1000071,
            },
          ],
          flags: { needs_accommodation: true },
        }}
        year={2026}
        householdCmId={2000007}
      />
    )
    expect(useHouseholdMedical).not.toHaveBeenCalledWith(2026, 2000007, true)
    expect(usePersonNeedNarrative).toHaveBeenCalledWith(2026, 1000070, true)
    expect(usePersonNeedNarrative).toHaveBeenCalledWith(2026, 1000071, true)
  })

  it('reads a joined adult’s own words on a family card, and the family’s as before', () => {
    canManage = true
    render(
      <PartyRequestSections
        party={{
          ...household,
          adults: [
            { adult_number: 1, display_name: 'Olivia Johnson' },
            {
              adult_number: 2,
              display_name: 'Grace Johnson',
              adult_reg: true,
              person_cm_id: 1000050,
            },
          ],
          flags: { needs_accommodation: true },
        }}
        year={2026}
        householdCmId={1000001}
      />
    )
    expect(useHouseholdMedical).toHaveBeenCalledWith(2026, 1000001, true)
    expect(usePersonNeedNarrative).toHaveBeenCalledWith(2026, 1000050, true)
  })
})
