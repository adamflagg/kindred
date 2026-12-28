import { describe, expect, it } from 'vitest'

import type { ApiAidHistoryEntry, ApiAidHouseholdRequest } from '../../../types/api-types'
import { householdPage, householdRequest, receiptOut } from './householdFixtures'
import { historyCsv } from './householdModel'
import { historyLines, historyMeta, lineText, staffNames, whoWords } from './historyWords'
import { HISTORY, HISTORY_PAGE, TWO_HOUSEHOLD_PAGE } from './sectionsFixtures'
import { ROW_SAMUEL } from '../requests/gridFixtures'

const texts = (page = HISTORY_PAGE) => historyLines(page).map(lineText)

function one(over: Partial<ApiAidHistoryEntry>, page = HISTORY_PAGE): string {
  const lines = historyLines({ ...page, history: [{ ...HISTORY[0]!, ...over }] })
  return lineText(lines[0]!)
}

describe('historyLines: the family log in words (O4; history.html B)', () => {
  it('words each entry as who did what, oldest first, with no record ids or emails', () => {
    expect(texts()).toEqual([
      "Intake added the family's form",
      "Intake added Emma's request",
      'Test corrected expected gross income, $90,000 → $84,200',
      "Test marked Samuel's Round 1 posted at $1,800",
      "Matched in CampMinder · Emma's Round 1 posted at $1,420",
      "Test checked Accepted on Samuel's Round 1",
    ])
    const all = texts().join('\n')
    expect(all).not.toMatch(/@|req[a-z]+\d|op\d|cor\d|app\d/)
  })

  it('dates each line and keeps the reason apart, for the right of the line', () => {
    const lines = historyLines(HISTORY_PAGE)
    expect(lines[0]!.date).toBe('Feb 2')
    expect(lines[2]!.reason).toBe('Pay stub shows the new salary')
    expect(lines[0]!.reason).toBeNull()
  })

  it("words an undone correction as the figure going back to the form's, or to blank", () => {
    const undo = (field: string, previous_value: string, value: string) =>
      one({
        action: 'correct',
        entity: 'aid_application_corrections',
        request_id: null,
        actor: 'test@example.com',
        after: { field, value, previous_value },
      })
    expect(undo('total_gross_income', '92000.00', '84000.00')).toBe(
      'Test corrected gross income, $92,000 → $84,000'
    )
    expect(undo('total_gross_income', '92000.00', '92000.40')).toBe(
      'Test corrected gross income, $92,000 → $92,000.40'
    )
    expect(undo('non_retirement_savings', '5000.00', '')).toBe(
      'Test corrected savings (not retirement), $5,000 → —'
    )
  })

  it('bolds the amounts, as the Season history does', () => {
    const posted = historyLines(HISTORY_PAGE)[3]!
    expect(posted.parts.filter((p) => p.strong).map((p) => p.text)).toEqual(['$1,800'])
  })

  it('leaves the download as it was: ids and emails stay in the CSV', () => {
    const csv = historyCsv(HISTORY_PAGE)
    expect(csv.headers).toEqual(['When', 'Who', 'Action', 'Record', 'Reason', 'Operation'])
    expect(csv.rows[3]).toEqual([
      '2027-03-09 10:00',
      'test@example.com',
      'post',
      'aid_decisions reqsamuel000005:1',
      '',
      'op0000000000003',
    ])
  })

  it("names a household's form on a two-household page", () => {
    expect(
      one({ entity: 'aid_applications', after: { household_cm_id: 1000003 } }, TWO_HOUSEHOLD_PAGE)
    ).toBe('Intake added The Garcia Family form')
  })

  it("words intake's re-home of a camper whose household changed within the family (move_household)", () => {
    const at = { actor: 'system:intake', action: 'move_household', operation_id: 'op0000000000009' }
    const request = { entity_id: 'reqsamuel000005', request_id: 'reqsamuel000005' }
    expect(
      one({ ...at, ...request, entity: 'aid_requests', after: { household_cm_id: 1000001 } })
    ).toBe("Intake moved Samuel's request to this household")
    expect(
      one(
        { ...at, ...request, entity: 'aid_requests', after: { household_cm_id: 1000003 } },
        TWO_HOUSEHOLD_PAGE
      )
    ).toBe("Intake moved Samuel's request to The Garcia Family")
    expect(
      one({ ...at, entity: 'aid_applications', entity_id: 'app000000000001', request_id: null })
    ).toBe("Intake moved the family's form to this household")
    expect(
      one({
        ...at,
        entity: 'aid_application_corrections',
        entity_id: 'cor000000000001',
        request_id: null,
      })
    ).toBe("Intake moved a correction to the camper's new form")
    expect(
      one({
        ...at,
        entity: 'aid_request_additions',
        entity_id: 'add000000000001',
        request_id: null,
      })
    ).toBe('Intake moved an added request to this household')
    // A share's move is its old key's delete and its new key's create: one line, never "set … to —".
    const share = { ...at, entity: 'aid_payer_shares', request_id: 'reqsamuel000005' }
    const lines = historyLines({
      ...TWO_HOUSEHOLD_PAGE,
      history: [
        {
          ...HISTORY[0]!,
          ...share,
          entity_id: 'reqsamuel000005:1000001',
          before: { share_pct: '100' },
          after: null,
        },
        {
          ...HISTORY[0]!,
          ...share,
          entity_id: 'reqsamuel000005:1000003',
          before: null,
          after: { household_cm_id: 1000003, share_pct: '100' },
        },
      ],
    }).map(lineText)
    expect(lines).toEqual(["Intake moved Samuel's payer share to The Garcia Family"])
  })

  it('words the casework actions', () => {
    const at = {
      entity: 'aid_decisions',
      entity_id: 'reqsamuel000005:2',
      request_id: 'reqsamuel000005',
      actor: 'system:intake',
    }
    expect(one({ ...at, action: 'ask', after: { amount: '900.00', round: 2 } })).toBe(
      "Intake entered Samuel's Round 2 ask, $900"
    )
    expect(
      one({
        ...at,
        entity_id: 'reqsamuel000005:3',
        action: 'award',
        after: { amount: '1000.00', round: 3 },
      })
    ).toBe("Intake entered Samuel's Round 3 amount, $1,000")
    expect(one({ ...at, action: 'unpost', after: { round: 2 } })).toBe(
      "Intake unchecked Posted on Samuel's Round 2"
    )
    expect(one({ ...at, action: 'unaccept', after: { round: 2 } })).toBe(
      "Intake unchecked Accepted on Samuel's Round 2"
    )
    expect(one({ ...at, action: 'approve' })).toBe("Intake approved Samuel's Round 2")
    expect(
      one({
        entity: 'aid_hold_events',
        entity_id: 'reqsamuel000005',
        request_id: 'reqsamuel000005',
        action: 'place',
        after: { code: 'manual_hold' },
      })
    ).toBe("Intake put Samuel's request on hold")
    expect(
      one({
        entity: 'aid_hold_events',
        entity_id: 'reqsamuel000005',
        request_id: 'reqsamuel000005',
        action: 'place',
        after: { code: 'household_income_conflict' },
      })
    ).toBe("Intake put Samuel's request on hold: Income conflict")
    expect(
      one({
        entity: 'aid_cancellations',
        entity_id: 'reqsamuel000005',
        request_id: 'reqsamuel000005',
        action: 'cancel',
      })
    ).toBe("Intake cancelled Samuel's request")
    expect(
      one({
        entity: 'aid_grants',
        entity_id: 'grant0000000001',
        request_id: null,
        action: 'create',
        after: { amount: 500 },
      })
    ).toBe('Intake recorded a $500 grant')
    // Owner pass 3 (V6): "number of people", never "headcount".
    expect(
      one({
        entity: 'aid_requests',
        entity_id: 'reqsamuel000005',
        request_id: 'reqsamuel000005',
        action: 'set_headcount',
      })
    ).toBe("Intake set Samuel's number of people")
  })

  it('names the camper whose request was added, by staff or for a match CampMinder posted', () => {
    const added = (over: Partial<ApiAidHistoryEntry>) =>
      one({
        entity: 'aid_requests',
        entity_id: 'reqsamuel000005',
        request_id: 'reqsamuel000005',
        action: 'add_request',
        ...over,
      })
    expect(added({ actor: 'test@example.com' })).toBe("Test added Samuel's request")
    expect(added({ actor: 'system:ledger' })).toBe("Matched in CampMinder · added Samuel's request")
  })

  it("puts a loaded request's reason in plain words", () => {
    const entry = { ...HISTORY[0]!, reason: 'Weekend request; registration ask (sheet row 12)' }
    expect(historyLines({ ...HISTORY_PAGE, history: [entry] })[0]!.reason).toBe(
      "From the season's sheet: the ask is the one from the registration"
    )
  })

  it('says what an edited grant commitment changed, the amount before and after', () => {
    // The log keeps only the fields that changed (change_log.py change_row).
    const edit = (before: Record<string, unknown>, after: Record<string, unknown>) => ({
      entity: 'aid_grants',
      entity_id: 'grant0000000001',
      request_id: null,
      actor: 'test@example.com',
      action: 'update',
      before,
      after,
    })
    const amount = edit({ amount: 500 }, { amount: 600 })
    expect(one(amount)).toBe('Test changed a grant, $500 to $600')
    // Whole dollars, but a change of cents still reads as one.
    expect(one(edit({ amount: 500.28 }, { amount: 600 }))).toBe(
      'Test changed a grant, $500 to $600'
    )
    expect(one(edit({ amount: 500.28 }, { amount: 500 }))).toBe(
      'Test changed a grant, $500.28 to $500'
    )
    const line = historyLines({ ...HISTORY_PAGE, history: [{ ...HISTORY[0]!, ...amount }] })[0]!
    expect(line.parts.filter((p) => p.strong).map((p) => p.text)).toEqual(['$500', '$600'])
    expect(one(edit({ committed_on: '2026-12-09' }, { committed_on: '2026-12-11' }))).toBe(
      "Test changed a grant's date"
    )
    expect(
      one(
        edit(
          { grantor_key: 'fund_a', person_cm_id: 1000011, note: '' },
          { grantor_key: 'fund_b', person_cm_id: 1000012, note: 'New letter' }
        )
      )
    ).toBe("Test changed a grant's grantor, camper and note")
    expect(
      one(
        edit(
          { amount: 500, committed_on: '2026-12-09' },
          { amount: 600, committed_on: '2026-12-11' }
        )
      )
    ).toBe('Test changed a grant, $500 to $600, and its date')
    // A session's change alone can move the program with it: said once, as the session.
    expect(
      one(
        edit(
          { session_cm_id: 0, program_family: 'summer' },
          { session_cm_id: 1000201, program_family: 'quest' }
        )
      )
    ).toBe("Test changed a grant's session")
    expect(one(edit({ program_family: 'summer' }, { program_family: 'quest' }))).toBe(
      'Test changed a grant'
    )
  })

  it("merges one operation's payer-share rows into one line", () => {
    const share = (household: number, pct: string): ApiAidHistoryEntry => ({
      ...HISTORY[0]!,
      action: 'set_payer_shares',
      entity: 'aid_payer_shares',
      entity_id: `reqsamuel000005:${String(household)}`,
      request_id: 'reqsamuel000005',
      actor: 'system:intake',
      reason: 'Parents in two households split the cost',
      operation_id: 'op0000000000009',
      after: { household_cm_id: household, share_pct: pct },
    })
    const lines = historyLines({
      ...TWO_HOUSEHOLD_PAGE,
      history: [share(1000001, '60'), share(1000003, '40')],
    })
    expect(lines.map(lineText)).toEqual([
      "Intake set Samuel's payer shares to The Johnson Family 60% · The Garcia Family 40%",
    ])
    expect(lines[0]!.reason).toBe('Parents in two households split the cost')
  })

  it('dates an evening edit by its West Coast day', () => {
    const lines = historyLines({
      ...TWO_HOUSEHOLD_PAGE,
      history: [{ ...HISTORY[0]!, at: '2027-03-10T01:30:00Z' }],
    })
    expect(lines[0]!.date).toBe('Mar 9')
  })

  describe("Use X's Form: one operation's corrections read as one line (round 3, section 3)", () => {
    const used = (
      field: string,
      over: Partial<ApiAidHistoryEntry> = {},
      person: number | null = 1000002
    ): ApiAidHistoryEntry => ({
      ...HISTORY[0]!,
      at: '2027-10-05T17:00:00Z',
      action: 'correct',
      entity: 'aid_application_corrections',
      entity_id: `cor-${field}`,
      request_id: null,
      actor: 'test@example.com',
      reason: "Emma's form is the newer one",
      operation_id: 'op0000000000020',
      after: {
        field,
        value: '1',
        previous_value: '2',
        ...(person === null ? {} : { form_person_cm_id: person }),
      },
      ...over,
    })

    it('collapses the rows sharing an operation and a form into one line, with the reason once', () => {
      const lines = historyLines({
        ...HISTORY_PAGE,
        history: [
          used('total_gross_income'),
          used('expected_gross_income'),
          used('total_housing_expenses'),
        ],
      })
      expect(lines.map(lineText)).toEqual([
        "Test used Emma's form for 3 answers: gross income, expected gross income, housing expenses",
      ])
      expect(lines[0]!.reason).toBe("Emma's form is the newer one")
      expect(lines[0]!.date).toBe('Oct 5')
    })

    it('says one answer in the singular, with no reason when none was given', () => {
      const lines = historyLines({
        ...HISTORY_PAGE,
        history: [used('num_children', { reason: '' })],
      })
      expect(lines.map(lineText)).toEqual(["Test used Emma's form for 1 answer: children"])
      expect(lines[0]!.reason).toBeNull()
    })

    it('names a form whose person is not a camper on the page by the person id', () => {
      expect(
        historyLines({ ...HISTORY_PAGE, history: [used('num_children', {}, 1000099)] }).map(
          lineText
        )
      ).toEqual(["Test used person 1000099's form for 1 answer: children"])
    })

    it('names a form owner from form_people when the person is not a camper (item 9)', () => {
      const page = {
        ...HISTORY_PAGE,
        incomes: HISTORY_PAGE.incomes.map((i) => ({
          ...i,
          form_people: [{ person_cm_id: 1000099, first_name: 'Noah', last_name: 'Johnson' }],
        })),
        history: [used('num_children', {}, 1000099)],
      }
      expect(historyLines(page).map(lineText)).toEqual([
        "Test used Noah's form for 1 answer: children",
      ])
    })

    it('leaves a plain correction, and another operation, on lines of their own', () => {
      const lines = historyLines({
        ...HISTORY_PAGE,
        history: [
          HISTORY[2]!,
          used('total_gross_income'),
          used('num_children'),
          used('total_rent', { operation_id: 'op0000000000021' }, 1000010),
        ],
      })
      expect(lines.map(lineText)).toEqual([
        'Test corrected expected gross income, $90,000 → $84,200',
        "Test used Emma's form for 2 answers: gross income, children",
        "Test used Samuel's form for 1 answer: rent",
      ])
    })
  })

  it('reads an action it has no words for in plain words, still with no ids', () => {
    expect(
      one({
        entity: 'aid_flag_dispositions',
        entity_id: 'flag00000000001',
        request_id: null,
        action: 'leave_at_family_level',
      })
    ).toBe('Intake: Leave at family level · flag')
  })
})

describe("the ledger's overnight tick reads Matched in CampMinder, then what happened (ruled 2026-10-05)", () => {
  const ledger = (over: Partial<ApiAidHistoryEntry>) =>
    one({
      actor: 'system:ledger',
      entity: 'aid_decisions',
      request_id: 'reqemma00000001',
      ...over,
    })

  it('words a post, without a verb the ledger is not doing', () => {
    expect(
      ledger({
        action: 'post',
        entity_id: 'reqemma00000001:1',
        after: { amount: '1420', round: 1 },
      })
    ).toBe("Matched in CampMinder · Emma's Round 1 posted at $1,420")
  })

  it('words an un-post and an accept the same way', () => {
    expect(ledger({ action: 'unpost', entity_id: 'reqemma00000001:1' })).toBe(
      "Matched in CampMinder · Emma's Round 1 Posted unchecked"
    )
    expect(ledger({ action: 'accept', entity_id: 'reqemma00000001:1' })).toBe(
      "Matched in CampMinder · Emma's Round 1 accepted"
    )
  })

  it('words a lowering for the cost with the amount Posted now holds (owner answer to Q1, 2026-12-16)', () => {
    expect(
      ledger({
        action: 'lower',
        entity_id: 'reqemma00000001:1',
        after: { amount: '1000', round: 1 },
      })
    ).toBe("Matched in CampMinder · Emma's Round 1 lowered to $1,000 for the cost")
  })

  it('keeps the same shape for an entry with no words of its own', () => {
    expect(ledger({ action: 'lock', entity: 'aid_requests' })).toBe(
      'Matched in CampMinder · Lock · request'
    )
  })
})

describe('who: staff by a readable name, the system by its job', () => {
  it('names the system runs', () => {
    const names = new Map<string, string>()
    expect(whoWords('system:intake', names)).toBe('Intake')
    expect(whoWords('system:ledger', names)).toBe('Matched in CampMinder')
    expect(whoWords('system:grant-placement', names)).toBe('Grant placement')
  })

  it("learns a sign-in's name from the receipt of the round it ticked, first name only", () => {
    expect(staffNames(HISTORY_PAGE).get('test@example.com')).toBe('Test')
  })

  it('learns it from a Round 3 amount the receipt says it decided', () => {
    const page = householdPage({
      requests: [
        householdRequest(ROW_SAMUEL, {
          receipts: [receiptOut(3, { decided_by_name: 'Quiana Voss' })],
        }),
      ],
      history: [
        {
          ...HISTORY[0]!,
          action: 'award',
          entity: 'aid_decisions',
          entity_id: 'reqsamuel000005:3',
          request_id: 'reqsamuel000005',
          actor: 'staff.one@example.com',
          after: { amount: '1000', round: 3 },
        },
      ],
    })
    expect(staffNames(page).get('staff.one@example.com')).toBe('Quiana')
  })

  /** One request's log and receipts: `[action, sign-in, after]`, oldest first. */
  const paged = (
    receipts: ApiAidHouseholdRequest['receipts'],
    log: ReadonlyArray<readonly [string, string, Record<string, unknown>]>
  ) =>
    householdPage({
      requests: [householdRequest(ROW_SAMUEL, { receipts })],
      history: log.map(([action, actor, after], i) => ({
        ...HISTORY[0]!,
        action,
        entity: 'aid_decisions',
        entity_id: `reqsamuel000005:${String(after['round'])}`,
        request_id: 'reqsamuel000005',
        actor,
        operation_id: `op${String(i).padStart(13, '0')}`,
        after,
      })),
    })

  it('names the keyer and the approver of a Round 3 amount each as themselves', () => {
    const page = paged(
      [receiptOut(3, { decided_by_name: 'Quiana Voss' })],
      [
        ['post', 'pilar@example.com', { amount: '1800', round: 1 }],
        ['award', 'pilar@example.com', { amount: '1000', round: 3 }],
        ['approve', 'finance@example.com', { round: 3 }],
      ]
    )
    expect(texts(page)).toEqual([
      "Pilar marked Samuel's Round 1 posted at $1,800",
      "Pilar entered Samuel's Round 3 amount, $1,000",
      "Quiana approved Samuel's Round 3",
    ])
  })

  it('names the re-keyer, not the approver, when the amount was keyed again after an approval', () => {
    const page = paged(
      [receiptOut(3, { decided_by_name: 'Pilar Birdsong' })],
      [
        ['award', 'registrar@example.com', { amount: '1000', round: 3 }],
        ['approve', 'quiana@example.com', { round: 3 }],
        ['award', 'registrar@example.com', { amount: '900', round: 3 }],
      ]
    )
    expect(texts(page)).toEqual([
      "Pilar entered Samuel's Round 3 amount, $1,000",
      "Quiana approved Samuel's Round 3",
      "Pilar entered Samuel's Round 3 amount, $900",
    ])
  })

  it('names only the standing tick from the receipt when a round was unticked and ticked by someone else', () => {
    const ticked = receiptOut(1, {
      kind: 'locked',
      lock_source: 'tick',
      ticked_by_name: 'Blair Pettigrew',
    })
    const page = paged(
      [ticked],
      [
        ['post', 'tariq@example.com', { amount: '1800', round: 1 }],
        ['unpost', 'tariq@example.com', { round: 1 }],
        ['post', 'registrar@example.com', { amount: '1800', round: 1 }],
      ]
    )
    expect(texts(page)).toEqual([
      "Tariq marked Samuel's Round 1 posted at $1,800",
      "Tariq unchecked Posted on Samuel's Round 1",
      "Blair marked Samuel's Round 1 posted at $1,800",
    ])
  })

  it("gives nobody the receipt's name when the round's latest post is the ledger's", () => {
    const page = paged(
      [receiptOut(1, { kind: 'locked', lock_source: 'tick', ticked_by_name: 'Blair Pettigrew' })],
      [
        ['post', 'tariq@example.com', { amount: '1800', round: 1 }],
        ['post', 'system:ledger', { amount: '1800', round: 1 }],
      ]
    )
    expect(staffNames(page).size).toBe(0)
  })

  it('leaves a marked award type out: it never decides a Round 3 amount', () => {
    const page = paged(
      [receiptOut(3, { decided_by_name: 'Quiana Voss' })],
      [
        ['approve', 'finance@example.com', { round: 3 }],
        ['award', 'pilar@example.com', { amount: '0', round: 3, decision_type: 'full_cost_type' }],
      ]
    )
    expect([...staffNames(page)]).toEqual([['finance@example.com', 'Quiana']])
  })

  it("falls back to the sign-in's first word, capitalised, never the whole email", () => {
    expect(whoWords('riley.sam@example.org', new Map())).toBe('Riley')
    expect(whoWords('sam_riley@example.org', new Map())).toBe('Sam')
    expect(whoWords('', new Map())).toBe('Someone')
  })
})

describe('historyLines: a set and a cleared cost (Set Cost…)', () => {
  const cost = (value: string, reason: string) =>
    historyLines({
      ...HISTORY_PAGE,
      history: [
        {
          ...HISTORY[0]!,
          entity: 'aid_application_corrections',
          action: 'cost_override',
          request_id: 'reqemma00000001',
          actor: 'registrar@example.com',
          reason,
          after: { field: 'cost_override', value },
        },
      ],
    })[0]!

  it('words a set cost with its amount and reason, the note beside it as the reason', () => {
    const line = cost('typed_household_total:1275.00', 'From the form')
    expect(lineText(line)).toBe(
      "Registrar set Session 2 cost to $1,275 (family's total from the form)"
    )
    expect(line.parts.filter((p) => p.strong).map((p) => p.text)).toEqual(['$1,275'])
    expect(line.reason).toBe('From the form')
  })

  it('words a cleared cost', () => {
    const line = cost('', 'Back to the list price')
    expect(lineText(line)).toBe('Registrar cleared Session 2 cost')
    expect(line.reason).toBe('Back to the list price')
  })
})

describe('historyMeta: the History tab', () => {
  it('counts the lines and dates the latest', () => {
    expect(historyMeta(historyLines(HISTORY_PAGE))).toBe('6 · latest Mar 14')
    expect(historyMeta([])).toBe('none recorded')
  })
})

describe('historyLines: the camp match', () => {
  const at = {
    entity: 'aid_decisions',
    entity_id: 'reqsamuel000005:1',
    request_id: 'reqsamuel000005',
    actor: 'system:intake',
  }

  it('words a recorded, removed, ticked and unticked match, and never shows the fund key', () => {
    expect(
      one({
        ...at,
        action: 'match',
        after: { amount: '500.00', round: 1, snapshot: { fund: 'riverbend_match' } },
      })
    ).toBe("Intake set Samuel's match to $500")
    expect(one({ ...at, action: 'match', after: { amount: '0.00', round: 1 } })).toBe(
      "Intake removed Samuel's match"
    )
    expect(one({ ...at, action: 'match_post', after: { amount: '500.00', round: 1 } })).toBe(
      "Intake marked Samuel's match posted at $500"
    )
    expect(one({ ...at, action: 'match_unpost', after: { round: 1 } })).toBe(
      "Intake unchecked Posted on Samuel's match"
    )
  })
})

describe('historyLines: an award type marked or taken off (CS-5)', () => {
  const at = {
    entity: 'aid_decisions',
    entity_id: 'reqsamuel000005:1',
    request_id: 'reqsamuel000005',
    actor: 'system:intake',
  }

  it('says an award type was set, not that a Round 1 amount was entered', () => {
    expect(
      one({
        ...at,
        action: 'award',
        after: { amount: '0.00', round: 1, decision_type: 'full_cost_type' },
      })
    ).toBe("Intake set Samuel's award type")
    expect(one({ ...at, action: 'unmark', after: { round: 1 } })).toBe(
      "Intake took off Samuel's award type"
    )
  })

  it('keeps the amount words on a typed Round 3 row that carries an amount', () => {
    expect(
      one({
        ...at,
        entity_id: 'reqsamuel000005:3',
        action: 'award',
        after: { amount: '250.00', round: 3, decision_type: 'full_cost_type' },
      })
    ).toBe("Intake entered Samuel's Round 3 amount, $250")
  })

  it('keeps the amount words on a typed Round 1 row that carries an amount', () => {
    expect(
      one({
        ...at,
        action: 'award',
        after: { amount: '250.00', round: 1, decision_type: 'full_cost_type' },
      })
    ).toBe("Intake entered Samuel's Round 1 amount, $250")
  })
})
