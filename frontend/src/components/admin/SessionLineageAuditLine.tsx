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

/**
 * One summary line with an inline Show/Hide toggle over its detail rows. Each row puts the session
 * on one line and its detail on the next, and both wrap: the Sessions card is narrow in the Sync
 * grid, and a cut-off row would hide the detail, which is the point of the list.
 */
function Expandable({
  tone,
  summary,
  rows,
}: {
  tone: string
  summary: string
  rows: Array<{ key: string; session: string; detail: string }>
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
      {open && (
        <ul className="text-muted-foreground mt-0.5 space-y-0.5 break-words">
          {rows.map((r) => (
            <li key={r.key}>
              <div>{r.session}</div>
              <div className="pl-3">{r.detail}</div>
            </li>
          ))}
        </ul>
      )}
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

  // The audit returns one finding per reason, and a session can carry two (a renamed session that
  // also inherits a season shift). The line counts sessions, so group the reasons per session.
  const unmatched = new Map<string, { year: number; name: string; reasons: string[] }>()
  for (const f of data.unreviewed) {
    const key = `${f.year}-${f.cm_id}`
    const entry = unmatched.get(key) ?? { year: f.year, name: f.name, reasons: [] }
    entry.reasons.push(REASON[f.kind])
    unmatched.set(key, entry)
  }

  return (
    <>
      {unmatched.size > 0 && (
        <Expandable
          tone={amber}
          summary={`${unmatched.size} ${plural(unmatched.size)} not yet matched to last year`}
          rows={[...unmatched].map(([key, s]) => ({
            key,
            session: `${s.year} · ${s.name}`,
            detail: s.reasons.join(', '),
          }))}
        />
      )}
      {data.length_changed.length > 0 && (
        <Expandable
          tone="text-muted-foreground"
          summary={`${data.length_changed.length} ${plural(data.length_changed.length)} changed length since last year`}
          rows={data.length_changed.map((f) => ({
            key: `${f.year}-${f.cm_id}`,
            session: `${f.year} · ${f.name}`,
            detail: `${f.prev_nights} → ${f.nights} nights`,
          }))}
        />
      )}
    </>
  )
}
