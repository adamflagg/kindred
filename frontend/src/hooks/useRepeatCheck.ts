import { useCallback, useState } from 'react'

import { toast } from '../kit/toast'
import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { findRepeatedRequest } from '../utils/requestRepeats'
import { useStillShown } from './useStillShown'

type Updates = Partial<BunkRequestsResponse>

/** An edit that would repeat another request, held until staff say what to do (`RepeatedRequestDialog`). */
export interface HeldEdit {
  request: BunkRequestsResponse
  updates: Updates
  existing: BunkRequestsResponse
}

/**
 * Saves an edit of a request, unless its new camper or kind makes it the same as another of the camper's requests:
 * then it is held and nothing is saved. `scope` names whose requests are on screen: the question never outlives it.
 */
export function useRepeatCheck(
  save: (edit: { id: string; request: BunkRequestsResponse; updates: Updates }) => void,
  scope: string
) {
  const [held, setHeld] = useState<HeldEdit | null>(null)
  const stillShown = useStillShown(scope)

  const [heldScope, setHeldScope] = useState(scope)
  if (scope !== heldScope) {
    setHeldScope(scope)
    setHeld(null)
  }

  const update = useCallback(
    async (request: BunkRequestsResponse, updates: Updates) => {
      if (updates.requestee_id !== undefined || updates.request_type !== undefined) {
        try {
          const existing = await findRepeatedRequest({
            requestId: request.id,
            requesterId: request.requester_id,
            // A cleared camper is null: nobody, not the one before.
            requesteeId: 'requestee_id' in updates ? updates.requestee_id : request.requestee_id,
            type: updates.request_type ?? request.request_type,
            sessionId: request.session_id,
            year: request.year,
            sourceField: request.source_field,
          })
          if (existing && !stillShown()) {
            // Staff moved on, so there is nobody to ask.
            toast.error('Not saved: this camper already has the same request.')
            return
          }
          if (existing) {
            setHeld({ request, updates, existing })
            return
          }
        } catch (error) {
          // Not known to be the only one, so not saved.
          console.error('Failed to look for a repeated request', request.id, error)
          toast.error('Failed to update request')
          return
        }
      }
      save({ id: request.id, request, updates })
    },
    [save, stillShown]
  )

  const cancel = useCallback(() => setHeld(null), [])

  const proceed = useCallback(() => {
    if (!held) return
    save({ id: held.request.id, request: held.request, updates: held.updates })
    setHeld(null)
  }, [held, save])

  return { held, update, cancel, proceed }
}
