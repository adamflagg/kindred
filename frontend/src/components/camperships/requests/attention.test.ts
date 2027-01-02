import { describe, expect, it } from 'vitest'

import {
  attentionFor,
  attentionItems,
  codeWords,
  daysBetween,
  OPEN_REQUEST,
  TO_PLACE_STEP,
  waitingSince,
} from './attention'
import {
  confirmationOut,
  gridRow,
  roundOut,
  ROW_AVERY,
  ROW_EMMA,
  ROW_LIAM,
  ROW_RILEY,
  ROW_SAMUEL,
} from './gridFixtures'

const TODAY = '2027-04-01'

describe('codeWords (Decision 7)', () => {
  it('names a known check, and puts an unknown one into words', () => {
    expect(codeWords('household_income_conflict')).toBe('Income conflict')
    // OD-30 = A: the forms disagreeing on an answer other than income (children, expenses, rent, savings).
    expect(codeWords('household_answer_conflict')).toBe('Forms disagree')
    expect(codeWords('some_new_check')).toBe('Some new check')
  })

  it('words the held full-cost award type short, without naming anyone, so the grid column stays narrow', () => {
    expect(codeWords('full_cost_share_missing')).toBe('Full cost share missing')
  })

  it('has real words, not code words, for every pill that read as one', () => {
    expect(codeWords('in_campminder_not_ticked')).toBe('Mark Posted')
    expect(codeWords('session_not_running')).toBe('Session cancelled')
    expect(codeWords('no_round1_table')).toBe('No Round 1 table')
    expect(codeWords('round3_not_allowed')).toBe('No Round 3')
    expect(codeWords('round3_not_eligible')).toBe('Round 3 not eligible')
    expect(codeWords('r2_cap_negative')).toBe('Round 2 cap')
    expect(codeWords('unknown_override_reason')).toBe('Unknown reason')
  })

  // CS-30 (lead, 12-17): the row's stage already says "R1 · On hold", so the chip and Today share one short label.
  it('names the grant-before-offer hold in the words the chip and Today share', () => {
    expect(codeWords('grant_not_attached')).toBe('Grant needs a camper')
  })
})

describe('days', () => {
  it('counts whole camp days between two dates, read by their parts', () => {
    expect(daysBetween('2027-03-09', TODAY)).toBe(23)
    expect(daysBetween('2027-03-09T23:00:00Z', TODAY)).toBe(23)
    expect(daysBetween('not a date', TODAY)).toBeNull()
  })

  it("finds when the oldest posted, unaccepted round was posted (the server's _waiting_since)", () => {
    expect(waitingSince(ROW_SAMUEL)).toBe('2027-03-09')
    const row = gridRow({
      rounds: [
        roundOut(1, 'posted', { posted_on: '2027-03-09', accepted: true }),
        roundOut(2, 'posted', { posted_on: '2027-04-20' }),
      ],
    })
    expect(waitingSince(row)).toBe('2027-04-20')
    expect(waitingSince(ROW_EMMA)).toBeNull()
  })
})

describe('attentionFor (§4.4; D24, D31)', () => {
  it("puts a hold's words on its pill and the server's message beside it, with its next step", () => {
    expect(attentionFor(ROW_LIAM, 'all', TODAY)).toEqual({
      item: {
        level: 'hold',
        pill: 'Placeholder income',
        fact: 'Income was entered as $1, so no tier can be set. Call for the real figure and enter it as a correction.',
      },
      reason: 'Placeholder income',
      queue: 'holds',
      next: { kind: 'link', label: 'Enter the Income', at: 'income' },
    })
  })

  // D164 (owner 2026-10-14, amending D163): a cancellation with no reason stays a to-do until one is
  // given. Its next step is the household page's own button, Give a Reason….
  it('asks for a missing cancel reason, in its own view, pointing at Give a Reason…', () => {
    expect(attentionFor(ROW_RILEY, 'cancel_reason', TODAY)).toEqual({
      item: { level: 'note', pill: 'Give a reason', fact: 'No reason recorded' },
      reason: 'Give a reason',
      queue: 'cancel_reason',
      next: { kind: 'link', label: 'Give a Reason…', at: 'request' },
    })
  })

  // Owner ruling 2026-12-16: a later grant took the posted award past the cost. The registrar lowers it in
  // CampMinder by just the extra; nothing in Kindred is the fix, so the step is plain words.
  it('names the posted award to lower by the amount over the cost, with a CampMinder step', () => {
    const fact =
      'The posted award and outside grants are $500 over the cost. Lower the award by $500 in CampMinder; this clears after the next sync.'
    const row = gridRow({ todos: [{ code: 'lower_award', message: fact, amount: 500 }] })
    expect(attentionFor(row, 'all', TODAY)).toEqual({
      item: { level: 'note', pill: 'Lower award $500', fact },
      reason: 'Lower the award',
      queue: null,
      next: { kind: 'text', text: 'Lower it in CampMinder; it clears after the next sync' },
    })
  })

  it('reads Move grant when the camper switched sessions, with no figure', () => {
    const todo = { code: 'refund_grant', message: 'Emma moved', amount: 1500, moved: true }
    expect(attentionFor(gridRow({ todos: [todo] }), 'all', TODAY)?.item).toEqual({
      level: 'note',
      pill: 'Move grant',
      fact: 'Emma moved',
    })
  })

  // Owner ruling 2026-12-21: a full-cost partner's grant sits on a camper who cancelled. The camp refunds the
  // partner, then the line is reversed in CampMinder; nothing in Kindred is the fix, so the step is plain words.
  it('names the grant to refund to the partner, with a CampMinder step', () => {
    const fact =
      'Refund Full-cost program by Oct 30, 2027: Emma Johnson is cancelled or withdrawn from Session 2 in CampMinder, and Full-cost program paid $1,500 for it. Once it is refunded, reverse that line in CampMinder; this clears after the next sync.'
    const row = gridRow({ todos: [{ code: 'refund_grant', message: fact, amount: 1500 }] })
    expect(attentionFor(row, 'all', TODAY)).toEqual({
      item: { level: 'note', pill: 'Refund $1,500', fact },
      reason: 'Refund the grant',
      queue: null,
      next: {
        kind: 'text',
        text: 'Refund it, then reverse the line in CampMinder; it clears after the next sync',
      },
    })
  })

  // Owner 2026-12-21: a camper who switched sessions still attends, so the line moves with them; the step agrees.
  it('says to move the line, or refund it, for a camper who switched sessions', () => {
    const row = gridRow({
      todos: [{ code: 'refund_grant', message: 'Moved', amount: 1500, moved: true }],
    })
    expect(attentionFor(row, 'all', TODAY)?.next).toEqual({
      kind: 'text',
      text: 'Move the line in CampMinder, or refund it and reverse it; it clears after the next sync',
    })
  })

  it('draws nothing for a to-do it does not know (only the cancel-reason one has a pill)', () => {
    const withTodo = gridRow({ todos: [{ code: 'something_new', message: 'Check the new thing' }] })
    expect(attentionFor(withTodo, 'all', TODAY)).toEqual(attentionFor(gridRow({}), 'all', TODAY))
  })

  it('shows a queue view its own item first, and All the first that matters', () => {
    expect(attentionFor(ROW_RILEY, 'all', TODAY)?.item.pill).toBe('Reverse posting')
    // Owner rulings 10-04 late: the cell's pills are in sentence case. Was "short $210".
    expect(attentionFor(ROW_SAMUEL, 'not_reconciled', TODAY)?.item.pill).toBe('Short $210')
    expect(attentionFor(ROW_SAMUEL, 'waiting_on_family', TODAY)?.item).toEqual({
      level: 'note',
      pill: 'Waiting 23 days',
      fact: "The family hasn't replied: follow up, then check Accepted.",
    })
  })

  // #2996 C1: a round CampMinder covers in full waits on the family at once, before tonight's tick
  // gives it a posting date. It still says why it is in Waiting, with no day count to give.
  it('says a C1 round is waiting on the family though it has no posting date yet', () => {
    const c1 = gridRow({
      rounds: [roundOut(1, 'needs_offer', { decided: 900, cm_pending: true })],
      queues: ['waiting_on_family'],
    })
    expect(attentionFor(c1, 'waiting_on_family', TODAY)).toEqual({
      item: {
        level: 'note',
        pill: 'Waiting on the family',
        fact: "The family hasn't replied: follow up, then check Accepted.",
      },
      reason: 'Waiting on the family',
      queue: 'waiting_on_family',
      // The Accepted tick, as for any waiting row (Full GO, #2951).
      next: { kind: 'tick', label: 'Check Accepted' },
    })
  })

  it('says "day" for one day and "days" otherwise on the waiting pill', () => {
    expect(attentionFor(ROW_SAMUEL, 'waiting_on_family', '2027-03-10')?.item.pill).toBe(
      'Waiting 1 day'
    )
    expect(attentionFor(ROW_SAMUEL, 'waiting_on_family', '2027-03-11')?.item.pill).toBe(
      'Waiting 2 days'
    )
  })

  it('keeps the cents wherever a sentence is checked against CampMinder (D74)', () => {
    const base = ROW_SAMUEL.confirmation!
    const reconciling = (over: Partial<typeof base>) =>
      gridRow({
        confirmation: { ...base, reconciled: false, ...over },
        queues: ['not_reconciled'],
      })
    const short = reconciling({ status: 'short', locked: 865, in_campminder: 864.72, gap: -0.28 })
    expect(attentionFor(short, 'not_reconciled', TODAY)?.item).toMatchObject({
      pill: 'Short $0.28',
      fact: 'CampMinder shows $864.72.',
    })
    const missing = reconciling({ status: 'not_in_campminder', locked: 864.72, in_campminder: 0 })
    expect(attentionFor(missing, 'not_reconciled', TODAY)?.item.fact).toBe(
      'Posted $864.72; the last sync found nothing for it.'
    )
    const live = {
      ...ROW_RILEY,
      confirmation: { ...ROW_RILEY.confirmation!, in_campminder: 1290.4 },
    }
    expect(attentionFor(live, 'to_reverse', TODAY, true)?.item.fact).toContain(
      '$1,290.40 still live in CampMinder'
    )
    const lower = gridRow({ todos: [{ code: 'lower_award', message: '', amount: 87.72 }] })
    expect(attentionFor(lower, 'all', TODAY)?.item.pill).toBe('Lower award $87.72')
    const refund = gridRow({ todos: [{ code: 'refund_grant', message: '', amount: 1500.5 }] })
    expect(attentionFor(refund, 'all', TODAY)?.item.pill).toBe('Refund $1,500.50')
  })

  it("says how much CampMinder still holds on a request to reverse, from the ledger's own figure", () => {
    // The server's To reverse means live ledger lines remain: the amount is what CampMinder holds,
    // not the lock (Ruling 2026-10-01 (plan review), number-meaning fix 2).
    const short = {
      ...ROW_RILEY,
      confirmation: { ...ROW_RILEY.confirmation!, in_campminder: 1290 },
    }
    expect(attentionFor(short, 'to_reverse', TODAY, true)?.item.fact).toBe(
      '$1,290 still live in CampMinder: reverse it there; the row clears on the next sync.'
    )
    expect(
      attentionFor({ ...ROW_RILEY, confirmation: null }, 'to_reverse', TODAY, true)?.item.fact
    ).toBe('Reverse the posting in CampMinder; the row clears on the next sync.')
  })

  it('keeps the cancel date on the line where the visible columns have no Cancelled on (O2)', () => {
    const short = {
      ...ROW_RILEY,
      confirmation: { ...ROW_RILEY.confirmation!, in_campminder: 1290 },
    }
    expect(attentionFor(short, 'to_reverse', TODAY, false)?.item.fact).toBe(
      'Cancelled Jun 2: $1,290 still live in CampMinder: reverse it there; the row clears on the next sync.'
    )
    expect(attentionFor(short, 'all', TODAY)?.item.fact).toMatch(/^Cancelled Jun 2: /)
    expect(attentionFor({ ...ROW_RILEY, confirmation: null }, 'all', TODAY, false)?.item.fact).toBe(
      'Cancelled Jun 2: Reverse the posting in CampMinder; the row clears on the next sync.'
    )
  })

  it('names the amount from the day the session is marked, posted here or not, and says no Cancelled (423)', () => {
    const marked = gridRow({
      holds: [
        {
          code: 'session_not_running',
          severity: 'hold',
          message:
            'This session was cancelled: cancel the request or move it to a session that runs',
        },
      ],
      to_reverse: true,
      reverse_amount: 1700,
      queues: ['holds', 'to_reverse'],
    })
    for (const shown of [true, false]) {
      expect(attentionFor(marked, 'to_reverse', TODAY, shown)?.item).toEqual({
        level: 'note',
        pill: 'Reverse posting',
        fact: '$1,700 still live in CampMinder: reverse it there; the row clears on the next sync.',
      })
    }
    expect(attentionFor(marked, 'all', TODAY)?.item.pill).toBe('Session cancelled')
  })

  it('leads a withdrawn or duplicate request to reverse with that word in every view, never Cancelled (F1a/F1b)', () => {
    for (const [status, word] of [
      ['withdrawn', 'Withdrawn'],
      ['duplicate', 'Duplicate'],
    ] as const) {
      const live = { ...ROW_RILEY, request_status: status, cancellation: null }
      const none = { ...live, confirmation: null }
      for (const shown of [true, false]) {
        expect(attentionFor(live, 'to_reverse', TODAY, shown)?.item.fact).toBe(
          `${word}: $1,500 still live in CampMinder: reverse it there; the row clears on the next sync.`
        )
        expect(attentionFor(none, 'to_reverse', TODAY, shown)?.item.fact).toBe(
          `${word}: Reverse the posting in CampMinder; the row clears on the next sync.`
        )
      }
    }
  })

  it('names a Round 3 waiting on finance with its amount', () => {
    const row = gridRow({
      rounds: [roundOut(3, 'pending_approval', { pending_approval: 450 })],
      queues: ['pending_approval'],
    })
    expect(attentionFor(row, 'pending_approval', TODAY)?.item).toEqual({
      level: 'note',
      pill: 'Pending approval',
      fact: "R3 $450 is above the registrar's limit: finance approves it from Today › Pending approval.",
    })
  })

  it('carries a server note as a note, and a row that needs nothing draws nothing', () => {
    const row = gridRow({
      notes: [
        {
          code: 'income_above',
          severity: 'warn',
          message: 'Income is above the season’s note figure.',
        },
      ],
    })
    expect(attentionItems(row, TODAY)).toEqual([
      {
        item: {
          level: 'note',
          pill: 'High income',
          fact: 'Income is above the season’s note figure.',
        },
        reason: 'High income',
        queue: null,
        next: OPEN_REQUEST,
      },
    ])
    expect(attentionFor(ROW_EMMA, 'all', TODAY)).toBeNull()
  })

  it('says a confirmed request still waits on a payer share', () => {
    const row = gridRow({
      confirmation: {
        status: 'confirmed',
        locked: 1800,
        in_campminder: 900,
        gap: 0,
        on: '2027-03-10',
        reconciled: false,
        family_unplaced: 0,
        shares: [
          { household_cm_id: 1000001, expected: 900, in_campminder: 900, status: 'confirmed' },
          {
            household_cm_id: 1000003,
            expected: 900,
            in_campminder: 0,
            status: 'not_in_campminder',
          },
        ],
      },
      queues: ['not_reconciled'],
    })
    // Owner rulings 10-04 late: sentence case. Was "a share unconfirmed".
    expect(attentionFor(row, 'not_reconciled', TODAY)?.item.pill).toBe('A share unconfirmed')
    const two = gridRow({
      confirmation: confirmationOut({
        status: 'confirmed',
        reconciled: false,
        shares: [
          { household_cm_id: 1000001, expected: 900, in_campminder: 0, status: 'short' },
          { household_cm_id: 1000003, expected: 900, in_campminder: 0, status: 'short' },
        ],
      }),
      queues: ['not_reconciled'],
    })
    expect(attentionFor(two, 'not_reconciled', TODAY)?.item.pill).toBe('2 shares unconfirmed')
  })

  it('draws no text for a reversed lock: it is always reconciled, and would print $0 (F6e)', () => {
    const row = gridRow({
      confirmation: {
        status: 'reversed',
        locked: 0,
        in_campminder: 0,
        gap: 0,
        on: '2027-06-03',
        reconciled: false,
        family_unplaced: 0,
        shares: [],
      },
      queues: ['not_reconciled'],
    })
    expect(attentionFor(row, 'not_reconciled', TODAY)).toBeNull()
  })

  it('words the reconciliation facts without repeating the Posted column or the pill (F6a, F6b, F6d)', () => {
    const base = ROW_SAMUEL.confirmation!
    const short = attentionFor(ROW_SAMUEL, 'not_reconciled', TODAY)?.item
    expect(short?.fact).toMatch(/^CampMinder shows \$[\d,]+\.$/)
    const missing = gridRow({
      confirmation: {
        ...base,
        status: 'not_in_campminder',
        in_campminder: 0,
        gap: -1000,
        locked: 1000,
        reconciled: false,
      },
      queues: ['not_reconciled'],
    })
    expect(attentionFor(missing, 'not_reconciled', TODAY)?.item.fact).toBe(
      'Posted $1,000; the last sync found nothing for it.'
    )
    // Owner ruling V1 (10-03): one vocabulary with the back end's "Short in CM". Was "not in CampMinder".
    expect(attentionFor(missing, 'not_reconciled', TODAY)?.item.pill).toBe('Missing in CM')
  })

  it('words the payer-share fact as a to-do, not as a repeat of the pill (F6d)', () => {
    const row = gridRow({
      confirmation: {
        status: 'confirmed',
        locked: 1800,
        in_campminder: 900,
        gap: 0,
        on: '2027-03-10',
        reconciled: false,
        family_unplaced: 0,
        shares: [
          { household_cm_id: 1, expected: 900, in_campminder: 0, status: 'not_in_campminder' },
        ],
      },
      queues: ['not_reconciled'],
    })
    expect(attentionFor(row, 'not_reconciled', TODAY)?.item.fact).toBe(
      'Check the payer shares on the household page.'
    )
  })

  it('words the queue items that repeated their pill (F2, F4, F5)', () => {
    const unsettled = gridRow({
      request_status: 'unmatched_session',
      queues: ['session_not_settled'],
    })
    expect(attentionFor(unsettled, 'session_not_settled', TODAY)?.item.fact).toBe(
      'Resolve it on the household page.'
    )
    const dup = gridRow({
      request_status: 'duplicate_pending',
      camper_name: 'Emma Lee',
      queues: ['duplicates'],
    })
    expect(attentionFor(dup, 'duplicates', TODAY)?.item.fact).toBe(
      'Same camper and session as another request: keep one on the household page.'
    )
    expect(attentionFor({ ...dup, camper_name: '' }, 'duplicates', TODAY)?.item.fact).toBe(
      'Same family and session as another request: keep one on the household page.'
    )
  })

  it('shows just the pill when a server text only repeats it, in the grid only (O1)', () => {
    const row = gridRow({
      notes: [
        { code: 'ask_above_cost', severity: 'warn', message: 'The ask is above the cost' },
        { code: 'income_above', severity: 'warn', message: 'Adjusted income is above $150,000' },
      ],
    })
    const [first, second] = attentionItems(row, TODAY)
    expect(first?.item).toEqual({ level: 'note', pill: 'Ask above cost', fact: '' })
    expect(second?.item.fact).toBe('Adjusted income is above $150,000')
  })

  it("does not say the pill's words again when the server's text opens with them", () => {
    const message = 'Late grant: not taken off Round 1'
    const row = gridRow({ notes: [{ code: 'late_grant', severity: 'warn', message }] })
    expect(attentionItems(row, TODAY)[0]?.item).toEqual({
      level: 'note',
      pill: 'Late grant',
      fact: 'not taken off Round 1',
    })
  })
})

// Batch 4: each reason's next step for the opened row's detail line. The labels are the round 6
// mock's (grid-layout-options.html nextAction), owner-approved in title case (10-03). #2943 has no
// writers, so every step is a link to where it is done today (the household page: its income
// section, or the request's card) or plain words; a step that is a tick or the editor (the mock's
// buttons) is null here, and #2951 / #2948 add it.
// Owner rulings 10-04 late (grid follow-up): a group key never carries a value, so each item has a
// fixed reason word beside its pill, which may carry an amount, a day count or a share count.
describe("an item's reason: its pill without the figure", () => {
  it('says Short or Over, Shares unconfirmed and Waiting on the family where the pill has a figure', () => {
    expect(attentionFor(ROW_SAMUEL, 'not_reconciled', TODAY)?.reason).toBe('Short')
    expect(attentionFor(ROW_SAMUEL, 'waiting_on_family', TODAY)?.reason).toBe(
      'Waiting on the family'
    )
    const over = gridRow({
      confirmation: confirmationOut({
        status: 'over',
        locked: 1500,
        in_campminder: 1575,
        reconciled: false,
      }),
      queues: ['not_reconciled'],
    })
    expect(attentionFor(over, 'all', TODAY)?.item.pill).toBe('Over $75')
    expect(attentionFor(over, 'all', TODAY)?.reason).toBe('Over')
    const shares = gridRow({
      confirmation: confirmationOut({
        status: 'confirmed',
        reconciled: false,
        shares: [
          { household_cm_id: 1000001, expected: 900, in_campminder: 0, status: 'short' },
          { household_cm_id: 1000003, expected: 900, in_campminder: 0, status: 'short' },
        ],
      }),
      queues: ['not_reconciled'],
    })
    expect(attentionFor(shares, 'all', TODAY)?.reason).toBe('Shares unconfirmed')
  })

  it('is the pill itself where the pill has no figure', () => {
    expect(attentionFor(ROW_LIAM, 'all', TODAY)?.reason).toBe('Placeholder income')
    expect(attentionFor(ROW_RILEY, 'all', TODAY)?.reason).toBe('Reverse posting')
    const missing = gridRow({
      confirmation: confirmationOut({
        status: 'not_in_campminder',
        locked: 1000,
        in_campminder: 0,
        reconciled: false,
      }),
      queues: ['not_reconciled'],
    })
    expect(attentionFor(missing, 'all', TODAY)?.reason).toBe('Missing in CM')
    const note = gridRow({
      notes: [{ code: 'py_confirm_tier_change', severity: 'warn', message: 'The tier changed.' }],
    })
    expect(attentionFor(note, 'all', TODAY)?.reason).toBe('Tier change')
  })
})

describe('the next step (batch 4; labels owner-approved in title case, 10-03)', () => {
  it('names the open-the-request step in title case', () => {
    expect(OPEN_REQUEST).toEqual({ kind: 'link', label: 'Open the Request', at: 'request' })
  })

  const nextOf = (
    row: Parameters<typeof attentionFor>[0],
    view: Parameters<typeof attentionFor>[1]
  ) => attentionFor(row, view, TODAY)?.next
  const hold = (code: string) =>
    gridRow({ holds: [{ code, severity: 'hold', message: 'A hold.' }], queues: ['holds'] })
  const link = (label: string, at: 'income' | 'request' | 'grants' = 'request') => ({
    kind: 'link' as const,
    label,
    at,
  })

  it('sends an income hold to the household income section', () => {
    expect(nextOf(hold('household_income_conflict'), 'holds')).toEqual(
      link('Enter the Income', 'income')
    )
    expect(nextOf(hold('placeholder_income'), 'holds')).toEqual(link('Enter the Income', 'income'))
    // OD-30: the forms disagreeing on another answer is settled on the same Income tab.
    expect(nextOf(hold('household_answer_conflict'), 'holds')).toEqual(
      link('Choose Which Form', 'income')
    )
  })

  it("sends the other holds to the request's card", () => {
    expect(nextOf(hold('payer_shares_incomplete'), 'holds')).toEqual(link('Check the Payer Shares'))
    // Owner ruling (10-04 late): a manual hold is LIFTED, matching the household page's "Lift…" button.
    expect(nextOf(hold('manual_hold'), 'holds')).toEqual(link('Lift the Hold…'))
    expect(nextOf(hold('unmatched_session'), 'holds')).toEqual(link('Pick the Session'))
    expect(nextOf(hold('multiple_grants'), 'holds')).toEqual(OPEN_REQUEST)
  })

  // Full GO (owner, 10-03): Waiting's next step is the row's own Accepted tick, a button. The hand
  // "Mark Posted" rides `unticked[]`, so the note stays null. Was: all three null.
  it("makes Waiting's next step the Accepted tick, and leaves Mark Posted to unticked[]", () => {
    expect(nextOf(ROW_SAMUEL, 'waiting_on_family')).toEqual({
      kind: 'tick',
      label: 'Check Accepted',
    })
    const marked = gridRow({
      notes: [{ code: 'in_campminder_not_ticked', severity: 'warn', message: 'In CampMinder.' }],
    })
    expect(nextOf(marked, 'all')).toBeNull()
  })

  // Owner ruling (10-04 late): there is no award editor by design; the above-cost hold clears by
  // correcting the cost, the grants or the amount, so the step on the request's card says so.
  // Was: "Edit the Award" (ruling (b), 10-03).
  it("sends an award above cost to the request's card to fix the cost or grants", () => {
    expect(nextOf(hold('award_above_cost'), 'holds')).toEqual(link('Fix Cost or Grants'))
  })

  // CS-30: the hold clears only by attaching the grant, which is done on the household's Grants tab (its banner
  // offers Place on a Camper…, or To place for the camp's match).
  it("sends a grant-before-offer hold to the household's grants", () => {
    expect(nextOf(hold('grant_not_attached'), 'holds')).toEqual(link('Attach the Grant', 'grants'))
  })

  it('says where nothing can be done in Kindred', () => {
    expect(nextOf(ROW_RILEY, 'to_reverse')).toEqual({
      kind: 'text',
      text: 'Reverse it in CampMinder; nothing to do here',
    })
  })

  // Owner V1 (10-03) and #2996: a hand tick awaiting tonight's sync is no exception (the server reads
  // it reconciled and keeps it out of Not reconciled; CM ✓ says pending). The "awaiting tonight's
  // sync" pill, its text and its "Nothing to do; tonight's sync confirms it" step are retired. Was:
  // that step asserted here.
  it("has no item for a check awaiting tonight's sync", () => {
    const awaiting = gridRow({
      confirmation: confirmationOut({ status: 'awaiting_sync', on: null, reconciled: false }),
      queues: [],
    })
    expect(attentionFor(awaiting, 'all', TODAY)).toBeNull()
  })

  it("sends the queue items to the request's card", () => {
    expect(nextOf(ROW_SAMUEL, 'not_reconciled')).toEqual(link('Check the Posting'))
    const pending = gridRow({
      rounds: [roundOut(3, 'pending_approval', { pending_approval: 450 })],
      queues: ['pending_approval'],
    })
    expect(nextOf(pending, 'pending_approval')).toEqual(link('Approve Round 3 (Finance)'))
    expect(
      nextOf(
        gridRow({ request_status: 'unmatched_session', queues: ['session_not_settled'] }),
        'all'
      )
    ).toEqual(link('Pick the Session'))
    expect(
      nextOf(gridRow({ request_status: 'duplicate_pending', queues: ['duplicates'] }), 'all')
    ).toEqual(link('Choose Which to Keep'))
    expect(nextOf(hold('duplicate_survivor_withdrawn'), 'duplicates')).toEqual(
      link('Choose Which to Keep')
    )
    const share = gridRow({
      confirmation: confirmationOut({
        reconciled: false,
        shares: [{ household_cm_id: 1000003, expected: 100, in_campminder: 50, status: 'short' }],
      }),
      queues: ['not_reconciled'],
    })
    expect(nextOf(share, 'not_reconciled')).toEqual(link('Check the Payer Shares'))
  })
})

// #2996 direction (b): money CampMinder holds for a round the overnight tick refused. The server sends
// why (`unticked`): the pill (`label`) and the words beside it (`message`), both drawn as sent.
describe('Not reconciled: money with no Posted tick (#2996)', () => {
  const SENTENCE =
    'CampMinder shows $1,300 posted for Round 1, but the offer is $1,500. Check the posting in CampMinder, then click Mark Posted.'
  const short = gridRow({
    rounds: [roundOut(1, 'needs_offer', { decided: 1500 })],
    unticked: [
      {
        round: 1,
        code: 'short_posting',
        label: 'Short in CM',
        message: SENTENCE,
        mark_posted: true,
      },
    ],
    queues: ['not_reconciled'],
  })

  // #2951 (hand tick): where the server says a hand tick is the way through, the step is Mark
  // Posted on that round. Was: no step (#2943 has no writers).
  it("puts the server's pill and sentence on the row, and Mark Posted where the server allows it", () => {
    expect(attentionFor(short, 'not_reconciled', TODAY)).toEqual({
      item: { level: 'note', pill: 'Short in CM', fact: SENTENCE },
      reason: 'Short in CM',
      queue: 'not_reconciled',
      next: { kind: 'markPosted', label: 'Mark Posted', round: 1 },
    })
    const toPlace = gridRow({
      unticked: [
        {
          round: 1,
          code: 'family_level',
          label: 'Money to place',
          message: 'A sentence.',
          mark_posted: false,
        },
      ],
      queues: ['not_reconciled'],
    })
    expect(attentionFor(toPlace, 'not_reconciled', TODAY)?.next).toEqual(TO_PLACE_STEP)
  })
})

// Owner ruling C (10-06): "'Place It in Money › To Place ›' on the grid pill and the household page".
describe('Not reconciled: family-level money goes to To place (ruling C)', () => {
  const money = (code: 'family_level' | 'decided_zero') =>
    gridRow({
      unticked: [
        { round: 1, code, label: 'Money to place', message: 'A sentence.', mark_posted: false },
      ],
      queues: ['not_reconciled'],
    })

  it('steps "Money to place" to To place, in title case, and no other unchecked money', () => {
    expect(TO_PLACE_STEP).toEqual({ kind: 'toPlace', label: 'Place It in Money › To Place' })
    expect(attentionFor(money('family_level'), 'not_reconciled', TODAY)?.next).toEqual(
      TO_PLACE_STEP
    )
    expect(attentionFor(money('decided_zero'), 'not_reconciled', TODAY)?.next).toBeNull()
  })
})

/** The guide's own words: "A match recorded after Round 1 posted shows here with the reason Late match". */
describe('a late match still owed its own offer', () => {
  it('is why the row needs an offer: how much, whose match, and the request’s card as the next step', () => {
    expect(attentionFor(ROW_AVERY, 'needs_offer', TODAY)).toEqual({
      item: {
        level: 'note',
        pill: 'Late match',
        fact: 'Riverbend Match $500 was recorded after Round 1 posted, so it needs its own offer.',
      },
      reason: 'Late match',
      queue: 'needs_offer',
      next: OPEN_REQUEST,
    })
  })

  it('comes before the wait on All, and leaves the Waiting view its own item', () => {
    expect(attentionItems(ROW_AVERY, TODAY).map((i) => i.reason)).toEqual([
      'Late match',
      'Waiting on the family',
    ])
    expect(attentionFor(ROW_AVERY, 'waiting_on_family', TODAY)?.reason).toBe(
      'Waiting on the family'
    )
  })

  it('says "Match" when the fund has no name to show', () => {
    const [r1] = ROW_AVERY.rounds
    const unnamed = gridRow({
      ...ROW_AVERY,
      rounds: [{ ...r1!, late_match: { amount: 500, fund_name: '', status: 'needs_offer' } }],
    })
    expect(attentionFor(unnamed, 'needs_offer', TODAY)?.item.fact).toBe(
      'Match $500 was recorded after Round 1 posted, so it needs its own offer.'
    )
  })

  it('says nothing once the match is posted, or on a row the server has in no such list', () => {
    const [r1] = ROW_AVERY.rounds
    const ticked = gridRow({
      ...ROW_AVERY,
      rounds: [
        { ...r1!, late_match: { amount: 500, fund_name: 'Riverbend Match', status: 'posted' } },
      ],
      queues: ['waiting_on_family'],
    })
    // A past date rebuilds no lists (queues null).
    const past = gridRow({ ...ROW_AVERY, queues: null })
    for (const row of [ticked, past])
      expect(attentionItems(row, TODAY).map((i) => i.reason)).not.toContain('Late match')
  })
})
