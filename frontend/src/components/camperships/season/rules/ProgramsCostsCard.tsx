/**
 * Rules › Programs and costs (spec §5; programs-costs-v3, Layout A): one card over the `programs` and `cost`
 * sections, drawn by group. Read only here; the editor (`ProgramsCostsEditor`) arrives through the `editor` slot.
 * The season's sessions and the lodging board's cancellations come in as props: `RulesTab` reads them (one place
 * for the hooks, one place the tests mock).
 */
import { ArrowRight } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'

import type { CatalogSession } from '../../../../hooks/camperships/useAidSessionCatalog'
import type { ApiAidGroup, ApiAidValidationIssue } from '../../../../types/api-types'
import {
  KIT_CARD,
  KIT_LINK_SM,
  KIT_META,
  KIT_PILL,
  KIT_ROW_RULE,
  KIT_SMALL,
} from '../../../../kit/tokens'
import { keepSeason } from '../../../../utils/programUrls'
import { ChangedSince } from './ChangedSince'
import { SectionCardHead } from './SectionCard'
import { MIN_COLUMN } from './programsCostsFlow'
import { flowItems, useBoxWidth } from './programsCostsLayout'
import {
  AG_WORDS,
  NOT_OPEN,
  cardNames,
  cardView,
  changesSince,
  docOf,
  groupPill,
  layoutRows,
  notOpenNames,
  type NotOpenName,
  pricePins,
  rowsOf,
  shareRows,
  type CardGroup,
  type CardRow,
  type ProgramsCostsDoc,
  type SeasonPrice,
  withSeasonPrices,
} from './programsCostsModel'
import { isNote, type StatusWords } from './rulesModel'
import { Fig, Flow, FormulaLine, NoGroupYet, RowName } from './ProgramsCostsParts'
import { WeekendTable } from './ProgramsCostsWeekends'

interface Sections {
  programs: unknown
  cost: unknown
  budget: unknown
}

export interface ProgramsCostsCardProps {
  /** The shown document: the draft, or the approved sections. */
  readonly document: Sections
  /** The version in effect, for "Changed since"; null on the registrar's read. */
  readonly approved: Sections | null
  readonly approvedVersion: number | null
  /**
   * The season record's prices (`GET /api/season-facts/{year}`): the only prices the card shows. A document's own stored
   * tuition and family rates are inert, so these replace them (#3048). Undefined while they load: no price yet.
   */
  readonly prices?: readonly SeasonPrice[] | undefined
  /** Why the prices could not be read, so the card says so rather than showing every price blank. */
  readonly pricesError?: string | null | undefined
  readonly groups: readonly ApiAidGroup[]
  /** The season's sessions (undefined while they load) and the lodging board's cancellations. */
  readonly sessions: readonly CatalogSession[] | undefined
  /** Why the sessions could not be read, so the card says so instead of loading for ever. */
  readonly sessionsError?: string | null | undefined
  readonly cancelled?: ReadonlySet<number> | undefined
  /** The less settled of the two sections (`combinedStatus`). */
  readonly status: StatusWords
  /** Both sections' issues; none on the registrar's read. */
  readonly issues: readonly ApiAidValidationIssue[]
  readonly canEdit: boolean
  /** Why Edit… is greyed for now (SectionCardHead); null or absent: it works. */
  readonly editOff?: string | null
  readonly onEdit: () => void
  readonly editor?: ReactNode
}

const NO_SESSIONS: ReadonlySet<number> = new Set()
const NO_PRICES: readonly SeasonPrice[] = []

/**
 * Draft beats In effect beats Locked (spec §5.2 B). On a tie the newer stamp's section is returned whole, pill and meta
 * (`stamps`: each section's own approved / edited / locked time); with no stamps, or equal ones, programs'. Two drafts'
 * pills can differ in their change count; the card re-words a Draft pill from its own changes when a version is in effect.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the plan's test imports it from the card
export function combinedStatus(
  programs: StatusWords,
  cost: StatusWords,
  stamps?: { readonly programs: string | null; readonly cost: string | null }
): StatusWords {
  const rank = (w: StatusWords) =>
    w.pill === 'Locked' ? 0 : w.pill === 'In effect' ? 1 : w.pill.startsWith('Draft') ? 2 : 3
  if (rank(cost) !== rank(programs)) return rank(cost) > rank(programs) ? cost : programs
  const at = (stamp: string | null | undefined) => (stamp ? Date.parse(stamp) : Number.NaN)
  return at(stamps?.cost) > at(stamps?.programs) ? cost : programs
}

// ── Read-only rows ─────────────────────────────────────────────────────────────

/** ‹old› → ‹new›, the new one bold: a line of Changed since. */
function OldToNew({ was, now }: { was: string; now: string }) {
  return (
    <>
      {was} <ArrowRight className="inline size-3 align-[-1px]" />{' '}
      <b className="font-semibold">{now}</b>
    </>
  )
}

function ReadRow({ row, amber, pending }: { row: CardRow; amber: boolean; pending: boolean }) {
  return (
    <div
      data-testid={`pc-row-${String(row.session.cmId)}`}
      className={`grid min-h-6 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 ${KIT_ROW_RULE}`}
    >
      <RowName row={row} />
      {row.kind !== 'typed' && <Fig value={row.tuition} amber={amber} pending={pending} />}
    </div>
  )
}

/** A name in a list that changed since the version in effect: "newly", "moved here". */
function Changed({ children }: { children: string }) {
  return <span className={`${KIT_META} ml-1 text-amber-700 dark:text-amber-300`}>{children}</span>
}

export function ProgramsCostsCard(p: ProgramsCostsCardProps) {
  const { search } = useLocation()
  const [boxRef, width] = useBoxWidth()
  const [listed, setListed] = useState<readonly ApiAidValidationIssue[] | null>(null)
  const cancelled = p.cancelled ?? NO_SESSIONS
  const prices = p.prices ?? NO_PRICES
  // Until the season's prices arrive nothing reads as missing: no "No fee yet", no fee pills.
  const pricesPending = p.prices === undefined && !p.pricesError
  const doc = useMemo(() => withSeasonPrices(docOf(p.document), prices), [p.document, prices])
  // Both sides read the one record, so a price never reads as a change since the version in effect.
  const approvedDoc = useMemo<ProgramsCostsDoc | null>(
    () => (p.approved === null ? null : withSeasonPrices(docOf(p.approved), prices)),
    [p.approved, prices]
  )
  const { sessions } = p
  const view = useMemo(
    () => (sessions === undefined ? null : cardView(doc, p.groups, sessions, cancelled)),
    [doc, p.groups, sessions, cancelled]
  )
  const wasView = useMemo(
    () =>
      approvedDoc === null || sessions === undefined
        ? null
        : cardView(approvedDoc, p.groups, sessions, NO_SESSIONS),
    [approvedDoc, p.groups, sessions]
  )
  const changes = useMemo(
    () =>
      approvedDoc === null || sessions === undefined
        ? []
        : changesSince(approvedDoc, doc, p.groups, sessions),
    [approvedDoc, doc, p.groups, sessions]
  )
  const pins = useMemo(() => pricePins(p.issues), [p.issues])

  const counted = p.issues.filter((i) => !isNote(i))
  // The fee pill's list: the group's price warnings.
  const listFees = (ids: ReadonlySet<number>) =>
    setListed(counted.filter((i) => [...pricePins([i])].some((id) => ids.has(id))))

  const was = new Map(
    (wasView === null ? [] : rowsOf(wasView)).map((r) => [r.session.cmId, r] as const)
  )
  // "newly" is the flag's own change (programs-costs-v3: `changed(id, 'nr')`), wherever the row was drawn: a session
  // already not running while Not open to aid isn't newly so after a move into a group.
  const wasNotRunning = new Set(
    [...was.values()].filter((r) => r.notRunning).map((r) => r.session.cmId)
  )
  const status =
    approvedDoc !== null && p.status.pill.startsWith('Draft')
      ? {
          ...p.status,
          pill:
            changes.length === 0
              ? 'Draft'
              : `Draft · ${String(changes.length)} ${changes.length === 1 ? 'change' : 'changes'}`,
        }
      : p.status

  const group = (g: CardGroup) => {
    const pill = pricesPending ? null : groupPill(g, pins)
    const partly = pill !== 'No fees yet'
    const isAmber = (r: CardRow) => pins.has(r.session.cmId) && partly
    const { columns, weekends } = layoutRows(g.running)
    // SCIT shares a row only where nothing the card marks on a row (a price warning) tells them apart
    const shown = shareRows(
      columns,
      (a, b) => pins.has(a.session.cmId) === pins.has(b.session.cmId)
    )
    const items = flowItems(shown, g.subLabels, (row) => (
      <ReadRow row={row} amber={isAmber(row)} pending={pricesPending} />
    ))
    return (
      <div key={g.pool} data-testid={`pc-group-${g.pool}`} className="mt-2.5">
        <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
          <b data-testid="pc-group-name" className="text-foreground text-[13px] font-bold">
            {g.label}
          </b>
          <span>{`· ${String(shown.length + weekends.length)} running`}</span>
          {pill !== null && (
            <button
              type="button"
              className={`${KIT_PILL.amber} cursor-pointer self-center`}
              onClick={() => listFees(new Set(g.running.map((r) => r.session.cmId)))}
            >
              {pill}
            </button>
          )}
          {g.notRunning.length > 0 && (
            <span data-testid="pc-not-running">
              {`· ${String(g.notRunning.length)} not running: `}
              {g.notRunning.map((r, i) => (
                <span key={r.session.cmId} data-testid={`pc-off-${String(r.session.cmId)}`}>
                  {i > 0 && ', '}
                  <span title={cardNames(r).full}>{cardNames(r).name}</span>
                  {wasView !== null && !wasNotRunning.has(r.session.cmId) && (
                    <Changed>newly</Changed>
                  )}
                </span>
              ))}
            </span>
          )}
          {g.agCount > 0 && <span>{`· ${AG_WORDS}`}</span>}
        </div>
        {items.length > 0 && <Flow items={items} width={width} minColumn={MIN_COLUMN.read} />}
        {weekends.some((r) => r.kind === 'per_person') && (
          <FormulaLine adultReg={weekends.some((r) => r.adultRegs.length > 0)} />
        )}
        {weekends.length > 0 && (
          <WeekendTable
            rows={weekends}
            amber={isAmber}
            pins={pins}
            pending={pricesPending}
            feesUnknown={p.prices === undefined}
          />
        )}
      </div>
    )
  }

  const movedHere = (r: CardRow) => {
    const old = was.get(r.session.cmId)
    return old !== undefined && old.group !== NOT_OPEN
  }
  const notOpenLine = (names: readonly NotOpenName[]) => (
    <p data-testid="pc-not-open" className={`${KIT_SMALL} mt-1.5`}>
      <b>{`Not open to aid (${String(names.length)})`}</b>{' '}
      {names.map((n, i) => (
        <span key={n.name}>
          {i > 0 && ' · '}
          <span title={n.full}>{n.name}</span>
          {n.rows.some(movedHere) && <Changed>moved here</Changed>}
        </span>
      ))}
    </p>
  )

  return (
    <section id="card-programs_costs" data-card="programs_costs" className={KIT_CARD}>
      <SectionCardHead
        section="programs"
        title="Programs and costs"
        status={status}
        issues={p.issues}
        canEdit={p.canEdit && p.editor === undefined}
        editOff={p.editOff ?? null}
        onEdit={p.onEdit}
        aside={
          <span data-testid="pc-prices-note" className={KIT_SMALL}>
            {p.pricesError
              ? `Couldn't load the season's fees: ${p.pricesError}. `
              : pricesPending
                ? 'Fees are on their way from the season record… '
                : ''}
            Fees are set on{' '}
            <Link to={keepSeason('/manage/registration', search)} className={KIT_LINK_SM}>
              Manage › Registration ›
            </Link>
          </span>
        }
        list={{
          shown: listed,
          onChip: () => setListed((prev) => (prev === null ? counted : null)),
        }}
      />
      {p.editor !== undefined ? (
        p.editor
      ) : (
        <div ref={boxRef} className="mt-1">
          <ChangedSince
            version={p.approvedVersion}
            lines={changes.map((c) =>
              c.was === null ? (
                <>
                  {c.lead}: <b className="font-semibold">{c.now}</b>
                </>
              ) : (
                <>
                  {c.lead}: <OldToNew was={c.was} now={c.now} />
                </>
              )
            )}
          />
          {view === null ? (
            <p className={`${KIT_SMALL} mt-1`}>
              {p.sessionsError
                ? `Couldn't load the season's sessions: ${p.sessionsError}`
                : "Loading the season's sessions…"}
            </p>
          ) : (
            <>
              <NoGroupYet rows={view.unfiled} />
              {view.groups.map(group)}
              {view.notOpen.length > 0 && notOpenLine(notOpenNames(view.notOpen))}
            </>
          )}
        </div>
      )}
    </section>
  )
}
