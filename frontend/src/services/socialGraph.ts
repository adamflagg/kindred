/**
 * Service for social graph API endpoints
 * Provides methods for fetching session and bunk social graphs
 */
import type { GraphData } from '../types/graph'
import { ApiError } from './apiError'

const API_BASE = '/api'

/**
 * Reads one graph. Staff see the message of what it throws behind "Failed to load ... data:", so it is in plain words;
 * the server's own answer is for a developer and stays in the browser's network list. A dropped connection stays a
 * TypeError, which is what earns it the quiet second try (utils/queryRetry.ts).
 */
async function readGraph(
  url: string,
  fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
): Promise<GraphData> {
  let response: Response
  try {
    response = await fetchWithAuth(url)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    throw new TypeError('The server did not answer. Check your connection and try again.', {
      cause: error,
    })
  }
  if (!response.ok) {
    throw new ApiError(
      response.status === 403
        ? "You don't have permission to see this graph."
        : 'Something went wrong on the server. Try again in a minute.',
      response.status
    )
  }
  return response.json()
}

export const socialGraphService = {
  /**
   * Fetch social network graph data for a session.
   * When `scenarioId` is provided, the backend sources bunk assignments from
   * the scenario's draft assignments instead of the production (CampMinder) data.
   */
  async getSessionSocialGraph(
    sessionCmId: number,
    year: number,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    scenarioId?: string | null,
    scope?: {
      units?: string[]
      bunks?: string[]
      crossScope?: boolean
    }
  ): Promise<GraphData> {
    const params = new URLSearchParams({
      year: String(year),
      include_metrics: 'true',
    })
    if (scenarioId) {
      params.set('scenario_id', scenarioId)
    }
    if (scope?.units && scope.units.length > 0) {
      params.set('units', scope.units.join(','))
    }
    if (scope?.bunks && scope.bunks.length > 0) {
      params.set('bunks', scope.bunks.join(','))
    }
    if (scope?.crossScope) {
      params.set('cross_scope', 'true')
    }
    return readGraph(
      `${API_BASE}/sessions/${sessionCmId}/social-graph?${params.toString()}`,
      fetchWithAuth
    )
  },

  /**
   * Fetch social network graph data for a specific bunk.
   * When `scenarioId` is provided, the backend sources bunk membership from
   * the scenario's draft assignments instead of the production (CampMinder) data.
   */
  async getBunkSocialGraph(
    bunkCmId: number,
    sessionCmId: number,
    year: number,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    scenarioId?: string | null,
    crossScope?: boolean
  ): Promise<GraphData> {
    const params = new URLSearchParams({
      session_cm_id: String(sessionCmId),
      year: String(year),
    })
    if (scenarioId) {
      params.set('scenario_id', scenarioId)
    }
    if (crossScope) {
      params.set('cross_scope', 'true')
    }
    return readGraph(
      `${API_BASE}/bunks/${bunkCmId}/social-graph?${params.toString()}`,
      fetchWithAuth
    )
  },
}
