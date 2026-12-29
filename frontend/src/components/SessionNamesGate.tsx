import { useQuery } from '@tanstack/react-query'
import { Outlet } from 'react-router'

import { FullPageSpinner } from '../kit/States'
import { pb } from '../lib/pocketbase'
import { queryKeys } from '../utils/queryKeys'
import { setSessionNames, type SessionNamesRow } from '../utils/sessionNameBook'

/**
 * Holds every page until the names staff gave the sessions are read, every season's in one read, so `sessionName` can
 * print one anywhere, a file or a picture included. Sessions CampMinder no longer returns are read too: an old page
 * still names them. When the read fails the pages open all the same, with the names they would print without it.
 */
export function SessionNamesGate() {
  const { isPending } = useQuery({
    queryKey: queryKeys.campSessionGivenNames(),
    queryFn: async () => {
      const rows = await pb.collection('camp_sessions').getFullList<SessionNamesRow>({
        fields: 'year,cm_id,name,session_type,parent_id,short_name,tiny_name',
      })
      setSessionNames(rows)
      return rows
    },
  })
  return isPending ? <FullPageSpinner /> : <Outlet />
}
