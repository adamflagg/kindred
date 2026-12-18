/** The receipt with the camp's match: its own Round 1 line, and the late-match wording on Round 2's bound. */
import { describe, expect, it } from 'vitest'

import { TRACE_CAPPED_BY_ASK, traceStep } from '../fixtures/aidFixtures'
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
