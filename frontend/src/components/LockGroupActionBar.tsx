import { Fragment, useState, useMemo, useCallback, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Users, AlertTriangle, Heart } from 'lucide-react'
import clsx from 'clsx'
import { toast } from '../kit/toast'
import { pb, getCurrentUserEmail } from '../lib/pocketbase'
import type { Camper } from '../types/app-types'
import { useLockGroupContext } from '../contexts/LockGroupContext'
import { useGroupConflictConfirm } from '../hooks/useGroupConflictConfirm'
import { GroupConflictDialog } from './GroupConflictDialog'
import { resolveCamperName } from '../utils/camperName'
import {
  camperAsMate,
  groupProblems,
  MAX_GROUP_SIZE,
  memberAsMate,
  needsBed,
} from '../utils/friendGroupRules'
import { newRecordId } from '../utils/recordId'
import { queryKeys } from '../utils/queryKeys'
import { ToolbarDivider, ToolbarRow, ToolbarText } from '../kit/ToolbarParts'
import { KIT_FIELD_LOOKS } from '../kit/fieldLooks'
import { BUTTON_LOOK } from '../kit/buttonLooks'

interface LockGroupActionBarProps {
  pendingCampers: Camper[]
  sessionPbId: string
  scenarioId: string
  year: number
  onClearPending: () => void
  onGroupCreated: (groupId: string) => void
}

// Available colors for groups - hex values in rainbow order (no greys)
const GROUP_COLORS = [
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // yellow
  '#22c55e', // green
  '#14b8a6', // teal
  '#3b82f6', // blue
  '#6366f1', // indigo
  '#a855f7', // purple
  '#ec4899', // pink
]

/**
 * Generate a default group name from the two shortest last names.
 * Example: ["Richardson", "Lee", "Smith"] -> "Lee, Smith"
 */
function generateDefaultGroupName(campers: Camper[]): string {
  const lastNames = campers
    .map((c) => c.last_name)
    .filter((name): name is string => !!name && name.length > 0)

  if (lastNames.length === 0) return ''
  if (lastNames.length === 1) return lastNames[0] ?? ''

  // Sort by length, take shortest two
  const sorted = lastNames.toSorted((a, b) => a.length - b.length)
  const shortest = sorted.slice(0, 2)

  // Sort alphabetically for consistent display
  shortest.sort((a, b) => a.localeCompare(b))

  return shortest.join(', ')
}

function LockGroupActionBar({
  pendingCampers,
  sessionPbId,
  scenarioId,
  year,
  onClearPending,
  onGroupCreated,
}: LockGroupActionBarProps) {
  const queryClient = useQueryClient()
  const { groups, membersByGroup, selectedGroupId, addCamperToGroup } = useLockGroupContext()
  const selectedGroup = useMemo(
    () => (selectedGroupId ? groups.find((g) => g.id === selectedGroupId) : undefined),
    [groups, selectedGroupId]
  )
  const isAddMode = !!selectedGroup

  // Conflict-confirm hook — warns when a pending camper is already in another group
  const conflictConfirm = useGroupConflictConfirm()
  const [conflictCamperName, setConflictCamperName] = useState('')

  // Auto-select next color based on existing groups count
  const nextColorIndex = groups.length % GROUP_COLORS.length
  const [selectedColor, setSelectedColor] = useState(
    GROUP_COLORS[nextColorIndex] ?? GROUP_COLORS[0]
  )
  const [groupName, setGroupName] = useState('')

  // The picked campers, with the group they would join when one is selected
  const { problems, isOverLimit } = useMemo(() => {
    const members = selectedGroup ? (membersByGroup[selectedGroup.id] ?? []) : []
    const attendees = new Set([
      ...members.filter(needsBed).map((member) => member.attendee),
      ...pendingCampers.map((camper) => camper.attendee_id ?? camper.id),
    ])
    return {
      problems: groupProblems([...members.map(memberAsMate), ...pendingCampers.map(camperAsMate)]),
      isOverLimit: attendees.size > MAX_GROUP_SIZE,
    }
  }, [pendingCampers, selectedGroup, membersByGroup])

  // Generate default name preview for placeholder
  const defaultName = useMemo(() => generateDefaultGroupName(pendingCampers), [pendingCampers])

  // Create lock group mutation
  const createGroupMutation = useMutation({
    mutationFn: async (joining: Array<readonly [Camper, string]>) => {
      // Use custom name if provided, otherwise auto-generate from last names
      const trimmedName = groupName.trim()
      const finalName = trimmedName || generateDefaultGroupName(pendingCampers)

      // --- Conflict pre-check ---
      // Before creating anything, warn if any pending camper is already in a
      // different group in the same scenario.  We check sequentially so staff
      // can confirm (or cancel) one camper at a time if needed.
      for (const [camper, attendeePbId] of joining) {
        setConflictCamperName(resolveCamperName(camper))
        const outcome = await conflictConfirm.checkConflict({
          attendeePbId,
          // Use '__new__' as the sentinel target ID — no existing membership
          // will have this ID, so any match is a conflict with a different group.
          targetGroupId: '__new__',
          targetGroupName: finalName || 'new group',
          scenarioId,
        })
        if (outcome === 'cancelled') {
          // Throw so the mutation is treated as cancelled (no group created)
          throw new Error('User cancelled')
        }
      }

      const groupId = newRecordId()
      const groupData: Record<string, unknown> = {
        id: groupId,
        color: selectedColor,
        session: sessionPbId, // relation to camp_sessions
        scenario: scenarioId, // relation to saved_scenarios
        year: year,
        created_by: getCurrentUserEmail(),
      }
      // Add name (either custom or auto-generated)
      if (finalName) {
        groupData['name'] = finalName
      }
      // One batch, all of it or none: the solver obeys a group that is missing campers.
      const batch = pb.createBatch()
      batch.collection('locked_groups').create(groupData)
      for (const [, attendee] of joining) {
        batch.collection('locked_group_members').create({
          group: groupId, // relation to locked_groups
          attendee, // relation to attendees (PB ID)
          added_by: getCurrentUserEmail(),
        })
      }
      await batch.send()
      return groupId
    },
    onSuccess: (groupId) => {
      onGroupCreated(groupId)
      onClearPending()
      // Advance to next color and clear name
      const newNextIndex = (groups.length + 1) % GROUP_COLORS.length
      setSelectedColor(GROUP_COLORS[newNextIndex] ?? GROUP_COLORS[0])
      setGroupName('')
    },
    onError: (error: unknown) => {
      // 'User cancelled' is thrown when staff dismiss the conflict dialog —
      // it is not an error, so we suppress the toast.
      if (error instanceof Error && error.message === 'User cancelled') return
      console.error('Failed to create group:', error)
      // No answer at all (the SDK's status 0): the batch may still have been saved.
      const unanswered = (error as { status?: unknown } | null)?.status === 0
      toast.error(
        unanswered
          ? 'Lost the connection while saving. Check Friend Groups before trying again.'
          : 'Failed to create friend group'
      )
    },
    // After a failure too, so the list staff check is the real one.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.lockedGroups(scenarioId, sessionPbId, year),
      })
      void queryClient.invalidateQueries({
        queryKey: ['locked-groups-panel', scenarioId, sessionPbId, year],
      })
      void queryClient.invalidateQueries({
        queryKey: ['locked-group-members', scenarioId, sessionPbId],
      })
      void queryClient.invalidateQueries({
        queryKey: ['locked-group-members-panel', scenarioId, sessionPbId],
      })
    },
  })

  const handleCreateGroup = () => {
    if (pendingCampers.length < 2) return
    const unenrolled = pendingCampers.filter((camper) => !camper.attendee_id)
    if (unenrolled.length > 0) {
      const names = unenrolled.map(resolveCamperName).join(', ')
      toast.error(`No enrollment on file for ${names}. The group was not saved.`)
      return
    }
    createGroupMutation.mutate(
      pendingCampers.flatMap((c) => (c.attendee_id ? [[c, c.attendee_id] as const] : []))
    )
  }

  // Re-entrancy guard: ref for synchronous check (state would race with
  // React's render scheduling on rapid double-clicks), state for the
  // disabled-button re-render.
  const isAddingRef = useRef(false)
  const [isAddingToExisting, setIsAddingToExisting] = useState(false)

  const handleAddToExisting = useCallback(async () => {
    if (!selectedGroup || isAddingRef.current) return
    isAddingRef.current = true
    setIsAddingToExisting(true)
    try {
      let allSucceeded = true
      for (const camper of pendingCampers) {
        // addCamperToGroup handles conflict-confirm + toasts + invalidations,
        // takes a camper who is in off the picks, and returns false on any
        // "didn't happen" outcome (cancellation, PB failure, etc.). Only clear
        // pending if every add confirmed.
        const ok = await addCamperToGroup(camper, selectedGroup.id)
        if (!ok) allSucceeded = false
      }
      if (allSucceeded) onClearPending()
    } finally {
      isAddingRef.current = false
      setIsAddingToExisting(false)
    }
  }, [selectedGroup, pendingCampers, addCamperToGroup, onClearPending])

  // Don't show if no pending campers
  if (pendingCampers.length === 0) {
    return null
  }

  const hasValidationErrors = problems.length > 0
  const canCreate =
    pendingCampers.length >= 2 &&
    !isOverLimit &&
    !hasValidationErrors &&
    !createGroupMutation.isPending

  return (
    <Fragment>
      <ToolbarRow
        variant="bulkLock"
        data-panel="lock-action-bar"
        className={isAddMode ? 'border-l-4' : undefined}
        style={
          isAddMode && selectedGroup
            ? {
                borderLeftColor: selectedGroup.color,
                backgroundImage: `linear-gradient(${selectedGroup.color}40, ${selectedGroup.color}40)`,
              }
            : undefined
        }
      >
        {/* Left: Selection info */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <Users className="text-primary h-5 w-5" />
            <ToolbarText variant="selectedCount">
              {isAddMode && selectedGroup ? (
                <>
                  Add {pendingCampers.length} to{' '}
                  <span style={{ color: selectedGroup.color }}>
                    {selectedGroup.name || 'Unnamed Group'}
                  </span>
                </>
              ) : (
                <>
                  {pendingCampers.length} camper{pendingCampers.length !== 1 ? 's' : ''} selected
                </>
              )}
            </ToolbarText>
          </div>
          {!isAddMode && pendingCampers.length < 2 && (
            <ToolbarText variant="mutedSm">(select at least 2)</ToolbarText>
          )}
          {isOverLimit && <ToolbarText variant="dangerSm">(max {MAX_GROUP_SIZE})</ToolbarText>}
          {hasValidationErrors && (
            <ToolbarText variant="dangerLine">
              <AlertTriangle className="h-4 w-4" />
              <span>{problems[0]}</span>
            </ToolbarText>
          )}
        </div>

        {/* Right: Name input, color picker and actions */}
        <div className="flex items-center gap-3">
          {!isAddMode && (
            <>
              {/* Optional group name input - shows auto-generated name as placeholder */}
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={defaultName || 'Group name'}
                className={`${KIT_FIELD_LOOKS.groupName} w-44`}
              />

              <ToolbarDivider variant="bar" />

              {/* Inline color picker */}
              <div className="flex items-center gap-1.5">
                {GROUP_COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => setSelectedColor(color)}
                    className={clsx(
                      'h-6 w-6 rounded-full transition-all',
                      selectedColor === color && 'ring-foreground scale-110 ring-2 ring-offset-2'
                    )}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>

              <ToolbarDivider variant="bar" />
            </>
          )}

          <button onClick={onClearPending} className={BUTTON_LOOK.plainOutlineSmLockGroupAction}>
            Clear
          </button>
          {isAddMode && selectedGroup ? (
            <button
              onClick={() => void handleAddToExisting()}
              disabled={isOverLimit || hasValidationErrors || isAddingToExisting}
              className={BUTTON_LOOK.solidTextSm}
              style={{ backgroundColor: selectedGroup.color }}
            >
              <Heart className="h-4 w-4" />
              Add to group
            </button>
          ) : (
            <button
              onClick={handleCreateGroup}
              disabled={!canCreate}
              className={BUTTON_LOOK.solidBar}
            >
              <Heart className="h-4 w-4" />
              {createGroupMutation.isPending ? 'Creating...' : 'Create Group'}
            </button>
          )}
        </div>
      </ToolbarRow>
      <GroupConflictDialog
        isOpen={conflictConfirm.dialogState.isOpen}
        camperName={conflictCamperName}
        existingGroupName={conflictConfirm.dialogState.existingGroupName}
        targetGroupName={conflictConfirm.dialogState.targetGroupName}
        onConfirm={conflictConfirm.dialogState.onConfirm}
        onCancel={conflictConfirm.dialogState.onCancel}
      />
    </Fragment>
  )
}

export default LockGroupActionBar
