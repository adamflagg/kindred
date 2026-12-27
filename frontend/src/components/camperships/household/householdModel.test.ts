import { describe, expect, it } from 'vitest'
import type { ApiAidGridRow } from '../../../types/api-types'

import { gridRow, roundOut, ROW_EMMA, ROW_OLIVIA, ROW_SAMUEL } from '../requests/gridFixtures'
import {
  householdCard,
  householdPage,
  householdRequest,
  receiptOut,
  SPLIT_PAGE,
} from './householdFixtures'
import {
  answerValue,
  answerWords,
  appliedBy,
  bandPeople,
  bandSubtitle,
  bandTitle,
  uncoveredCost,
  camperOf,
  campMinderPersonUrl,
  cancellationWords,
  cardShares,
  earlierReceipts,
  expectedKindWords,
  expectedWords,
  groupHolds,
  householdCsvName,
  householdChipName,
  householdName,
  joinNames,
  historyCsv,
  latestReceipt,
  noteWords,
  opensByItself,
  cardConfirmation,
  cardContactLine,
  cardCost,
  cardPlaceLine,
  postedLabel,
  postingsCsv,
  roundLines,
  shareConfirmation,
  unreachedRounds,
} from './householdModel'

const PAGE = householdPage()

describe('the band (§6.3 item 1; D32, D77; Decision 18)', () => {
  it("names the family as the server does, with no 'family' added", () => {
    expect(bandTitle(PAGE)).toBe('The Johnson Family')
    expect(bandTitle(SPLIT_PAGE)).toBe('The Johnson Family / The Garcia Family')
  })

  it('gives one household its people on a line and how to reach them on the next, with no household number (owner 2026-12-26)', () => {
    expect(bandPeople(PAGE)).toBe('Samuel Johnson')
    expect(bandSubtitle(PAGE)).toBe('555-0100 · Riverside, CA')
    const two = householdPage({
      households: [householdCard({ adults: ['Samuel Johnson', 'Emma Johnson'] })],
    })
    expect(bandPeople(two)).toBe('Samuel Johnson · Emma Johnson')
  })

  it('leaves out a line with nothing to say', () => {
    const bare = householdPage({
      households: [householdCard({ adults: [], phone: '', city: '', county: null })],
    })
    expect(bandPeople(bare)).toBeUndefined()
    expect(bandSubtitle(bare)).toBeUndefined()
    expect(bandPeople(householdPage({ households: [] }))).toBeUndefined()
    expect(bandSubtitle(householdPage({ households: [] }))).toBeUndefined()
  })

  it('counts several households on one line: each has its own card below', () => {
    expect(bandPeople(SPLIT_PAGE)).toBeUndefined()
    expect(bandSubtitle(SPLIT_PAGE)).toBe(
      '2 households with a financial stake · opened from The Johnson Family'
    )
  })

  it('chips name a household by its short name, falling back to the family name on ""', () => {
    const page = householdPage({
      households: [
        householdCard({
          household_cm_id: 1000001,
          family_name: 'The Johnson Family',
          short_name: 'Johnson',
        }),
        householdCard({
          household_cm_id: 1000002,
          family_name: 'The Garcia Family',
          short_name: '',
          chip: 2,
        }),
      ],
    })
    expect(householdChipName(page, 1000001)).toBe('Johnson')
    expect(householdChipName(page, 1000002)).toBe('The Garcia Family')
    expect(householdChipName(page, 9999999)).toBe('Household 9999999')
    // The full name is untouched: the band and sentences keep it.
    expect(householdName(page, 1000001)).toBe('The Johnson Family')
  })

  // Guard: the server never sends a blank family_name today.
  it('reads a blank family name as missing, in one place', () => {
    const blank = householdPage({
      households: [householdCard({ household_cm_id: 1000001, family_name: '  ' })],
    })
    expect(householdName(blank, 1000001)).toBe('Household 1000001')
    expect(householdName(PAGE, 1000001)).toBe('The Johnson Family')
    const several = householdPage({
      households: [
        householdCard({ household_cm_id: 1000001, family_name: '' }),
        householdCard({ household_cm_id: 1000002, family_name: 'The Garcia Family', chip: 2 }),
      ],
    })
    expect(bandSubtitle(several)).toBe(
      '2 households with a financial stake · opened from Household 1000001'
    )
  })

  it("folds Posted's confirmation states into its label (B2)", () => {
    expect(postedLabel([])).toBe('posted')
    expect(postedLabel([{ status: 'short', count: 1, gap: -210 }])).toBe('posted · 1 short $210')
    expect(
      postedLabel([
        { status: 'awaiting_sync', count: 2, gap: 0 },
        { status: 'over', count: 1, gap: 300 },
      ])
    ).toBe('posted · 2 pending · 1 over $300')
  })

  // D19: the mock's "posted · ✓ confirmed" once every posted request is confirmed.
  it('says ✓ confirmed when every state is confirmed, and keeps the others in full', () => {
    expect(postedLabel([{ status: 'confirmed', count: 2, gap: 0 }])).toBe('posted · ✓ confirmed')
    expect(
      postedLabel([
        { status: 'confirmed', count: 1, gap: 0 },
        { status: 'short', count: 1, gap: -210 },
      ])
    ).toBe('posted · 1 confirmed · 1 short $210')
  })

  // Owner V1 (10-03): the grid's words, lowercase mid-line.
  it('says pending and missing in CM, as the grid does', () => {
    expect(
      postedLabel([
        { status: 'awaiting_sync', count: 1, gap: 0 },
        { status: 'not_in_campminder', count: 2, gap: -880 },
      ])
    ).toBe('posted · 1 pending · 2 missing in CM')
  })
})

describe('household cards (§6.3 item 2)', () => {
  it('say which shares each household pays', () => {
    const [johnson, garcia] = SPLIT_PAGE.households
    expect(johnson && cardShares(johnson, SPLIT_PAGE)).toBe('50% of Emma')
    expect(garcia && cardShares(garcia, SPLIT_PAGE)).toBe('50% of Emma')
    const [only] = PAGE.households
    expect(only && cardShares(only, PAGE)).toBe('all of Emma, all of Samuel')
  })

  it('name who applied only when several households are on the page', () => {
    expect(appliedBy(PAGE.requests[0]!, PAGE)).toBeNull()
    expect(appliedBy(SPLIT_PAGE.requests[0]!, SPLIT_PAGE)).toEqual({
      chip: 1,
      name: 'The Johnson Family',
    })
  })
})

describe('an applicant household that pays nothing (review I1)', () => {
  it('says it applied, and claims no share', () => {
    const page = householdPage({
      households: [
        householdCard({ request_ids: ['reqemma00000001'] }),
        householdCard({
          household_cm_id: 1000003,
          chip: 2,
          family_name: 'The Garcia Family',
          request_ids: ['reqemma00000001'],
        }),
        householdCard({
          household_cm_id: 1000004,
          chip: 3,
          family_name: 'The Chen Family',
          request_ids: ['reqemma00000001'],
        }),
      ],
      requests: [
        householdRequest(ROW_EMMA, {
          shares: [
            {
              household_cm_id: 1000003,
              chip: 2,
              share_pct: 50,
              decided: 710,
              posted: null,
              in_campminder: null,
              status: null,
            },
            {
              household_cm_id: 1000004,
              chip: 3,
              share_pct: 50,
              decided: 710,
              posted: null,
              in_campminder: null,
              status: null,
            },
          ],
        }),
      ],
    })
    const [johnson, garcia] = page.households
    expect(johnson && cardShares(johnson, page)).toBe('applied for Emma')
    expect(garcia && cardShares(garcia, page)).toBe('50% of Emma')
  })
})

describe('the decision panel (§6.3 item 4; D50, D52; Decision 22)', () => {
  it('gives each round its amount, words, lock and ticks', () => {
    const [samuel] = roundLines(PAGE.requests[1]!)
    expect(samuel).toMatchObject({
      round: 1,
      amount: 1800,
      words: 'Posted',
      lock: 'locked Mar 9 · Test User',
      posted: true,
      postedOn: '2027-03-09',
      accepted: false,
    })
  })

  it("says the ledger's own lock named no one", () => {
    const request = householdRequest(ROW_SAMUEL, {
      receipts: [receiptOut(1, { kind: 'locked', locked_on: '2027-03-10', lock_source: 'ledger' })],
    })
    // B21 (ruled 10-04 late): the overnight tick is the normal path now, so it reads as CampMinder's match.
    expect(roundLines(request)[0]?.lock).toBe('locked Mar 10 · matched in CampMinder')
  })

  it("keeps a pending Round 3 apart from the amounts, the grid's way, and names each line's basis", () => {
    // Plan review number-meaning fix 3: the amount column is posted locks and decided amounts,
    // which is what the Total under it adds; a pending amount is drawn beside it in amber.
    const row = gridRow({
      rounds: [
        roundOut(1, 'posted', {
          decided: 1420,
          posted: 1420,
          posted_on: '2027-03-09',
        }),
        roundOut(2, 'needs_offer', { decided: 780 }),
        roundOut(3, 'pending_approval', { pending_approval: 450 }),
      ],
    })
    const lines = roundLines(householdRequest(row))
    expect(lines.map((l) => [l.round, l.basis, l.amount, l.pending])).toEqual([
      [1, 'posted', 1420, null],
      [2, 'decided', 780, null],
      [3, 'pending', null, 450],
    ])
  })

  it("carries each round's ask and the day it came (I6; the mock's ask note)", () => {
    const [, appeal] = roundLines(householdRequest(ROW_OLIVIA))
    expect(appeal).toMatchObject({ round: 2, ask: 1200, askedOn: '2027-04-09' })
  })
})

describe('receipts (§6.5; D34; Decision 35)', () => {
  it('shows the latest round’s, with earlier rounds’ one click away', () => {
    const request = householdRequest(ROW_EMMA, { receipts: [receiptOut(1), receiptOut(2)] })
    expect(latestReceipt(request)?.round).toBe(2)
    expect(earlierReceipts(request).map((r) => r.round)).toEqual([1])
  })

  it('opens by itself on a hold, and stays folded otherwise, a would-change figure included (owner Decision 1)', () => {
    expect(opensByItself(householdRequest(ROW_EMMA))).toBe(false)
    expect(
      opensByItself(
        householdRequest({
          ...ROW_EMMA,
          holds: [{ code: 'manual_hold', severity: 'hold', message: 'Waiting on a call' }],
        })
      )
    ).toBe(true)
  })
})

describe('per-share confirmation (D81)', () => {
  it("confirms each payer share against its own household's postings", () => {
    expect(
      shareConfirmation({
        household_cm_id: 1000003,
        chip: 2,
        share_pct: 40,
        decided: 880,
        posted: 880,
        in_campminder: 0,
        status: 'not_in_campminder',
      })
    ).toMatchObject({ status: 'not_in_campminder', locked: 880, in_campminder: 0, gap: -880 })
    expect(
      shareConfirmation({
        household_cm_id: 1000001,
        chip: 1,
        share_pct: 60,
        decided: 1320,
        posted: null,
        in_campminder: null,
        status: null,
      })
    ).toBeNull()
  })
})

describe("a share's short or over amount is the server's", () => {
  // Round 2 is in CampMinder and waits for tonight's tick: it is expected there, and not in Posted yet.
  const share = {
    household_cm_id: 1000001,
    chip: 1,
    share_pct: 60,
    decided: 1080,
    posted: 900,
    in_campminder: 1100,
    status: 'over' as const,
  }

  it('reads it against what the server expected of the share, never against Posted', () => {
    expect(shareConfirmation({ ...share, expected: 1080 })).toMatchObject({
      locked: 1080,
      in_campminder: 1100,
      gap: 20,
    })
  })

  it('still draws nothing for a share with no posted figure', () => {
    expect(shareConfirmation({ ...share, posted: null, expected: 1080 })).toBeNull()
  })
})

describe('fix round 1 model (review of Task 20)', () => {
  it('carries a clawed-back round, and no round line carries a would-change figure (I1; D54; owner Decision 1)', () => {
    const row = gridRow({
      rounds: [roundOut(1, 'posted', { posted: 1420, clawed_back: true })],
    })
    const [line] = roundLines(householdRequest(row))
    expect(line).toMatchObject({ clawedBack: true })
    expect(line).not.toHaveProperty('wouldChangeBy')
  })

  it('carries the figure Undo Posted returns a posted round to, and null when the server names none (UB-3020-0)', () => {
    const named = gridRow({ rounds: [roundOut(1, 'posted', { posted: 1420, undo_to: 1380 })] })
    expect(roundLines(householdRequest(named))[0]).toMatchObject({ undoTo: 1380 })
    const absent = gridRow({ rounds: [roundOut(1, 'posted', { posted: 1420 })] })
    expect(roundLines(householdRequest(absent))[0]).toMatchObject({ undoTo: null })
  })

  it('gives a share with no posted figure no confirmation, whatever the request-wide state (I2)', () => {
    expect(
      shareConfirmation({
        household_cm_id: 1000001,
        chip: 1,
        share_pct: 60,
        decided: null,
        posted: null,
        in_campminder: 1590,
        status: 'short',
      })
    ).toBeNull()
  })
})

describe('words', () => {
  it('words a cancellation, with its reason from the fixed list (D141)', () => {
    expect(
      cancellationWords({ by: 'kindred', on: '2027-05-02', reason: 'aid_not_enough', note: '' })
    ).toBe('Cancelled in the dashboard May 2 · declined: aid not enough / financial constraints')
    expect(cancellationWords({ by: 'campminder', on: '2027-06-02', reason: null, note: '' })).toBe(
      // D164: a CampMinder withdrawal arrives with none; the card's Give a Reason… does the asking.
      'Cancelled in CampMinder Jun 2 · none recorded'
    )
  })

  it('reads an answer as money, a count or yes/no, "—" when blank', () => {
    expect(answerWords('total_adjusted_income')).toBe('Adjusted income')
    expect(answerValue('total_adjusted_income', '84200.00')).toBe('$84,200')
    expect(answerValue('num_children', '3')).toBe('3')
    expect(answerWords('income_confirmed')).toBe('Prior-year confirmed income')
    expect(answerValue('income_confirmed', 'true')).toBe('Yes')
    expect(answerValue('total_rent', '')).toBe('—')
  })

  it('reads an income override as words, not the stored string (review M1)', () => {
    expect(answerWords('income_override')).toBe('Income override')
    expect(answerValue('income_override', 'staff_entered:52000.00')).toBe('Staff entered $52,000')
    expect(answerValue('income_override', 'prior_year_only')).toBe('Prior year only')
    expect(answerValue('income_override', 'current_year_only')).toBe('Current year only')
    expect(answerValue('income_override', 'confirmed_prior_year')).toBe('Confirmed from prior year')
  })

  it("builds CampMinder's person URL as person, then year (review M3)", () => {
    expect(campMinderPersonUrl(1000002, 2027)).toBe(
      'https://system.campminder.com/ui/person/Record#1000002:2027'
    )
  })

  it('words a note key (review M3)', () => {
    expect(noteWords('special_circumstances')).toBe('Special financial circumstances')
  })

  it('names an Expected grant by the aid form question it answers, without a funder (Decision 21)', () => {
    expect(expectedWords(PAGE.expected[0]!)).toBe('Expected: synagogue grant · Emma Johnson')
    // Who-pays spec §5: Expected keys on the form's question, and the "incentive" funder type is gone, so the
    // camper-grant question says what it asks, not a label.
    expect(expectedWords({ ...PAGE.expected[0]!, kind: 'one_happy_camper' })).toBe(
      'Expected: outside camper grant (family says it applied) · Emma Johnson'
    )
  })
})

describe('downloads (§11; D127; Decision 32)', () => {
  it('writes an evening moment on its West Coast day and clock', () => {
    // 5:30pm PST on Mar 9 and 5:30pm PDT on Mar 20 are both the next day in UTC.
    const [posting] = PAGE.postings
    const [entry] = PAGE.history
    const page = {
      ...PAGE,
      postings: [
        {
          ...posting!,
          post_date: '2027-03-10 01:30:00.000Z',
          reversal_date: '2027-03-21 00:30:00.000Z',
        },
      ],
      history: [{ ...entry!, at: '2027-03-10T01:30:00Z' }],
    }
    expect(postingsCsv(page).rows[0]![0]).toBe('2027-03-09')
    expect(postingsCsv(page).rows[0]![3]).toBe('2027-03-20')
    expect(historyCsv(page).rows[0]![0]).toBe('2027-03-09 17:30')
  })

  it('writes the postings with signed plain numbers, reversals dated', () => {
    const table = postingsCsv(PAGE)
    expect(table.headers).toEqual([
      'Posted on',
      'Household',
      'Amount',
      'Reversed on',
      'Source',
      'Person id',
      'Session id',
      'Program',
      'Note',
    ])
    expect(table.rows[0]).toEqual([
      '2027-03-09',
      '1000001',
      '1800',
      '2027-03-20',
      'camp_aid',
      '1000010',
      '1000102',
      'summer',
      '',
    ])
    expect(householdCsvName(PAGE, 'postings')).toBe(
      'camperships-household-1000001-postings-2027.csv'
    )
  })
})

describe('the round line, trued to the mock (O1, O2; D7, D11)', () => {
  it("gives each round's state its meaning tone, not the grid's per-round tone", () => {
    const row = gridRow({
      rounds: [
        roundOut(1, 'posted', { decided: 1420, posted: 1420, posted_on: '2027-03-09' }),
        roundOut(2, 'needs_offer', { decided: 780 }),
        roundOut(3, 'pending_approval', { pending_approval: 450 }),
      ],
    })
    expect(roundLines(householdRequest(row)).map((l) => l.stateTone)).toEqual([
      'posted',
      'offer',
      'finance',
    ])
    const held = gridRow({ rounds: [roundOut(1, 'held'), roundOut(2, 'not_decided')] })
    expect(roundLines(householdRequest(held)).map((l) => l.stateTone)).toEqual(['hold', 'stone'])
  })

  it('names the rounds not reached on a live request, so every card has three round rows', () => {
    const one = gridRow({ rounds: [roundOut(1, 'needs_offer', { decided: 780 })] })
    expect(unreachedRounds(householdRequest(one))).toEqual([2, 3])
    const three = gridRow({
      rounds: [
        roundOut(1, 'posted', { decided: 1, posted: 1 }),
        roundOut(2, 'posted', { decided: 1, posted: 1 }),
        roundOut(3, 'needs_offer', { decided: 1 }),
      ],
    })
    expect(unreachedRounds(householdRequest(three))).toEqual([])
  })

  it('draws no unreached rounds on a withdrawn or duplicate request, or one with no rounds', () => {
    const withdrawn = gridRow({
      request_status: 'withdrawn',
      rounds: [roundOut(1, 'posted', { decided: 1, posted: 1 })],
    })
    expect(unreachedRounds(householdRequest(withdrawn))).toEqual([])
    expect(unreachedRounds(householdRequest(gridRow({ rounds: [] })))).toEqual([])
  })
})

describe('a cancelled request keeps its cost on the card (O6, ruled 10-04 late)', () => {
  it("reads the session's price from the receipt when the server leaves the row's cost out", () => {
    const row = gridRow({
      cost: null,
      cancellation: { by: 'kindred', on: '2027-05-02', reason: 'schedule', note: '' },
    })
    expect(cardCost(householdRequest(row, { receipts: [receiptOut(1)] }))).toBe(5000)
  })

  it("keeps the row's own cost, and invents none where neither is there", () => {
    expect(cardCost(householdRequest(gridRow({ cost: 3600 })))).toBe(3600)
    const live = gridRow({ cost: null })
    expect(cardCost(householdRequest(live, { receipts: [receiptOut(1)] }))).toBeNull()
    const cancelled = gridRow({
      cost: null,
      cancellation: { by: 'campminder', on: null, reason: null, note: '' },
    })
    expect(cardCost(householdRequest(cancelled, { receipts: [] }))).toBeNull()
  })
})

describe('a household card, trued to the mock (D14, D15)', () => {
  it('puts the household and its city on one line, and the first adult with phone and email on the next', () => {
    const card = householdCard({ adults: ['Samuel Johnson (dad)', 'Olivia Johnson (mom)'] })
    expect(cardPlaceLine(card)).toBe('household 1000001 · Riverside, CA')
    expect(cardContactLine(card)).toBe('Samuel Johnson · 555-0100 · test@example.com')
  })

  it('adds the county after the city, from the billing ZIP, and drops it when there is none', () => {
    const card = householdCard({ county: 'Riverside County' })
    expect(cardPlaceLine(card)).toBe('household 1000001 · Riverside, CA · Riverside County')
    expect(cardPlaceLine(householdCard({ county: null }))).toBe('household 1000001 · Riverside, CA')
    expect(cardPlaceLine(householdCard({ county: 'Riverside County', city: '' }))).toBe(
      'household 1000001 · Riverside County'
    )
  })

  it('shows the county in the band when one household has no card of its own', () => {
    const page = { ...PAGE, households: [householdCard({ county: 'Riverside County' })] }
    expect(bandSubtitle(page)).toBe('555-0100 · Riverside, CA · Riverside County')
  })

  it('drops a missing field with its separator', () => {
    const bare = householdCard({ adults: [], phone: '', emails: [], city: '' })
    expect(cardPlaceLine(bare)).toBe('household 1000001')
    expect(cardContactLine(bare)).toBe('')
  })

  it('words its confirmation as pills: ✓ confirmed, or what CampMinder shows and the gap', () => {
    const confirmed = householdCard({
      money: {
        decided: 1800,
        posted: 1800,
        in_campminder: 1800,
        states: [{ status: 'confirmed', count: 1, gap: 0 }],
      },
    })
    expect(cardConfirmation(confirmed)).toEqual({
      shows: null,
      pills: [{ tone: 'emerald', text: '✓ confirmed' }],
    })
    const short = householdCard({
      money: {
        decided: 710,
        posted: 500,
        in_campminder: 290,
        states: [{ status: 'short', count: 1, gap: -210 }],
      },
    })
    expect(cardConfirmation(short)).toEqual({
      shows: 'CampMinder shows $290',
      pills: [{ tone: 'amber', text: 'short $210' }],
    })
  })

  it('keeps the cents: a 28 cent gap is a gap, never a "short $0" (D74)', () => {
    const cents = householdCard({
      money: {
        decided: 865,
        posted: 865,
        in_campminder: 864.72,
        states: [{ status: 'short', count: 1, gap: -0.28 }],
      },
    })
    expect(cardConfirmation(cents)).toEqual({
      shows: 'CampMinder shows $864.72',
      pills: [{ tone: 'amber', text: 'short $0.28' }],
    })
    expect(postedLabel(cents.money.states)).toBe('posted · 1 short $0.28')
  })

  it('counts the requests once a household has several', () => {
    const mixed = householdCard({
      money: {
        decided: 3220,
        posted: 3000,
        in_campminder: 2790,
        states: [
          { status: 'confirmed', count: 1, gap: 0 },
          { status: 'short', count: 1, gap: -210 },
        ],
      },
    })
    expect(cardConfirmation(mixed)).toEqual({
      shows: 'CampMinder shows $2,790',
      pills: [
        { tone: 'emerald', text: '✓ 1 confirmed' },
        { tone: 'amber', text: '1 short $210' },
      ],
    })
  })
})

describe('expectedKindWords (Grants › Expected; D56, P-25)', () => {
  it('names the grantor the server sends, else the generic words', () => {
    const [expected] = PAGE.expected
    if (expected === undefined) throw new Error('fixture')
    expect(expectedKindWords(expected)).toBe('Expected: synagogue grant')
    expect(expectedKindWords({ ...expected, display_name: 'Grantor B' })).toBe(
      'Expected: Grantor B'
    )
    expect(expectedKindWords({ ...expected, display_name: null })).toBe('Expected: synagogue grant')
  })
})

// Final audit: a household-level card is titled with the household's label, as Requests reads it.
describe('camperOf (a card’s name)', () => {
  it('is the camper, else the household label, never "Household request"', () => {
    const camper = householdRequest(gridRow({ camper_name: 'Emma Johnson' }))
    expect(camperOf(camper)).toBe('Emma Johnson')
    const household = householdRequest(
      gridRow({
        camper_name: '',
        person_cm_id: 0,
        household_label: 'Mia & Noah Johnson',
        household_label_tiebreak: 'Riverside',
      })
    )
    expect(camperOf(household)).toBe('Mia & Noah Johnson')
    const noLabel = householdRequest(
      gridRow({
        camper_name: '',
        person_cm_id: 0,
        household_label: '',
        family_name: 'The Johnson Family',
      })
    )
    expect(camperOf(noLabel)).toBe('The Johnson Family')
  })
})

// CLOSED-SEASONS-DONE (owner ruling CSD-1): a closed season's round that was still waiting reads Closed, in stone,
// and is not the round to act on; a finished round keeps its own word.
describe("a closed season's rounds", () => {
  it('reads a waiting round Closed in stone, and a posted one Posted', () => {
    const row = gridRow({
      closed: true,
      rounds: [
        roundOut(1, 'posted', { posted: 1420, decided: 1420 }),
        roundOut(2, 'held', { ask: 600 }),
      ],
    })
    const [first, second] = roundLines(householdRequest(row))
    expect(first?.words).toBe('Posted')
    expect(first?.closed).toBe(false)
    expect(second?.words).toBe('Closed')
    expect(second?.stateTone).toBe('stone')
    expect(second?.closed).toBe(true)
  })

  it("leaves an open season's waiting round as it was", () => {
    const [line] = roundLines(householdRequest(gridRow({ rounds: [roundOut(1, 'held')] })))
    expect(line?.words).toBe('On hold')
    expect(line?.closed).toBe(false)
  })
})

describe('joinNames (a list of campers in one bold slot)', () => {
  it('reads as prose: one, two with "and", more with commas and a last "and"', () => {
    expect(joinNames(['Ada'])).toBe('Ada')
    expect(joinNames(['Ada', 'Ben'])).toBe('Ada and Ben')
    expect(joinNames(['Ada', 'Ben', 'Cy'])).toBe('Ada, Ben and Cy')
    expect(joinNames(['Ada', 'Ben', 'Cy', 'Di'])).toBe('Ada, Ben, Cy and Di')
  })
})

describe('groupHolds (one banner for a problem several campers share)', () => {
  type Hold = ApiAidGridRow['holds'][number]
  const conflict: Hold = {
    code: 'household_income_conflict',
    severity: 'hold',
    message: 'The applications differ: call the family and enter the income to use',
  }
  const req = (id: string, name: string, holds: Hold[]) =>
    householdRequest(gridRow({ request_id: id, camper_name: name, holds }))

  it('merges an unreleasable, household-scoped hold with the same message across campers', () => {
    const groups = groupHolds([
      req('r1', 'Ada Reyes', [conflict]),
      req('r2', 'Ben Reyes', [conflict]),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.requests.map((r) => r.row.request_id)).toEqual(['r1', 'r2'])
    expect(groups[0]?.hold.code).toBe('household_income_conflict')
  })

  it('merges a warn (nothing to release) the same way', () => {
    const warn: Hold = { code: 'cost_unknown', severity: 'warn', message: 'heads up' }
    const groups = groupHolds([req('r1', 'Ada Reyes', [warn]), req('r2', 'Ben Reyes', [warn])])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.requests).toHaveLength(2)
  })

  it('keeps a releasable hold one banner per camper (Release… writes per request)', () => {
    const rel: Hold = { code: 'cost_unknown', severity: 'hold', message: 'same' }
    const groups = groupHolds([req('r1', 'Ada Reyes', [rel]), req('r2', 'Ben Reyes', [rel])])
    expect(groups).toHaveLength(2)
  })

  it('keeps request-scoped fix links apart (a #request-<id> link names one card)', () => {
    const shares: Hold = { code: 'payer_shares_incomplete', severity: 'hold', message: 'same' }
    const above: Hold = { code: 'award_above_cost', severity: 'hold', message: 'same' }
    expect(
      groupHolds([req('r1', 'Ada Reyes', [shares]), req('r2', 'Ben Reyes', [shares])])
    ).toHaveLength(2)
    expect(
      groupHolds([req('r1', 'Ada Reyes', [above]), req('r2', 'Ben Reyes', [above])])
    ).toHaveLength(2)
  })

  it('never groups the manual hold or a revived duplicate, even as a warn', () => {
    for (const code of ['manual_hold', 'duplicate_survivor_withdrawn']) {
      const h: Hold = { code, severity: 'warn', message: 'same' }
      expect(groupHolds([req('r1', 'Ada Reyes', [h]), req('r2', 'Ben Reyes', [h])])).toHaveLength(2)
    }
  })

  it('does not merge different messages, codes or severities', () => {
    const awaiting: Hold = { code: 'awaiting_approved_rules', severity: 'hold', message: 'same' }
    const other: Hold = { ...awaiting, message: 'different' }
    const warn: Hold = { ...awaiting, severity: 'warn' }
    expect(
      groupHolds([
        req('r1', 'Ada Reyes', [awaiting]),
        req('r2', 'Ben Reyes', [other]),
        req('r3', 'Cy Reyes', [warn]),
      ])
    ).toHaveLength(3)
  })

  it('puts a group where its first member would have been, with stable keys', () => {
    const solo: Hold = { code: 'rules_error', severity: 'hold', message: 'solo' }
    const groups = groupHolds([
      req('r1', 'Ada Reyes', [solo, conflict]),
      req('r2', 'Ben Reyes', [conflict]),
    ])
    expect(groups.map((g) => g.hold.code)).toEqual(['rules_error', 'household_income_conflict'])
    // Keyed by household, not by its first member: a partial release must not remount the banner.
    expect(groups[1]?.key).toBe('forms:1000001')
    expect(groups[1]?.requests).toHaveLength(2)
  })

  it('leaves a group of one exactly as one request, one hold', () => {
    const groups = groupHolds([req('r1', 'Ada Reyes', [conflict])])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.requests).toHaveLength(1)
  })

  it('keeps two identical holds on one request apart (one camper is not a group)', () => {
    const awaiting: Hold = { code: 'awaiting_approved_rules', severity: 'hold', message: 'same' }
    const groups = groupHolds([req('r1', 'Ada Reyes', [awaiting, awaiting])])
    expect(groups).toHaveLength(2)
  })

  it("carries each banner's detail, null with none handed in", () => {
    const detail = () => 'Gross income: $84,000 (Ada) vs $64,000 (Ben)'
    const reqs = [req('r1', 'Ada Reyes', [conflict]), req('r2', 'Ben Reyes', [conflict])]
    expect(groupHolds(reqs, detail)[0]?.detail).toBe(detail())
    expect(groupHolds(reqs)[0]?.detail).toBeNull()
  })

  it('keeps one problem apart where its detail differs (two households, two disagreements)', () => {
    const detail = (request: { row: { request_id: string } }) =>
      request.row.request_id === 'r3'
        ? 'Gross income: $1 (Cy) vs $2 (Di)'
        : 'Gross income: $3 (Ada) vs $4 (Ben)'
    const awaiting: Hold = { code: 'awaiting_approved_rules', severity: 'hold', message: 'same' }
    const groups = groupHolds(
      [
        req('r1', 'Ada Reyes', [awaiting]),
        req('r2', 'Ben Reyes', [awaiting]),
        req('r3', 'Cy Reyes', [awaiting]),
      ],
      detail
    )
    expect(groups.map((g) => g.requests.map((r) => r.row.request_id))).toEqual([
      ['r1', 'r2'],
      ['r3'],
    ])
  })

  // NOD-FD-1 = B (owner 12-08): the income conflict and the other-answer conflict are one banner per household.
  describe('the forms-disagree banner', () => {
    const answers: Hold = {
      code: 'household_answer_conflict',
      severity: 'hold',
      message: 'The forms disagree on an answer other than income: choose which form to use',
    }
    const inHousehold = (id: string, name: string, household: number, holds: Hold[]) =>
      householdRequest(
        gridRow({ request_id: id, camper_name: name, household_cm_id: household, holds })
      )

    it('is one banner for two children with income and another answer disagreeing', () => {
      const groups = groupHolds([
        inHousehold('r1', 'Ada Reyes', 1000001, [conflict, answers]),
        inHousehold('r2', 'Ben Reyes', 1000001, [conflict, answers]),
      ])
      expect(groups).toHaveLength(1)
      expect(groups[0]?.requests.map((r) => r.row.request_id)).toEqual(['r1', 'r2'])
      expect(groups[0]?.forms).toEqual({ incomeOpen: true })
    })

    it('is one banner for four requests with one other answer disagreeing, income settled', () => {
      const groups = groupHolds(
        ['r1', 'r2', 'r3', 'r4'].map((id, at) =>
          inHousehold(id, ['Ada Reyes', 'Ben Reyes', 'Cy Reyes', 'Di Reyes'][at] ?? '', 1000001, [
            answers,
          ])
        )
      )
      expect(groups).toHaveLength(1)
      expect(groups[0]?.requests).toHaveLength(4)
      expect(groups[0]?.forms).toEqual({ incomeOpen: false })
    })

    it('is one banner with only income disagreeing', () => {
      const groups = groupHolds([
        inHousehold('r1', 'Ada Reyes', 1000001, [conflict]),
        inHousehold('r2', 'Ben Reyes', 1000001, [conflict]),
      ])
      expect(groups).toHaveLength(1)
      expect(groups[0]?.forms).toEqual({ incomeOpen: true })
    })

    it('merges a note-severity forms check into the same banner', () => {
      const note: Hold = { ...answers, severity: 'warn' }
      const groups = groupHolds([
        inHousehold('r1', 'Ada Reyes', 1000001, [conflict, note]),
        inHousehold('r2', 'Ben Reyes', 1000001, [note]),
      ])
      expect(groups).toHaveLength(1)
      expect(groups[0]?.requests).toHaveLength(2)
    })

    it('keeps two households apart (two disagreements, two banners)', () => {
      const groups = groupHolds([
        inHousehold('r1', 'Ada Reyes', 1000001, [answers]),
        inHousehold('r2', 'Cy Garcia', 1000003, [conflict]),
        inHousehold('r3', 'Ben Reyes', 1000001, [conflict]),
      ])
      expect(groups.map((g) => g.requests.map((r) => r.row.request_id))).toEqual([
        ['r1', 'r3'],
        ['r2'],
      ])
      expect(groups.map((g) => g.forms)).toEqual([{ incomeOpen: true }, { incomeOpen: true }])
    })

    it('marks every other banner as not the forms banner', () => {
      const solo: Hold = { code: 'rules_error', severity: 'hold', message: 'solo' }
      expect(groupHolds([req('r1', 'Ada Reyes', [solo])])[0]?.forms).toBeNull()
    })
  })
})

describe('uncoveredCost: what aid and grants leave of the cost (the bar’s dashed piece)', () => {
  const page = (...requests: Array<ReturnType<typeof householdRequest>>) =>
    householdPage({ requests })
  const waiting = (cost: number, over: Partial<ApiAidGridRow> = {}) =>
    gridRow({ cost, total_decided: null, rounds: [], cancellation: null, ...over })

  it('never lets grants past one request’s cost hide what a sibling’s request still waits for', () => {
    expect(
      uncoveredCost(
        page(
          householdRequest(waiting(1000, { request_id: 'a' }), { grants: 3000 }),
          householdRequest(waiting(2000, { request_id: 'b' }))
        )
      )
    ).toBe(2000)
  })

  it('never lets aid past one request’s cost hide it either', () => {
    expect(
      uncoveredCost(
        page(
          householdRequest(waiting(1000, { request_id: 'a', total_decided: 1800 })),
          householdRequest(waiting(2000, { request_id: 'b' }), { grants: 500 })
        )
      )
    ).toBe(1500)
  })

  it('leaves out a request the band does not count', () => {
    expect(
      uncoveredCost(
        page(
          householdRequest(waiting(1000, { request_id: 'a' })),
          householdRequest(waiting(2000, { request_id: 'b', request_status: 'withdrawn' }))
        )
      )
    ).toBe(1000)
  })
})
