/**
 * Geo Management API Service
 *
 * Client functions for the geographic data management endpoints.
 * Handles gap analysis, canonical search, source inspection, and override CRUD.
 */

import type { PlaceCoords, SavedNameItem } from '../types/api-generated'
import { ApiError, readErrorDetail } from './apiError'

const API_BASE = '/api/geo'

// ============================================================================
// Response Types (matching backend schemas)
// ============================================================================

export interface GapItem {
  name: string
  count: number
  percentage: number
  source_count: number
  state_distribution: Record<string, number>
}

export interface GapsResponse {
  canonical_no_coords: GapItem[]
  non_canonical_grouped: GapItem[]
  non_canonical_ungrouped: GapItem[]
  total_gaps: number
  /** Distinct names nobody has to resolve. With the two non-canonical lists: every name in scope. */
  matched: number
}

export interface CanonicalEntry {
  canonical_name: string
  city: string
  state: string
  country: string
  source: string
  has_coords: boolean
  camper_count: number
}

export interface CanonicalSearchResponse {
  results: CanonicalEntry[]
}

export interface SourceItem {
  original_value: string
  count: number
  confidence: number
  state_distribution: Record<string, number>
}

export interface SourcesResponse {
  canonical_name: string
  city: string
  state: string
  country: string
  sources: SourceItem[]
}

export interface GeoOverride {
  id: string
  category: string
  override_type: string
  raw_value: string | null
  canonical_name: string
  city: string | null
  state: string | null
  lat: number | null
  lng: number | null
  merged_into: string | null
  notes: string | null
  year: number
  nominatim_status: string | null
}

export interface BatchResolveResponse {
  resolved: number
  skipped: number
  skipped_names: string[]
  /** Every known name still without a spot, the ones an earlier run could not place too. */
  not_placed: string[]
  /** Those of `not_placed` whose lookup got no answer this time. The next press asks for them again. */
  no_answer: string[]
  paused: boolean
}

export interface OverrideCreateData {
  category: string
  override_type: string
  raw_value?: string
  canonical_name: string
  city?: string
  state?: string
  lat?: number
  lng?: number
  merged_into?: string
  notes?: string
  year: number
}

/** A save the server refused. `detail` is its sentence for staff, when it has one. */
export class GeoSaveError extends ApiError {
  readonly detail: string | undefined

  constructor(message: string, status: number, detail?: string) {
    super(message, status)
    this.detail = detail
  }
}

async function saveError(response: Response, message: string): Promise<GeoSaveError> {
  const detail = await readErrorDetail(response)
  return new GeoSaveError(message, response.status, typeof detail === 'string' ? detail : undefined)
}

// ============================================================================
// API Functions
// ============================================================================

/**
 * Fetch three-tier gap classification for a category and year.
 */
export async function fetchGeoGaps(
  category: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
  options?: { activeOnly?: boolean }
): Promise<GapsResponse> {
  const params = new URLSearchParams({ category, year: String(year) })
  if (options?.activeOnly) params.set('active_only', 'true')
  const response = await fetchWithAuth(`${API_BASE}/gaps?${params}`)

  if (!response.ok) {
    throw new ApiError('Failed to fetch geo gaps', response.status)
  }
  return response.json()
}

/**
 * Search canonical entries by name, city, or state.
 */
export async function searchCanonicals(
  category: string,
  query: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<CanonicalSearchResponse> {
  const params = new URLSearchParams({ category, q: query, year: String(year) })
  const response = await fetchWithAuth(`${API_BASE}/canonicals?${params}`)

  if (!response.ok) {
    throw new ApiError('Failed to search canonicals', response.status)
  }
  return response.json()
}

/**
 * Fetch all in-use canonical entries for a category and year. Used for client-side filtering.
 * With `activeOnly` the counts are of enrolled campers; a name in use that none of them has stays, with a 0.
 */
export async function fetchAllCanonicals(
  category: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
  { inUse, activeOnly }: { inUse: boolean; activeOnly: boolean }
): Promise<CanonicalSearchResponse> {
  const params = new URLSearchParams({
    category,
    year: String(year),
    in_use: String(inUse),
    active_only: String(activeOnly),
  })
  const response = await fetchWithAuth(`${API_BASE}/canonicals?${params}`)

  if (!response.ok) {
    throw new ApiError('Failed to fetch all canonicals', response.status)
  }
  return response.json()
}

/**
 * Get raw value variants that map to a canonical name.
 */
export async function fetchSources(
  category: string,
  canonicalName: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
  activeOnly: boolean
): Promise<SourcesResponse> {
  const params = new URLSearchParams({
    category,
    year: String(year),
    active_only: String(activeOnly),
  })
  const response = await fetchWithAuth(
    `${API_BASE}/canonicals/${encodeURIComponent(canonicalName)}/sources?${params}`
  )

  if (!response.ok) {
    throw new ApiError('Failed to fetch sources', response.status)
  }
  return response.json()
}

/**
 * Name and spot of every place staff located by hand, this season or an earlier one,
 * and of each school whose name several towns have: the one nearest its campers.
 */
export async function fetchPlaceCoords(
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<PlaceCoords[]> {
  const response = await fetchWithAuth(`${API_BASE}/place-coords?year=${year}`)

  if (!response.ok) {
    throw new ApiError('Failed to fetch place coordinates', response.status)
  }
  return response.json()
}

/**
 * List all geo overrides for a category and year.
 */
export async function fetchOverrides(
  category: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<GeoOverride[]> {
  const params = new URLSearchParams({ category, year: String(year) })
  const response = await fetchWithAuth(`${API_BASE}/overrides?${params}`)

  if (!response.ok) {
    throw new ApiError('Failed to fetch overrides', response.status)
  }
  return response.json()
}

/**
 * Create a new geo override.
 */
export async function createOverride(
  data: OverrideCreateData,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<GeoOverride> {
  const response = await fetchWithAuth(`${API_BASE}/overrides`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    throw await saveError(response, 'Failed to create override')
  }
  return response.json()
}

/**
 * Update an existing geo override.
 */
export async function updateOverride(
  overrideId: string,
  data: Partial<OverrideCreateData>,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<GeoOverride> {
  const response = await fetchWithAuth(`${API_BASE}/overrides/${encodeURIComponent(overrideId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    throw await saveError(response, 'Failed to update override')
  }
  return response.json()
}

/**
 * What staff chose about names up to this season, and what undoing each changes.
 */
export async function fetchSavedNames(
  category: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<SavedNameItem[]> {
  const params = new URLSearchParams({ category, year: String(year) })
  const response = await fetchWithAuth(`${API_BASE}/saved-names?${params}`)

  if (!response.ok) {
    throw new ApiError('Failed to fetch saved names', response.status)
  }
  return response.json()
}

/**
 * Undo one of them. `becomes` is the name staff saw it give: a choice made again since is refused (409).
 */
export async function undoSavedName(
  { id, becomes }: Pick<SavedNameItem, 'id' | 'becomes'>,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<void> {
  const response = await fetchWithAuth(`${API_BASE}/saved-names/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ becomes }),
  })

  if (!response.ok) {
    throw await saveError(response, 'Failed to undo the saved name')
  }
}

/**
 * Batch auto-resolve coordinates for unambiguous canonical entries via Nominatim.
 */
export async function batchResolveCoords(
  category: string,
  year: number,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<BatchResolveResponse> {
  const params = new URLSearchParams({ category, year: String(year) })
  const response = await fetchWithAuth(`${API_BASE}/batch-resolve-coords?${params}`, {
    method: 'POST',
  })
  if (!response.ok) {
    throw await saveError(response, 'Failed to batch resolve coords')
  }
  return response.json()
}

/**
 * Merge one canonical into another.
 */
export async function mergeCanonical(
  canonicalName: string,
  data: { target: string; category: string; year: number },
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<{ merged_count: number }> {
  const response = await fetchWithAuth(
    `${API_BASE}/canonicals/${encodeURIComponent(canonicalName)}/merge`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  )
  if (!response.ok) {
    throw await saveError(response, 'Failed to merge canonical')
  }
  return response.json()
}

/**
 * Approve a suggested canonical by creating a canonical override.
 */
export async function approveSuggested(
  canonicalName: string,
  data: { category: string; year: number; city?: string; state?: string; country?: string },
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<void> {
  const response = await fetchWithAuth(
    `${API_BASE}/canonicals/${encodeURIComponent(canonicalName)}/approve`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  )
  if (!response.ok) throw await saveError(response, 'Failed to approve suggested canonical')
}

/**
 * Reject a suggested canonical, dissolving its cluster.
 */
export async function rejectSuggested(
  canonicalName: string,
  data: { category: string; year: number },
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<{ dissolved_count: number }> {
  const response = await fetchWithAuth(
    `${API_BASE}/canonicals/${encodeURIComponent(canonicalName)}/reject`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  )
  if (!response.ok) throw await saveError(response, 'Failed to reject suggested canonical')
  return response.json()
}
