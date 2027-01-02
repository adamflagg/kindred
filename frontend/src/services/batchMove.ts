/**
 * Saving several people's moves in one request: everyone moves or nobody does. Shared by the summer board's cabin
 * swap, lock-group drag and solver results, and the weekend board's swap.
 */
import { refusalWords } from '../utils/cancelled'
import { ApiError, readErrorDetail } from './apiError'

/**
 * Several moves were sent and did not come back saved. `status` 0 means no answer arrived.
 *
 * The save is all or nothing, so nobody moved, unless `outcomeUnknown`: the server lost PocketBase mid-save (504),
 * or the browser or the proxy lost the server, and everyone may have moved.
 */
export class BatchMoveError extends ApiError {
  readonly outcomeUnknown: boolean

  constructor(message: string, status: number, outcomeUnknown = status === 0 || status === 504) {
    super(message, status)
    this.outcomeUnknown = outcomeUnknown
  }
}

/** Send one all-or-nothing move. Resolves with the reply once it is saved, else rejects with a `BatchMoveError`. */
export async function sendBatchMove(
  send: () => Promise<Response>,
  fallback: string
): Promise<Response> {
  let response: Response
  try {
    response = await send()
  } catch (error) {
    throw new BatchMoveError(`No answer to the move: ${String(error)}`, 0)
  }
  if (response.ok) return response
  const detail = await readErrorDetail(response)
  if (response.status >= 500 && detail === undefined) {
    // Not our server's answer but the proxy's, which can lose the server after the save committed.
    throw new BatchMoveError(`The server gave no answer: ${response.status}`, response.status, true)
  }
  throw new BatchMoveError(
    typeof detail === 'string' ? detail : `${fallback}: ${response.status}`,
    response.status
  )
}

/**
 * `message`, and why when the server refused. Only a 409's text is written for staff, and that of a cancelled session,
 * which stands alone; others can hold record ids.
 */
export function withRefusalReason(message: string, error: unknown): string {
  return error instanceof ApiError && error.status === 409
    ? `${message}. ${error.message}`
    : refusalWords(error, message)
}

/** What to tell staff when a batch move rejects. "Nobody was moved" is said only when that is certain. */
export function moveFailureMessage(action: string, error: unknown): string {
  if (error instanceof BatchMoveError && error.outcomeUnknown) {
    return `${action}: the save could not be confirmed. Check the board before trying again.`
  }
  return refusalWords(error, `${action} failed — nobody was moved`)
}
