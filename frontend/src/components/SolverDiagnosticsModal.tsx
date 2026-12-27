import { Suspense, useEffect, useState } from 'react'
import { Modal } from '../kit/Modal'
import { TABLE_LOOK } from '../kit/tableLooks'
import type { ImpossibilityReportItem, SolverDiagnostics } from '../services/solver'
import { CamperNameButton } from './impossibility/CamperNameButton'
import { LazyCamperDetailsPanel } from './impossibility/LazyCamperDetailsPanel'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { ErrorBoundary } from './ErrorBoundary'
import { Chip } from '../kit/Chip'
import { KIT_BTN2 } from '../kit/tokens'
import { ErrorPanel } from '../kit/States'

const LOOK = TABLE_LOOK.diagnostics

interface Props {
  isOpen: boolean
  onClose: () => void
  /** Forwarded to Modal — fires when the leave completes; SessionView uses it to release the retained diagnostics payload (kindred#2529). */
  afterLeave?: () => void
  diagnostics: SolverDiagnostics
  sessionCmId: number | null
  year: number
}

function compactDetail(detail: Record<string, unknown> | null | undefined): string {
  if (!detail) return ''
  return Object.entries(detail)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ')
}

export default function SolverDiagnosticsModal({
  isOpen,
  onClose,
  afterLeave,
  diagnostics,
  sessionCmId,
  year,
}: Props) {
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)
  // Reset the drill-through selection when the modal closes, so reopening it
  // doesn't immediately pop the previously-selected camper's details panel.
  useEffect(() => {
    if (!isOpen) setSelectedCamperId(null)
  }, [isOpen])
  const { infeasibilityCause, localization, impossibilityReport } = diagnostics
  const hasAny =
    Boolean(infeasibilityCause) ||
    (localization?.campers.length ?? 0) > 0 ||
    (impossibilityReport?.flat.length ?? 0) > 0

  const header = (
    <div className="border-border/50 flex items-center justify-between border-b px-5 py-3">
      <div>
        <div className="text-foreground text-sm font-bold">Solver could not find a solution</div>
        <div className="text-muted-foreground mt-0.5 text-xs">
          session={sessionCmId ?? '—'} · year={year}
        </div>
      </div>
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      {...(afterLeave !== undefined && { afterLeave })}
      header={header}
      size="2xl"
      scrollable
      ariaLabel="Solver infeasibility diagnostics"
    >
      <div className="space-y-5 px-5 py-4">
        {!hasAny && (
          <div className="dark:bg-muted/30 dark:text-muted-foreground rounded-md bg-stone-50 p-3 text-sm text-stone-600">
            No diagnostic detail is available for this run — it may have been cleared by a page
            refresh. Re-run the solver to regenerate it.
          </div>
        )}

        {/* Why the solve failed */}
        {(infeasibilityCause || (localization?.campers.length ?? 0) > 0) && (
          <section>
            <h3 className="mb-1 text-sm font-bold text-red-800 dark:text-red-200">
              Why the solve failed
            </h3>
            {infeasibilityCause && (
              <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {infeasibilityCause}
              </p>
            )}
            {localization && localization.campers.length > 0 && (
              <div className="dark:bg-card mt-2 rounded-md border border-red-200 bg-white p-3 dark:border-red-900">
                <p className="dark:text-muted-foreground text-xs text-stone-600">
                  {localization.notes}
                </p>
                <ul className="mt-2 space-y-1">
                  {localization.campers.map((c) => (
                    <li key={c.cm_id} className="text-sm">
                      <CamperNameButton
                        cmId={c.cm_id}
                        name={c.name}
                        onSelect={setSelectedCamperId}
                        disabled={sessionCmId === null}
                      />{' '}
                      <span className="dark:text-muted-foreground text-stone-500">
                        ({c.cm_id}
                        {c.grade != null ? `/g${c.grade}` : ''}
                        {c.gender ? `/${c.gender}` : ''})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Requests that can never be satisfied */}
        {impossibilityReport && impossibilityReport.flat.length > 0 && (
          <section>
            <h3 className="dark:text-foreground mb-1 text-sm font-bold text-stone-700">
              Requests that can never be satisfied ({impossibilityReport.total_impossible})
            </h3>
            <table className={LOOK.table}>
              <thead className={LOOK.thead}>
                <tr>
                  <th className={LOOK.th}>Reason</th>
                  <th className={LOOK.th}>Camper A</th>
                  <th className={LOOK.th}>Camper B</th>
                  <th className={LOOK.th}>Type</th>
                  <th className={LOOK.th}>Detail</th>
                </tr>
              </thead>
              <tbody>
                {impossibilityReport.flat.map((item: ImpossibilityReportItem) => (
                  <tr key={`${item.request_id}-${item.reason_code}`} className={LOOK.row}>
                    <td className={LOOK.td}>
                      <Chip shape="pill" tone="stone">
                        {item.reason_code}
                      </Chip>
                    </td>
                    <td className={LOOK.td}>
                      <CamperNameButton
                        cmId={item.requester.cm_id}
                        // Off-roster requester (kindred#2689): name is absent.
                        name={item.requester.name ?? `#${item.requester.cm_id}`}
                        onSelect={setSelectedCamperId}
                        disabled={sessionCmId === null}
                      />
                    </td>
                    <td className={LOOK.td}>
                      {item.requestee ? (
                        <CamperNameButton
                          cmId={item.requestee.cm_id}
                          name={item.requestee.name}
                          onSelect={setSelectedCamperId}
                          disabled={sessionCmId === null}
                        />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={LOOK.tdMuted}>{item.request_type}</td>
                    <td className={LOOK.tdMutedNowrap}>{compactDetail(item.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {selectedCamperId != null && sessionCmId != null && (
        <BunkRequestProvider sessionCmId={sessionCmId}>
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
        </BunkRequestProvider>
      )}
    </Modal>
  )
}
