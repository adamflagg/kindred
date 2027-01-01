import { useParams, useSearchParams } from 'react-router'
import { useEffect } from 'react'
import { LazyCamperDetailsPanel } from '../../components/impossibility/LazyCamperDetailsPanel'
import { BunkRequestProvider } from '../../providers/BunkRequestProvider'
import { LockGroupProvider } from '../../contexts/LockGroupContext'
import { Suspense } from 'react'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { KIT_BTN } from '../../kit/tokens'
import { EmptyPanel, ErrorPanel } from '../../kit/States'

/**
 * /camper/:camperId/popout
 *
 * A bare, chromeless route that renders a single camper's details panel in a
 * dedicated popup window. Opened via window.open() from the post-check popout
 * when the user clicks a camper name there.
 *
 * Auth note: PocketBase JWT lives in localStorage which is shared across
 * same-origin windows, so auth carries automatically into this popup window.
 *
 * Query params:
 *   ?session=<cm_id>  — Required. The CampMinder session id for the
 *                        BunkRequestProvider context.
 *   ?scenario=<id>    — The scenario being checked; none means CampMinder. This
 *                        window has no board, so nothing in it opens a scenario.
 */
export default function CamperPopout() {
  const { camperId } = useParams<{ camperId: string }>()
  const [searchParams] = useSearchParams()
  const sessionStr = searchParams.get('session')
  const scenario = searchParams.get('scenario')

  useEffect(() => {
    document.title = camperId ? `Camper ${camperId}` : 'Camper'
  }, [camperId])

  if (!camperId) {
    return (
      <EmptyPanel
        className="m-6"
        title="Camper id required"
        detail="Missing camperId in URL path."
      />
    )
  }

  if (!sessionStr) {
    return (
      <EmptyPanel
        className="m-6"
        title="Session required"
        detail={
          <>
            Missing <code>?session=&lt;cm_id&gt;</code> query param.
          </>
        }
      />
    )
  }

  const sessionCmId = parseInt(sessionStr, 10)
  if (Number.isNaN(sessionCmId)) {
    return (
      <EmptyPanel
        className="m-6"
        title="Invalid session id"
        detail={
          <>
            The <code>session</code> param must be a numeric CampMinder session id.
          </>
        }
      />
    )
  }

  return (
    <CamperPopoutContents
      camperId={camperId}
      sessionCmId={sessionCmId}
      scenarioId={scenario === '' ? null : scenario}
    />
  )
}

/** Inner component — hooks run only after param validation. */
function CamperPopoutContents({
  camperId,
  sessionCmId,
  scenarioId,
}: {
  camperId: string
  sessionCmId: number
  scenarioId: string | null
}) {
  const panel = (
    <LazyCamperDetailsPanel embedded camperId={camperId} onClose={() => window.close()} />
  )
  return (
    <div className="bg-card flex h-screen flex-col">
      <BunkRequestProvider sessionCmId={sessionCmId} scenarioId={scenarioId}>
        <ErrorBoundary
          fallback={(error, reset) => (
            <ErrorPanel
              className="m-4"
              title={<>Couldn&apos;t load camper details: {error.message}</>}
              action={
                <button type="button" onClick={() => reset()} className={KIT_BTN}>
                  Retry
                </button>
              }
            />
          )}
        >
          <Suspense fallback={null}>
            {/* CampMinder's own cabins have no friend groups. */}
            {scenarioId === null ? (
              panel
            ) : (
              <LockGroupProvider named={{ sessionCmId, scenarioId }}>{panel}</LockGroupProvider>
            )}
          </Suspense>
        </ErrorBoundary>
      </BunkRequestProvider>
    </div>
  )
}
