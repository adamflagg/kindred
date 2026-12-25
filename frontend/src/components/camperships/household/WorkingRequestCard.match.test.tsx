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
const tick = vi.fn()
const undo = vi.fn()
const ticking = {
  ...quiet,
  mutate: (vars: unknown, options?: { onSuccess?: () => void }) => {
    tick(vars)
    options?.onSuccess?.()
  },
}
const undoing = {
  ...quiet,
  mutateAsync: (vars: unknown) => {
    undo(vars)
    return Promise.resolve({})
  },
}
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidCancellation: () => quiet,
  useAidManualHold: () => quiet,
  useAidKeyAsk: () => quiet,
  useAidHoldRelease: () => quiet,
  useAidTickPosted: () => ticking,
  useAidTickAccepted: () => quiet,
  useAidUndoPosted: () => undoing,
  useAidRound3Decision: () => quiet,
  useAidRound3Amount: () => quiet,
  useAidHouseholdShare: () => quiet,
  useAidSessionResolve: () => quiet,
  useAidDuplicate: () => quiet,
  useAidHeadcount: () => quiet,
  useAidCostOverride: () => quiet,
  useAidCorrection: () => quiet,
  useAidRecordMatch: () => quiet,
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
const FUND = { key: 'riverbend_match', name: 'Riverbend Match' }

function renderCard(funds: Array<{ key: string; name: string }>, row = gridRow()) {
  render(
    <MemoryRouter>
      <WorkingRequestCard
        request={householdRequest(row)}
        page={householdPage({ match_funds: funds })}
        view={VIEW}
        canWork
        canApprove={false}
      />
    </MemoryRouter>
  )
}

describe('Set Match… on the request card', () => {
  it('opens the match form beside Set Cost… when the season has a match fund', async () => {
    renderCard([FUND])
    expect(screen.getByRole('button', { name: 'Set Cost…' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Set Match…' }))
    expect(screen.getByLabelText('Match amount')).toBeInTheDocument()
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent('Riverbend Match')
  })

  it('offers nothing when the season has no match fund, or the request exists only for a match', () => {
    renderCard([])
    expect(screen.queryByRole('button', { name: 'Set Match…' })).toBeNull()
  })

  it('does not offer it on a request made only for a match', () => {
    renderCard([FUND], gridRow({ match_only: true }))
    expect(screen.queryByRole('button', { name: 'Set Match…' })).toBeNull()
  })
})

describe('a request loaded from past records', () => {
  const NOTE = 'Loaded from past records: amounts are read-only'

  // The server refuses a cost and a match on any request with a loaded round (`_live`, `_reproduced_refusal`).
  it.each(['reproduced', 'campminder_only'])(
    'offers no Set Cost…, Clear or Set Match… (%s), and says why where they would be',
    (lock_source) => {
      renderCard(
        [FUND],
        gridRow({
          rounds: [roundOut(1, 'posted', { lock_source }), roundOut(2, 'not_decided')],
          cost_override: {
            reason_code: 'other',
            amount: 900,
            note: 'n',
            actor: 'a@example.com',
            at: '2026-03-04 02:00:00.000Z',
          },
        })
      )
      for (const name of ['Set Cost…', 'Clear', 'Set Match…'])
        expect(screen.queryByRole('button', { name })).toBeNull()
      expect(screen.getByText(new RegExp(NOTE))).toBeInTheDocument()
      // What the server still takes stays.
      expect(screen.getByRole('button', { name: 'Payer Shares…' })).toBeInTheDocument()
    }
  )

  it('says nothing on a request decided here', () => {
    renderCard([FUND], gridRow({ rounds: [roundOut(1, 'posted')] }))
    expect(screen.queryByText(new RegExp(NOTE))).toBeNull()
    expect(screen.getByRole('button', { name: 'Set Cost…' })).toBeInTheDocument()
  })
})

describe('Set Match… to remove a recorded match whose fund is no longer a match fund', () => {
  const recorded = (over: Parameters<typeof roundOut>[2] = {}) =>
    gridRow({
      rounds: [
        roundOut(1, 'needs_offer', {
          match_recorded: 500,
          match_fund_key: 'retired_match',
          match_recorded_fund_name: null,
          ...over,
        }),
      ],
    })

  it('is offered with no match fund in the season, and the form removes the match', async () => {
    renderCard([], recorded())
    await userEvent.click(screen.getByRole('button', { name: 'Set Match…' }))
    expect(screen.getByLabelText('Match amount')).toBeInTheDocument()
  })

  it('stays hidden with no match fund and no recorded match', () => {
    renderCard([], gridRow({ rounds: [roundOut(1, 'needs_offer')] }))
    expect(screen.queryByRole('button', { name: 'Set Match…' })).toBeNull()
  })

  it('stays hidden when the recorded match is locked (posted or converted)', () => {
    renderCard([], recorded({ match_posted: 500 }))
    expect(screen.queryByRole('button', { name: 'Set Match…' })).toBeNull()
  })
})

describe('a request made only for a match', () => {
  it('offers no appeal, Round 3 or hold, and keeps Cancel Request…', () => {
    renderCard(
      [FUND],
      gridRow({
        match_only: true,
        rounds: [roundOut(1, 'posted')],
        appeal_refusal: null,
      })
    )
    expect(screen.queryByRole('button', { name: 'Edit the Appeal…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Round 3 Ask…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Put on Hold…' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Cancel Request…' })).toBeInTheDocument()
  })

  it('still offers them on an ordinary request', () => {
    renderCard([FUND], gridRow({ rounds: [roundOut(1, 'posted')], appeal_refusal: null }))
    expect(screen.getByRole('button', { name: 'Round 3 Ask…' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Put on Hold…' })).toBeInTheDocument()
  })
})

describe('the card counts a late match that is owed as decided money', () => {
  const row = (over: Parameters<typeof gridRow>[0], late: Parameters<typeof roundOut>[2]) =>
    gridRow({
      total_decided: 800,
      total_posted: 800,
      stage: { round: 1, code: 'posted', label: 'R1 · Posted' },
      rounds: [
        roundOut(1, 'posted', { decided: 800, posted: 800, posted_on: '2027-03-09', ...late }),
      ],
      queues: [],
      ...over,
    })
  const OWED = { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' } as const
  const totalRow = () => screen.getByRole('cell', { name: 'Total' }).closest('tr')

  it.each([
    ['needs an offer', OWED],
    ['pending in CampMinder', { ...OWED, cm_pending: true }],
  ])('a late match %s: Total and Decided read 1,300, Posted stays 800', (_name, late) => {
    renderCard([FUND], row({}, { late_match: late }))
    expect(totalRow()).toHaveTextContent('$1,300')
    expect(screen.getByText(/^Decided/)).toHaveTextContent(/Decided \$1,300 · Posted \$800/)
  })

  it('a posted late match is already in the lock: counted once', () => {
    renderCard(
      [FUND],
      row(
        { total_decided: 1300, total_posted: 1300 },
        {
          decided: 1300,
          posted: 1300,
          match: 500,
          late_match: { ...OWED, status: 'posted', posted_on: '2027-03-12' },
        }
      )
    )
    expect(totalRow()).toHaveTextContent('$1,300')
    expect(screen.getByText(/^Decided/)).toHaveTextContent(/Decided \$1,300 · Posted \$1,300/)
  })

  it('a request no longer live does not count it', () => {
    renderCard([FUND], row({ request_status: 'withdrawn' }, { late_match: OWED }))
    expect(screen.getByText(/^Decided/)).toHaveTextContent(/Decided \$800 · Posted \$800/)
  })
})

describe('a late match on the request card', () => {
  const posted = (late: Parameters<typeof roundOut>[2]) =>
    gridRow({
      total_decided: 800,
      total_posted: 800,
      stage: { round: 1, code: 'posted', label: 'R1 · Posted' },
      rounds: [
        roundOut(1, 'posted', { decided: 800, posted: 800, posted_on: '2027-03-09', ...late }),
      ],
      queues: [],
    })
  const LATE = { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' } as const

  it('a late match is its own needs-an-offer line with Mark posted', async () => {
    tick.mockReset()
    renderCard([FUND], posted({ late_match: LATE }))
    expect(screen.getByText('Riverbend Match $500 · needs an offer')).toBeInTheDocument()
    // Round 1 itself reads as posted at the regular part: no "incl." for money it does not hold.
    expect(screen.queryByText(/incl\./)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $500' }))
    expect(tick).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: 'reqemma00000001', round: 1, amount: 500, match: true }] },
    })
  })

  it('reads "pending in CampMinder" and offers no Mark Posted when CampMinder already holds it', () => {
    renderCard([FUND], posted({ late_match: { ...LATE, cm_pending: true } }))
    expect(screen.getByText('Riverbend Match $500 · pending in CampMinder')).toBeInTheDocument()
    expect(screen.queryByText(/needs an offer/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).toBeNull()
  })

  it('shows a posted late match with its day and an Undo that needs a reason', async () => {
    undo.mockReset()
    // The server's own shape once the late match is ticked: it joins the lock, so decided = posted = 1,300.
    renderCard(
      [FUND],
      posted({
        decided: 1300,
        posted: 1300,
        match: 500,
        match_fund_name: 'Riverbend Match',
        late_match: { ...LATE, status: 'posted', posted_on: '2027-03-12' },
      })
    )
    expect(screen.getByText('incl. Riverbend Match $500')).toBeInTheDocument()
    expect(
      screen.getByText('Riverbend Match $500 · posted Mar 12 · counted in Round 1')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo Posted · match' }))
    await userEvent.type(screen.getByLabelText('Why undo Posted'), 'Ticked by mistake')
    await userEvent.click(screen.getByRole('button', { name: 'Undo Posted' }))
    expect(undo).toHaveBeenCalledWith({
      year: 2027,
      body: {
        request_id: 'reqemma00000001',
        round: 1,
        reason: 'Ticked by mistake',
        match: true,
      },
    })
  })
})

describe('a Round 1 whose match CampMinder already holds', () => {
  const open = (over: Parameters<typeof roundOut>[2]) =>
    gridRow({
      total_decided: 1550,
      total_posted: 350,
      stage: { round: 1, code: 'needs_offer', label: 'R1 · Needs an offer' },
      rounds: [
        roundOut(1, 'needs_offer', {
          decided: 1550,
          match: 350,
          match_fund_name: 'Riverbend Match',
          ...over,
        }),
      ],
      queues: ['needs_offer'],
    })

  it('a converted Round 1 shows its match posted, and Mark Posted names the whole amount it locks', async () => {
    tick.mockReset()
    renderCard([FUND], open({ match_posted: 350 }))
    expect(screen.getByText('Riverbend Match $350 · posted in CampMinder')).toBeInTheDocument()
    // #2996: the label is the confirmation, so it states what the tick locks: Round 1's whole decided amount, whose
    // lock replaces the match lock. The line above already says what CampMinder holds of it.
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,550' }))
    expect(tick).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: 'reqemma00000001', round: 1, amount: 1550 }] },
    })
  })

  it('a match CampMinder posted before the offer reads as in CampMinder, and is not offered again', () => {
    renderCard([FUND], open({ match_in_campminder: 350 }))
    expect(screen.getByText('Riverbend Match $350 · posted in CampMinder')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark Posted · locks $1,550' })).toBeInTheDocument()
  })

  it('a late match waiting with its own reason offers Mark Posted on the match only where the reason does', () => {
    const late = { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' } as const
    renderCard(
      [FUND],
      gridRow({
        rounds: [roundOut(1, 'posted', { decided: 800, posted: 800, late_match: late })],
        unticked: [
          {
            round: 1,
            code: 'family_level',
            message: 'CampMinder has $500 for this family that isn’t attached to a request yet.',
            mark_posted: false,
            label: 'Money to place',
            match: true,
          },
        ],
      })
    )
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).toBeNull()
  })

  it.each([
    ['family_level', 'Money to place', false, 'Riverbend Match $500 · money to place'],
    ['short_posting', 'Short in CM', true, 'Riverbend Match $500 · short in CM'],
    ['undone', 'Unmarked by hand', true, 'Riverbend Match $500 · unmarked by hand'],
  ] as const)(
    'a late match waiting with its own reason (%s) says that reason, not "needs an offer"',
    (code, label, markPosted, words) => {
      const late = { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' } as const
      renderCard(
        [FUND],
        gridRow({
          rounds: [roundOut(1, 'posted', { decided: 800, posted: 800, late_match: late })],
          unticked: [
            { round: 1, code, message: 'The reason.', mark_posted: markPosted, label, match: true },
          ],
          queues: ['not_reconciled'],
        })
      )
      expect(screen.getByText(words)).toBeInTheDocument()
      expect(screen.queryByText(/needs an offer/)).toBeNull()
    }
  )
})
