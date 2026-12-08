import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import { gridRow, ROW_LIAM } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { HoldBanners } from './HoldBanners'
import { GROSS_CONFLICT, income } from './sectionsFixtures'

describe('HoldBanners (§6.3 item 3)', () => {
  it("names each hold by its words, its camper and the server's message", () => {
    render(<HoldBanners page={householdPage({ requests: [householdRequest(ROW_LIAM)] })} />)
    expect(screen.getByText('Placeholder income')).toBeInTheDocument()
    expect(screen.getByText('Liam Garcia')).toBeInTheDocument()
    expect(screen.getByText(/Income was entered as \$1/)).toBeInTheDocument()
  })

  it('draws nothing with no hold', () => {
    const { container } = render(<HoldBanners page={householdPage()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('words the codes the engine raises, from the server meaning (M2)', () => {
    const cases: Array<[string, string]> = [
      ['income_missing', 'Income missing'],
      ['income_below_first_band', 'Income below first band'],
      ['cost_unknown', 'Cost unknown'],
      ['ask_missing', 'Ask missing'],
      ['no_round1_table', 'No Round 1 table'],
      ['rules_error', 'Rules error'],
      ['unknown_program', 'Program not in the rules'],
      ['program_closed', 'Program closed to aid'],
      ['unknown_decision_type', 'Decision type not in the rules'],
    ]
    for (const [code, words] of cases) {
      const row = gridRow({ holds: [{ code, severity: 'hold', message: 'm' }] })
      const { unmount } = render(
        <HoldBanners page={householdPage({ requests: [householdRequest(row)] })} />
      )
      expect(screen.getByText(words)).toBeInTheDocument()
      unmount()
    }
  })

  it('keeps two holds with one code on one request apart (M1)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const row = gridRow({
      holds: [
        { code: 'cost_unknown', severity: 'hold', message: 'first' },
        { code: 'cost_unknown', severity: 'hold', message: 'second' },
      ],
    })
    render(<HoldBanners page={householdPage({ requests: [householdRequest(row)] })} />)
    expect(screen.getByText('first')).toBeInTheDocument()
    expect(screen.getByText('second')).toBeInTheDocument()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it("puts each hold's actions under it when handed in (M7)", () => {
    render(
      <HoldBanners
        page={householdPage({ requests: [householdRequest(ROW_LIAM)] })}
        actions={(request, code) => (
          <button type="button">{`fix ${code} for ${request.row.camper_name}`}</button>
        )}
      />
    )
    expect(
      screen.getByRole('button', { name: 'fix placeholder_income for Liam Garcia' })
    ).toBeInTheDocument()
  })

  describe('a problem several campers share', () => {
    const conflict: ApiAidGridRow['holds'][number] = {
      code: 'household_income_conflict',
      severity: 'hold',
      message: 'The applications differ: call the family and enter the income to use',
    }
    const two = (hold: ApiAidGridRow['holds'][number]) =>
      householdPage({
        requests: [
          householdRequest(gridRow({ request_id: 'r1', camper_name: 'Ada Reyes', holds: [hold] })),
          householdRequest(gridRow({ request_id: 'r2', camper_name: 'Ben Reyes', holds: [hold] })),
        ],
      })

    it('draws one banner naming both campers, with its actions once', () => {
      render(
        <HoldBanners
          page={two(conflict)}
          actions={(request, code) => (
            <button type="button">{`fix ${code} for ${request.row.camper_name}`}</button>
          )}
        />
      )
      expect(screen.getAllByText(conflict.message)).toHaveLength(1)
      expect(screen.getByText('Ada Reyes and Ben Reyes')).toBeInTheDocument()
      expect(screen.getAllByRole('button')).toHaveLength(1)
      expect(
        screen.getByRole('button', { name: 'fix household_income_conflict for Ada Reyes' })
      ).toBeInTheDocument()
    })

    // Owner feedback on #3387: the bar says which answer disagrees and each form's figure.
    it('says in the bar which answer the forms disagree on, and each form’s figure', () => {
      const page = householdPage({
        requests: [
          householdRequest(
            gridRow({
              request_id: 'r1',
              person_cm_id: 1000002,
              household_cm_id: 1000001,
              camper_name: 'Ada Reyes',
              holds: [conflict],
            })
          ),
          householdRequest(
            gridRow({
              request_id: 'r2',
              person_cm_id: 1000010,
              household_cm_id: 1000001,
              camper_name: 'Ben Reyes',
              holds: [conflict],
            })
          ),
        ],
        incomes: [income({ flags: [GROSS_CONFLICT] })],
      })
      render(<HoldBanners page={page} />)
      expect(screen.getAllByText(conflict.message)).toHaveLength(1)
      expect(screen.getByText('Gross income: $84,000 (Ada) vs $90,000 (Ben)')).toBeInTheDocument()
    })

    it('says in the bar which other answer the forms disagree on (OD-30)', () => {
      const answers: ApiAidGridRow['holds'][number] = {
        code: 'household_answer_conflict',
        severity: 'hold',
        message: 'The forms disagree on an answer other than income: choose which form to use',
      }
      const children = {
        code: 'household_answer_conflict',
        detail: {
          fields: {
            num_children: [
              { value: 3, person_cm_ids: [1000002] },
              { value: 2, person_cm_ids: [1000010] },
            ],
          },
          resolved_by_correction: false,
        },
      }
      const page = householdPage({
        requests: [
          householdRequest(
            gridRow({
              request_id: 'r1',
              person_cm_id: 1000002,
              household_cm_id: 1000001,
              camper_name: 'Ada Reyes',
              holds: [answers],
            })
          ),
          householdRequest(
            gridRow({
              request_id: 'r2',
              person_cm_id: 1000010,
              household_cm_id: 1000001,
              camper_name: 'Ben Reyes',
              holds: [answers],
            })
          ),
        ],
        incomes: [income({ flags: [children] })],
      })
      render(<HoldBanners page={page} />)
      // Releasable, so each camper keeps its own banner (a release is per request), each with the figures.
      expect(screen.getAllByText('Forms disagree')).toHaveLength(2)
      expect(screen.getAllByText('Children: 3 (Ada) vs 2 (Ben)')).toHaveLength(2)
    })

    it('keeps a releasable hold on two campers as two banners', () => {
      render(
        <HoldBanners
          page={two({ code: 'cost_unknown', severity: 'hold', message: 'same words' })}
        />
      )
      expect(screen.getAllByText('same words')).toHaveLength(2)
      expect(screen.getByText('Ada Reyes')).toBeInTheDocument()
      expect(screen.getByText('Ben Reyes')).toBeInTheDocument()
    })

    // Owner ruling on #3387: a camper at two sessions is two requests, but one name in the bar.
    it('names a camper with two requests sharing the problem once, in first-seen order', () => {
      render(
        <HoldBanners
          page={householdPage({
            requests: [
              householdRequest(
                gridRow({ request_id: 'r1', camper_name: 'Ada Reyes', holds: [conflict] })
              ),
              householdRequest(
                gridRow({ request_id: 'r2', camper_name: 'Ben Reyes', holds: [conflict] })
              ),
              householdRequest(
                gridRow({ request_id: 'r3', camper_name: 'Ada Reyes', holds: [conflict] })
              ),
            ],
          })}
        />
      )
      expect(screen.getAllByText(conflict.message)).toHaveLength(1)
      expect(screen.getByText('Ada Reyes and Ben Reyes')).toBeInTheDocument()
    })

    it('leaves a single camper as it was', () => {
      render(
        <HoldBanners
          page={householdPage({
            requests: [
              householdRequest(
                gridRow({ request_id: 'r1', camper_name: 'Ada Reyes', holds: [conflict] })
              ),
            ],
          })}
        />
      )
      expect(screen.getAllByText(conflict.message)).toHaveLength(1)
      expect(screen.getByText('Ada Reyes')).toBeInTheDocument()
    })
  })
})
