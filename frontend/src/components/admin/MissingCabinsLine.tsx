import { useMissingCabins, type SeasonMissingCabins } from '../../hooks/useMissingCabins'
import { FailedLine } from '../../kit/QueryGuard'
import { formatCount } from '../../utils/numberFormat'

function sentence(season: SeasonMissingCabins): string {
  const one = season.campers === 1
  const campers = `${formatCount(season.campers)} ${one ? 'camper' : 'campers'}`
  const sessions = `${season.sessions} summer ${season.sessions === 1 ? 'session' : 'sessions'}`
  if (season.none_placed)
    return `${season.year}: ${campers} ${one ? 'was' : 'were'} in ${sessions}, and ${one ? 'has no' : 'none has a'} cabin in Kindred.`
  const have = season.without_cabin === 1 ? 'has' : 'have'
  return `${season.year}: ${formatCount(season.without_cabin)} of the ${campers} in ${sessions} ${have} no cabin in Kindred.`
}

/**
 * The Assignments card's amber lines, one for each season whose summer sessions ran while many of their campers
 * have no cabin here (owner, 2026-12-31): a season loaded once whose cabins never came shows nowhere else, because
 * the cards show only the last two seasons' runs. Nothing to say draws nothing; a check that failed says so.
 */
export function MissingCabinsLine() {
  const { data, error, refetch } = useMissingCabins()
  const seasons = data ?? []
  return (
    <>
      {seasons.map((season) => (
        <div
          key={season.year}
          className="mt-1 text-xs font-medium text-amber-600 dark:text-amber-400"
        >
          {sentence(season)}
        </div>
      ))}
      {error && (
        <FailedLine className="mt-1" onRetry={() => void refetch()}>
          {seasons.length > 0 ? undefined : "Couldn't check whether every summer has its cabins."}
        </FailedLine>
      )}
    </>
  )
}
