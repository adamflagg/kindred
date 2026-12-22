/**
 * The two requests of a lineage edit, the plan and the save, with every way each can end. Neither rejects. A save whose
 * reply was lost may still have been made, so it is `unclear`, never "not saved".
 */
import type { EditRequest } from '../../components/lineage/lineageIndex'
import type { LineagePlanResponse, LineageRowOp } from '../../types/api-generated'
import type { useApiWithAuth } from '../useApiWithAuth'
import type { RowChange } from './undoRows'

export type FetchWithAuth = ReturnType<typeof useApiWithAuth>['fetchWithAuth']

/** A request nobody answers ends here, or every edit control would stay off. */
const TIMEOUT_MS = 30_000

/** `status` is 0 when no answer came; `words` are the server's own, '' when it gave none. */
export interface Refusal {
  readonly status: number
  readonly words: string
}

/** The save's request (`editRequest`, pocketbase/lineage/edit.go). */
export interface RowsBody {
  readonly edit: EditRequest['action']
  readonly undo: boolean
  readonly subject: { readonly year: number; readonly cm_id: number }
  /** The table's version the rows were planned on; for an undo, the one its save returned. */
  readonly revision: string
  readonly rows: readonly LineageRowOp[]
}

/** The save's reply (`editResponse`). */
export interface SavedRows {
  readonly changes: readonly RowChange[]
  readonly revision: string
  /** False when the edit was saved but the API kept its old answers. */
  readonly cache_cleared: boolean
}

export type PlanEnd = { readonly plan: LineagePlanResponse } | { readonly refused: Refusal }
export type SaveEnd =
  { readonly saved: SavedRows } | { readonly refused: Refusal } | { readonly unclear: true }

const NO_ANSWER: Refusal = { status: 0, words: '' }

async function post(fetchWithAuth: FetchWithAuth, url: string, body: unknown) {
  try {
    const response = await fetchWithAuth(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const json: unknown = await response.json().catch(() => null)
    return {
      ok: response.ok,
      status: response.status,
      json: (json && typeof json === 'object' ? json : {}) as Record<string, unknown>,
    }
  } catch {
    return null
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const PLAN_LISTS = ['rows', 'also_moves', 'price_moves', 'also_reviewed', 'pairs'] as const

/** What `request` would write and move (`POST /api/session-lineages/plan`). It writes nothing. */
export async function planEdit(
  fetchWithAuth: FetchWithAuth,
  request: EditRequest
): Promise<PlanEnd> {
  const reply = await post(fetchWithAuth, '/api/session-lineages/plan', request)
  if (!reply) return { refused: NO_ANSWER }
  const { ok, status, json } = reply
  if (!ok) return { refused: { status, words: text(json['detail']) } }
  if (!text(json['revision']) || PLAN_LISTS.some((list) => !Array.isArray(json[list])))
    return { refused: { status, words: '' } }
  return { plan: json as unknown as LineagePlanResponse }
}

/** Writes a plan's rows, or the undo of a save. */
export async function saveRows(fetchWithAuth: FetchWithAuth, body: RowsBody): Promise<SaveEnd> {
  const reply = await post(fetchWithAuth, '/api/custom/lineage/rows', body)
  if (!reply) return { unclear: true }
  const { ok, status, json } = reply
  const words = text(json['error'])
  if (ok) {
    return Array.isArray(json['changes']) && text(json['revision'])
      ? { saved: json as unknown as SavedRows }
      : { unclear: true }
  }
  // The route answers its own failures with `error`; a server error without it came from in between.
  return status >= 500 && !words ? { unclear: true } : { refused: { status, words } }
}

/** Clears the API's old answers after a save that could not. False when this could not either. */
export async function clearServerCache(fetchWithAuth: FetchWithAuth): Promise<boolean> {
  try {
    const response = await fetchWithAuth(
      '/api/metrics/cache/invalidate?sync_type=session_lineages',
      { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) }
    )
    return response.ok
  } catch {
    return false
  }
}
