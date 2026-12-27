import { useCallback, useState } from 'react'

/** What a board takes so its page can open the corner queue (`FloatingQueueBadge`) from the figures beside the tabs. */
export interface QueueOpenProps {
  /** Whether the list of people still to place is open. Left out, the board keeps that itself. */
  queueOpen?: boolean
  onQueueOpenChange?: (open: boolean) => void
}

/** The queue's open state: the page's where it is passed, the board's own where it is not. */
export function useQueueOpen({
  queueOpen,
  onQueueOpenChange,
}: QueueOpenProps): readonly [boolean, (open: boolean) => void] {
  const [own, setOwn] = useState(false)
  const change = useCallback(
    (open: boolean) => {
      setOwn(open)
      onQueueOpenChange?.(open)
    },
    [onQueueOpenChange]
  )
  return [queueOpen ?? own, change]
}
