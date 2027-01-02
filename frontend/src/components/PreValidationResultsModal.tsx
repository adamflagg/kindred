import { Suspense, useId, useMemo, useState } from 'react'
import {
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Users,
  Home,
  Heart,
  Zap,
  Sparkles,
} from 'lucide-react'
import { Modal } from '../kit/Modal'
import type {
  ImpossibilityReport,
  ImpossibilityReportItem,
  EntirelyImpossibleMpCamper,
  OpposedCamper,
  OpposedRequests,
} from '../services/solver'
import { pairKey, pairsShown, type PreCheckActions } from '../hooks/usePreCheck'
import { AllCamperRequestsModal } from './AllCamperRequestsModal'
import { AgesRow, NoteRow, PairRow, SettledRow } from './preCheck/OpposedRows'
import { NOTES_FOLD, warningSentence } from './preCheck/opposedWords'
import { CamperNameButton } from './impossibility/CamperNameButton'
import { camperActionHints, friendlyReasonLabel } from './impossibility/reasonHints'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { isMaterialRequest } from '../utils/requestBucket'
import { formatGradeOrdinal } from '../utils/gradeUtils'

import { LazyCamperDetailsPanel } from './impossibility/LazyCamperDetailsPanel'
import { ErrorBoundary } from './ErrorBoundary'
import { DisclosureDetails } from '../kit/Disclosure'
import { BUTTON_LOOK } from '../kit/buttonLooks'
import { DialogHead } from '../kit/DialogHead'
import {
  KIT_BAND_WARN,
  KIT_BTN,
  KIT_BTN2,
  KIT_CARD_HEADING,
  KIT_OK_BG,
  KIT_OK_INK,
  KIT_POPEN_TEXT,
  KIT_SMALL,
  KIT_STOP_INK,
  KIT_STOP_LINE,
  KIT_SUBHEAD,
  KIT_WARN_INK,
  KIT_WARN_LINE,
} from '../kit/tokens'
import { EmptyPanel, ErrorPanel } from '../kit/States'

interface CapacityBreakdownItem {
  campers: number
  beds: number
  sufficient: boolean
}

interface ValidationStatistics {
  total_campers: number
  total_bunks: number
  total_capacity: number
  total_requests: number
  campers_with_requests: number
  campers_without_requests: number
  capacity_breakdown?: {
    boys: CapacityBreakdownItem
    girls: CapacityBreakdownItem
    ag?: CapacityBreakdownItem
  }
}

interface PreValidationResultsModalProps {
  isOpen: boolean
  onClose: () => void
  results: {
    valid: boolean
    errors: string[]
    warnings: string[]
    statistics: ValidationStatistics
    impossibility_report: ImpossibilityReport
    opposed_requests?: OpposedRequests
  }
  /** What the window can do about the pairs it lists. Without it, it only lists them. */
  actions?: PreCheckActions
  /**
   * CampMinder session id. Required so the click-through CamperDetailsPanel
   * can mount inside a session-scoped BunkRequestProvider — SessionHeader
   * (where the Pre-Check button lives) sits outside SessionView's provider
   * tree, so the panel can't rely on an ancestor provider.
   */
  sessionCmId: number
  sessionLookup: (cm_id: number) => string | undefined
}

function requestVerb(requestType: string): string {
  return requestType === 'not_bunk_with' ? "don't bunk with" : 'bunk with'
}

function RequesteeName({
  r,
  onSelectCamper,
}: {
  r: NonNullable<ImpossibilityReportItem['requestee']>
  onSelectCamper: (id: string) => void
}) {
  // Bolding lives on the button itself (cleaner SR semantics than nesting
  // <button> inside <strong>; visual treatment also stays consistent with
  // the trailing "(F)" suffix outside the button).
  return (
    <span className="font-bold">
      <CamperNameButton cmId={r.cm_id} name={r.name} onSelect={onSelectCamper} /> ({r.gender})
    </span>
  )
}

function renderSubtext(
  item: ImpossibilityReportItem,
  sessionLookup: (cm_id: number) => string | undefined,
  onSelectCamper: (id: string) => void
) {
  const r = item.requestee
  const verb = requestVerb(item.request_type)
  switch (item.reason_code) {
    case 'grade_compatibility':
      return r ? (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)}
        </div>
      ) : null

    case 'cross_session': {
      if (!r) return null
      const otherSessionCm = item.detail?.['requestee_session'] as number | undefined
      const sessionName =
        (otherSessionCm !== undefined ? sessionLookup(otherSessionCm) : undefined) ??
        (otherSessionCm !== undefined ? `Session ${otherSessionCm}` : 'a different session')
      return (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)} · in <strong>{sessionName}</strong> session
        </div>
      )
    }

    case 'pair_no_shared_bunk':
      return r ? (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)} — not AG session
        </div>
      ) : null

    case 'age_pref_no_eligible_grade': {
      const dir = item.detail?.['direction'] as 'older' | 'younger' | undefined
      // Describe the session pool, not a camp-wide grade position — in
      // narrow-grade sessions "already at oldest grade" reads false (#1752).
      if (dir === 'older' && item.detail?.['pool_max_grade'] !== undefined) {
        return (
          <div className={KIT_POPEN_TEXT}>
            <strong>Wants older</strong> — no older peers in this session
          </div>
        )
      }
      if (dir === 'younger' && item.detail?.['pool_min_grade'] !== undefined) {
        return (
          <div className={KIT_POPEN_TEXT}>
            <strong>Wants younger</strong> — no younger peers in this session
          </div>
        )
      }
      if (dir) {
        return (
          <div className={KIT_POPEN_TEXT}>
            <strong>Wants {dir}</strong> — no same-gender peers
          </div>
        )
      }
      return null
    }

    case 'malformed':
      return (
        <div className={KIT_POPEN_TEXT}>
          <strong>Incomplete request</strong> — form is missing who they want to bunk with
        </div>
      )

    case 'target_not_in_solver':
      // requestee is null here — the named friend isn't on the roster, so we
      // have no person record to render. Give staff the actionable line.
      return (
        <div className={KIT_POPEN_TEXT}>Requested friend isn&rsquo;t enrolled in this session</div>
      )

    default:
      return r ? (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)}
        </div>
      ) : null
  }
}

/** A wish that can't come true, with every reason for it. */
interface DeadWish {
  item: ImpossibilityReportItem
  reasons: string[]
}

/**
 * Every impossible wish once. Two families of them are left out: those that only clash with the same family's own form
 * (they stand in the pairs), and the dropdown's.
 */
function deadWishes(report: ImpossibilityReport): DeadWish[] {
  const wishes = new Map<string, DeadWish>()
  for (const [code, items] of Object.entries(report.by_reason)) {
    if (code === 'self_conflict') continue
    for (const item of items) {
      // Defense-in-depth: filter immaterial rows from the age-pref bucket
      // even if the backend sends them (e.g. a regression at /solver/pre-validate).
      // Backend already filters at Task 6 (commit 0e1f7de9); this guards the
      // render layer so a future endpoint regression doesn't silently surface
      // socialize_with rows as impossible age preferences (Group 65 #1537).
      if (
        code === 'age_pref_no_eligible_grade' &&
        !isMaterialRequest({ source_field: item.source_field })
      )
        continue
      const wish = wishes.get(item.request_id)
      if (wish) wish.reasons.push(friendlyReasonLabel(code))
      else wishes.set(item.request_id, { item, reasons: [friendlyReasonLabel(code)] })
    }
  }
  return [...wishes.values()]
}

/** Nothing to do before a run: Optimize leaves these out. Closed, with how many campers have no other wish. */
function DeadWishesFold({
  wishes,
  noOther,
  sessionLookup,
  onSelectCamper,
}: {
  wishes: DeadWish[]
  /** Campers none of whose parent requests can be honored. */
  noOther: EntirelyImpossibleMpCamper[]
  sessionLookup: (cm_id: number) => string | undefined
  onSelectCamper: (id: string) => void
}) {
  if (wishes.length === 0) return null
  const named = new Map(noOther.map((camper) => [camper.cm_id, camper]))
  const last = new Set(
    wishes.map(({ item }) => item.requester.cm_id).filter((cmId) => named.has(cmId))
  ).size
  return (
    <DisclosureDetails
      variant="tells"
      summary="Wishes that can't come true"
      note={
        last > 0 && (
          <span className={`${KIT_STOP_INK} text-xs font-medium`}>
            {last === 1 ? '1 camper has no other' : `${String(last)} campers have no other`}
          </span>
        )
      }
      count={wishes.length}
    >
      {wishes.map(({ item, reasons }) => {
        const camper = named.get(item.requester.cm_id)
        return (
          <div
            key={item.request_id}
            className="text-foreground grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_170px_96px] items-baseline gap-x-3 px-4 py-1.5 text-sm"
          >
            <div className="font-medium">
              <CamperNameButton
                cmId={item.requester.cm_id}
                // Off-roster requester (kindred#2689): name is absent, so fall
                // back to a "#<cm_id>" identifier — the same precedent
                // RequestReviewPanel.tsx:671,957 uses for an unresolved requester.
                name={item.requester.name ?? `#${item.requester.cm_id}`}
                onSelect={onSelectCamper}
              />{' '}
              {/* Gender is absent for an off-roster requester, and an empty "()"
                  is debris — drop the parenthetical rather than render it hollow.
                  The grade says "?" via the shared helper. kindred#2692 scan. */}
              {item.requester.gender ? `(${item.requester.gender}) ` : ''}·{' '}
              {formatGradeOrdinal(item.requester.grade)}
            </div>
            <div>
              {renderSubtext(item, sessionLookup, onSelectCamper)}
              {camper && <div className={KIT_SMALL}>{camperActionHints(camper.reason_codes)}</div>}
            </div>
            <span className="text-muted-foreground">{reasons.join(', ')}</span>
            <span className={`${KIT_STOP_INK} text-right text-xs font-medium`}>
              {camper && 'no other wish'}
            </span>
          </div>
        )
      })}
    </DisclosureDetails>
  )
}

function StopLine({ children }: { children: string }) {
  return (
    <div className={`${KIT_STOP_LINE} flex items-center gap-2 p-2.5`}>
      <Zap className={`${KIT_STOP_INK} h-4 w-4 flex-shrink-0`} />
      <span className="text-foreground text-sm">{children}</span>
    </div>
  )
}

export default function PreValidationResultsModal({
  isOpen,
  onClose,
  results,
  actions,
  sessionCmId,
  sessionLookup,
}: PreValidationResultsModalProps) {
  const titleId = useId()
  const [showDetails, setShowDetails] = useState(false)
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)

  const [openRequests, setOpenRequests] = useState<{
    camper: OpposedCamper
    requestId: string | null
  } | null>(null)

  const { valid, errors, warnings, statistics, impossibility_report, opposed_requests } = results

  const rows = pairsShown(opposed_requests?.pairs ?? [], actions?.settled ?? [])
  const settled = rows.flatMap(({ done }) => done ?? [])
  const pairs = rows.filter(({ pair }) => pair.to_settle)
  const notes = rows.filter(({ pair }) => !pair.to_settle)
  const ages = opposed_requests?.ages ?? []
  const wishes = useMemo(() => deadWishes(impossibility_report), [impossibility_report])

  // Only these wait for somebody. A note, an age and a wish that can't come true are for knowing: Optimize runs the same.
  const toSettle = pairs.filter(({ done }) => !done).length
  const toReview = errors.length + warnings.length + toSettle
  const isReady = valid && toReview === 0
  const warned = settled.filter(({ pair, answer }) => warningSentence(pair, answer) !== null)
  const isWarned = isReady && warned.length > 0
  const isEmpty = isReady && rows.length + ages.length + wishes.length === 0

  const requestRate =
    statistics.total_campers > 0
      ? Math.round((statistics.campers_with_requests / statistics.total_campers) * 100)
      : 0

  const head = (): { title: string; words: string } => {
    if (!isReady)
      return toReview === toSettle && valid
        ? {
            title: `${String(toSettle)} ${toSettle === 1 ? 'pair' : 'pairs'} to settle`,
            words: 'Asked for and kept apart at the same time',
          }
        : {
            title: 'Heads Up',
            words: `${String(toReview)} thing${toReview !== 1 ? 's' : ''} to review`,
          }
    if (isWarned)
      return {
        title: 'Ready to Run, with a warning',
        words: warned.some(
          ({ pair, answer }) => answer !== 'left' || actions?.leftHere.includes(pairKey(pair))
        )
          ? 'See the line under the pair you settled'
          : 'See the line under the pair left as it is',
      }
    if (isEmpty) return { title: 'Ready to Run!', words: 'All requests look good' }
    return {
      title: 'Ready to Run!',
      words: [
        settled.length > 0
          ? `${String(settled.length)} ${settled.length === 1 ? 'pair' : 'pairs'} settled`
          : 'Nothing to settle',
        ...(wishes.length > 0
          ? [`${String(wishes.length)} ${wishes.length === 1 ? 'wish' : 'wishes'} can't come true`]
          : []),
      ].join(', '),
    }
  }
  const { title, words } = head()
  const isGood = isReady && !isWarned
  const headerContent = (
    <DialogHead
      titleId={titleId}
      title={title}
      icon={isGood ? CheckCircle2 : AlertTriangle}
      tone={isGood ? 'ok' : 'warn'}
    >
      {words}
    </DialogHead>
  )

  const breakdown = statistics.capacity_breakdown
  const areas = breakdown
    ? [
        { label: 'Boys', ...breakdown.boys },
        { label: 'Girls', ...breakdown.girls },
        ...(breakdown.ag && breakdown.ag.campers > 0 ? [{ label: 'AG', ...breakdown.ag }] : []),
      ]
    : []

  const footerContent = (
    <div className="bg-muted/30 border-border/50 flex justify-end gap-2 border-t px-5 py-4">
      <button onClick={onClose} className={isReady ? KIT_BTN : KIT_BTN2}>
        {isReady ? 'Got it!' : 'Close'}
      </button>
    </div>
  )

  const openCamper =
    actions &&
    ((camper: OpposedCamper, requestId: string | null) => setOpenRequests({ camper, requestId }))
  const pairList = (list: typeof rows, Row: typeof PairRow | typeof NoteRow) =>
    list.map(({ pair, done }) =>
      done ? (
        <SettledRow key={pairKey(pair)} done={done} year={actions?.year ?? 0} actions={actions} />
      ) : (
        <Row
          key={pairKey(pair)}
          pair={pair}
          year={actions?.year ?? 0} // without a season every day has its year
          actions={actions}
          onOpen={openCamper}
        />
      )
    )
  // Notes against notes have no form to follow.
  const allAgainstForms = notes.every(({ pair }) => pair.code === 'likely_together')

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={headerContent}
      footer={footerContent}
      ariaLabelledBy={titleId}
      // The words of a pair, and a wish with its reason, don't fit in the small window.
      size={rows.length + ages.length + wishes.length > 0 ? 'xl' : 'md'}
      noPadding
      scrollable
    >
      {/* Quick Stats Row */}
      <div className="border-border bg-muted/30 flex items-center justify-between border-y px-5 py-3">
        <div className="flex items-center gap-4 text-sm">
          <div className="text-muted-foreground flex items-center gap-1.5">
            <Users className="text-forest-500 h-4 w-4" />
            <span className="text-foreground font-bold tabular-nums">
              {statistics.total_campers}
            </span>
            <span>campers</span>
          </div>
          <div className="text-muted-foreground flex items-center gap-1.5">
            <Home className="text-forest-500 h-4 w-4" />
            <span className="text-foreground font-bold tabular-nums">{statistics.total_bunks}</span>
            <span>bunks</span>
          </div>
          <div className="text-muted-foreground flex items-center gap-1.5">
            <Heart className="text-forest-500 h-4 w-4" />
            <span className="text-foreground font-bold tabular-nums">{requestRate}%</span>
            <span>have requests</span>
          </div>
        </div>
      </div>

      {isEmpty && !actions?.recheckFailed ? (
        <>
          <EmptyPanel
            frame={false}
            icon={Sparkles}
            title="No conflicts found. The optimizer should find a solution."
          />
          <div className="px-5 py-4">
            <div
              className={`rounded-lg border border-[color-mix(in_oklab,var(--color-primary)_35%,var(--color-border))] p-4 ${KIT_OK_BG} ${KIT_OK_INK}`}
            >
              <CheckCircle2 className="mr-2 inline-block h-5 w-5" />
              No impossible requests found for this scenario.
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-3 px-5 py-4">
          {actions?.recheckFailed && <StopLine>{actions.recheckFailed}</StopLine>}
          {errors.map((err, i) => (
            <StopLine key={i}>{err}</StopLine>
          ))}
          {warnings.map((warning, i) => (
            <div key={i} className={`${KIT_WARN_LINE} flex items-center gap-2 p-2.5`}>
              <AlertTriangle className={`${KIT_WARN_INK} h-4 w-4 flex-shrink-0`} />
              <span className="text-foreground text-sm">
                {warning.replace(/\s*\(\d+\)/g, '').replace(/camper \d+/g, 'a camper')}
              </span>
            </div>
          ))}

          {pairs.length > 0 && (
            <section>
              <h3 className={`${KIT_CARD_HEADING} mb-1.5`}>Together or apart?</h3>
              <div className="divide-border border-border bg-card divide-y overflow-hidden rounded-xl border">
                {pairList(pairs, PairRow)}
              </div>
            </section>
          )}
          {notes.length > 0 && (
            <DisclosureDetails
              variant="tells"
              summary={
                allAgainstForms ? "A note against a family's form" : 'Kept apart only by a note'
              }
              note={
                allAgainstForms && (
                  <span className="text-muted-foreground text-xs font-normal">{NOTES_FOLD}</span>
                )
              }
              count={notes.length}
            >
              {pairList(notes, NoteRow)}
            </DisclosureDetails>
          )}
          {ages.length > 0 && (
            <DisclosureDetails variant="tells" summary="Older against younger" count={ages.length}>
              {ages.map((one) => (
                <AgesRow key={one.camper.cm_id} ages={one} onOpen={openCamper} />
              ))}
            </DisclosureDetails>
          )}
          <DeadWishesFold
            wishes={wishes}
            noOther={impossibility_report.mp_campers_entirely_impossible ?? []}
            sessionLookup={sessionLookup}
            onSelectCamper={setSelectedCamperId}
          />
        </div>
      )}

      {/* Collapsible Details */}
      {!isEmpty && (
        <div className="border-border/50 border-t">
          <button
            onClick={() => setShowDetails(!showDetails)}
            className={`${BUTTON_LOOK.detailsFoldRow} w-full`}
          >
            <span>Details for nerds</span>
            {showDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showDetails && (
            <div className="animate-fade-in space-y-3 px-5 pb-4">
              {/* Beds by area; all-gender only when it has campers */}
              {areas.length > 0 && (
                <div className="space-y-1">
                  <h3 className={KIT_SUBHEAD}>Capacity by Area</h3>
                  <div
                    className={`grid gap-2 ${areas.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
                  >
                    {areas.map(({ label, campers, beds, sufficient }) => (
                      <div
                        key={label}
                        className={`border-border text-foreground rounded-lg border px-2.5 py-1.5 ${KIT_POPEN_TEXT} ${sufficient ? KIT_OK_BG : KIT_BAND_WARN}`}
                      >
                        <div className="flex items-center justify-between">
                          <span>{label}</span>
                          <span
                            className={`font-semibold ${sufficient ? KIT_OK_INK : KIT_WARN_INK}`}
                          >
                            {sufficient
                              ? '✓'
                              : campers > beds
                                ? `${String(campers - beds)} over`
                                : 'shared beds'}
                          </span>
                        </div>
                        <div className="text-foreground text-sm font-semibold tabular-nums">
                          {`${String(campers)} / ${String(beds)}`}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detailed stats - compact grid */}
              <div className="grid grid-cols-4 gap-2">
                {[
                  { value: statistics.total_capacity, label: 'beds' },
                  { value: statistics.total_requests, label: 'requests' },
                  { value: statistics.campers_with_requests, label: 'w/ reqs' },
                  { value: statistics.campers_without_requests, label: 'no reqs' },
                ].map(({ value, label }) => (
                  <div key={label} className="bg-muted/50 rounded-lg p-2 text-center">
                    <div className="text-foreground text-sm font-semibold tabular-nums">
                      {value}
                    </div>
                    <div className={KIT_SMALL}>{label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {actions && openRequests && (
        <AllCamperRequestsModal
          isOpen
          onClose={() => {
            setOpenRequests(null)
            // Approve and Decline are in there, and this window's answer is its own.
            actions.recheck()
          }}
          requesterCmId={openRequests.camper.cm_id}
          requesterName={openRequests.camper.name}
          year={actions.year}
          currentRequestId={openRequests.requestId}
          onSaved={actions.savedElsewhere}
        />
      )}
      {/* CamperDetailsPanel calls useBunkRequestContext() unconditionally;
          SessionHeader (where the Pre-Check button lives) sits outside
          SessionView's BunkRequestProvider tree, so we mount a local
          session-scoped provider here. Provider is hoisted above the
          selectedCamperId gate so opening/closing the details panel doesn't
          churn the provider's observers. Tradeoff: this fires the provider's
          two queries (allBunkRequests + /api/satisfaction) on every modal
          open even if the user never clicks a camper name — both queries
          are cache-warm in the common case (session header already
          populated them). ErrorBoundary catches chunk-load failures. */}
      <BunkRequestProvider sessionCmId={sessionCmId}>
        {selectedCamperId && (
          <ErrorBoundary
            fallback={(error, reset) => (
              <ErrorPanel
                docked
                title={<>Couldn&apos;t load camper details: {error.message}</>}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      reset()
                      setSelectedCamperId(null)
                    }}
                    className={KIT_BTN2}
                  >
                    Close
                  </button>
                }
              />
            )}
          >
            <Suspense fallback={null}>
              <LazyCamperDetailsPanel
                camperId={selectedCamperId}
                onClose={() => setSelectedCamperId(null)}
                openedFromSessionCmId={sessionCmId}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </BunkRequestProvider>
    </Modal>
  )
}
