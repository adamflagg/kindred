/**
 * What a session page shows when its address opens no session in the season being viewed: still
 * loading, not loaded (with Try again), nothing that season (named, with the way back and the
 * season's list), or a name no season ever used. The season picker in the top bar stays live.
 */
import { Link, useLocation } from 'react-router'
import { useCurrentYear } from '../hooks/useCurrentYear'
import type { MissingSession } from '../hooks/useSessionForSeason'
import { LoadError } from '../kit/QueryGuard'
import { EmptyPanel, LoadingBlock } from '../kit/States'
import { KIT_BTN, KIT_BTN2 } from '../kit/tokens'
import { getProgramHomeUrl, keepSeason } from '../utils/programUrls'
import { noSessionLine } from '../utils/noSessionLine'
import type { NamedSession } from '../utils/sessionForSeason'

function NoSessionThisSeason({
  from,
  program,
}: {
  from: NamedSession
  program: 'summer' | 'weekend'
}) {
  const { search } = useLocation()
  const { currentYear, setCurrentYear, availableYears } = useCurrentYear()
  return (
    <EmptyPanel
      title={noSessionLine(from, currentYear, program)}
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          {/* Same season: CampMinder's empty copy of a weekend, which the weekend list leaves out. */}
          {from.year !== currentYear && availableYears.includes(from.year) && (
            <button
              type="button"
              className={KIT_BTN}
              onClick={() => {
                setCurrentYear(from.year)
              }}
            >
              Back to {from.year}
            </button>
          )}
          <Link className={KIT_BTN2} to={keepSeason(getProgramHomeUrl(program), search)}>
            All {currentYear} sessions
          </Link>
        </div>
      }
    />
  )
}

export function SessionMissing({
  missing,
  program,
}: {
  missing: MissingSession
  program: 'summer' | 'weekend'
}) {
  if (missing.status === 'none') {
    return <NoSessionThisSeason from={missing.from} program={program} />
  }
  if (missing.status === 'failed') {
    return <LoadError label="session" error={missing.error} onRetry={missing.retry} />
  }
  if (missing.status === 'loading') return <LoadingBlock>Loading sessions...</LoadingBlock>
  return <EmptyPanel title="Session not found" />
}
