import { useState } from 'react'

import {
  useSessionLineageAudit,
  type SessionLineageFindingKind,
} from '../../hooks/useSessionLineageAudit'

const REASON: Record<SessionLineageFindingKind, string> = {
  unreviewed_new_id: 'new session',
  unreviewed_renamed: 'renamed',
  unreviewed_type_changed: 'program type changed',
  unreviewed_inherited_offset: 'carries a winter-retreat season shift',
}

function plural(n: number): string {
  return n === 1 ? 'session' : 'sessions'
}

/** One summary line with an inline Show/Hide toggle over its detail rows. */
function Expandable({
  tone,
  summary,
  rows,
}: {
  tone: string
  summary: string
  rows: Array<{ key: string; text: string }>
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="text-xs">
      <div className={tone}>
        {summary}{' '}
        <button
          type="button"
          className="text-forest-600 dark:text-forest-400 underline"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open &&
        rows.map((r) => (
          <div key={r.key} className="text-muted-foreground truncate">
            {r.text}
          </div>
        ))}
    </div>
  )
}

/**
 * The Sessions card's matching-audit lines: sessions not yet matched to last year, and sessions
 * whose length changed. Renders nothing when there is nothing to say (or while loading).
 */
export function SessionLineageAuditLine() {
  const { data } = useSessionLineageAudit()
  if (!data) return null

  const amber = 'font-medium text-amber-600 dark:text-amber-400'
  if (!data.loaded) {
    return (
      <div className={`text-xs ${amber}`}>
        Session matching list not loaded — renamed sessions will read as new in year-over-year
        reports.
      </div>
    )
  }
  if (data.unreviewed.length === 0 && data.length_changed.length === 0) return null

  return (
    <>
      {data.unreviewed.length > 0 && (
        <Expandable
          tone={amber}
          summary={`${data.unreviewed.length} ${plural(data.unreviewed.length)} not yet matched to last year`}
          rows={data.unreviewed.map((f) => ({
            key: `${f.year}-${f.cm_id}-${f.kind}`,
            text: `${f.year} · ${f.name} — ${REASON[f.kind]}`,
          }))}
        />
      )}
      {data.length_changed.length > 0 && (
        <Expandable
          tone="text-muted-foreground"
          summary={`${data.length_changed.length} ${plural(data.length_changed.length)} changed length since last year`}
          rows={data.length_changed.map((f) => ({
            key: `${f.year}-${f.cm_id}`,
            text: `${f.year} · ${f.name} — ${f.prev_nights} → ${f.nights} nights`,
          }))}
        />
      )}
    </>
  )
}
