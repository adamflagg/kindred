import { Navigate, useLocation } from 'react-router'
import { keepSeason } from '../utils/programUrls'

/** A redirect that keeps the season the address names (`?year=`), as every link between pages does. */
export function SeasonRedirect({ to }: { to: string }) {
  const { search } = useLocation()
  return <Navigate to={keepSeason(to, search)} replace />
}
