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
} from '../services/solver'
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
  }
  /**
   * CampMinder session id. Required so the click-through CamperDetailsPanel
   * can mount inside a session-scoped BunkRequestProvider — SessionHeader
   * (where the Pre-Check button lives) sits outside SessionView's provider
   * tree, so the panel can't rely on an ancestor provider.
   */
  sessionCmId: number
  sessionLookup: (cm_id: number) => string | undefined
}

// Parse warnings into structured data
interface ParsedWarning {
  type: 'conflict' | 'other'
  names?: { requester: string; requested: string }
  message: string
}

function parseWarnings(warnings: string[]): ParsedWarning[] {
  return warnings.map((warning) => {
    // Conflicting requests
    const conflictMatch = warning.match(/(.+?) has conflicting requests for (.+?) \(both/)
    if (conflictMatch?.[1] && conflictMatch[2]) {
      return {
        type: 'conflict' as const,
        names: {
          requester: conflictMatch[1].replace(/\s*\(\d+\)$/, ''),
          requested: conflictMatch[2].replace(/\s*\(\d+\)$/, ''),
        },
        message: warning,
      }
    }

    return {
      type: 'other' as const,
      message: warning.replace(/\s*\(\d+\)/g, '').replace(/camper \d+/g, 'a camper'),
    }
  })
}

function EntirelyImpossibleMpSection({
  campers,
  onSelectCamper,
}: {
  campers: EntirelyImpossibleMpCamper[]
  onSelectCamper: (id: string) => void
}) {
  if (campers.length === 0) return null
  return (
    <DisclosureDetails
      variant="danger"
      open
      summary={<>{campers.length} camper(s) will get zero parent requests honored</>}
      count={campers.length}
    >
      <div className="divide-border border-border divide-y border-t">
        {campers.map((c) => (
          <div key={c.cm_id} className="text-foreground px-3 py-2 text-sm">
            <div className="font-medium">
              <CamperNameButton cmId={c.cm_id} name={c.name} onSelect={onSelectCamper} /> (
              {c.gender}) · {formatGradeOrdinal(c.grade)}
            </div>
            <div className={KIT_POPEN_TEXT}>{camperActionHints(c.reason_codes)}</div>
          </div>
        ))}
      </div>
    </DisclosureDetails>
  )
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

    case 'self_conflict': {
      const conflictingType = item.detail?.['conflicting_type'] as string | undefined
      const conflictingVerb = conflictingType ? requestVerb(conflictingType) : 'do the opposite'
      return r ? (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)} — also marked <strong>{conflictingVerb}</strong>
        </div>
      ) : null
    }

    default:
      return r ? (
        <div className={KIT_POPEN_TEXT}>
          {verb} <RequesteeName r={r} onSelectCamper={onSelectCamper} /> ·{' '}
          {formatGradeOrdinal(r.grade)}
        </div>
      ) : null
  }
}

function ImpossibilityItems({
  items,
  sessionLookup,
  onSelectCamper,
}: {
  items: ImpossibilityReportItem[]
  sessionLookup: (cm_id: number) => string | undefined
  onSelectCamper: (id: string) => void
}) {
  return (
    <div className="divide-border border-border divide-y border-t">
      {items.map((item) => (
        // Composite key — a request can appear in multiple by_reason buckets
        // after the multi-reason fix; this component receives one bucket's
        // items so request_id is unique here, but include reason_code for
        // safety when callers later flatten.
        <div
          key={`${item.request_id}-${item.reason_code}`}
          className="text-foreground px-3 py-2 text-sm"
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
          {renderSubtext(item, sessionLookup, onSelectCamper)}
        </div>
      ))}
    </div>
  )
}

// Conflict warning card
function ConflictCard({ names }: { names: { requester: string; requested: string } }) {
  return (
    <div className={`${KIT_WARN_LINE} flex items-center gap-2 p-2.5`}>
      <Zap className={`${KIT_WARN_INK} h-4 w-4 flex-shrink-0`} />
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <span className="text-foreground truncate font-medium">{names.requester}</span>
        <span className="text-muted-foreground text-xs">⇄</span>
        <span className="text-foreground truncate font-medium">{names.requested}</span>
      </div>
      <span className={`${KIT_WARN_INK} ml-auto text-xs font-semibold whitespace-nowrap`}>
        conflict
      </span>
    </div>
  )
}

export default function PreValidationResultsModal({
  isOpen,
  onClose,
  results,
  sessionCmId,
  sessionLookup,
}: PreValidationResultsModalProps) {
  const titleId = useId()
  const [showDetails, setShowDetails] = useState(false)
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)

  const { valid, errors, warnings, statistics, impossibility_report } = results

  const parsedWarnings = useMemo(() => parseWarnings(warnings), [warnings])

  const hasIssues =
    errors.length > 0 || warnings.length > 0 || impossibility_report.total_impossible > 0
  const showSuccess = valid && !hasIssues

  const requestRate =
    statistics.total_campers > 0
      ? Math.round((statistics.campers_with_requests / statistics.total_campers) * 100)
      : 0

  // Group warnings by type for cleaner display
  const conflictWarnings = parsedWarnings.filter((w) => w.type === 'conflict')
  const otherWarnings = parsedWarnings.filter((w) => w.type === 'other')

  const toReview = errors.length + warnings.length + impossibility_report.total_impossible
  const headerContent = (
    <DialogHead
      titleId={titleId}
      title={showSuccess ? 'Ready to Run!' : 'Heads Up'}
      icon={showSuccess ? CheckCircle2 : AlertTriangle}
      tone={showSuccess ? 'ok' : 'warn'}
    >
      {showSuccess
        ? 'All requests look good'
        : `${String(toReview)} thing${toReview !== 1 ? 's' : ''} to review`}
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
      <button onClick={onClose} className={showSuccess ? KIT_BTN : KIT_BTN2}>
        {showSuccess ? 'Got it!' : 'Close'}
      </button>
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={headerContent}
      footer={footerContent}
      ariaLabelledBy={titleId}
      size="md"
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

      {/* Issues Display - Visual cards instead of text */}
      {hasIssues && (
        <div className="max-h-72 space-y-3 overflow-y-auto px-5 py-4">
          {errors.length > 0 && (
            <div className="space-y-2">
              {errors.map((err, i) => (
                <div key={i} className={`${KIT_STOP_LINE} flex items-center gap-2 p-2.5`}>
                  <Zap className={`${KIT_STOP_INK} h-4 w-4 flex-shrink-0`} />
                  <span className="text-foreground text-sm">{err}</span>
                </div>
              ))}
            </div>
          )}

          {/* Conflict warnings - compact cards */}
          {conflictWarnings.length > 0 && (
            <div className="space-y-1.5">
              <h3 className={KIT_CARD_HEADING}>Conflicting Requests</h3>
              {conflictWarnings.map((w, i) => w.names && <ConflictCard key={i} names={w.names} />)}
            </div>
          )}

          {/* Other warnings */}
          {otherWarnings.length > 0 && (
            <div className="space-y-1.5">
              {otherWarnings.map((w, i) => (
                <div key={i} className={`${KIT_WARN_LINE} flex items-center gap-2 p-2.5`}>
                  <AlertTriangle className={`${KIT_WARN_INK} h-4 w-4 flex-shrink-0`} />
                  <span className="text-foreground text-sm">{w.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Success state message */}
      {!hasIssues && (
        <EmptyPanel
          frame={false}
          icon={Sparkles}
          title="No conflicts found. The optimizer should find a solution."
        />
      )}

      {/* Impossibility Report — staff view */}
      <div className="space-y-3 px-5 py-4">
        <EntirelyImpossibleMpSection
          campers={impossibility_report.mp_campers_entirely_impossible ?? []}
          onSelectCamper={setSelectedCamperId}
        />
        {impossibility_report.total_impossible === 0 ? (
          <div
            className={`rounded-lg border border-[color-mix(in_oklab,var(--color-primary)_35%,var(--color-border))] p-4 ${KIT_OK_BG} ${KIT_OK_INK}`}
          >
            <CheckCircle2 className="mr-2 inline-block h-5 w-5" />
            No impossible requests found for this scenario.
          </div>
        ) : (
          <>
            {Object.entries(impossibility_report.by_reason).map(([code, items]) => {
              // Defense-in-depth: filter immaterial rows from the age-pref bucket
              // even if the backend sends them (e.g. a regression at /solver/pre-validate).
              // Backend already filters at Task 6 (commit 0e1f7de9); this guards the
              // render layer so a future endpoint regression doesn't silently surface
              // socialize_with rows as impossible age preferences (Group 65 #1537).
              const visibleItems =
                code === 'age_pref_no_eligible_grade'
                  ? items.filter((item) => isMaterialRequest({ source_field: item.source_field }))
                  : items
              if (visibleItems.length === 0) return null
              return (
                <DisclosureDetails
                  key={code}
                  variant="warn"
                  open
                  summary={friendlyReasonLabel(code)}
                  count={visibleItems.length}
                >
                  <ImpossibilityItems
                    items={visibleItems}
                    sessionLookup={sessionLookup}
                    onSelectCamper={setSelectedCamperId}
                  />
                </DisclosureDetails>
              )
            })}
          </>
        )}
      </div>

      {/* Collapsible Details */}
      {(impossibility_report.total_impossible > 0 || hasIssues) && (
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
