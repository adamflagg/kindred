import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useYear } from '../hooks/useCurrentYear'
import { useSyncStatusAPI } from '../hooks/useSyncStatusAPI'
import { LoadError } from '../kit/QueryGuard'
import { PageSkeleton } from '../kit/States'
import { queryKeys } from '../utils/queryKeys'
import { isRefusal } from '../utils/queryRetry'

/** How long the page only shows that it is loading. A restart shorter than this passes without an error. */
const QUIET_MS = 6000

/** How long a request may go without any answer before it is given up on and sent again. */
const HUNG_MS = 10_000

/**
 * Holds a page back until the season is known. Every page is about one season, so one drawn without it says "0 weekends"
 * or "No sessions found" as if that were the answer. The season read keeps asking by itself (`useSyncStatusAPI`), so the
 * page fills in when the server is back.
 */
export function SeasonGate({ children }: { children: ReactNode }) {
  return useYear() > 0 ? <>{children}</> : <SeasonWait />
}

function SeasonWait() {
  const queryClient = useQueryClient()
  const { data, error, isFetching, refetch } = useSyncStatusAPI()
  const [isLate, setIsLate] = useState(false)
  const [presses, setPresses] = useState(0)
  const [asks, setAsks] = useState(0)

  // Drops the request in flight first. A restart can leave one hanging, and `refetch` alone would only join it.
  const askNow = () => {
    setAsks((n) => n + 1)
    void queryClient
      .cancelQueries({ queryKey: queryKeys.syncStatus(), exact: true })
      .then(() => refetch())
  }
  const onHung = useEffectEvent(askNow)

  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), QUIET_MS)
    return () => clearTimeout(timer)
  }, [presses])

  // The season read asks again after a failure, and a hanging request never fails.
  useEffect(() => {
    if (!isFetching) return
    const timer = setTimeout(() => onHung(), HUNG_MS)
    return () => clearTimeout(timer)
  }, [isFetching, asks])

  const isRefused = Boolean(error && isRefusal(error))
  if (!isRefused && !isLate) return <PageSkeleton />

  // `null` is a 401: the read is not repeated, and the page is on its way to sign in.
  const why = isRefused
    ? 'the server refused the request.'
    : data === null && !error
      ? 'you may need to sign in again.'
      : "the server isn't answering yet. This page keeps asking and fills in by itself."
  return (
    <LoadError
      label="season"
      error={new Error(why)}
      onRetry={() => {
        setIsLate(false)
        setPresses((n) => n + 1)
        askNow()
      }}
    />
  )
}
