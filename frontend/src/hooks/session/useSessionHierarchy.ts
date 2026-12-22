/**
 * Hook for managing session hierarchy (sub-sessions, AG sessions)
 * Extracted from SessionView.tsx
 */

import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useLocation } from 'react-router'
import { pb } from '../../lib/pocketbase'
import { boardYearSessionsQuery } from './boardYearSessions'
import { useAuth } from '../../contexts/AuthContext'
import { useYear } from '../useCurrentYear'
import { SUMMER_ADDRESSES } from '../../utils/sessionForSeason'
import { useSessionForSeason, type MissingSession } from '../useSessionForSeason'
import { keepSeason } from '../../utils/programUrls'
import { queryKeys } from '../../utils/queryKeys'
import type { Session } from '../../types/app-types'
import type { SessionHierarchy } from './types'
import { isEmbeddedSession, isAgSession, isMainSession } from '../../utils/sessionTypePredicates'

/**
 * Get embedded sub-sessions for a parent session
 * Prefers parent_id relationship, falls back to name matching for legacy data
 */
export function getSubSessions(
  parentSession: Session | null,
  allSessions: Session[],
  bunkPlanCounts: Record<string, number>,
  bunkPlanCountsLoaded: boolean
): Session[] {
  if (!parentSession) return []

  // Try parent_id + session_type first (preferred)
  let embedded = allSessions.filter(
    (s) => s.parent_id === parentSession.cm_id && isEmbeddedSession(s)
  )

  // Fallback to name matching if parent_id not set
  if (embedded.length === 0) {
    const sessionName = parentSession.name
    if (sessionName === 'Session 2') {
      const session2a = allSessions.find((s) => s.name === 'Session 2a')
      const session2b = allSessions.find((s) => s.name === 'Session 2b')
      embedded = [session2a, session2b].filter((s): s is Session => !!s)
    } else if (sessionName === 'Session 3') {
      const session3a = allSessions.find((s) => s.name === 'Session 3a')
      embedded = session3a ? [session3a] : []
    }
  }

  // Filter out sessions with no bunk_plans (cancelled/empty sessions)
  // Only apply filter once counts have loaded
  if (bunkPlanCountsLoaded && Object.keys(bunkPlanCounts).length > 0) {
    embedded = embedded.filter((s) => (bunkPlanCounts[s.id] ?? 0) > 0)
  }

  return embedded.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Get All-Gender sessions for a parent session
 * Prefers parent_id relationship, falls back to name matching for legacy data
 */
export function getAgSessions(
  parentSession: Session | null,
  allSessions: Session[],
  bunkPlanCounts: Record<string, number>,
  bunkPlanCountsLoaded: boolean
): Session[] {
  if (!parentSession) return []

  // Try parent_id + session_type first (preferred)
  let ag = allSessions.filter((s) => s.parent_id === parentSession.cm_id && isAgSession(s))

  // Fallback to name matching if parent_id not set
  if (ag.length === 0) {
    const sessionName = parentSession.name
    // Look for AG sessions that reference this session in their name
    ag = allSessions.filter(
      (s) =>
        (s.name.toLowerCase().includes('all-gender') || s.name.toLowerCase().includes('ag')) &&
        (s.name.includes(sessionName) ||
          s.name.match(new RegExp(`\\b${sessionName.replace('Session ', '')}\\b`)))
    )
  }

  // Filter out sessions with no bunk_plans
  if (bunkPlanCountsLoaded && Object.keys(bunkPlanCounts).length > 0) {
    ag = ag.filter((s) => (bunkPlanCounts[s.id] ?? 0) > 0)
  }

  return ag
}

/**
 * Determine if AG area should be shown in the area selector
 */
export function shouldShowAgArea(agSessions: Session[], isViewingMainSession: boolean): boolean {
  return agSessions.length > 0 && isViewingMainSession
}

/**
 * Build the redirect target when the URL's session segment is not the season's own address
 * (a CampMinder id, or a name from another season). Preserves the current location.search so deep-linked filter state
 * (e.g. ?units=galil&bunks=b-9) survives the replace-redirect.
 */
export function buildFriendlyRedirectTarget(args: {
  friendlyUrl: string
  tabPath: string
  search: string
}): string {
  const { friendlyUrl, tabPath, search } = args
  const tail = tabPath ? `/${tabPath}` : '/board'
  const query = search && search !== '?' ? search : ''
  return `/summer/session/${friendlyUrl}${tail}${query}`
}

const NO_SESSIONS: Session[] = []

export interface UseSessionHierarchyOptions {
  /** Session ID from URL (can be friendly URL or numeric ID) */
  sessionId: string | undefined
  /** Tab path from URL */
  tabPath?: string
  /** Enable URL redirects */
  enableRedirects?: boolean
}

export interface UseSessionHierarchyResult extends SessionHierarchy {
  /** All sessions for lookup (includes all types) */
  allSessionsForLookup: Session[]
  /** Currently selected session CampMinder ID */
  selectedSession: string
  /** Set selected session */
  setSelectedSession: (cmId: string) => void
  /** Whether viewing a main session (not embedded) */
  isViewingMainSession: boolean
  /** Whether AG area should be shown */
  showAgArea: boolean
  /** Loading state */
  isLoading: boolean
  /** Why the address opens no session this season (loading included); null when it opens one. */
  missing: MissingSession | null
}

/**
 * Hook for managing session hierarchy
 * Handles URL resolution, sub-sessions, and AG sessions
 */
export function useSessionHierarchy(
  options: UseSessionHierarchyOptions
): UseSessionHierarchyResult {
  const { sessionId, tabPath, enableRedirects = true } = options
  const navigate = useNavigate()
  const location = useLocation()
  const currentYear = useYear()
  const { isLoading } = useAuth()
  const [selectedSession, setSelectedSession] = useState<string>('')
  const [prevResolvedSessionId, setPrevResolvedSessionId] = useState<number | null>(null)

  // The year's sessions: resolves friendly URLs and feeds the hierarchy lookup below. One read,
  // shared with the bunks and campers queries (see boardYearSessions.ts).
  const {
    data: yearSessions,
    isLoading: sessionsLoading,
    error: sessionsError,
    refetch: refetchSessions,
  } = useQuery({
    ...boardYearSessionsQuery(currentYear),
    enabled: !isLoading,
  })
  const allSessionsForLookup = yearSessions ?? NO_SESSIONS

  // Resolve session from URL: this season's own name or id, else through the session lineage.
  const {
    session: opened,
    rewriteTo,
    missing,
  } = useSessionForSeason({
    segment: sessionId,
    year: currentYear,
    sessions: yearSessions,
    book: SUMMER_ADDRESSES,
    listFailed: sessionsError && { error: sessionsError, retry: () => void refetchSessions() },
  })
  const resolvedSession =
    (opened && allSessionsForLookup.find((s) => s.cm_id === opened.cm_id)) ?? null

  // Fetch session data
  const { data: session } = useQuery({
    queryKey: queryKeys.session(currentYear, resolvedSession?.cm_id),
    queryFn: () => {
      if (!resolvedSession) throw new Error('Session not found')
      return Promise.resolve(resolvedSession)
    },
    enabled: !!resolvedSession,
  })

  // Same list as allSessionsForLookup: the hierarchy lookup needs no separate read.
  const allSessions = allSessionsForLookup

  // Fetch bunk_plan counts for child sessions to filter out empty ones
  const { data: sessionBunkPlanCounts = {}, isSuccess: bunkPlanCountsLoaded } = useQuery({
    queryKey: ['session-bunk-plan-counts', currentYear, resolvedSession?.cm_id],
    queryFn: async () => {
      if (!resolvedSession) return {}

      // Get all child sessions (embedded + ag) for this parent
      const childSessions = allSessions.filter((s) => s.parent_id === resolvedSession.cm_id)

      if (childSessions.length === 0) return {}

      // Fetch bunk_plans for all child sessions at once
      const sessionIds = childSessions.map((s) => s.id)
      const filter = `(${sessionIds.map((id) => `session = "${id}"`).join(' || ')}) && year = ${currentYear}`
      const bunkPlans = await pb.collection('bunk_plans').getFullList({ filter })

      // Count bunk_plans per session (keyed by PocketBase session ID)
      const counts: Record<string, number> = {}
      for (const bp of bunkPlans) {
        counts[bp.session] = (counts[bp.session] ?? 0) + 1
      }

      return counts
    },
    enabled: !!resolvedSession && allSessions.length > 0,
  })

  // Calculate sub-sessions and AG sessions
  const subSessions = getSubSessions(
    session ?? resolvedSession,
    allSessions,
    sessionBunkPlanCounts,
    bunkPlanCountsLoaded
  )
  const agSessions = getAgSessions(
    session ?? resolvedSession,
    allSessions,
    sessionBunkPlanCounts,
    bunkPlanCountsLoaded
  )
  const isViewingMainSession = session != null && isMainSession(session)
  const showAgArea = shouldShowAgArea(agSessions, isViewingMainSession)

  // Set default selected session when resolvedSession changes (render-time check)
  const currentResolvedSessionId = resolvedSession?.cm_id ?? null
  if (currentResolvedSessionId !== prevResolvedSessionId) {
    setPrevResolvedSessionId(currentResolvedSessionId)
    if (resolvedSession) {
      setSelectedSession(resolvedSession.cm_id.toString())
    }
  }

  // Put the season's own address in the URL. Preserve location.search so the season and
  // deep-linked filter state (e.g. ?units=...&bunks=...) survive the replace.
  useEffect(() => {
    if (enableRedirects && rewriteTo !== null) {
      const target = buildFriendlyRedirectTarget({
        friendlyUrl: rewriteTo,
        tabPath: tabPath === undefined || tabPath === '' ? 'bunks' : tabPath,
        search: location.search,
      })
      void navigate(target, { replace: true })
    }
  }, [enableRedirects, rewriteTo, tabPath, location.search, navigate])

  // Redirect to default tab if no tab specified
  useEffect(() => {
    if (enableRedirects && session && sessionId && !tabPath && rewriteTo === null) {
      void navigate(keepSeason(`/summer/session/${sessionId}/bunks`, location.search), {
        replace: true,
      })
    }
  }, [enableRedirects, session, sessionId, tabPath, rewriteTo, location.search, navigate])

  return {
    session: session ?? null,
    allSessions,
    allSessionsForLookup,
    subSessions,
    agSessions,
    isViewingMainSession,
    showAgArea,
    bunkPlanCounts: sessionBunkPlanCounts,
    bunkPlanCountsLoaded,
    selectedSession,
    setSelectedSession,
    isLoading: sessionsLoading,
    missing,
  }
}
