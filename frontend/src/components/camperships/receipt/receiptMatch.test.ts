/** The receipt with the camp's match: its own Round 1 line, and the late-match wording on Round 2's bound. */
import { describe, expect, it } from 'vitest'

import { TRACE_CAPPED_BY_ASK, traceStep } from '../fixtures/aidFixtures'
import {
  MATCH_ASK,
  MATCH_CEILING,
  MATCH_CENTS,
  MATCH_COVERS,
  MATCH_GRANT_AND_MATCH,
  MATCH_LESS_THAN_MINIMUM,
  MATCH_MINIMUM,
  MATCH_MIN_UNTOUCHED,
  MATCH_OUTSIDE,
  MATCH_PLAIN,
  MATCH_REDUCE_GRANT,
} from '../fixtures/matchTraces'
import {
  bindingPhrase,
  receiptSections,
  receiptSentence,
  receiptSentenceText,
  stepHow,
  stepValue,
  type AidTraceStep,
} from './receiptModel'

const MATCH = traceStep('r1_match', 'Match', '500.00')
/** Round 1's trace with a $500 match beside it: the total adds both. */
const WITH_MATCH: readonly AidTraceStep[] = [
  ...TRACE_CAPPED_BY_ASK.slice(0, -1),
  MATCH,
  traceStep('total', 'Total award', '2000.00', {
    r1: '1500.00',
    r2: null,
    r3: null,
    r1_match: '500.00',
  }),
]

describe('the match line', () => {
  it('sits in Round 1, after the award', () => {
    const round1 = receiptSections(WITH_MATCH).find((s) => s.name === 'Round 1')
    expect(round1?.steps.map((s) => s.key)).toEqual(['r1_pct', 'r1_potential', 'r1', 'r1_match'])
    expect(receiptSections(WITH_MATCH).some((s) => s.name === 'Other steps')).toBe(false)
    expect(stepValue(MATCH)).toBe('$500')
  })

  it('says how it was worked out, naming the fund when the page knows it', () => {
    expect(stepHow(MATCH, WITH_MATCH, 'Riverbend Match')).toBe("the camp's match Riverbend Match")
    expect(stepHow(MATCH, WITH_MATCH)).toBe("the camp's match")
    expect(stepHow(MATCH, WITH_MATCH, '')).toBe("the camp's match")
  })

  it('adds up in the total line and in the sentence', () => {
    const total = WITH_MATCH.find((s) => s.key === 'total') as AidTraceStep
    expect(stepHow(total, WITH_MATCH)).toBe("Round 1 $1,500 + the camp's match $500")
    expect(receiptSentenceText(receiptSentence(WITH_MATCH))).toBe(
      "Adjusted income $120,000 → tier 5. Round 1: 40% of $5,000 = $2,000, limited by the family's ask to $1,500. The camp's match $500. Total $2,000."
    )
  })
})

describe('Round 2 lowered by what was counted after Round 1', () => {
  const lowered = (extra: Record<string, string>) =>
    traceStep(
      'r2',
      'R2',
      '700.00',
      {
        appeal: '1000.00',
        cap: '1570.00',
        late_grants: '300.00',
        before_late_grants: '1000.00',
        ...extra,
      },
      'late_grants'
    )

  it('names the match when part of it was a late match', () => {
    expect(stepHow(lowered({ late_match: '200.00' }), [])).toBe(
      'the appeal $1,000 less grants and the match counted after Round 1 $300'
    )
    expect(bindingPhrase(lowered({ late_match: '200.00' }))).toBe(
      'lowered by grants and the match counted after Round 1'
    )
  })

  it('keeps the grants-only words when no late match was part of it', () => {
    expect(stepHow(lowered({}), [])).toBe(
      'the appeal $1,000 less grants counted after Round 1 $300'
    )
    expect(stepHow(lowered({ late_match: '0.00' }), [])).toBe(
      'the appeal $1,000 less grants counted after Round 1 $300'
    )
    expect(bindingPhrase(lowered({}))).toBe('lowered by grants counted after Round 1')
  })

  it('says only "the match" when the match is all that was counted after Round 1', () => {
    const onlyMatch = lowered({ late_grants: '200.00', late_match: '200.00' })
    expect(stepHow(onlyMatch, [])).toBe(
      'the appeal $1,000 less the match counted after Round 1 $200'
    )
    expect(bindingPhrase(onlyMatch)).toBe('lowered by the match counted after Round 1')
  })
})

/** Every "A = $B" a Round 1 sentence prints must be true, so each case below spells the whole of it out. */
describe("Round 1 lowered by the camp's match (traces from the calculator)", () => {
  const round1 = (trace: readonly AidTraceStep[]) =>
    /Round 1: .*(?= Total)/.exec(receiptSentenceText(receiptSentence(trace)))?.[0]
  const how = (trace: readonly AidTraceStep[], key: string) =>
    stepHow(trace.find((s) => s.key === key) as AidTraceStep, trace)

  it('takes the match off and says the award once', () => {
    expect(round1(MATCH_PLAIN)).toBe(
      "Round 1: 50% of $1,600, less the camp's match $500, = $300. The camp's match $500."
    )
    expect(how(MATCH_PLAIN, 'r1_potential')).toBe("50% × $1,600 less the camp's match $500")
    expect(how(MATCH_PLAIN, 'r1')).toBe('the potential $300')
  })

  it('names the minimum that held it up, never an equation', () => {
    expect(round1(MATCH_MINIMUM)).toBe(
      "Round 1: 50% of $1,600, less the camp's match $799, raised to the $108 minimum. The camp's match $799."
    )
    expect(how(MATCH_MINIMUM, 'r1_potential')).toBe(
      "50% × $1,600 less the camp's match $799, raised to the $108 minimum"
    )
  })

  it("keeps the family's ask as the last limit", () => {
    expect(round1(MATCH_ASK)).toBe(
      "Round 1: 50% of $4,000, less the camp's match $500, = $1,500, limited by the family's ask to $1,000. The camp's match $500."
    )
    expect(how(MATCH_ASK, 'r1_potential')).toBe("50% × $4,000 less the camp's match $500")
  })

  it('outside the grants offset, names the cap on the cost', () => {
    expect(round1(MATCH_OUTSIDE)).toBe(
      "Round 1: 50% of $3,000, limited to the cost less the camp's match $2,000 → $1,000. The camp's match $2,000."
    )
    expect(how(MATCH_OUTSIDE, 'r1_potential')).toBe(
      "50% × $3,000, limited to the cost less the camp's match $2,000"
    )
  })

  it('gives the minimum no figure when the match leaves less than it', () => {
    expect(round1(MATCH_LESS_THAN_MINIMUM)).toBe(
      "Round 1: 50% of $1,600, less the camp's match $1,550, raised to the minimum award → $50. The camp's match $1,550."
    )
    expect(how(MATCH_LESS_THAN_MINIMUM, 'r1_potential')).toBe(
      "50% × $1,600 less the camp's match $1,550, raised to the minimum"
    )
  })

  it('leaves nothing when the match covers the cost', () => {
    expect(round1(MATCH_COVERS)).toBe(
      "Round 1: 50% of $1,600, less the camp's match $1,600, leaves $0. The camp's match $1,600."
    )
    expect(how(MATCH_COVERS, 'r1_potential')).toBe(
      "50% × $1,600 less the camp's match $1,600, which leaves $0"
    )
  })

  it('takes it off beside an outside grant, in either offset mode', () => {
    expect(round1(MATCH_GRANT_AND_MATCH)).toContain(
      "50% of $4,000, less $300 in grants and the camp's match $500, = $1,200. "
    )
    expect(how(MATCH_GRANT_AND_MATCH, 'r1_potential')).toBe(
      "50% × $4,000 less grants $300 and the camp's match $500"
    )
    expect(round1(MATCH_REDUCE_GRANT)).toContain(
      "50% of ($4,000 less $1,000 in grants and the camp's match $500) = $1,250. "
    )
    expect(how(MATCH_REDUCE_GRANT, 'r1_potential')).toBe(
      "50% × ($4,000 less grants $1,000 and the camp's match $500)"
    )
  })

  it('prints the amount once where only the rounding to a dollar differs (D74)', () => {
    expect(round1(MATCH_CENTS)).toContain("less the camp's match $500, = $301. ")
  })

  it('leaves the match out of the working when it lowered nothing', () => {
    expect(round1(MATCH_MIN_UNTOUCHED)).toBe(
      "Round 1: 2% of $2,000, raised to the minimum award → $108. The camp's match $500."
    )
    expect(how(MATCH_MIN_UNTOUCHED, 'r1_potential')).toBe('2% × $2,000, raised to the $108 minimum')
    expect(round1(MATCH_CEILING)).toBe(
      "Round 1: above the income ceiling → $0. The camp's match $500."
    )
  })

  it("words the award line's limit, never the engine's code", () => {
    const r1 = MATCH_PLAIN.find((s) => s.key === 'r1') as AidTraceStep
    expect(bindingPhrase(r1)).toBe("lowered by the camp's match")
  })
})
