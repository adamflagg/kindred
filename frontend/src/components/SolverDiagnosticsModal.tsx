import { Suspense, useEffect, useId, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Modal } from '../kit/Modal'
import { TABLE_LOOK } from '../kit/tableLooks'
import type { ImpossibilityReportItem, SolverDiagnostics } from '../services/solver'
import { CamperNameButton } from './impossibility/CamperNameButton'
import { LazyCamperDetailsPanel } from './impossibility/LazyCamperDetailsPanel'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import { ErrorBoundary } from './ErrorBoundary'
import { Chip } from '../kit/Chip'
import { ListCard } from '../kit/CardSurface'
import { DialogHead } from '../kit/DialogHead'
import { KIT_BODY, KIT_BTN2, KIT_SMALL } from '../kit/tokens'
import { EmptyPanel, ErrorPanel } from '../kit/States'

const LOOK = TABLE_LOOK.grid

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
  const titleId = useId()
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
    <div className="border-border border-b pb-3">
      <DialogHead
        titleId={titleId}
        title="Solver could not find a solution"
        icon={AlertTriangle}
        tone="stop"
      >
        session={sessionCmId ?? '—'} · year={year}
      </DialogHead>
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      {...(afterLeave !== undefined && { afterLeave })}
      header={header}
      size="2xl"
      noPadding
      scrollable
      ariaLabel="Solver infeasibility diagnostics"
    >
      <div className="space-y-3 px-5 py-4">
        {!hasAny && (
          <EmptyPanel
            frame={false}
            title="No diagnostic detail is available for this run"
            detail="It may have been cleared by a page refresh. Re-run the solver to regenerate it."
          />
        )}

        {/* Why the solve failed */}
        {(infeasibilityCause || (localization?.campers.length ?? 0) > 0) && (
          <ListCard tone="stop" title="Why the solve failed">
            <div className={`${KIT_BODY} text-foreground space-y-2 px-3.5 py-2.5`}>
              {infeasibilityCause && <p className="font-semibold">{infeasibilityCause}</p>}
              {localization && localization.campers.length > 0 && (
                <>
                  <p>{localization.notes}</p>
                  <ul className="space-y-1">
                    {localization.campers.map((c) => (
                      <li key={c.cm_id}>
                        <CamperNameButton
                          cmId={c.cm_id}
                          name={c.name}
                          onSelect={setSelectedCamperId}
                          disabled={sessionCmId === null}
                        />{' '}
                        <span className={KIT_SMALL}>
                          ({c.cm_id}
                          {c.grade != null ? `/g${c.grade}` : ''}
                          {c.gender ? `/${c.gender}` : ''})
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </ListCard>
        )}

        {/* Requests that can never be satisfied */}
        {impossibilityReport && impossibilityReport.flat.length > 0 && (
          <ListCard
            tone="plain"
            title={`Requests that can never be satisfied (${String(impossibilityReport.total_impossible)})`}
          >
            <div className="overflow-x-auto">
              <table className={LOOK.table}>
                <thead>
                  <tr>
                    <th className={LOOK.thInk}>Reason</th>
                    <th className={LOOK.thInk}>Camper A</th>
                    <th className={LOOK.thInk}>Camper B</th>
                    <th className={LOOK.thInk}>Type</th>
                    <th className={LOOK.thInk}>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {impossibilityReport.flat.map((item: ImpossibilityReportItem) => (
                    <tr key={`${item.request_id}-${item.reason_code}`}>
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
                      <td className={LOOK.td}>{item.request_type}</td>
                      <td className={LOOK.td}>{compactDetail(item.detail)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ListCard>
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
