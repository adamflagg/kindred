/** Asks again for every read on screen whose last try failed: what Try again does on a page made of many reads. */
import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

export function useRetryFailedReads(): () => void {
  const client = useQueryClient()
  return useCallback(
    () =>
      void client.refetchQueries({
        type: 'active',
        predicate: (query) => query.state.status === 'error',
      }),
    [client]
  )
}
