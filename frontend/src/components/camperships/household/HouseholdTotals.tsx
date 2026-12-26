import type { ApiAidHouseholdTotals } from '../../../types/api-types'
import { DefRef } from '../../../kit/DefinitionNotes'
import { formatExactMoney, formatMoneyGap, toCents } from '../../../kit/money'
import { BandFigure } from '../../../kit/Tiles'
import { postedLabel } from './householdModel'
import { FAMILY_SHARE_INK } from './householdStyles'

function Op({ sign }: { sign: string }) {
  return <span className="text-forest-200 pb-[25px] text-lg">{sign}</span>
}

/**
 * ⚠ Decision 38(b): the server floors each request's share at $0 before summing, so the figures don't
 * always satisfy cost − aid − grants applied = share (one request's aid alone can pass its cost). OD-36 = B:
 * the excess (`aid_over_cost`) is named in a note under the band, so the operators are drawn when the
 * figures add up to the cent with it; otherwise the figures sit side by side.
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
 * The household totals in the band, option B2 (§6.3 item 1; D77; household-totals.html): cost − aid
 * (decided) − grants = the family's share, then Posted with its confirmation folded into its label.
 * One row at the band's own height, and a note line each when aid passed a request's cost (OD-36 = B) or grants passed what was owed. "—" where a
 * figure isn't there yet. A drawn sum adds up as it reads: when its whole dollars don't, every figure in the
 * band keeps its cents (owner 2026-12-26). Each label carries its note number from the `household` definitions (§4.8).
 */
export function HouseholdTotals({
  totals,
  numberOf,
}: {
  totals: ApiAidHouseholdTotals
  numberOf: (key: string) => number | null
}) {
  const label = (text: string, key: string) => {
    const n = numberOf(key)
    return (
      <>
        <span>{text}</span>
        {/* D18 + N2: the kit's DefRef is muted for a light page; on the forest band its number is
            the mock's ~9px bold forest-200, the same note number DefRef would draw. */}
        {n !== null && <DefRef n={n} look="onForestBand" />}
      </>
    )
  }
  const applied = totals.grants_applied ?? null
  const grants = applied ?? totals.grants
  const beyond = totals.grants_beyond_owed ?? 0
  const overCost = totals.aid_over_cost ?? 0
  const equation = addsUp(totals, grants, toCents)
  const exact = equation && !addsUp(totals, grants, readDollars)
  const gap = exact ? formatExactMoney : formatMoneyGap
  return (
    <div className="flex shrink-0 flex-col items-end gap-0.5">
      {/* D16: one row, never wrapping (two households included). Every band figure is zero or more
          (the share is floored per request), so the red minus never meets its ink. D17: each label is
          the mock's band label, forest-300 at 11px (N2: between the mock's and the old size). */}
      <div className="flex flex-nowrap items-end justify-end gap-x-[22px]">
        <BandFigure
          variant="money"
          exact={exact}
          amount={totals.cost}
          label={label('cost', 'cost')}
        />
        <Op sign={equation ? '−' : '·'} />
        <BandFigure
          variant="money"
          exact={exact}
          amount={totals.decided}
          label={label(
            totals.decided_partial === true ? 'aid, decided so far' : 'aid, decided',
            'decided'
          )}
        />
        <Op sign={equation ? '−' : '·'} />
        <BandFigure
          variant="money"
          exact={exact}
          amount={grants}
          label={label(applied === null ? 'grants' : 'grants applied', 'grants')}
        />
        <Op sign={equation ? '=' : '·'} />
        <BandFigure
          variant="money"
          exact={exact}
          amount={totals.family_share}
          label={label("family's share", 'family_share')}
          ink={FAMILY_SHARE_INK}
        />
        <div className="ml-3.5 border-l border-white/20 pl-[18px]">
          <BandFigure
            variant="money"
            exact={exact}
            amount={totals.posted}
            label={label(postedLabel(totals.states), 'posted')}
          />
        </div>
      </div>
      {overCost > 0 && (
        <p className="text-forest-200 text-[11px]">
          {totals.family_share === 0
            ? `aid is ${gap(overCost)} over cost, so the share is shown as $0`
            : `aid is ${gap(overCost)} over cost where it passes a request's cost, so those shares are shown as $0`}
        </p>
      )}
      {beyond > 0 && (
        <p className="text-forest-200 text-[11px]">
          {!exact && toCents(beyond) < 50 ? '' : '+'}
          {gap(beyond)} in grants beyond what was owed
        </p>
      )}
    </div>
  )
}
