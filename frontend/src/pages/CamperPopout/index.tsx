import { useParams, useSearchParams } from 'react-router'
import { useEffect } from 'react'
import { LazyCamperDetailsPanel } from '../../components/impossibility/LazyCamperDetailsPanel'
import { BunkRequestProvider } from '../../providers/BunkRequestProvider'
import { Suspense } from 'react'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { ErrorPanel } from '../../kit/States'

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
 */
export default function CamperPopout() {
  const { camperId } = useParams<{ camperId: string }>()
  const [searchParams] = useSearchParams()
  const sessionStr = searchParams.get('session')

  useEffect(() => {
    document.title = camperId ? `Camper ${camperId}` : 'Camper'
  }, [camperId])

  if (!camperId) {
    return (
      <ErrorPanel
        variant="popoutPlain"
        title="Camper id required"
        detail="Missing camperId in URL path."
      />
    )
  }

  if (!sessionStr) {
    return (
      <ErrorPanel
        variant="popoutPlain"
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
      <ErrorPanel
        variant="popoutPlain"
        title="Invalid session id"
        detail={
          <>
            The <code>session</code> param must be a numeric CampMinder session id.
          </>
        }
      />
    )
  }

  return <CamperPopoutContents camperId={camperId} sessionCmId={sessionCmId} />
}

/** Inner component — hooks run only after param validation. */
function CamperPopoutContents({
  camperId,
  sessionCmId,
}: {
  camperId: string
  sessionCmId: number
}) {
  return (
    <div className="bg-card flex h-screen flex-col">
      <BunkRequestProvider sessionCmId={sessionCmId}>
        <ErrorBoundary
          fallback={(error, reset) => (
            <ErrorPanel
              variant="camperDetail"
              title={<>Couldn&apos;t load camper details: {error.message}</>}
              action={
                <button
                  type="button"
                  onClick={() => reset()}
                  className={`${BUTTON_LOOK.retryRed} mt-2`}
                >
                  Retry
                </button>
              }
            />
          )}
        >
          <Suspense fallback={null}>
            <LazyCamperDetailsPanel embedded camperId={camperId} onClose={() => window.close()} />
          </Suspense>
        </ErrorBoundary>
      </BunkRequestProvider>
    </div>
  )
}
