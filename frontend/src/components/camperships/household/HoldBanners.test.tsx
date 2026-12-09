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

    // Owner feedback on #3460 (12-08): a long message must get the room, not the names or the fix.
    // On a desktop-wide page the banner stays one row and its words take their natural width, while
    // the names and the actions give way first (they shrink a hundred times faster): the names stack,
    // a whole name to a line, and the actions stack at the right. A short message leaves the row as it
    // was. A reason form still takes its own line, and a narrow page wraps the row as before, so the
    // unbreakable names and notes never squeeze the words to a sliver or push past the border.
    it('gives a long message the room: whole names stack, the pill keeps its width', () => {
      const awaiting: ApiAidGridRow['holds'][number] = {
        code: 'awaiting_approved_rules',
        severity: 'hold',
        message: 'Clears when finance approves',
      }
      render(
        <HoldBanners page={two(awaiting)} actions={() => <button type="button">fix</button>} />
      )
      const names = screen.getByText('Ada Reyes and Ben Reyes')
      // A camper's name never breaks inside itself, and "and" goes with the last name rather than
      // standing on a line of its own: the lines break between names only.
      expect(names.textContent).toBe('Ada\u00a0Reyes and\u00a0Ben\u00a0Reyes')
      expect(names).toHaveClass('shrink-[100]')
      const banner = names.parentElement as HTMLElement
      expect(banner).toHaveClass('group', 'flex-wrap', 'lg:flex-nowrap', 'lg:has-[form]:flex-wrap')
      expect(screen.getByText('Awaiting rules').parentElement).toHaveClass('shrink-0')
      // The words never go below 16rem: where the row wraps, the actions drop to a line of their own
      // first, rather than the words wrapping a word or two to a line.
      expect(screen.getByText('Clears when finance approves')).toHaveClass(
        'min-w-64',
        'flex-1',
        'lg:flex-auto',
        'lg:group-has-[form]:flex-1'
      )
      expect(screen.getByRole('button', { name: 'fix' }).parentElement).toHaveClass('shrink-[100]')
    })

    // Owner on #3460 (12-08): the words sit centred in the middle column; the names stay at the left
    // and the actions at the right, as they were.
    it('centres the words between the names and the actions', () => {
      const awaiting: ApiAidGridRow['holds'][number] = {
        code: 'awaiting_approved_rules',
        severity: 'hold',
        message: 'Clears when finance approves',
      }
      render(
        <HoldBanners page={two(awaiting)} actions={() => <button type="button">fix</button>} />
      )
      expect(screen.getByText('Clears when finance approves')).toHaveClass('text-center')
      // The actions keep their place at the right.
      expect(screen.getByRole('button', { name: 'fix' }).parentElement).toHaveClass('ml-auto')
    })

    it('draws one banner naming both campers, with its actions once', () => {
      const awaiting: ApiAidGridRow['holds'][number] = {
        code: 'awaiting_approved_rules',
        severity: 'hold',
        message: 'Clears when finance approves',
      }
      render(
        <HoldBanners
          page={two(awaiting)}
          actions={(request, code) => (
            <button type="button">{`fix ${code} for ${request.row.camper_name}`}</button>
          )}
        />
      )
      expect(screen.getAllByText(awaiting.message)).toHaveLength(1)
      expect(screen.getByText('Ada Reyes and Ben Reyes')).toBeInTheDocument()
      expect(screen.getAllByRole('button')).toHaveLength(1)
      expect(
        screen.getByRole('button', { name: 'fix awaiting_approved_rules for Ada Reyes' })
      ).toBeInTheDocument()
    })

    // NOD-FD-1 = B (owner 12-08): one banner for the whole disagreement, income included. This
    // replaces OD-30's one "Forms disagree" banner per request (a release was per request).
    describe('the forms-disagree banner (NOD-FD-1 = B)', () => {
      const answers: ApiAidGridRow['holds'][number] = {
        code: 'household_answer_conflict',
        severity: 'hold',
        message: 'The forms disagree on an answer other than income: choose which form to use',
      }
      const savings = {
        code: 'household_answer_conflict',
        detail: {
          fields: {
            non_retirement_savings: [
              { value: 3200, person_cm_ids: [1000002] },
              { value: 3600, person_cm_ids: [1000010] },
            ],
            total_medical_expenses: [
              { value: 15000, person_cm_ids: [1000002] },
              { value: 2800, person_cm_ids: [1000010] },
            ],
          },
          resolved_by_correction: false,
        },
      }
      const camper = (id: string, person: number, name: string, holds: ApiAidGridRow['holds']) =>
        householdRequest(
          gridRow({
            request_id: id,
            person_cm_id: person,
            household_cm_id: 1000001,
            camper_name: name,
            holds,
          })
        )

      it('draws one banner for two children with income and two other answers disagreeing', () => {
        const page = householdPage({
          requests: [
            camper('r1', 1000002, 'Ada Reyes', [conflict, answers]),
            camper('r2', 1000010, 'Ben Reyes', [conflict, answers]),
          ],
          incomes: [income({ flags: [GROSS_CONFLICT, savings] })],
        })
        const formsActions = vi.fn(() => <span>forms actions</span>)
        render(<HoldBanners page={page} formsActions={formsActions} />)
        expect(screen.getAllByText('Forms disagree')).toHaveLength(1)
        expect(screen.queryByText('Income conflict')).toBeNull()
        expect(screen.getByText('Ada Reyes and Ben Reyes')).toBeInTheDocument()
        expect(
          screen.getByText(
            'Their forms disagree on 3 answers: Gross income $84,000 (Ada) vs $90,000 (Ben) · ' +
              'Savings (not retirement) $3,200 vs $3,600 · Medical expenses $15,000 vs $2,800'
          )
        ).toBeInTheDocument()
        // The figures replace the server's two messages.
        expect(screen.queryByText(conflict.message)).toBeNull()
        expect(screen.queryByText(answers.message)).toBeNull()
        expect(screen.getAllByText('forms actions')).toHaveLength(1)
        expect(formsActions).toHaveBeenCalledWith(page.requests, true)
      })

      it('draws one banner for four requests with one other answer disagreeing', () => {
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
            camper('r1', 1000002, 'Ada Reyes', [answers]),
            camper('r2', 1000010, 'Ben Reyes', [answers]),
            camper('r3', 1000011, 'Cy Reyes', [answers]),
            camper('r4', 1000002, 'Ada Reyes', [answers]),
          ],
          incomes: [income({ flags: [children] })],
        })
        const formsActions = vi.fn(() => null)
        render(<HoldBanners page={page} formsActions={formsActions} />)
        expect(screen.getAllByText('Forms disagree')).toHaveLength(1)
        expect(screen.getByText('Ada Reyes, Ben Reyes and Cy Reyes')).toBeInTheDocument()
        expect(
          screen.getByText('Their forms disagree on 1 answer: Children 3 (Ada) vs 2 (Ben)')
        ).toBeInTheDocument()
        expect(formsActions).toHaveBeenCalledWith(page.requests, false)
      })

      it('reads naturally with only the income disagreeing', () => {
        const page = householdPage({
          requests: [
            camper('r1', 1000002, 'Ada Reyes', [conflict]),
            camper('r2', 1000010, 'Ben Reyes', [conflict]),
          ],
          incomes: [income({ flags: [GROSS_CONFLICT] })],
        })
        render(<HoldBanners page={page} />)
        expect(screen.getAllByText('Forms disagree')).toHaveLength(1)
        expect(
          screen.getByText(
            'Their forms disagree on 1 answer: Gross income $84,000 (Ada) vs $90,000 (Ben)'
          )
        ).toBeInTheDocument()
      })

      // Review of #3460: with no figures to show, the banner keeps both holds' messages.
      it('says both holds’ messages when it has no figures (no income on the page)', () => {
        const page = householdPage({
          requests: [
            camper('r1', 1000002, 'Ada Reyes', [conflict, answers]),
            camper('r2', 1000010, 'Ben Reyes', [answers]),
          ],
          incomes: [],
        })
        render(<HoldBanners page={page} />)
        expect(screen.getAllByText('Forms disagree')).toHaveLength(1)
        expect(screen.getByText(`${conflict.message} · ${answers.message}`)).toBeInTheDocument()
      })

      it('hands the forms banner to formsActions, never to the per-hold actions', () => {
        const page = householdPage({
          requests: [camper('r1', 1000002, 'Ada Reyes', [answers])],
          incomes: [income({ flags: [savings] })],
        })
        const actions = vi.fn(() => null)
        render(<HoldBanners page={page} actions={actions} />)
        expect(actions).not.toHaveBeenCalled()
      })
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
