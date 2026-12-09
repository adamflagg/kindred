/**
 * A registration's CampMinder status as one small mark before a session's name (design-language rule 27; Form intake
 * B3, owner 2026-12-08): ✓ enrolled, WL waitlisted, ✕ cancelled, withdrawn or no longer registered. Its words and
 * dresses live in `regStatus.ts`.
 */
import { REG_STATUS_GLYPH, REG_STATUS_MARK, type RegStatus } from './regStatus'

export function RegStatusMark({ status, title }: { status: RegStatus; title: string }) {
  return (
    <span className={REG_STATUS_MARK[status]} title={title}>
      {REG_STATUS_GLYPH[status]}
    </span>
  )
}
