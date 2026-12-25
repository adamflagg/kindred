import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { aidOptions, aidPicked, aidPicker, chooseAid } from '../../../test/aidPicker'
import { KIT_EDITOR } from '../../../kit/tokens'
import { gridRow, ROW_EMMA } from '../requests/gridFixtures'
import {
  DuplicateForm,
  HeadcountForm,
  IncomeCorrection,
  SessionForm,
  SettleSessionForm,
  ShareForm,
} from './CaseworkForms'
import { createEditorExits } from './editorExits'
import { answerWords } from './householdModel'
import {
  applicationOut,
  householdPage,
  householdRequest,
  requestOut,
  SPLIT_PAGE,
  TIED_PAGE,
} from './householdFixtures'
import { income } from './sectionsFixtures'

const spies = {
  correction: vi.fn(),
  share: vi.fn(),
  session: vi.fn(),
  duplicate: vi.fn(),
  headcount: vi.fn(),
}
// What the next write does: settle at once, wait for the test, or be refused.
let outcome: Promise<unknown> | null = null
// Typed as a plain function: vitest 5's `Mock` type isn't callable under tsc (I1).
const writing = (spy: (vars: unknown) => unknown) => ({
  isPending: false,
  error: null,
  mutateAsync: (vars: unknown) => {
    spy(vars)
    return outcome ?? Promise.resolve({})
  },
})
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidCorrection: () => writing(spies.correction),
  useAidHouseholdShare: () => writing(spies.share),
  useAidSessionResolve: () => writing(spies.session),
  useAidDuplicate: () => writing(spies.duplicate),
  useAidHeadcount: () => writing(spies.headcount),
}))
let application: ReturnType<typeof applicationOut> | undefined = applicationOut()
let applicationError: Error | null = null
let applicationLoading = false
vi.mock('../../../hooks/camperships/useAidApplication', () => ({
  useAidApplication: () => ({
    data: application,
    isLoading: applicationLoading,
    error: applicationError,
  }),
}))

const PAGE = householdPage()
const done = vi.fn()
const countAnswer = () => {
  const income = PAGE.incomes[0]!
  return { income, answer: income.answers.find((a) => a.field === 'num_children')! }
}

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset()
  done.mockReset()
  outcome = null
  application = applicationOut()
  applicationError = null
  applicationLoading = false
})

describe('IncomeCorrection (main spec §9.3)', () => {
  it('corrects a count with its reason', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.clear(screen.getByLabelText('Children'))
    await userEvent.type(screen.getByLabelText('Children'), '4')
    await userEvent.type(screen.getByLabelText('Reason'), 'Confirmed by phone{Enter}')
    expect(spies.correction).toHaveBeenCalledWith({
      year: 2027,
      householdCmId: 1000001,
      body: { field: 'num_children', new_value: '4', reason: 'Confirmed by phone' },
    })
  })

  it("goes back to the form's figure on a corrected answer, sending null (the server 422s on '')", async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={{ ...answer, corrected: true }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.type(screen.getByLabelText('Reason'), 'The family was right')
    // Round 3: the way back is the "The form's 2" pick, which fills the field; saving sends null.
    await userEvent.click(screen.getByRole('button', { name: "The form's 2" }))
    expect(screen.getByLabelText('Children')).toHaveValue('2')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
    expect(spies.correction).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { field: 'num_children', new_value: null, reason: 'The family was right' },
      })
    )
  })

  it.each([
    ['money', 'total_rent', '900.00', '900'],
    ['count', 'num_children', '3', '3'],
  ])(
    'undoes a correction to a %s answer the family left blank, sending null',
    async (_, name, effective) => {
      const { income } = countAnswer()
      const blank = {
        field: name,
        synced: '',
        effective,
        corrected: true,
        changed_since_correction: false,
        history: [],
      }
      render(<IncomeCorrection page={PAGE} income={income} answer={blank} />)
      await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
      await userEvent.click(screen.getByRole('button', { name: "The form's —" }))
      expect(screen.getByRole('button', { name: "The form's —" })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
      expect(spies.correction).toHaveBeenCalledWith(
        expect.objectContaining({ body: { field: name, new_value: null, reason: '' } })
      )
    }
  )

  it.each([
    ['money', 'total_rent', '900.00', 'Rent', 'Enter the figure'],
    ['count', 'num_children', '3', 'Children', 'A whole number'],
  ])(
    'refuses an emptied %s box over a blank form answer: only its pick undoes the correction',
    async (_, name, effective, label, refusal) => {
      const { income } = countAnswer()
      const blank = {
        field: name,
        synced: '',
        effective,
        corrected: true,
        changed_since_correction: false,
        history: [],
      }
      render(<IncomeCorrection page={PAGE} income={income} answer={blank} />)
      await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
      const pick = () => screen.getByRole('button', { name: "The form's —" })
      await userEvent.clear(screen.getByLabelText(label))
      expect(pick()).toHaveAttribute('aria-pressed', 'false')
      await userEvent.type(screen.getByLabelText(label), '{Enter}')
      expect(spies.correction).not.toHaveBeenCalled()
      expect(screen.getByText(new RegExp(refusal))).toBeInTheDocument()

      await userEvent.click(pick())
      expect(pick()).toHaveAttribute('aria-pressed', 'true')
    }
  )

  it('does not read a half-typed figure as the blank form answer', async () => {
    const { income } = countAnswer()
    const blank = {
      field: 'total_rent',
      synced: '',
      effective: '900.00',
      corrected: true,
      changed_since_correction: false,
      history: [],
    }
    render(<IncomeCorrection page={PAGE} income={income} answer={blank} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.clear(screen.getByLabelText('Rent'))
    await userEvent.type(screen.getByLabelText('Rent'), '9x')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
    expect(spies.correction).not.toHaveBeenCalled()
  })

  it('renders a yes/no answer as a Yes/No select and sends the flag as a string (m5)', async () => {
    const { income } = countAnswer()
    const flag = {
      field: 'single_parent',
      synced: 'true',
      effective: 'true',
      corrected: false,
      changed_since_correction: false,
      history: [],
    }
    render(<IncomeCorrection page={PAGE} income={income} answer={flag} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await chooseAid(answerWords('single_parent'), 'No')
    await userEvent.type(screen.getByLabelText('Reason'), 'Not single after all{Enter}')
    expect(spies.correction).toHaveBeenCalledWith({
      year: 2027,
      householdCmId: 1000001,
      body: { field: 'single_parent', new_value: 'false', reason: 'Not single after all' },
    })
  })

  it('renders a money answer as a text input and sends the figure as plain digits (m5)', async () => {
    const { income } = countAnswer()
    const money = {
      field: 'total_rent',
      synced: '900.00',
      effective: '900.00',
      corrected: false,
      changed_since_correction: false,
      history: [],
    }
    render(<IncomeCorrection page={PAGE} income={income} answer={money} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    const input = screen.getByLabelText(answerWords('total_rent'))
    expect(input.tagName).toBe('INPUT')
    await userEvent.clear(input)
    await userEvent.type(input, '$1,200,000')
    await userEvent.type(screen.getByLabelText('Reason'), 'Lease on file{Enter}')
    expect(spies.correction).toHaveBeenCalledWith({
      year: 2027,
      householdCmId: 1000001,
      body: { field: 'total_rent', new_value: '1200000', reason: 'Lease on file' },
    })
  })

  it('offers the way back only on a corrected answer, and nothing on the income override', async () => {
    const { income, answer } = countAnswer()
    const { rerender } = render(
      <IncomeCorrection page={PAGE} income={income} answer={{ ...answer, corrected: false }} />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(screen.queryByRole('button', { name: /^The form's/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Another figure' })).toBeNull()
    rerender(
      <IncomeCorrection
        page={PAGE}
        income={income}
        answer={{
          ...answer,
          field: 'income_override',
          synced: 'confirmed_prior_year',
          effective: 'confirmed_prior_year',
        }}
      />
    )
    expect(screen.queryByRole('button', { name: 'Correct…' })).toBeNull()
  })

  it('asks for a figure the server can read before sending anything, with or without a reason', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.clear(screen.getByLabelText('Children'))
    await userEvent.type(screen.getByLabelText('Children'), '4.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
    expect(screen.getByText('A whole number')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Reason'), 'x{Enter}')
    expect(screen.getByText('A whole number')).toBeInTheDocument()
    expect(spies.correction).not.toHaveBeenCalled()
  })

  it('saves with no reason, sending it empty (Reason is optional: owner ruling 10-05)', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.clear(screen.getByLabelText('Children'))
    await userEvent.type(screen.getByLabelText('Children'), '4')
    await userEvent.type(screen.getByLabelText('Reason'), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
    expect(screen.queryByText('A reason is required')).toBeNull()
    expect(spies.correction).toHaveBeenCalledWith({
      year: 2027,
      householdCmId: 1000001,
      body: { field: 'num_children', new_value: '4', reason: '' },
    })
  })

  it("shows the server's refusal and keeps the form and what was typed", async () => {
    outcome = Promise.reject(new Error('a reason is required'))
    outcome.catch(() => undefined)
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.type(screen.getByLabelText('Reason'), 'Confirmed by phone{Enter}')
    expect(await screen.findByText('a reason is required')).toBeInTheDocument()
    expect(screen.getByLabelText('Reason')).toHaveValue('Confirmed by phone')
  })

  it('sends once while a save is outstanding, and closes only after it settles', async () => {
    let settle: () => void = () => undefined
    outcome = new Promise<void>((resolve) => {
      settle = resolve
    })
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.type(screen.getByLabelText('Reason'), 'Confirmed by phone')
    // Two submits in one tick, before any re-render could disable the button: only the ref stops the second.
    const form = screen.getByLabelText('Reason').closest('form')!
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    expect(spies.correction).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Save the Correction' })).toBeDisabled()
    await act(async () => {
      settle()
      await outcome
    })
    expect(screen.queryByLabelText('Reason')).toBeNull()
  })

  it('keeps the form open while a save is outstanding: Back is disabled and Esc does nothing', async () => {
    outcome = new Promise<void>(() => undefined)
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.type(screen.getByLabelText('Reason'), 'Confirmed by phone')
    act(() => {
      fireEvent.submit(screen.getByLabelText('Reason').closest('form')!)
    })
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    fireEvent.keyDown(screen.getByLabelText('Reason'), { key: 'Escape' })
    expect(screen.getByLabelText('Reason')).toBeInTheDocument()
  })

  it('reopens from the answer as it stands, with a blank reason, after Back', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.clear(screen.getByLabelText('Children'))
    await userEvent.type(screen.getByLabelText('Children'), '9')
    await userEvent.type(screen.getByLabelText('Reason'), 'half-typed')
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(screen.getByLabelText('Children')).toHaveValue(answer.effective)
    expect(screen.getByLabelText('Reason')).toHaveValue('')
  })

  it("leaves the page's open editor before opening (one open editor per page)", async () => {
    const exits = createEditorExits()
    const left = vi.fn()
    exits.register('reqemma00000001', (go) => {
      left()
      go()
    })
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} exits={exits} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(left).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Reason')).toBeInTheDocument()
  })
})

describe('Correct… where the forms disagree: quick picks (round 3, section 3)', () => {
  /** Emma's form (1000002) and Samuel's (1000010) disagree on three income answers. */
  const INCOME_FLAG = {
    code: 'income_conflict',
    detail: {
      fields: {
        total_gross_income: [
          { value: 84000, person_cm_ids: [1000002] },
          { value: 88000, person_cm_ids: [1000010] },
        ],
        expected_gross_income: [
          { value: 86500, person_cm_ids: [1000002] },
          { value: 90000, person_cm_ids: [1000010] },
        ],
        total_housing_expenses: [
          { value: 30000, person_cm_ids: [1000002] },
          { value: 36000, person_cm_ids: [1000010] },
        ],
      },
      resolved_by_correction: false,
    },
  }
  const torn = income({ flags: [INCOME_FLAG] })
  const page = householdPage({ incomes: [torn] })
  const housing = torn.answers.find((a) => a.field === 'total_housing_expenses')!
  const open = async () => {
    render(<IncomeCorrection page={page} income={torn} answer={housing} />)
    await userEvent.click(screen.getByRole('button', { name: 'Choose Which Form…' }))
  }

  // household-v4 section 3 (owner ruling 10-05): only an unsettled disagreeing answer says so.
  it('reads Choose Which Form… on an answer the forms still disagree on, and opens the same row', async () => {
    await open()
    expect(screen.queryByRole('button', { name: 'Correct…' })).toBeNull()
    expect(document.querySelector('[data-editor-box]')).toHaveTextContent(
      'Correcting · Housing expenses'
    )
  })

  it('keeps Correct… on a corrected answer and on one the forms agree on', () => {
    const { unmount } = render(
      <IncomeCorrection
        page={page}
        income={torn}
        answer={{ ...housing, effective: '33000', corrected: true }}
      />
    )
    expect(screen.getByRole('button', { name: 'Correct…' })).toBeInTheDocument()
    unmount()
    const rent = torn.answers.find((a) => a.field === 'total_rent')!
    render(<IncomeCorrection page={page} income={torn} answer={rent} />)
    expect(screen.getByRole('button', { name: 'Correct…' })).toBeInTheDocument()
  })

  it("heads the row with the answer and the forms' figures", async () => {
    await open()
    const box = document.querySelector('[data-editor-box]') as HTMLElement
    expect(box).toHaveTextContent('Correcting · Housing expenses')
    expect(box).toHaveTextContent('the forms say $30,000 (Emma) and $36,000 (Samuel)')
  })

  it("offers one pick per form's figure and Another figure, and a pick fills the Used field", async () => {
    await open()
    expect(screen.getByRole('button', { name: "Emma's $30,000" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Another figure' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: "Samuel's $36,000" }))
    expect(screen.getByLabelText('Housing expenses')).toHaveValue('36000')
  })

  it("saves the picked form's figure, with the reason optional", async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: "Samuel's $36,000" }))
    await userEvent.click(screen.getByRole('button', { name: 'Save the Correction' }))
    expect(spies.correction).toHaveBeenCalledWith({
      year: 2027,
      householdCmId: 1000001,
      body: { field: 'total_housing_expenses', new_value: '36000', reason: '' },
    })
  })

  it('saves the form’s figure as a figure, not null, so the conflict settles', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: "Emma's $30,000" }))
    await userEvent.type(screen.getByLabelText('Reason'), 'Called the family{Enter}')
    expect(spies.correction).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { field: 'total_housing_expenses', new_value: '30000', reason: 'Called the family' },
      })
    )
  })

  it('Another figure hands the Used field over for typing', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Another figure' }))
    expect(screen.getByLabelText('Housing expenses')).toHaveFocus()
  })

  it('an optional reason claims nothing: no "required" placeholder (owner 10-10)', async () => {
    await open()
    expect(screen.getByLabelText('Reason')).not.toHaveAttribute('placeholder')
  })

  it('a click on the Used label focuses the typed box', async () => {
    await open()
    screen.getByLabelText('Reason').focus()
    await userEvent.click(screen.getByText('Used'))
    expect(screen.getByLabelText('Housing expenses')).toHaveFocus()
  })

  it('says what saving settles, and opens on the Used field', async () => {
    await open()
    // Conformance #g6-correct (owner 10-10): the sentence moved to the buttons row's end, joined with
    // the key hint in one cut-with-a-title span, so it is no longer a text node of its own.
    expect(
      screen.getByText(/This settles 1 of the 3\. The hold clears when all three agree\./)
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Housing expenses')).toHaveFocus()
  })
})

describe('ShareForm (main spec §9.2)', () => {
  it('says the reason is required and logged with your name, as #g6-shares draws it (owner 10-10)', () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    expect(screen.getByLabelText('Reason')).toHaveAttribute(
      'placeholder',
      'required, logged with your name'
    )
  })

  it("sets another household's share as a percentage", async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    await chooseAid('Household', '2 · The Garcia Family')
    await userEvent.type(screen.getByLabelText('Share'), '40')
    await userEvent.type(screen.getByLabelText('Reason'), 'Parents agreed 60/40{Enter}')
    expect(spies.share).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      householdCmId: 1000003,
      body: { share_pct: '40', reason: 'Parents agreed 60/40' },
    })
  })

  // #3025 (owner, 2026-10-05): the household list names each by its label, its tie-break after it
  // (an <option> holds plain text only, so the tie-break follows a separator rather than greyed).
  it('lists the households by label, each tie-break after it, the chip number first', async () => {
    render(<ShareForm request={TIED_PAGE.requests[0]!} page={TIED_PAGE} onDone={done} />)
    const options = await aidOptions('Household')
    expect(options).toEqual([
      '1 · Pat Garcia · Riverside, CA',
      '2 · Pat Garcia · #1000003',
      'Another household…',
    ])
  })

  it('keeps the family name in the household list while the server sends no label', async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    const options = await aidOptions('Household')
    expect(options.slice(0, 2)).toEqual(['1 · The Johnson Family', '2 · The Garcia Family'])
  })

  it('takes a percentage only: no dollar unit, and a typed amount is refused as not a percentage', async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    expect(screen.queryByLabelText('Share as')).toBeNull()
    await userEvent.type(screen.getByLabelText('Share'), '140')
    await userEvent.type(screen.getByLabelText('Reason'), 'Typo{Enter}')
    expect(screen.getByText('At most 100%')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Share'))
    await userEvent.type(screen.getByLabelText('Share'), '$880{Enter}')
    expect(screen.getByText('A percentage, like 40 or 62.5')).toBeInTheDocument()
    expect(spies.share).not.toHaveBeenCalled()
  })

  it('adds a household that is not on the page by its CampMinder id', async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    await chooseAid('Household', 'Another household…')
    await userEvent.type(screen.getByLabelText('Household id'), '1000099')
    await userEvent.type(screen.getByLabelText('Share'), '25')
    await userEvent.type(screen.getByLabelText('Reason'), 'Third payer{Enter}')
    expect(spies.share).toHaveBeenCalledWith(
      expect.objectContaining({
        householdCmId: 1000099,
        body: { share_pct: '25', reason: 'Third payer' },
      })
    )
  })

  it('shows the percent unit and says what the server does with the other share (m2)', () => {
    render(<ShareForm request={householdRequest(ROW_EMMA)} page={SPLIT_PAGE} onDone={done} />)
    expect(screen.getByText('%')).toBeInTheDocument()
    expect(
      screen.getByText(
        "With one other household on this request, this tool fills the other household's share.",
        { exact: false }
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/holds .* until a second share is added/i)).toBeInTheDocument()
  })

  it('refuses a share of nothing before asking the server', async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    await userEvent.type(screen.getByLabelText('Share'), '0')
    await userEvent.type(screen.getByLabelText('Reason'), 'x{Enter}')
    expect(screen.getByText('More than 0%')).toBeInTheDocument()
    expect(spies.share).not.toHaveBeenCalled()
  })

  it("shows the server's refusal and stays open; done only on success", async () => {
    outcome = Promise.reject(new Error('a withdrawn request has no payers to set'))
    outcome.catch(() => undefined)
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    await userEvent.type(screen.getByLabelText('Share'), '50')
    await userEvent.type(screen.getByLabelText('Reason'), 'Split{Enter}')
    expect(await screen.findByText('a withdrawn request has no payers to set')).toBeInTheDocument()
    expect(done).not.toHaveBeenCalled()
  })

  it('closes after the write has settled, and Back closes without writing', async () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    await userEvent.type(screen.getByLabelText('Share'), '40')
    await userEvent.type(screen.getByLabelText('Reason'), 'ok{Enter}')
    expect(done).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(spies.share).toHaveBeenCalledTimes(1)
  })
})

describe('SessionForm, DuplicateForm, HeadcountForm', () => {
  // The candidates come on the row (GridRowOut.session_candidates), named by the server.
  const UNSETTLED = gridRow({
    ...ROW_EMMA,
    request_status: 'unmatched_session',
    session_candidates: [
      { session_cm_id: 1000101, name: 'Session 2' },
      { session_cm_id: 1000199, name: 'Session 3' },
    ],
  })

  it('settles the session from the candidates on the row, with no application read', async () => {
    application = undefined
    render(<SessionForm request={householdRequest(UNSETTLED)} onDone={done} />)
    expect(await aidOptions('Session')).toContain('Session 3')
    await chooseAid('Session', 'Session 2')
    await userEvent.type(screen.getByLabelText('Reason'), 'Registered for Session 2{Enter}')
    expect(spies.session).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { session_cm_id: 1000101, reason: 'Registered for Session 2' },
    })
  })

  it('says so when intake recorded no candidates', () => {
    render(
      <SessionForm
        request={householdRequest({ ...UNSETTLED, session_candidates: [] })}
        onDone={done}
      />
    )
    expect(
      screen.getByText('No candidate sessions are recorded for this request.')
    ).toBeInTheDocument()
  })

  // B4 (owner 2026-12-08): Settle Session… opens on Form intake's row, from the candidates intake recorded there.
  it('settles a request from candidates it is handed, starting on the session a chip asked for', async () => {
    const onSaved = vi.fn()
    render(
      <SettleSessionForm
        requestId="reqriley0000001"
        candidates={[
          { session_cm_id: 1000101, name: 'Session 2' },
          { session_cm_id: 1000199, name: 'Session 3' },
        ]}
        start={1000199}
        onSaved={onSaved}
        onCancel={done}
        onWhite={false}
      />
    )
    expect(aidPicked('Session')).toBe('Session 3')
    expect((screen.getByTestId('aid-editor-form').parentElement as HTMLElement).className).toBe(
      KIT_EDITOR
    )
    await userEvent.type(screen.getByLabelText('Reason'), 'Registered for Session 3{Enter}')
    expect(spies.session).toHaveBeenCalledWith({
      requestId: 'reqriley0000001',
      body: { session_cm_id: 1000199, reason: 'Registered for Session 3' },
    })
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(1000199))
  })

  it('keeps the other request and marks this one its duplicate', async () => {
    const duplicate = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    const page = householdPage({ requests: [householdRequest(ROW_EMMA), duplicate] })
    render(<DuplicateForm request={duplicate} page={page} onDone={done} />)
    await userEvent.type(screen.getByLabelText('Reason'), 'Sent twice{Enter}')
    expect(spies.duplicate).toHaveBeenCalledWith({
      requestId: 'reqemmadup00009',
      body: { duplicate_of: 'reqemma00000001', reason: 'Sent twice' },
    })
  })

  it("also offers the holder intake named when it is on another household's page (§9.2)", async () => {
    const pending = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    application = applicationOut({
      requests: [
        requestOut({
          id: 'reqemmadup00009',
          status: 'duplicate_pending',
          duplicate_of: 'reqemmaother01',
        }),
      ],
    })
    render(
      <DuplicateForm
        request={pending}
        page={householdPage({ requests: [pending] })}
        onDone={done}
      />
    )
    // Owner call 10-05 late: plain words, no raw id, until duplicates_waiting names it.
    expect(await aidOptions('Keep')).toContain('the request this one duplicates')
    await userEvent.type(screen.getByLabelText('Reason'), 'Second parent filed it{Enter}')
    expect(spies.duplicate).toHaveBeenCalledWith({
      requestId: 'reqemmadup00009',
      body: { duplicate_of: 'reqemmaother01', reason: 'Second parent filed it' },
    })
  })

  it('names the holder intake named by camper and session when it is on this page, though the pending row names no program', async () => {
    // The live read sends a pending duplicate's program as null (synthetic seed 9100133), so the
    // camper-and-session match misses its holder; the holder is still the card beside it.
    const pending = householdRequest(
      gridRow({
        ...ROW_EMMA,
        request_id: 'reqemmadup00009',
        request_status: 'duplicate_pending',
        program_key: null,
      })
    )
    application = applicationOut({
      requests: [
        requestOut({
          id: 'reqemmadup00009',
          status: 'duplicate_pending',
          duplicate_of: 'reqemma00000001',
        }),
      ],
    })
    const page = householdPage({ requests: [pending, householdRequest(ROW_EMMA)] })
    render(<DuplicateForm request={pending} page={page} onDone={done} />)
    const options = await aidOptions('Keep')
    // Owner call 10-05 late: camper · session, no raw id.
    expect(options).toEqual([`Emma Johnson · ${ROW_EMMA.session_name}`])
  })

  it('shows the id only to tell apart two options that would read the same (owner 10-05, as the label tie-break)', async () => {
    const pending = householdRequest(
      gridRow({ ...ROW_EMMA, request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    application = applicationOut({
      requests: [requestOut({ id: 'reqemmadup00009', duplicate_of: 'reqemma00000001' })],
    })
    const twin = householdRequest(gridRow({ ...ROW_EMMA, request_id: 'reqemma00000002' }))
    const page = householdPage({ requests: [pending, householdRequest(ROW_EMMA), twin] })
    render(<DuplicateForm request={pending} page={page} onDone={done} />)
    const options = await aidOptions('Keep')
    expect(options).toEqual([
      `Emma Johnson · ${ROW_EMMA.session_name} · reqemma00000001`,
      `Emma Johnson · ${ROW_EMMA.session_name} · reqemma00000002`,
    ])
  })

  it('says the read failed, not that nothing is on the page, when the application could not be read (m3)', async () => {
    const lone = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    const page = householdPage({ requests: [lone] })
    application = undefined
    applicationError = new Error('x')
    render(<DuplicateForm request={lone} page={page} onDone={done} />)
    expect(screen.getByText("Couldn't load the request this one duplicates.")).toBeInTheDocument()
    expect(screen.queryByText(/on this page/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(done).toHaveBeenCalled()
  })

  it('gives the loading lines a Back (m3)', async () => {
    const lone = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    application = undefined
    applicationLoading = true
    const { unmount } = render(
      <DuplicateForm request={lone} page={householdPage({ requests: [lone] })} onDone={done} />
    )
    expect(screen.getByText('Looking for the request to keep…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(done).toHaveBeenCalledTimes(1)
    unmount()
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    render(<HeadcountForm request={family} onDone={done} />)
    expect(screen.getByText('Loading the number of people…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(done).toHaveBeenCalledTimes(2)
  })

  it('does not list the named holder twice when it is on the page', async () => {
    const pending = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    application = applicationOut({
      requests: [requestOut({ id: 'reqemmadup00009', duplicate_of: 'reqemma00000001' })],
    })
    const page = householdPage({ requests: [householdRequest(ROW_EMMA), pending] })
    render(<DuplicateForm request={pending} page={page} onDone={done} />)
    expect(await aidOptions('Keep')).toHaveLength(1)
  })

  it('sets a Family Camp headcount, starting from what the application holds', async () => {
    application = applicationOut({
      requests: [
        requestOut({
          id: 'reqfamily000010',
          person_cm_id: 0,
          headcount_non_infant: 2,
          headcount_infant: 1,
        }),
      ],
    })
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    render(<HeadcountForm request={family} onDone={done} />)
    expect(screen.getByLabelText('Not infants')).toHaveValue('2')
    // Owner pass 3 (V6): the form says "number of people", never "headcount".
    expect(screen.getByText('Number of people')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set the Number of People' })).toBeInTheDocument()
    expect(screen.queryByText(/headcount/i)).toBeNull()
    await userEvent.clear(screen.getByLabelText('Not infants'))
    await userEvent.type(screen.getByLabelText('Not infants'), '3')
    await userEvent.type(screen.getByLabelText('Reason'), 'Billing shows three{Enter}')
    expect(spies.headcount).toHaveBeenCalledWith({
      requestId: 'reqfamily000010',
      body: { non_infant: 3, infant: 1, source: 'override', reason: 'Billing shows three' },
    })
  })

  it('shows a note, and no fields, when the headcount could not be read', () => {
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    application = undefined
    const { unmount } = render(<HeadcountForm request={family} onDone={done} />)
    expect(screen.getByText("Couldn't load this request's number of people.")).toBeInTheDocument()
    expect(screen.queryByLabelText('Not infants')).toBeNull()
    unmount()
    // Read, but the request is not in it.
    application = applicationOut({ requests: [requestOut({ id: 'reqother0000099' })] })
    render(<HeadcountForm request={family} onDone={done} />)
    expect(screen.getByText("Couldn't load this request's number of people.")).toBeInTheDocument()
  })

  // Item 12 (owner ruling 10-05): staff don't need a reason code; the server's is optional.
  describe('no reason code (item 12)', () => {
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    beforeEach(() => {
      application = applicationOut({
        requests: [
          requestOut({
            id: 'reqfamily000010',
            person_cm_id: 0,
            headcount_non_infant: 2,
            headcount_infant: 1,
          }),
        ],
      })
    })

    it('offers no Reason code: Not infants, Infants and Reason', () => {
      render(<HeadcountForm request={family} onDone={done} />)
      expect(screen.queryByLabelText('Reason code')).toBeNull()
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(screen.getByLabelText('Not infants')).toBeInTheDocument()
      expect(screen.getByLabelText('Infants')).toBeInTheDocument()
      expect(screen.getByLabelText('Reason')).toBeInTheDocument()
    })

    it('sends no reason_code, and needs none to send', async () => {
      render(<HeadcountForm request={family} onDone={done} />)
      await userEvent.type(screen.getByLabelText('Reason'), 'Billing shows three{Enter}')
      expect(screen.queryByText('Pick a reason code')).toBeNull()
      expect(spies.headcount).toHaveBeenCalledWith({
        requestId: 'reqfamily000010',
        body: { non_infant: 2, infant: 1, source: 'override', reason: 'Billing shows three' },
      })
    })
  })

  it('refuses a family of nobody before asking the server', async () => {
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    application = applicationOut({
      requests: [requestOut({ id: 'reqfamily000010', person_cm_id: 0 })],
    })
    render(<HeadcountForm request={family} onDone={done} />)
    await userEvent.type(screen.getByLabelText('Reason'), 'none{Enter}')
    expect(screen.getByText('A family needs at least one person')).toBeInTheDocument()
    expect(spies.headcount).not.toHaveBeenCalled()
  })
})

describe('every casework form closes on Esc as soon as it opens', () => {
  // The key goes to whatever has focus, with no click first: a form that never takes focus
  // leaves Esc on <body>, where nothing hears it.
  const esc = async (open: () => void) => {
    open()
    await userEvent.keyboard('{Escape}')
    expect(done).toHaveBeenCalledTimes(1)
  }

  it('Correct… (a count)', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByLabelText('Reason')).toBeNull()
  })

  it('Payer Shares…', async () => {
    await esc(() =>
      render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    )
  })

  it('Settle Session…', async () => {
    const unsettled = gridRow({
      ...ROW_EMMA,
      request_status: 'unmatched_session',
      session_candidates: [{ session_cm_id: 1000101, name: 'Session 2' }],
    })
    await esc(() => render(<SessionForm request={householdRequest(unsettled)} onDone={done} />))
  })

  it('Keep the Other Request…', async () => {
    const duplicate = householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
    const page = householdPage({ requests: [householdRequest(ROW_EMMA), duplicate] })
    await esc(() => render(<DuplicateForm request={duplicate} page={page} onDone={done} />))
  })

  it('Number of People…', async () => {
    const family = householdRequest(
      gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' })
    )
    application = applicationOut({
      requests: [requestOut({ id: 'reqfamily000010', person_cm_id: 0 })],
    })
    await esc(() => render(<HeadcountForm request={family} onDone={done} />))
  })
})

describe("every casework form's message-only state closes on Esc as soon as it opens", () => {
  // As the forms above: the key goes to whatever has focus, with no click first.
  const lone = () =>
    householdRequest(
      gridRow({ request_id: 'reqemmadup00009', request_status: 'duplicate_pending' })
    )
  const family = () =>
    householdRequest(gridRow({ request_id: 'reqfamily000010', person_cm_id: 0, camper_name: '' }))
  const escCloses = async (text: string) => {
    expect(screen.getByText(text)).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(done).toHaveBeenCalledTimes(1)
  }

  it('Settle Session…: no candidate sessions', async () => {
    render(
      <SessionForm
        request={householdRequest(
          gridRow({ ...ROW_EMMA, request_status: 'unmatched_session', session_candidates: [] })
        )}
        onDone={done}
      />
    )
    await escCloses('No candidate sessions are recorded for this request.')
  })

  it('Keep the Other Request…: still looking', async () => {
    application = undefined
    applicationLoading = true
    render(
      <DuplicateForm request={lone()} page={householdPage({ requests: [lone()] })} onDone={done} />
    )
    await escCloses('Looking for the request to keep…')
  })

  it("Keep the Other Request…: couldn't load", async () => {
    application = undefined
    applicationError = new Error('x')
    render(
      <DuplicateForm request={lone()} page={householdPage({ requests: [lone()] })} onDone={done} />
    )
    await escCloses("Couldn't load the request this one duplicates.")
  })

  it('Keep the Other Request…: nothing to keep', async () => {
    render(
      <DuplicateForm request={lone()} page={householdPage({ requests: [lone()] })} onDone={done} />
    )
    await escCloses('No other active request for this camper and session is on this page.')
  })

  it('Number of People…: loading', async () => {
    application = undefined
    applicationLoading = true
    render(<HeadcountForm request={family()} onDone={done} />)
    await escCloses('Loading the number of people…')
  })

  it("Number of People…: couldn't load", async () => {
    application = undefined
    render(<HeadcountForm request={family()} onDone={done} />)
    await escCloses("Couldn't load this request's number of people.")
  })
})

// Round 3 (mock section 2, option B): fields on the left, what saving does on the right.
describe('casework forms in two columns (round 3)', () => {
  const side = () => document.querySelector('[data-editor-side]') as HTMLElement

  it('moves the payer-shares note to the right, away from the fields', () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    expect(side()).toHaveTextContent(
      "With one other household on this request, this tool fills the other household's share."
    )
    expect(side()).not.toContainElement(aidPicker('Household'))
    for (const label of ['Share', 'Reason'])
      expect(side()).not.toContainElement(screen.getByLabelText(label))
  })

  it('draws Correct… as the mock’s one-column row, with no right column (round 3, section 3)', async () => {
    const { income, answer } = countAnswer()
    render(<IncomeCorrection page={PAGE} income={income} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(side()).toBeNull()
    expect(screen.getByLabelText('Children')).toBeInTheDocument()
  })

  // Conformance #g6 (owner 10-10): the kit's one row, the action first, then Back (was: Back, then the save).
  it('starts each buttons row with the save, then Back', () => {
    render(<ShareForm request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} onDone={done} />)
    const save = screen.getByRole('button', { name: 'Set the Share' })
    expect(save.parentElement?.firstElementChild).toBe(save)
    expect(save.nextElementSibling).toBe(screen.getByRole('button', { name: 'Back' }))
  })
})
