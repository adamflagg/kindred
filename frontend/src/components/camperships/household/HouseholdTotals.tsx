import type { ReactNode } from 'react'
import type { ApiAidHouseholdTotals } from '../../../types/api-types'
import { BandBar, type BandBarFigure, type BandBarPart } from '../../../kit/BandBar'
import { DefRef } from '../../../kit/DefinitionNotes'
import { formatExactMoney, formatMoney, formatMoneyGap, toCents } from '../../../kit/money'
import { postedLabel } from './householdModel'

/**
 * ⚠ Decision 38(b): the server floors each request's share at $0 before summing, so the figures don't
 * always satisfy cost − aid − grants applied = share (one request's aid alone can pass its cost). OD-36 = B:
 * the excess (`aid_over_cost`) is named in a note under the band, so the parts are checked against the
 * cost with it.
 */
function addsUp(
  t: ApiAidHouseholdTotals,
  grants: number | null,
  unit: (value: number) => number
): boolean {
  if (t.cost === null || t.decided === null || grants === null || t.family_share === null)
    return false
  // OD-36 = B: the excess of aid over cost is named in the note under the band, so the equation is still drawn.
  const over = unit(t.aid_over_cost ?? 0)
  return unit(t.cost) - unit(t.decided) - unit(grants) + over === unit(t.family_share)
}

/** The whole dollar a band figure reads as (`formatMoney`'s rounding; none of them is ever negative). */
const readDollars = (value: number) => Math.round(toCents(value) / 100)

/**
 * Who pays the family's cost, as one bar along the foot of the band (owner 2026-12-26, "Draw it"): camp aid, grants, the
 * family's share. Aid is filled as far as it is posted, and its confirmation is in Posted's words. Every figure stands
 * under the bar with its note number from the `household` definitions (§4.8), a "$0" and a "—" too. While the share is
 * not there yet, what aid and grants leave of the cost is a dashed piece: the server gives a share once every request has
 * a decided amount, so a later round still open ("decided so far") keeps its share. A line each names aid past a request's cost (OD-36 = B) and grants past what was owed. The parts add up to the
 * cost as they read: when their whole dollars don't, every figure keeps its cents (owner 2026-12-26).
 */
export function HouseholdTotals({
  totals,
  uncovered,
  numberOf,
}: {
  totals: ApiAidHouseholdTotals
  /** What aid and grants leave of the cost (`uncoveredCost`), for the dashed piece while there is no share. */
  uncovered: number
  numberOf: (key: string) => number | null
}) {
  const noted = (text: string, key: string): ReactNode => {
    const n = numberOf(key)
    return (
      <>
        {text}
        {n !== null && <DefRef n={n} look="onForestBand" />}
      </>
    )
  }
  const { cost, decided, family_share: share, posted, states } = totals
  const applied = totals.grants_applied ?? null
  const grants = applied ?? totals.grants
  const beyond = totals.grants_beyond_owed ?? 0
  const overCost = totals.aid_over_cost ?? 0
  const exact = addsUp(totals, grants, toCents) && !addsUp(totals, grants, readDollars)
  const money = exact ? formatExactMoney : formatMoney
  const gap = exact ? formatExactMoney : formatMoneyGap

  const nothingPosted = posted === null && states.length === 0
  // Posted needs no figure of its own when it is nothing, or the very amount decided.
  const allPosted = posted !== null && decided !== null && toCents(posted) === toCents(decided)
  const aidWord = totals.decided_partial === true ? 'aid, decided so far' : 'aid, decided'

  // Without a cost (a past season with no prices) nothing says how much of it each part is, so no bar is drawn.
  const parts: BandBarPart[] =
    cost === null
      ? []
      : [
          { key: 'decided', size: decided ?? 0, done: posted ?? 0, tone: 'aid' },
          { key: 'grants', size: grants ?? 0, tone: 'grants' },
          share === null
            ? { key: 'family_share', size: uncovered, tone: 'open' }
            : { key: 'family_share', size: share, tone: 'family' },
        ]

  const figures: BandBarFigure[] = [
    {
      key: 'decided',
      tone: allPosted && posted > 0 ? 'aidDone' : 'aid',
      value: money(decided),
      label: (
        <>
          {noted(aidWord, 'decided')}
          {(nothingPosted || allPosted) && (
            <>, {noted(nothingPosted ? 'nothing posted' : postedLabel(states), 'posted')}</>
          )}
        </>
      ),
    },
    ...(nothingPosted || allPosted
      ? []
      : [
          {
            key: 'posted',
            tone: 'aidDone' as const,
            value: money(posted),
            label: noted(postedLabel(states), 'posted'),
          },
        ]),
    {
      key: 'grants',
      tone: 'grants',
      value: money(grants),
      label: noted(applied === null ? 'grants' : 'grants applied', 'grants'),
    },
    {
      key: 'family_share',
      tone: share === null ? 'open' : 'family',
      answer: true,
      value: money(share),
      label: (
        <>
          {noted("family's share", 'family_share')}
          {share === null && cost !== null && ', not decided'}
        </>
      ),
    },
    {
      key: 'cost',
      end: true,
      value: money(cost),
      label: (
        <>
          {noted('cost', 'cost')}
          {/* No grants figure at all means no request counts here, so there is no cost to know. */}
          {cost === null && grants !== null && ', not known'}
        </>
      ),
    },
  ]

  const notes = [
    ...(overCost > 0
      ? [
          share === 0
            ? `aid is ${gap(overCost)} over cost, so the share is shown as $0`
            : `aid is ${gap(overCost)} over cost where it passes a request's cost, so those shares are shown as $0`,
        ]
      : []),
    ...(beyond > 0
      ? [
          `${!exact && toCents(beyond) < 50 ? '' : '+'}${gap(beyond)} in grants beyond what was owed`,
        ]
      : []),
  ]
  return <BandBar parts={parts} figures={figures} notes={notes} />
}
