import { Suspense, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CheckCircle2,
  Heart,
  Home,
  OctagonAlert,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Modal } from '../kit/Modal'
import { DialogHead } from '../kit/DialogHead'
import { ErrorPanel } from '../kit/States'
import { KIT_BTN, KIT_BTN2, KIT_STOP_INK, KIT_STOP_LINE } from '../kit/tokens'
import type { PreCheckActions } from '../hooks/usePreCheck'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import type { PreCheckResults } from '../services/solver'
import { AllCamperRequestsModal } from './AllCamperRequestsModal'
import { ErrorBoundary } from './ErrorBoundary'
import { LazyCamperDetailsPanel } from './impossibility/LazyCamperDetailsPanel'
import {
  checkName,
  firstToSee,
  readResults,
  windowLine,
  windowTitle,
  type CheckKey,
} from './preCheck/checks'
import { PreCheckBody } from './preCheck/PreCheckBody'

interface PreValidationResultsModalProps {
  isOpen: boolean
  onClose: () => void
  results: PreCheckResults
  /** What the window can do about the pairs it lists. Without it, it only lists them. */
  actions?: PreCheckActions
  /** To the Requests tab, on what is still pending. */
  onOpenPending: () => void
  /**
   * CampMinder session id. Required so the click-through CamperDetailsPanel
   * can mount inside a session-scoped BunkRequestProvider: SessionHeader
   * (where the Pre-Check button lives) sits outside SessionView's provider
   * tree, so the panel can't rely on an ancestor provider.
   */
  sessionCmId: number
}

const HEAD = {
  stop: OctagonAlert,
  warn: AlertTriangle,
  ok: CheckCircle2,
} as const satisfies Record<string, LucideIcon>

/** Pre-Check's answer before a run: every check and how it came out, and the list behind the picked one. */
export default function PreValidationResultsModal({
  isOpen,
  onClose,
  results,
  actions,
  onOpenPending,
  sessionCmId,
}: PreValidationResultsModalProps) {
  const titleId = useId()
  const body = useRef<HTMLDivElement>(null)
  const [selectedCamperId, setSelectedCamperId] = useState<string | null>(null)
  const [openRequests, setOpenRequests] = useState<{
    camper: { cm_id: number; name: string }
    requestId: string | null
  } | null>(null)

  const findings = readResults(results, actions)
  const { found, willStop, open, isWarned } = findings
  // Decided when the window opens: answering the last pair must not jump to another check.
  const [picked, setPicked] = useState(() => firstToSee(findings))
  // What was picked can go while the window is open: its last request was answered in the requests window.
  const isThere = (check: CheckKey) => check === 'room' || found.includes(check)
  const shown = picked && isThere(picked) ? picked : firstToSee(findings)
  const next = found[shown ? found.indexOf(shown) + 1 : 0]

  const tone = willStop ? 'stop' : open > 0 || isWarned ? 'warn' : 'ok'
  const isReady = !willStop && open === 0
  const { statistics } = results
  const stat = (Icon: LucideIcon, count: number, words: string) => (
    <span className="text-muted-foreground flex items-center gap-1.5">
      <Icon className="text-forest-500 h-4 w-4" />
      <b className="text-foreground tabular-nums">{count}</b>
      {words}
    </span>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      header={
        <DialogHead titleId={titleId} title={windowTitle(findings)} icon={HEAD[tone]} tone={tone}>
          {windowLine(findings)}
        </DialogHead>
      }
      footer={
        <div className="bg-muted/30 border-border/50 flex justify-end gap-2 border-t px-5 py-3">
          {next && (
            <button type="button" className={KIT_BTN2} onClick={() => setPicked(next)}>
              {`Next: ${checkName(next, findings)}`}
              <ArrowRight className="text-muted-foreground h-3.5 w-3.5" />
            </button>
          )}
          <button type="button" onClick={onClose} className={isReady ? KIT_BTN : KIT_BTN2}>
            Close
          </button>
        </div>
      }
      ariaLabelledBy={titleId}
      // Not on a check: it would look picked.
      initialFocusRef={body}
      size="2xl"
      // Both sides of the body scroll by themselves, so the window doesn't.
      noPadding
    >
      <div ref={body} tabIndex={-1} className="outline-none">
        <div className="border-border bg-muted/30 flex items-center gap-5 border-y px-5 py-2.5 text-sm">
          {stat(Users, statistics.total_campers, 'campers')}
          {stat(Home, statistics.total_bunks, 'cabins')}
          {stat(BedDouble, statistics.total_capacity, 'beds')}
          {stat(
            Heart,
            statistics.total_requests,
            `requests from ${String(statistics.campers_with_requests)} campers`
          )}
        </div>
        {actions?.recheckFailed && (
          <div className={`${KIT_STOP_LINE} mx-5 my-2 flex items-center gap-2 p-2.5`}>
            <Zap className={`${KIT_STOP_INK} h-4 w-4 flex-shrink-0`} />
            <span className="text-foreground text-sm">{actions.recheckFailed}</span>
          </div>
        )}
        <PreCheckBody
          findings={findings}
          statistics={statistics}
          picked={shown}
          onPick={setPicked}
          actions={actions}
          boardCmId={sessionCmId}
          onOpenRequests={
            actions && ((camper, requestId) => setOpenRequests({ camper, requestId }))
          }
          onSelectCamper={setSelectedCamperId}
          onOpenPending={onOpenPending}
        />
      </div>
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
