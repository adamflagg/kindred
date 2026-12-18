import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import Modal from '../../kit/Modal'
import { useApiWithAuth } from '../../hooks/useApiWithAuth'
import {
  fetchSessionUploadChanges,
  type UploadChangeRow,
} from '../../services/sessionUploadChanges'
import { queryKeys } from '../../utils/queryKeys'
import { LoadingBlock, StateLine } from '../../kit/States'
import { Chip } from '../../kit/Chip'

interface Props {
  /** Always-mounted by the chip (kindred#2529) so the exit fade can play. */
  isOpen: boolean
  runId: string
  sessionCmIds: number[]
  sessionName: string
  onClose: () => void
}

function isReview(r: UploadChangeRow): boolean {
  // debug_pipeline_summary.final_status is stored UPPERCASE ("PENDING",
  // "RESOLVED", …) by orchestrator convention; normalize so the case-sensitive
  // comparison can't silently mislabel every pending row as auto-matched.
  return r.final_status.toUpperCase() === 'PENDING'
}

export default function SessionUploadChangesModal({
  isOpen,
  runId,
  sessionCmIds,
  sessionName,
  onClose,
}: Props) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.sessionUploadChanges(runId, sessionCmIds),
    queryFn: () => fetchSessionUploadChanges(runId, sessionCmIds, fetchWithAuth),
    // isOpen gates the fetch because this dialog is now mounted for the whole
    // life of its chip (kindred#2529) — without it, the chip's page would
    // fetch upload changes on mount whether the dialog was ever opened.
    enabled: isOpen && !isAuthLoading,
  })

  // Memoized because this component is now mounted for the life of its chip
  // (kindred#2529) — without it the grouping re-ran on every parent render,
  // closed or not (frontend/CLAUDE.md, "Derived values in page components").
  // The `?? []` lives INSIDE the memo: a `data: rows = []` default mints a
  // fresh array on every undefined render — the whole mounted-closed
  // lifetime — and defeats the dependency (#2539 scan round 2, and the same
  // trap frontend/CLAUDE.md documents).
  const groups = useMemo(() => {
    const rows = data ?? []
    const byCamper = new Map<number, { name: string; rows: UploadChangeRow[] }>()
    for (const r of rows) {
      const g = byCamper.get(r.requester_cm_id) ?? { name: r.requester_name, rows: [] }
      g.rows.push(r)
      byCamper.set(r.requester_cm_id, g)
    }
    return [...byCamper.entries()]
      .map(([cmId, g]) => ({ cmId, ...g }))
      .sort((a, b) => {
        const ar = a.rows.some(isReview) ? 0 : 1
        const br = b.rows.some(isReview) ? 0 : 1
        return ar - br
      })
  }, [data])

  const isEmpty = !isLoading && !isError && groups.length === 0

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`What's new — ${sessionName}`}
      size="md"
      scrollable
    >
      {isLoading && <LoadingBlock variant="modal">Loading…</LoadingBlock>}
      {isError && (
        <StateLine tone="destructiveSm" className="py-4">
          Couldn't load upload changes.
        </StateLine>
      )}
      {isEmpty && (
        <StateLine tone="mutedSm" className="py-4">
          No new requests for this session.
        </StateLine>
      )}
      {!isLoading &&
        !isError &&
        groups.map((g) => (
          <div key={g.cmId} className="mt-3">
            <div data-testid="camper-group-name" className="text-sm font-bold">
              {g.name}
            </div>
            {g.rows.map((r, i) => (
              <div
                key={i}
                className="border-border/60 dark:border-border/40 flex items-center gap-2 border-b py-1.5 pl-6 text-sm"
              >
                <span className="flex-1">
                  {r.target_name} · {r.request_type}
                </span>
                {isReview(r) ? (
                  <Chip
                    shape="full-2x0-xs-b+border"
                    tone="amber-50.amber-700.b-amber-200.d-amber-900_30.amber-300"
                  >
                    ⚠ needs review
                  </Chip>
                ) : (
                  <Chip
                    shape="full-2x0-xs-b+border"
                    tone="emerald-50.emerald-700.b-emerald-200.d-emerald-900_30.emerald-300"
                  >
                    ✓ auto-matched
                  </Chip>
                )}
              </div>
            ))}
          </div>
        ))}
    </Modal>
  )
}
