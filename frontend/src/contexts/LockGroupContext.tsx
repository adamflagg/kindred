import {
  type ReactNode,
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../kit/toast'
import { pb } from '../lib/pocketbase'
import { useYear } from '../hooks/useCurrentYear'
import { useScenario } from '../hooks/useScenario'
import { useGroupConflictConfirm } from '../hooks/useGroupConflictConfirm'
import { GroupConflictDialog } from '../components/GroupConflictDialog'
import type {
  LockedGroupsResponse,
  LockedGroupMembersResponse,
  AttendeesResponse,
  CampSessionsResponse,
} from '../types/pocketbase-types'
import type { Camper } from '../types/app-types'
import { resolveCamperName } from '../utils/camperName'
import {
  camperAsMate,
  groupProblems,
  MAX_GROUP_SIZE,
  memberAsMate,
  needsBed,
} from '../utils/friendGroupRules'
import { queryKeys } from '../utils/queryKeys'
import { RUNNING_FILTER } from '../utils/cancelled'

// Animation duration must match CSS keyframes
const ANIMATION_DURATION_MS = 2000

// Type for members with expanded attendee and person
type ExpandedMember = LockedGroupMembersResponse & {
  expand?: {
    attendee?: AttendeesResponse & {
      expand?: {
        person?: {
          id: string
          cm_id: number
          gender?: string
        }
        session?: {
          id: string
          cm_id: number
          name: string
          session_type: string
        }
      }
    }
  }
}

interface LockGroupContextValue {
  // Pending campers (marked for locking)
  pendingCampers: Camper[]
  addPendingCamper: (camper: Camper) => void
  removePendingCamper: (camperId: string) => void
  clearPendingCampers: () => void
  isPending: (camperId: string) => boolean
  getPendingAnimationDelay: (camperId: string) => number // Per-camper delay for synced glow
  // Derived: visible whenever there are pending campers
  isActionBarVisible: boolean

  // Lock groups data
  groups: LockedGroupsResponse[]
  groupsLoading: boolean
  membersByGroup: Partial<Record<string, ExpandedMember[]>>
  membersLoading: boolean

  // Helper functions
  getCamperLockGroup: (camperCmId: number) => LockedGroupsResponse | null
  getCamperLockState: (camperCmId: number) => 'none' | 'pending' | 'locked'
  getCamperLockGroupColor: (camperCmId: number) => string | undefined
  getGroupMembers: (groupId: string) => number[] // Returns person CM IDs
  // Add camper directly to existing group. Returns true once the camper is in
  // it (written now, or already there), and takes them off the picks. False on
  // any failure path: not in draft mode, missing attendee id, a full group or
  // one no cabin could hold, conflict cancelled by staff, or PB error. Callers iterating
  // over multiple campers should check the return value before clearing
  // pending state.
  addCamperToGroup: (camper: Camper, groupId: string) => Promise<boolean>

  // UI state
  selectedGroupId: string | null
  setSelectedGroupId: (groupId: string | null) => void
  isLockPanelOpen: boolean
  setIsLockPanelOpen: (isOpen: boolean) => void

  // Session and Scenario
  sessionPbId: string | null
  setSessionPbId: (sessionPbId: string) => void
  scenarioId: string | null // From ScenarioContext
  isDraftMode: boolean // True when viewing a draft scenario
}

const LockGroupContext = createContext<LockGroupContextValue | undefined>(undefined)

// eslint-disable-next-line react-refresh/only-export-components
export function useLockGroupContext() {
  const context = useContext(LockGroupContext)
  if (!context) {
    throw new Error('useLockGroupContext must be used within LockGroupProvider')
  }
  return context
}

interface LockGroupProviderProps {
  /**
   * The session and scenario whose friend groups to read. Leave it out to follow the board's; a window of its own has
   * no board and names them.
   */
  named?: { sessionCmId: number; scenarioId: string }
  children: ReactNode
}

export function LockGroupProvider({ named, children }: LockGroupProviderProps) {
  // State
  const queryClient = useQueryClient()
  const currentYear = useYear()
  const { currentScenario, isProductionMode } = useScenario()
  const scenarioId = named?.scenarioId ?? currentScenario?.id ?? null
  const isDraftMode = (named !== undefined || !isProductionMode) && !!scenarioId

  const [boardSessionPbId, setSessionPbId] = useState<string | null>(null)
  const { data: namedSession } = useQuery({
    queryKey: queryKeys.session(currentYear, named?.sessionCmId),
    queryFn: () =>
      pb
        .collection('camp_sessions')
        .getFirstListItem<CampSessionsResponse>(
          `cm_id = ${Number(named?.sessionCmId)} && year = ${currentYear} && ${RUNNING_FILTER}`
        ),
    enabled: named !== undefined,
  })
  const sessionPbId = named ? (namedSession?.id ?? null) : boardSessionPbId
  const [pendingCampers, setPendingCampers] = useState<Camper[]>([])
  const [pendingDelays, setPendingDelays] = useState<Map<string, number>>(new Map())
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const [isLockPanelOpen, setIsLockPanelOpen] = useState(false)
  const [prevScenarioId, setPrevScenarioId] = useState(scenarioId)
  // Counts the plans opened: one left and opened again starts with nobody picked, so it is another visit.
  const [visit, setVisit] = useState(0)

  // Conflict-confirm hook — drives the "camper already in another group" dialog
  const conflictConfirm = useGroupConflictConfirm()
  // Name of the camper currently in the conflict dialog (for display only)
  const [conflictCamperName, setConflictCamperName] = useState('')

  // Clear pending campers when scenario changes (render-time check)
  if (scenarioId !== prevScenarioId) {
    setPrevScenarioId(scenarioId)
    setVisit(visit + 1)
    setPendingCampers([])
    setPendingDelays(new Map())
    setSelectedGroupId(null)
  }
  // For a save that ends later: whether the picks it was made from are still the ones on screen. Its question about a
  // camper who is in another group goes with its plan.
  const visitShown = useRef(visit)
  const { onCancel: cancelQuestion } = conflictConfirm.dialogState
  useEffect(() => {
    if (visitShown.current === visit) return
    visitShown.current = visit
    cancelQuestion()
  }, [visit, cancelQuestion])

  // Fetch lock groups for the scenario, session, and year
  // Only enabled in draft mode (when scenarioId is set)
  const { data: groups = [], isLoading: groupsLoading } = useQuery({
    queryKey: queryKeys.lockedGroups(scenarioId, sessionPbId, currentYear),
    queryFn: async () => {
      if (!sessionPbId || !scenarioId) return []
      const result = await pb.collection('locked_groups').getList<LockedGroupsResponse>(1, 500, {
        filter: pb.filter('scenario = {:scenario} && session = {:session} && year = {:year}', {
          scenario: scenarioId,
          session: sessionPbId,
          year: currentYear,
        }),
        sort: 'created',
      })
      return result.items
    },
    enabled: isDraftMode && !!sessionPbId && !!scenarioId,
  })

  // Fetch all group members for the groups (with expanded attendee for person_id)
  const { data: allMembers = [], isLoading: membersLoading } = useQuery({
    queryKey: ['locked-group-members', scenarioId, sessionPbId, groups.length],
    queryFn: async () => {
      if (!sessionPbId || groups.length === 0) return []

      const groupIds = groups.map((g: LockedGroupsResponse) => g.id)
      // Build OR filter for each group ID using pb.filter for safe escaping
      const filterParts = groupIds.map((_, i) => `group = {:g${i}}`)
      const filterParams = groupIds.reduce((acc, id, i) => ({ ...acc, [`g${i}`]: id }), {})
      const filter = pb.filter(filterParts.join(' || '), filterParams)

      const result = await pb.collection('locked_group_members').getList<ExpandedMember>(1, 500, {
        filter,
        expand: 'attendee,attendee.person,attendee.session',
      })
      return result.items
    },
    enabled: isDraftMode && !!sessionPbId && groups.length > 0,
  })

  // Enrolled group members by group ID (using relation field 'group')
  const membersByGroup = useMemo(
    () => Object.groupBy(allMembers.filter(needsBed), (member) => member.group),
    [allMembers]
  )

  // Create a map of camper person_id (CM ID) to group for quick lookups
  const camperToGroup = useMemo(() => {
    const map = new Map<number, LockedGroupsResponse>()

    for (const group of groups) {
      const members = membersByGroup[group.id] ?? []
      for (const member of members) {
        // Get person_id from expanded attendee
        const personCmId = member.expand?.attendee?.person_id
        if (personCmId) {
          map.set(personCmId, group)
        }
      }
    }

    return map
  }, [groups, membersByGroup])

  // Pending camper functions
  const addPendingCamper = useCallback(
    (camper: Camper) => {
      if (!isDraftMode) return // Only allow in draft mode

      // Check state directly using functional updates to avoid stale closures
      setPendingCampers((prev) => {
        // Already pending?
        if (prev.some((c) => c.id === camper.id)) return prev
        // Already in a lock group?
        if (camperToGroup.has(camper.person_cm_id)) return prev

        // Calculate animation delay and add to delays map
        const delay = -(Date.now() % ANIMATION_DURATION_MS)
        setPendingDelays((prevDelays) => new Map(prevDelays).set(camper.id, delay))

        return [...prev, camper]
      })
    },
    [isDraftMode, camperToGroup]
  )

  const removePendingCamper = useCallback(
    (camperId: string) => {
      if (visitShown.current !== visit) return
      setPendingCampers((prev) => prev.filter((c) => c.id !== camperId))
      setPendingDelays((prev) => {
        const next = new Map(prev)
        next.delete(camperId)
        return next
      })
    },
    [visit]
  )

  const clearPendingCampers = useCallback(() => {
    if (visitShown.current !== visit) return
    setPendingCampers([])
    setPendingDelays(new Map())
  }, [visit])

  // Check functions that read current state
  const isPending = useCallback(
    (camperId: string) => {
      return pendingCampers.some((c) => c.id === camperId)
    },
    [pendingCampers]
  )

  const getPendingAnimationDelay = useCallback(
    (camperId: string) => {
      return pendingDelays.get(camperId) ?? 0
    },
    [pendingDelays]
  )

  // Helper functions
  const getCamperLockGroup = useCallback(
    (camperCmId: number) => {
      if (!isDraftMode) return null
      return camperToGroup.get(camperCmId) ?? null
    },
    [camperToGroup, isDraftMode]
  )

  const getCamperLockState = useCallback(
    (camperCmId: number): 'none' | 'pending' | 'locked' => {
      if (!isDraftMode) return 'none'

      // Check if in a lock group
      if (camperToGroup.has(camperCmId)) {
        return 'locked'
      }

      // Check if pending
      if (pendingCampers.some((c) => c.person_cm_id === camperCmId)) {
        return 'pending'
      }

      return 'none'
    },
    [isDraftMode, camperToGroup, pendingCampers]
  )

  const getCamperLockGroupColor = useCallback(
    (camperCmId: number) => {
      if (!isDraftMode) return undefined
      const group = camperToGroup.get(camperCmId)
      return group?.color
    },
    [camperToGroup, isDraftMode]
  )

  const getGroupMembers = useCallback(
    (groupId: string) => {
      const members = membersByGroup[groupId] ?? []
      // Return person_id (CM ID) from expanded attendee
      return members
        .map((m: ExpandedMember) => m.expand?.attendee?.person_id)
        .filter((id): id is number => id !== undefined)
    },
    [membersByGroup]
  )

  // Add camper directly to an existing lock group. Returns true iff the camper
  // is in it; false for every "didn't happen" path (not draft, missing
  // attendee id, conflict cancelled, PB error) so iterating callers can avoid
  // clearing pending state on partial failure.
  const addCamperToGroup = useCallback(
    async (camper: Camper, groupId: string): Promise<boolean> => {
      if (!isDraftMode) return false

      // Get the attendee PB ID from the camper
      const attendeePbId = camper.attendee_id ?? camper.id

      if (!attendeePbId) {
        console.error('Camper missing attendee_id')
        toast.error('Cannot add camper: missing attendee ID')
        return false
      }

      // A group whose name was cleared has '' here
      const targetGroup = groups.find((g) => g.id === groupId)
      const groupName = (targetGroup?.name ?? '') || 'this group'
      // Who is in the group is read as saved, not as loaded here: the board's copy is empty until its read lands,
      // and after a failed one, and it is a step behind right after an add.
      let members: ExpandedMember[]
      try {
        members = await pb.collection('locked_group_members').getFullList<ExpandedMember>({
          filter: pb.filter('group = {:group}', { group: groupId }),
          expand: 'attendee,attendee.person,attendee.session',
        })
      } catch (error) {
        console.error('Failed to read friend group members:', error)
        toast.error('Failed to add camper to group')
        return false
      }

      const nowInGroup = () => {
        removePendingCamper(camper.id)
        void queryClient.invalidateQueries({
          queryKey: queryKeys.lockedGroups(scenarioId, sessionPbId, currentYear),
        })
        void queryClient.invalidateQueries({
          queryKey: ['locked-group-members', scenarioId, sessionPbId],
        })
        void queryClient.invalidateQueries({
          queryKey: ['locked-groups-panel', scenarioId, sessionPbId, currentYear],
        })
        void queryClient.invalidateQueries({
          queryKey: ['locked-group-members-panel', scenarioId, sessionPbId],
        })
      }
      // An earlier try may have saved this camper although its answer never came back.
      if (members.some((member) => member.attendee === attendeePbId)) {
        nowInGroup()
        return true
      }

      const enrolled = members.filter(needsBed)
      if (enrolled.length >= MAX_GROUP_SIZE) {
        toast.error(
          `Can't add ${resolveCamperName(camper)} to ${groupName} (max ${MAX_GROUP_SIZE})`
        )
        return false
      }
      const [problem] = groupProblems([...enrolled.map(memberAsMate), camperAsMate(camper)])
      if (problem) {
        toast.error(`Can't add ${resolveCamperName(camper)} to ${groupName}. ${problem}`)
        return false
      }

      // If camper is already in a different group in this scenario, confirm with staff
      // before proceeding (the solver merges overlapping groups transitively).
      const existingGroup = camperToGroup.get(camper.person_cm_id)
      if (existingGroup && existingGroup.id !== groupId && scenarioId) {
        setConflictCamperName(resolveCamperName(camper))
        const outcome = await conflictConfirm.checkConflict({
          attendeePbId,
          targetGroupId: groupId,
          targetGroupName: groupName,
          scenarioId,
          stillShown: () => visitShown.current === visit,
        })
        if (outcome === 'cancelled') return false
      }

      try {
        await pb.collection('locked_group_members').create({
          group: groupId,
          attendee: attendeePbId,
          added_by: pb.authStore.record?.['email'] ?? 'unknown',
        })

        nowInGroup()
        toast.success(`Added ${camper.name} to ${groupName}`)
        return true
      } catch (error) {
        console.error('Failed to add camper to group:', error)
        toast.error('Failed to add camper to group')
        return false
      }
    },
    [
      isDraftMode,
      camperToGroup,
      queryClient,
      scenarioId,
      sessionPbId,
      currentYear,
      groups,
      conflictConfirm,
      removePendingCamper,
      visit,
    ]
  )

  const isActionBarVisible = pendingCampers.length > 0

  const value: LockGroupContextValue = {
    // Pending campers
    pendingCampers,
    isActionBarVisible,
    addPendingCamper,
    removePendingCamper,
    clearPendingCampers,
    isPending,
    getPendingAnimationDelay,

    // Lock groups data
    groups,
    groupsLoading,
    membersByGroup,
    membersLoading,

    // Helper functions
    getCamperLockGroup,
    getCamperLockState,
    getCamperLockGroupColor,
    getGroupMembers,
    addCamperToGroup,

    // UI state
    selectedGroupId,
    setSelectedGroupId,
    isLockPanelOpen,
    setIsLockPanelOpen,

    // Session and Scenario
    sessionPbId,
    setSessionPbId,
    scenarioId,
    isDraftMode,
  }

  return (
    <LockGroupContext value={value}>
      {children}
      <GroupConflictDialog
        isOpen={conflictConfirm.dialogState.isOpen}
        camperName={conflictCamperName}
        existingGroupName={conflictConfirm.dialogState.existingGroupName}
        targetGroupName={conflictConfirm.dialogState.targetGroupName}
        onConfirm={conflictConfirm.dialogState.onConfirm}
        onCancel={conflictConfirm.dialogState.onCancel}
      />
    </LockGroupContext>
  )
}

export default LockGroupContext
