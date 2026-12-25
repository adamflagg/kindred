import type { ReactNode } from 'react'
import { type FC, useState, useEffect, useCallback, useMemo, useEffectEvent } from 'react'
import { ScenarioContext, type Scenario, type ScenarioContextType } from '../hooks/useScenario'
import { useSavedScenarios } from '../hooks/useSavedScenarios'
import { useCreateScenario, useDeleteScenario } from '../hooks/useSavedScenariosMutation'
import { useUpdateScenario, useClearScenario } from '../hooks/useScenarioOperations'
import { useYear } from '../hooks/useCurrentYear'
import { savedScenarioToScenario } from './scenarioTransform'
import {
  getStoredScenarioId,
  setStoredScenarioId,
  clearStoredScenarioId,
} from '../utils/scenarioStorage'

const boardKey = (sessionCmId: number, year: number) => `${year}:${sessionCmId}`

interface ScenarioProviderProps {
  children: ReactNode
}

export const ScenarioProvider: FC<ScenarioProviderProps> = ({ children }) => {
  // Every session and season keeps its own: the open scenario, null for the CampMinder board, no entry until
  // its list has loaded. One shared slot would show one session's scenario on another's board while the list
  // loads, and forget what was open there.
  const [openBySession, setOpenBySession] = useState<Record<string, Scenario | null>>({})
  const [currentSessionId, setCurrentSessionId] = useState<number | undefined>(undefined)
  const currentYear = useYear()

  const currentScenario = currentSessionId
    ? (openBySession[boardKey(currentSessionId, currentYear)] ?? null)
    : null
  const isProductionMode = currentScenario === null

  // Use React Query hooks - filter by session and year
  const {
    data: savedScenarios,
    isLoading,
    isFetching,
    error: queryError,
    isLoadingError,
    refetch,
  } = useSavedScenarios(currentSessionId, currentYear)
  const createScenarioMutation = useCreateScenario()
  const updateScenarioMutation = useUpdateScenario()
  const deleteScenarioMutation = useDeleteScenario()
  const clearScenarioMutation = useClearScenario()

  // Convert SavedScenario[] to Scenario[]
  const scenarios = useMemo(
    () => (savedScenarios ?? []).map(savedScenarioToScenario),
    [savedScenarios]
  )

  // Combine errors from queries and mutations
  const error =
    queryError?.message ??
    createScenarioMutation.error?.message ??
    updateScenarioMutation.error?.message ??
    deleteScenarioMutation.error?.message ??
    clearScenarioMutation.error?.message ??
    null

  // Any mutation in flight. Tracked separately from `isLoading` so UI that
  // renders list content (e.g. ScenarioManagementModal) doesn't replace the
  // list with a placeholder while a delete/clear is processing.
  const isMutating =
    createScenarioMutation.isPending ||
    updateScenarioMutation.isPending ||
    deleteScenarioMutation.isPending ||
    clearScenarioMutation.isPending

  // Load scenarios for a session
  const loadScenarios = useCallback(async (sessionId: number) => {
    setCurrentSessionId(sessionId)
    // React Query will automatically fetch when sessionId changes
  }, [])

  /** Opens a scenario (null: CampMinder) on one board and remembers it for the next visit. */
  const choose = useCallback((sessionCmId: number, year: number, scenario: Scenario | null) => {
    setOpenBySession((open) => ({ ...open, [boardKey(sessionCmId, year)]: scenario }))
    if (scenario) setStoredScenarioId(sessionCmId, scenario.id, year)
    else clearStoredScenarioId(sessionCmId, year)
  }, [])

  // Create a new scenario. useCreateScenario already returns Scenario-shaped
  // data (POST /api/scenarios resolves session_cm_id server-side, kindred#2021)
  // — no savedScenarioToScenario unwrap needed, unlike updateScenario below,
  // which still goes through the raw PocketBase SDK.
  const createScenario = useCallback(
    async (
      name: string,
      sessionId: number,
      year: number,
      description?: string,
      copyOptions?: { fromProduction: boolean } | { fromScenario: string }
    ): Promise<Scenario> => {
      const scenario = await createScenarioMutation.mutateAsync({
        name,
        session_cm_id: sessionId,
        year,
        ...(description !== undefined && { description }),
        ...(copyOptions !== undefined && { copyOptions }),
      })

      choose(sessionId, year, scenario)
      return scenario
    },
    [createScenarioMutation, choose]
  )

  // Select a scenario (null for production mode)
  const selectScenario = useCallback(
    (scenarioId: string | null) => {
      if (!currentSessionId) return
      const scenario = scenarioId === null ? null : scenarios.find((s) => s.id === scenarioId)
      if (scenario !== undefined) choose(currentSessionId, currentYear, scenario)
    },
    [scenarios, currentSessionId, currentYear, choose]
  )

  // Update scenario metadata
  const updateScenario = useCallback(
    async (scenarioId: string, updates: { name?: string; description?: string }) => {
      const updatedSavedScenario = await updateScenarioMutation.mutateAsync({
        scenarioId,
        updates,
      })

      const updatedScenario = savedScenarioToScenario(updatedSavedScenario)

      // Wherever it is open, show it as saved. An answer without the session relation reads as session 0.
      setOpenBySession((open) =>
        Object.fromEntries(
          Object.entries(open).map(([key, held]) => [
            key,
            held?.id === scenarioId
              ? {
                  ...updatedScenario,
                  session_cm_id: updatedScenario.session_cm_id || held.session_cm_id,
                }
              : held,
          ])
        )
      )
    },
    [updateScenarioMutation]
  )

  // Delete a scenario
  const deleteScenario = useCallback(
    async (scenarioId: string) => {
      await deleteScenarioMutation.mutateAsync(scenarioId)

      // Clear current scenario if it's the one being deleted
      if (currentSessionId && currentScenario?.id === scenarioId) {
        choose(currentSessionId, currentYear, null)
      }
    },
    [currentScenario, currentSessionId, currentYear, choose, deleteScenarioMutation]
  )

  // Clear all assignments in a scenario. Returns the server's own message
  // so a caller can report what actually happened (see useScenario.ts).
  const clearScenario = useCallback(
    async (scenarioId: string, year: number, sessionCmId: number) => {
      const result = await clearScenarioMutation.mutateAsync({
        scenarioId,
        year,
        sessionCmId,
      })
      return result.message
    },
    [clearScenarioMutation]
  )

  // When the open board's list arrives or changes, reopen the scenario last used there. Only a finished read may
  // say one is gone: a list still loading, being refreshed or unread forgets nothing. Nor does an empty one: that is
  // what PocketBase answers a role that may not see scenarios, such as one an admin is previewing.
  const listIsFinal = !isFetching && !queryError
  const reopen = useEffectEvent((list: Scenario[]) => {
    if (!currentSessionId) return
    const held = openBySession[boardKey(currentSessionId, currentYear)]
    if (held === null || list.some((s) => s.id === held?.id)) return
    const storedId = getStoredScenarioId(currentSessionId, currentYear)
    const lastUsed = list.find((s) => s.id === storedId)
    if (lastUsed) choose(currentSessionId, currentYear, lastUsed)
    else if (listIsFinal && (held || list.length > 0)) choose(currentSessionId, currentYear, null)
  })
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list is outside data; its arrival is what decides
    if (savedScenarios) reopen(scenarios)
  }, [savedScenarios, scenarios, listIsFinal, currentSessionId, currentYear])

  const value: ScenarioContextType = {
    currentScenario,
    isProductionMode,
    scenarios,
    isLoading,
    isMutating,
    error,
    loadError: isLoadingError ? queryError : null,
    reloadScenarios: () => void refetch(),
    loadScenarios,
    createScenario,
    selectScenario,
    updateScenario,
    deleteScenario,
    clearScenario,
  }

  return <ScenarioContext value={value}>{children}</ScenarioContext>
}
