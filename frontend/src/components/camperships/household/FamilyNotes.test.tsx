import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { ApiAidGridRow, ApiAidHouseholdPage } from '../../../types/api-types'
import { gridRow, ROW_EMMA, ROW_SAMUEL } from '../requests/gridFixtures'
import { FamilyNotes } from './FamilyNotes'
import { householdPage, householdRequest, SPLIT_PAGE } from './householdFixtures'
import { RequestCard } from './RequestCard'

type Note = NonNullable<ApiAidGridRow['notes']>[number]

const INCOME: Note = {
  code: 'income_above',
  severity: 'warn',
  message: 'Adjusted income is above $250,000',
}
const EXPENSE: Note = {
  code: 'expense_above',
  severity: 'warn',
  message: 'A counted expense or reduction is above $20,000',
}
const LATE: Note = {
  code: 'late_grant',
  severity: 'warn',
  message: 'Late grant: not taken off Round 1',
}

const withNotes = (row: ApiAidGridRow, ...notes: Note[]) => householdRequest({ ...row, notes })

function renderPage(page: ApiAidHouseholdPage) {
  return render(
    <MemoryRouter>
      <FamilyNotes page={page} />
      {page.requests.map((request) => (
        <RequestCard
          key={request.row.request_id}
          request={request}
          page={page}
          view={{ year: 2027, asOf: { kind: 'live' } }}
        />
      ))}
    </MemoryRouter>
  )
}

const card = (row: ApiAidGridRow) => document.getElementById(`request-${row.request_id}`)

// Owner answer 138 (2026-12-24): lines about a family's income and expenses show once per family.
describe('FamilyNotes', () => {
  it('says a line every sibling has once, off their cards, with no names', () => {
    renderPage(
      householdPage({
        requests: [withNotes(ROW_EMMA, INCOME, EXPENSE), withNotes(ROW_SAMUEL, INCOME, EXPENSE)],
      })
    )
    const notes = screen.getByTestId('family-notes')
    expect(notes).toHaveTextContent(`${INCOME.message}${EXPENSE.message}`)
    expect(screen.getAllByText(INCOME.message)).toHaveLength(1)
    expect(screen.getAllByText(EXPENSE.message)).toHaveLength(1)
    expect(notes).not.toHaveTextContent('Emma')
  })

  it("keeps a line about one child's request on that child's card, even when a sibling's reads the same", () => {
    renderPage(
      householdPage({ requests: [withNotes(ROW_EMMA, LATE), withNotes(ROW_SAMUEL, LATE)] })
    )
    expect(screen.queryByTestId('family-notes')).toBeNull()
    expect(card(ROW_EMMA)).toHaveTextContent(LATE.message)
    expect(card(ROW_SAMUEL)).toHaveTextContent(LATE.message)
  })

  it('says a line once on its card when two late grants each raised it', () => {
    renderPage(householdPage({ requests: [withNotes(ROW_EMMA, LATE, LATE)] }))
    expect(screen.getAllByText(LATE.message)).toHaveLength(1)
  })

  it('leaves a family line only one card has on that card', () => {
    renderPage(householdPage({ requests: [withNotes(ROW_EMMA, INCOME), withNotes(ROW_SAMUEL)] }))
    expect(screen.queryByTestId('family-notes')).toBeNull()
    expect(card(ROW_EMMA)).toHaveTextContent(INCOME.message)
  })

  it('names the campers when another live request does not have the line', () => {
    const olivia = gridRow({
      request_id: 'reqoliv00000009',
      person_cm_id: 1000009,
      camper_name: 'Olivia Johnson',
    })
    renderPage(
      householdPage({
        requests: [
          withNotes(ROW_EMMA, INCOME),
          withNotes(ROW_SAMUEL, INCOME),
          withNotes({ ...olivia, request_status: 'active' }),
        ],
      })
    )
    expect(screen.getByTestId('family-notes')).toHaveTextContent(
      `${INCOME.message} · Emma Johnson and Samuel Johnson`
    )
  })

  it('does not count a withdrawn or cancelled request, which carries no such line', () => {
    renderPage(
      householdPage({
        requests: [
          withNotes(ROW_EMMA, INCOME),
          withNotes(ROW_SAMUEL, INCOME),
          withNotes({
            ...gridRow({ request_id: 'reqoliv00000009', camper_name: 'Olivia Johnson' }),
            request_status: 'withdrawn',
          }),
        ],
      })
    )
    expect(screen.getByTestId('family-notes')).toHaveTextContent(/above \$250,000$/)
  })

  it('does not count a live request the server never checked (match-only, or not priced yet)', () => {
    renderPage(
      householdPage({
        requests: [
          withNotes(ROW_EMMA, INCOME),
          withNotes(ROW_SAMUEL, INCOME),
          withNotes({
            ...gridRow({ request_id: 'reqoliv00000009', camper_name: 'Olivia Johnson' }),
            tier: null,
          }),
        ],
      })
    )
    expect(screen.getByTestId('family-notes')).toHaveTextContent(/above \$250,000$/)
  })

  it("keeps two households' lines apart, each with its household's chip", () => {
    const other = { ...ROW_SAMUEL, household_cm_id: 1000003 }
    renderPage({
      ...SPLIT_PAGE,
      requests: [
        withNotes(ROW_EMMA, INCOME),
        withNotes({ ...ROW_EMMA, request_id: 'reqemma00000002' }, INCOME),
        withNotes(other, INCOME),
      ],
    })
    // The other household's one request keeps its own line: it is not Emma's family's income.
    expect(screen.getAllByText(INCOME.message)).toHaveLength(2)
    expect(screen.getByTestId('family-notes')).toHaveTextContent('Johnson')
    expect(card(other)).toHaveTextContent(INCOME.message)
  })

  it('leaves the rows it reads as they are, so the grid and the counts keep every request', () => {
    const page = householdPage({
      requests: [withNotes(ROW_EMMA, INCOME), withNotes(ROW_SAMUEL, INCOME)],
    })
    renderPage(page)
    expect(page.requests.map((r) => r.row.notes)).toEqual([[INCOME], [INCOME]])
  })
})
