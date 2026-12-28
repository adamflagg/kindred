/**
 * Service for PocketBase custom sync API endpoints
 * Provides methods for triggering syncs and uploading data
 */

import { NO_REASON, readSyncRefusal } from '../utils/syncRefusal'

const API_BASE = '/api/custom/sync'

/**
 * Why a refresh was refused, in the words the Sync cards use. The sync routes answer
 * `{ error }`, PocketBase's own refusals (sign-in, permission) `{ message }`.
 */
async function refreshRefusal(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as {
    error?: string
    message?: string
  } | null
  const shown = readSyncRefusal(body?.error ?? body?.message ?? NO_REASON)
  return new Error(shown === NO_REASON ? 'the server did not start the refresh' : shown)
}

export interface UploadResponse {
  message: string
  filename: string
  header_count: number
  sync_started: boolean
  process_requests_started?: boolean
  /** Another import or processing run was going: this file is saved and starts when it ends. */
  queued?: boolean
}

export interface UploadError {
  /** Why, in words for staff. Empty when there is no reason they could use. */
  error: string
  missing_columns?: string[]
  found_columns?: string[]
  required_columns?: string[]
  details?: string
  file_size?: number
}

export const syncService = {
  /**
   * Refresh bunking assignments from CampMinder, for `year` when it is not the
   * primary season (absent = the primary). The server refuses a season it does
   * not sync, and says which ones it does.
   */
  async refreshBunking(
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    year?: number
  ): Promise<unknown> {
    const query = year === undefined ? '' : `?year=${String(year)}`
    const response = await fetchWithAuth(`${API_BASE}/refresh-bunking${query}`, {
      method: 'POST',
    })
    if (!response.ok) {
      throw await refreshRefusal(response)
    }
    return response.json()
  },

  /**
   * Refresh family camp housing placements from CampMinder.
   *
   * `sessionCmId` narrows the two expensive custom-values jobs to ONE weekend
   * (kindred#2601). Omitting it refreshes every family-camp weekend in the
   * year, which is what this call did before the parameter existed — the
   * server treats an absent session exactly that way, so the omission is a
   * supported mode rather than an accident.
   *
   * `year` is the season the weekend belongs to, when it is not the primary
   * (absent = the primary). The server resolves the weekend and runs the whole
   * chain in that season (Plan Review Focus 1).
   */
  async refreshFamilyCamp(
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    sessionCmId?: number,
    year?: number
  ): Promise<unknown> {
    const params = new URLSearchParams()
    if (sessionCmId !== undefined) params.set('session', String(sessionCmId))
    if (year !== undefined) params.set('year', String(year))
    const query = params.size > 0 ? `?${params.toString()}` : ''
    const response = await fetchWithAuth(`${API_BASE}/refresh-family-camp${query}`, {
      method: 'POST',
    })
    if (!response.ok) {
      throw await refreshRefusal(response)
    }
    return response.json()
  },

  /**
   * Upload a bunk requests CSV file
   * @param file The CSV file to upload
   * @param fetchWithAuth Authenticated fetch function
   * @param year Optional year to associate the CSV with (for year-prefixed storage)
   * @throws UploadError on validation or server errors
   */
  async uploadBunkRequestsCSV(
    file: File,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    year?: number
  ): Promise<UploadResponse> {
    const formData = new FormData()
    formData.append('file', file)

    // Build URL with run_sync=true and run_process_requests=true
    // This chains: CSV upload → bunk_requests sync → process_requests (AI processing)
    let url = `${API_BASE}/bunk_requests_upload?run_sync=true&run_process_requests=true`
    if (year !== undefined) {
      url += `&year=${year}`
    }

    const response = await fetchWithAuth(url, {
      method: 'POST',
      body: formData,
    })

    if (!response.ok) {
      const { message, ...answer } = ((await response.json().catch(() => null)) ??
        {}) as Partial<UploadError> & { message?: string }
      const shown = readSyncRefusal(answer.error ?? message ?? NO_REASON)
      const refusal: UploadError = { ...answer, error: shown === NO_REASON ? '' : shown }
      throw refusal
    }
    return response.json()
  },
}
