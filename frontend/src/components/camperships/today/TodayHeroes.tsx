import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import type {
  ApiAidBudget,
  ApiAidBudgetPool,
  ApiAidDevelopmentSource,
  ApiAidOtherFunders,
  ApiAidTodayStages,
} from '../../../types/api-types'
import { POOL_NEGATIVE_INK } from '../../../kit/moneyInk'
import { aidHref, type AidView } from '../view/asOf'
import { KIT_SMALL } from '../../../kit/tokens'
import { HeroBar, HeroCard, HeroKeys, type HeroSegment } from '../../../kit/HeroBar'
import { formatMoneyCompact } from '../../../kit/money'
import { formatRoundDollars } from '../../../kit/moneyFormats'
import { Money } from '../../../kit/MoneyText'
import { StatusPill } from '../../../kit/Pills'
import { CLOSED_CHIP_TITLE } from '../requests/strip'
import {
  budgetSegments,
  developmentSegments,
  helpedParts,
  offerShare,
  overPools,
  registrarFlags,
  registrarSegments,
} from './todayModel'

/** The first mount plays the hero bar's reveal; a refetch redraws the page and must not replay it. */
let revealed = false

/** Whether this hero plays the page's one reveal (spec §3): only the first hero mounted since the page loaded. */
function useRevealOnce(): boolean {
  const [reveal] = useState(() => !revealed)
  useEffect(() => {
    revealed = true
  }, [])
  return reveal
}

export function RegistrarHero({
  stages,
  view,
  recorded = true,
}: {
  readonly stages: ApiAidTodayStages
  readonly view: AidView
  /** False: the season's awards were never recorded by request, so with no request here either, 0 is unknown (owner 267). */
  readonly recorded?: boolean
}) {
  const reveal = useRevealOnce()
  const closed = stages.closed ?? 0
  if (stages.live === 0 && closed > 0) return <ClosedHero closed={closed} reveal={reveal} />
  const segments = registrarSegments(stages, view)
  const flags = registrarFlags(stages, view)
  const total = stages.live
  const share = offerShare(stages)
  return (
    <HeroCard
      title="The season so far"
      description={
        recorded || total > 0
          ? `${String(total)} requests from ${String(stages.families)} families · click any part to open it in Requests`
          : '— requests from — families'
      }
      figure={share === null ? '—' : `${String(share)}%`}
      figureLabel="of live requests have an offer"
    >
      <HeroBar segments={segments} reveal={reveal} />
      <HeroKeys segments={segments} />
      {flags.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {flags.map((f) => (
            <Link
              key={f.key}
              data-testid="hero-flag"
              to={f.href}
              title={`${f.label}: ${String(f.count)} on the Requests strip, at any stage`}
              className="hover:underline"
            >
              <StatusPill tone="amber">
                {f.label} <b className="tabular-nums">{String(f.count)}</b>
              </StatusPill>
            </Link>
          ))}
        </div>
      )}
    </HeroCard>
  )
}

/**
 * CLOSED-SEASONS-DONE (owner ruling CSD-4): a closed season's bar. No request is live, so every stage counts 0, and
 * one stone segment (the kit's `mute` fill) counts the closed requests, so they don't seem to vanish.
 */
function ClosedHero({ closed, reveal }: { readonly closed: number; readonly reveal: boolean }) {
  const segments: HeroSegment[] = [
    {
      key: 'closed',
      value: closed,
      label: 'Closed',
      figure: String(closed),
      inner: `Closed ${String(closed)}`,
      tone: 'mute',
      title: CLOSED_CHIP_TITLE,
    },
  ]
  return (
    <HeroCard
      title="The season so far"
      description={`0 live requests · ${String(closed)} closed`}
      figure=""
      figureLabel="No live requests"
    >
      <HeroBar segments={segments} reveal={reveal} />
      <HeroKeys segments={segments} />
    </HeroCard>
  )
}

const POOLS_HREF = '/aid/season/rounds-budget'
/** The mock's pool rows: 150px name, the bar, 120px Allocated, 130px Remaining; 13px, 6px apart, no rules between. */
const POOL_GRID = 'grid grid-cols-[150px_minmax(0,1fr)_120px_130px] items-center gap-x-3.5'
const POOL_ROW = `${POOL_GRID} py-[3px] text-[13px]`
/** Rounds & budget's no-pool bucket: money on programs the rules give no pool (budget.py NO_POOL). */
const NO_POOL = ''

function PoolRow({ pool, view }: { readonly pool: ApiAidBudgetPool; readonly view: AidView }) {
  const { segments, total, allocated } = budgetSegments(pool.total, pool.below)
  const remaining = pool.total.remaining
  const marker =
    allocated === null
      ? undefined
      : { at: allocated, title: `Allocated ${formatRoundDollars(allocated)}` }
  return (
    <div data-testid="pool-row" className={POOL_ROW}>
      <Link
        to={aidHref(POOLS_HREF, view)}
        className="text-foreground truncate font-semibold hover:underline"
        title={pool.label}
      >
        {pool.label}
      </Link>
      {allocated === null ? (
        <span />
      ) : (
        <HeroBar segments={segments} total={total} compact {...(marker ? { marker } : {})} />
      )}
      <span className="text-right tabular-nums">
        {allocated === null ? '' : <Money value={allocated} />}
      </span>
      <span className="justify-self-end">
        {allocated === null || remaining === null ? (
          <StatusPill tone="muted">No allocation</StatusPill>
        ) : remaining >= 0 ? (
          <StatusPill tone="ok" title={`${formatRoundDollars(remaining)} remaining`}>
            {formatMoneyCompact(remaining)} remaining
          </StatusPill>
        ) : (
          <StatusPill tone="amber" title={`${formatRoundDollars(-remaining)} over`}>
            {formatMoneyCompact(-remaining)} over
          </StatusPill>
        )}
      </span>
    </div>
  )
}

export function FinanceHero({
  budget,
  view,
}: {
  readonly budget: ApiAidBudget
  readonly view: AidView
}) {
  const reveal = useRevealOnce()
  const { segments, total, allocated } = budgetSegments(budget.total.total, budget.total.below)
  const remaining = budget.total.total.remaining
  const over = overPools(budget)
  const marker =
    allocated === null
      ? undefined
      : { at: allocated, title: `Allocated ${formatRoundDollars(allocated)}` }
  const negative = remaining !== null && remaining < 0
  return (
    <HeroCard
      title="Budget, all pools"
      description={`${allocated === null ? 'No allocation yet' : `${formatRoundDollars(allocated)} allocated`} · every request waiting for an offer is priced under the rules`}
      figure={
        remaining === null ? (
          '—'
        ) : negative ? (
          <span className={POOL_NEGATIVE_INK}>{formatMoneyCompact(-remaining)}</span>
        ) : (
          formatMoneyCompact(remaining)
        )
      }
      figureLabel={
        negative
          ? 'over'
          : `remaining after everything waiting is offered${over.map((p) => ` · ${p.label} is ${formatRoundDollars(p.over)} over`).join('')}`
      }
    >
      <HeroBar segments={segments} total={total} reveal={reveal} {...(marker ? { marker } : {})} />
      <HeroKeys segments={segments} />
      {/* One rule above the pool rows, none between them, under their own header (audit F2, F3). Money on no pool
          is not a pool: it is already in the bar's hatch, so it gets no row (ruling V3). */}
      <div className="border-border mt-3 border-t pt-2.5">
        <div data-testid="pool-head" className={`${POOL_GRID} ${KIT_SMALL} pb-1`}>
          <span>Pool</span>
          <span />
          <span className="text-right">Allocated</span>
          <span className="text-right">Remaining</span>
        </div>
        {budget.pools
          .filter((pool) => pool.pool !== NO_POOL)
          .map((pool) => (
            <PoolRow key={pool.pool} pool={pool} view={view} />
          ))}
      </div>
    </HeroCard>
  )
}

const DEVELOPMENT_HREF = '/aid/reports/development'

/**
 * `helped`: everyone helped (CSTATE-CSS-X2, owner 12-08, A: as mock today-v2), the server's `campers_helped`: everyone
 * with aid once, money in no group included. Not awards, and not Recipients' sum over the groups. `families`: the
 * households inside it whose grant names no camper (owner 12-09), so the label reads "6 helped · 4 campers · 2 families".
 */
export function DevelopmentHero({
  sources,
  helped,
  families,
  fold,
  view,
}: {
  readonly sources: readonly ApiAidDevelopmentSource[]
  readonly helped: number | null
  readonly families: number
  /** The server's "N other funders" fold, its campers counted once (ruling #61); null: nothing folds. */
  readonly fold: ApiAidOtherFunders | null
  readonly view: AidView
}) {
  const reveal = useRevealOnce()
  const built = developmentSegments(sources, fold)
  const href = aidHref(DEVELOPMENT_HREF, view)
  const withDoor = (list: HeroSegment[]): HeroSegment[] => list.map((s) => ({ ...s, href }))
  const main = withDoor(built.main)
  const funders = withDoor(built.funders)
  const given = built.own + built.outside
  const pct = given > 0 ? Math.round((built.outside / given) * 100) : 0
  return (
    <HeroCard
      title="Where this season's aid came from"
      description={`${formatRoundDollars(given)} given so far in ${String(view.year)} · live · no family is named on this page`}
      figureFirst
      figure={helped === null ? '—' : String(helped)}
      figureUnit="helped"
      figureLabel={[
        ...(helped === null ? [] : [helpedParts(helped, families)].filter(Boolean)),
        `${String(pct)}% of the money from outside funders`,
      ].join(' · ')}
    >
      <HeroBar segments={main} reveal={reveal} />
      <div className="mt-2.5 mb-1 text-[12.5px] font-semibold">
        <i className="mr-1.5 inline-block size-[9px] rounded-[2px] bg-sky-800" />
        {`Outside ${formatRoundDollars(built.outside)}, by funder`}
      </div>
      <HeroBar segments={funders} mid />
      <HeroKeys segments={funders} />
    </HeroCard>
  )
}
