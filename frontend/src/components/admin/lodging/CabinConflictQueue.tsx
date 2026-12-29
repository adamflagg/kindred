/**
 * The cabin conflict list (OD-52, owner ruling 2026-12-08).
 *
 * An Adult Reg adult at the same Family Camp weekend as their family is on the
 * family's card, so the sync never writes their own CampMinder cabin as a
 * placement. When that cabin is not the family's at that weekend (or the
 * family has none), the sync queues a `cabin_conflict` row, and this list is
 * where staff see it. They sort it out in CampMinder and dismiss the row.
 *
 * The only action is Dismiss. It ticks the queue row and nothing else: the
 * backend's resolve hook replays nothing for this kind, so no click here can
 * write a placement. The sync closes a row on its own once CampMinder agrees.
 *
 * Modelled on `UnresolvedAliasQueue`, its sibling on this screen: the same
 * card rows, buttons and `QueryGuard` states, and the same cache tier, since
 * the sync writes these rows on its own schedule rather than through a
 * mutation here.
 */
import { KIT_BTN2 } from '../../../kit/tokens'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import toast from '../../../kit/toast'
import { EmptyPanel } from '../../../kit/States'

import { useCurrentYear } from '../../../hooks/useCurrentYear'
import {
  type CabinConflictItem,
  type CabinConflictWeekend,
  dismissCabinConflict,
  listCabinConflicts,
} from '../../../services/lodgingCrud'
import { seasonSessionNames } from '../../../utils/sessionName'
import {
  invalidateLodgingRegistryQueries,
  queryKeys,
  userDataOptions,
} from '../../../utils/queryKeys'
import { QueryGuard } from '../../../kit/QueryGuard'
import { Card } from '../../../kit/CardSurface'

const NOTHING_WAITING = 'No cabin conflicts.'

function weekendLabels(weekends: readonly CabinConflictWeekend[], year: number): string[] {
  const names = seasonSessionNames(
    weekends.map((w) => ({ name: w.name, session_type: w.sessionType })),
    'short',
    year
  )
  return weekends.map((w, i) =>
    w.name === '' ? `session ${String(w.sessionCmId)}` : (names[i] ?? w.name)
  )
}

/** The row's one sentence, in the owner's plain wording. */
function cabinConflictSentence(item: CabinConflictItem, year: number): string {
  const adult = item.adultName || `person ${String(item.personCmId)}`
  const weekends = weekendLabels(item.weekends, year).join(' and ')
  return `CampMinder has a different cabin for ${adult} than for their family at ${weekends}.`
}

export function CabinConflictQueue() {
  const queryClient = useQueryClient()
  const { currentYear } = useCurrentYear()
  // See UnresolvedAliasQueue: the year is 0 until the backend supplies it, and
  // PocketBase answers `year = 0` with an empty success, not an error.
  const yearReady = currentYear > 0
  const [dismissing, setDismissing] = useState<string | null>(null)

  const query = useQuery({
    queryKey: queryKeys.lodgingCabinConflicts(currentYear),
    ...userDataOptions,
    queryFn: () => listCabinConflicts(currentYear),
    enabled: yearReady,
  })

  const handleDismiss = async (item: CabinConflictItem) => {
    setDismissing(item.id)
    try {
      await dismissCabinConflict(item.id)
      toast.success('Dismissed')
      invalidateLodgingRegistryQueries(queryClient)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update the queue')
    } finally {
      setDismissing(null)
    }
  }

  return (
    <QueryGuard
      isLoading={query.isLoading || !yearReady}
      error={query.error}
      data={query.data}
      label="cabin conflicts"
      onRetry={() => void query.refetch()}
      emptyMessage={NOTHING_WAITING}
    >
      {(items) =>
        items.length === 0 ? (
          // QueryGuard's emptyMessage fires only on `!data`; an empty array is
          // truthy, so the settled-empty case is drawn here.
          <EmptyPanel title={NOTHING_WAITING} />
        ) : (
          <div className="flex flex-col gap-4">
            {items.map((item) => (
              <Card key={item.id} pad="4" className="flex flex-col gap-3">
                <div>
                  <p className="text-foreground text-sm font-semibold">
                    {cabinConflictSentence(item, currentYear)}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    Their cabin in CampMinder:{' '}
                    <span className="text-foreground font-mono">{item.rawValue}</span>
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    disabled={dismissing === item.id}
                    onClick={() => void handleDismiss(item)}
                    className={KIT_BTN2}
                  >
                    Dismiss
                  </button>
                </div>
              </Card>
            ))}
          </div>
        )
      }
    </QueryGuard>
  )
}
