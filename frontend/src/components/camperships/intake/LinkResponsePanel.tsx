import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'

import { useAidLinkCandidates } from '../../../hooks/camperships/useAidFormResponses'
import { useAidSessionRecords } from '../../../hooks/camperships/useAidSessionNames'
import { useApiWithAuth } from '../../../hooks/useApiWithAuth'
import { fetchAidLinkCandidates } from '../../../services/camperships/aidApi'
import { queryKeys } from '../../../utils/queryKeys'
import { KIT_AMBER_NOTE, KIT_POPEN_META } from '../../../kit/tokens'
import { sessionIndex, type SessionIndex } from './intakeModel'
import type {
  FormResponseOut,
  IntakeSessionOut,
  LinkCandidateOut,
  LinkRequestOut,
} from './intakeTypes'
import type { Holder } from './linkedForm'
import { LinkResponseEditor } from './LinkResponseEditor'

/**
 * Link… opened on a response (adult aid form design §5; mock v2 steps 7–10, 19): its own read first, the only one that
 * carries the respondent email and each candidate's birthdate and email, then the editor. "Someone else" searches the
 * season's registrations through the same read, cached under the intake prefix like every Form intake read.
 */
export function LinkResponsePanel({
  response,
  year,
  names,
  onLink,
  onCancel,
  held = null,
}: {
  response: FormResponseOut
  year: number
  names: SessionIndex
  onLink: (
    personCmId: number,
    requestSessions: readonly number[],
    has?: LinkRequestOut
  ) => Promise<unknown>
  onCancel: () => void
  /** On a form already linked: the person it comes off (Link to Someone Else…). */
  held?: Holder | null
}) {
  const read = useAidLinkCandidates(response.id)
  const queryClient = useQueryClient()
  const { fetchWithAuth } = useApiWithAuth()
  // A person offered or found may be registered for a weekend no Form intake row names, so each read brings its own.
  const [foundSessions, setFoundSessions] = useState<readonly IntakeSessionOut[]>([])
  const readSessions = read.data?.sessions
  const season = useAidSessionRecords(year)
  const known = useMemo<SessionIndex>(
    () =>
      new Map([
        ...names,
        ...sessionIndex([...(readSessions ?? []), ...foundSessions], year, season?.values()),
      ]),
    [names, readSessions, foundSessions, season, year]
  )
  const search = useCallback(
    async (q: string): Promise<readonly LinkCandidateOut[]> => {
      const found = await queryClient.fetchQuery({
        queryKey: queryKeys.aidIntakeLinkCandidates(year, response.id, q),
        queryFn: () => fetchAidLinkCandidates(fetchWithAuth, year, response.id, q),
      })
      setFoundSessions((before) => [...before, ...(found.sessions ?? [])])
      return found.candidates ?? []
    },
    [queryClient, fetchWithAuth, year, response.id]
  )
  if (read.isLoading) return <p className={`${KIT_POPEN_META} mt-2`}>Reading who it matches…</p>
  if (read.data === undefined)
    return (
      <p className={`${KIT_AMBER_NOTE} mt-2`}>
        {read.error instanceof Error
          ? read.error.message
          : "Couldn't read who the response matches"}
      </p>
    )
  return (
    <LinkResponseEditor
      response={response}
      link={read.data}
      year={year}
      names={known}
      onLink={onLink}
      onCancel={onCancel}
      search={search}
      held={held}
    />
  )
}
