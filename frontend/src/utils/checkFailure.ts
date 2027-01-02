import { ApiError } from '../services/apiError'
import { refusalWords } from './cancelled'

/**
 * Why Pre-Check or Check Bunking could not run, for the red line under the board's heading. It names the check, because
 * both can fail at once, and gives the reason only where staff can do something about it. The server's own text is for
 * the console.
 */
export function checkFailureWords(check: string, year: number, error: unknown): string {
  // `fetch` throws a TypeError when no answer came at all.
  if (error instanceof TypeError)
    return `${check} couldn't run: the server did not answer. Check your connection and try again.`
  if (error instanceof ApiError) {
    if (error.status === 401)
      return `${check} couldn't run: you are signed out. Sign in and try again.`
    // A bare 403 or 404 is the database refusing the server, which staff can't change.
    if (error.status === 403 && error.message.includes('Permission required'))
      return `${check} couldn't run: you don't have permission to run it. Ask an admin.`
    const gone = error.message.includes('not found for year') || refusalWords(error, '') !== ''
    if (error.status === 404 && gone)
      return `${check} couldn't run: this session is no longer in the ${String(year)} data. Pick another session.`
  }
  return `${check} couldn't run. Try again in a minute.`
}
