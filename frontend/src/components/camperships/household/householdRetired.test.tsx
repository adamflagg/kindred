/**
 * PERSON-RETIRE on the household page (owner ruling OD-08 = a, "the mix"; design language rule 26). The page is
 * where staff READ a family's aid story, so a household, adult, form owner or camper CampMinder no longer returns
 * keeps its place and wears the kit's `RetiredMark`; nothing is filtered and nothing here can be clicked to change
 * it. The history ends with the night the household went missing. Fictional names only (tests/CLAUDE.md).
 */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { ApiAidHistoryEntry, ApiAidHouseholdPage } from '../../../types/api-types'
import { ROW_EMMA } from '../requests/gridFixtures'
import { householdCard, householdPage, householdRequest } from './householdFixtures'
import { HouseholdCards } from './HouseholdCards'
import { historyLines, lineText, whoWords } from './historyWords'
import { GrantsPostingsPanel, HistoryPanel, IncomePanel, LinksPanel } from './HouseholdSections'
import { RequestCard } from './RequestCard'
import { RetiredNote } from './RetiredNote'
import { GROSS_CONFLICT, income, plainAnswers, TWO_HOUSEHOLD_PAGE } from './sectionsFixtures'

// Midday UTC, so the camp-time day is the same Nov 3 (the mark reads the day on camp time).
const STAMP = '2026-11-03 18:00:00.000Z'
const WORDS = 'No longer in CampMinder since Nov 3, 2026'

const retiredEntry = (householdCmId: number): ApiAidHistoryEntry => ({
  at: STAMP.replace(' ', 'T'),
  action: 'retired',
  entity: 'households',
  entity_id: String(householdCmId),
  request_id: null,
  actor: 'system:campminder',
  reason: '',
  operation_id: '',
  before: null,
  after: null,
})

describe('household history: the night CampMinder stopped returning the household (OD-08)', () => {
  it('names the system actor CampMinder, from its own entry rather than a generic fallback', () => {
    expect(whoWords('system:campminder', new Map())).toBe('CampMinder')
  })

  it('reads "Household no longer in CampMinder" on a one-household page, as a system line', () => {
    const page = householdPage({ history: [retiredEntry(1000001)] })
    const [line] = historyLines(page)
    expect(line).toBeDefined()
    expect(lineText(line!)).toBe('Household no longer in CampMinder')
    expect(line!.system).toBe(true)
    expect(line!.date).toBe('Nov 3, 2026')
  })

  it('names which household on a page of several', () => {
    const page: ApiAidHouseholdPage = { ...TWO_HOUSEHOLD_PAGE, history: [retiredEntry(1000003)] }
    expect(lineText(historyLines(page)[0]!)).toBe('The Garcia Family no longer in CampMinder')
  })

  it('draws the line in the History panel, muted and dated', () => {
    render(<HistoryPanel page={householdPage({ history: [retiredEntry(1000001)] })} />)
    const line = screen.getByTestId('history-line')
    expect(line).toHaveTextContent('Household no longer in CampMinder · Nov 3, 2026')
    expect(line).not.toHaveTextContent(/CampMinder Household/)
    expect(line.className).toMatch(/italic/)
    // Each class must be its own token: a missing space once glued `last:border-b-0text-muted-foreground`.
    expect(line).toHaveClass('text-muted-foreground', 'italic', 'last:border-b-0')
  })
})

describe('household cards, adults and linked households (OD-08)', () => {
  const twoWithRetired: ApiAidHouseholdPage = {
    ...TWO_HOUSEHOLD_PAGE,
    households: TWO_HOUSEHOLD_PAGE.households.map((card) =>
      card.household_cm_id === 1000003
        ? { ...card, retired_at: STAMP }
        : {
            ...card,
            adults_by_role: [
              {
                cm_id: 1000020,
                name: 'Samuel Johnson',
                role: 1,
                role_label: 'Adult 1',
                is_guardian: true,
                retired_at: STAMP,
              },
            ],
          }
    ),
  }

  it('marks a retired household on its own card, and a retired adult by name on theirs', () => {
    const { container } = render(<HouseholdCards page={twoWithRetired} />)
    const garcia = container.querySelector('[data-household="1000003"]') as HTMLElement
    expect(within(garcia).getByTestId('retired-mark')).toHaveTextContent(WORDS)
    const johnson = container.querySelector('[data-household="1000001"]') as HTMLElement
    const mark = within(johnson).getByTestId('retired-mark')
    expect(mark).toHaveTextContent(WORDS)
    expect(mark.parentElement).toHaveTextContent(/Samuel Johnson/)
    expect(screen.getAllByTestId('retired-mark')).toHaveLength(2)
  })

  it("writes a retired adult's name in cream ink on the dark band, not the page's dark text", () => {
    const adults = [
      {
        cm_id: 9400001,
        name: 'Samuel Johnson',
        retired_at: STAMP,
        role: 1,
        role_label: 'Primary parent',
        is_guardian: true,
      },
    ] as unknown as Parameters<typeof RetiredNote>[0]['adults']
    const { rerender } = render(<RetiredNote retiredAt="" adults={adults} dark />)
    expect(screen.getByText('Samuel Johnson')).toHaveClass('text-[#f3efe6]')
    rerender(<RetiredNote retiredAt="" adults={adults} />)
    expect(screen.getByText('Samuel Johnson')).not.toHaveClass('text-[#f3efe6]')
  })

  it('marks only the household when the household itself is retired, not each of its adults again', () => {
    const page = householdPage({
      households: [
        householdCard(),
        householdCard({
          household_cm_id: 1000003,
          chip: 2,
          family_name: 'The Garcia Family',
          retired_at: STAMP,
          adults_by_role: [
            {
              cm_id: 1000030,
              name: 'Olivia Garcia',
              role: 1,
              role_label: 'Adult 1',
              is_guardian: true,
              retired_at: STAMP,
            },
          ],
        }),
      ],
    })
    render(<HouseholdCards page={page} />)
    expect(screen.getAllByTestId('retired-mark')).toHaveLength(1)
  })

  it('marks a linked household CampMinder no longer returns, and leaves a live link plain', () => {
    const page: ApiAidHouseholdPage = {
      ...TWO_HOUSEHOLD_PAGE,
      links: [
        { ...TWO_HOUSEHOLD_PAGE.links[0]!, family_name: 'The Lee Family', retired_at: STAMP },
        {
          ...TWO_HOUSEHOLD_PAGE.links[0]!,
          id: 'link00000000002',
          household_cm_id: 1000005,
          family_name: 'The Chen Family',
        },
      ],
    }
    render(<LinksPanel page={page} />)
    const marks = screen.getAllByTestId('retired-mark')
    expect(marks).toHaveLength(1)
    expect(marks[0]!.closest('li')).toHaveTextContent(/The Lee Family/)
  })
})

describe('request cards, grant rows and form owners (OD-08)', () => {
  const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

  it('marks a retired camper on the request card in place of the CampMinder link, whose page is gone', () => {
    const request = householdRequest(ROW_EMMA, { camper_retired_at: STAMP })
    render(
      <MemoryRouter>
        <RequestCard request={request} page={householdPage()} view={VIEW} />
      </MemoryRouter>
    )
    expect(screen.getByTestId('retired-mark')).toHaveTextContent(WORDS)
    expect(screen.queryByRole('link', { name: 'Person' })).not.toBeInTheDocument()
  })

  it('keeps the CampMinder link and draws no mark for a live camper', () => {
    render(
      <MemoryRouter>
        <RequestCard request={householdRequest(ROW_EMMA)} page={householdPage()} view={VIEW} />
      </MemoryRouter>
    )
    expect(screen.queryByTestId('retired-mark')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Person' })).toBeInTheDocument()
  })

  it('marks a grant row whose camper CampMinder no longer returns, in the Camper cell', () => {
    const base = householdPage()
    const page: ApiAidHouseholdPage = {
      ...base,
      grants: base.grants.map((g, i) => (i === 0 ? { ...g, camper_retired_at: STAMP } : g)),
    }
    render(<GrantsPostingsPanel page={page} programNames={{}} />)
    const mark = screen.getByTestId('retired-mark')
    expect(mark).toHaveTextContent(WORDS)
    expect(mark.closest('td')).toHaveTextContent(/Emma Johnson/)
  })

  it("marks a form owner CampMinder no longer returns in their form's column head", () => {
    const page = householdPage({
      incomes: [
        income({
          answers: plainAnswers(),
          flags: [GROSS_CONFLICT],
          form_people: [
            { person_cm_id: 1000002, first_name: 'Emma', last_name: 'Johnson', retired_at: STAMP },
            { person_cm_id: 1000010, first_name: 'Samuel', last_name: 'Johnson' },
          ],
        }),
      ],
    })
    render(<IncomePanel page={page} />)
    const mark = screen.getByTestId('retired-mark')
    expect(mark.closest('th')).toHaveTextContent(/Emma's form/)
    expect(screen.getAllByTestId('retired-mark')).toHaveLength(1)
  })
})
