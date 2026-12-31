/**
 * Analytics › Today › Newly enrolled (#3207 PR 8; decisions 37, 40): the last 7 days by Enrolled on, one
 * line per camper per day ("+N more" opens the rest on click), at most 6 lines, newest first. The footer's
 * "+N joined waitlists" counts campers who joined a waitlist in the same window: the day the sync first saw them waitlisted, or their registration day when they were waitlisted before the first sync saw them (OQ-122). With no enrollment lines, a one-line empty state stands in for the list and the Enrolled on header. "View all"
 * opens the drill-down at Rows: Enrollments for the same window. The card folds away when it is empty.
 */
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { keepSeason } from '../../../utils/programUrls'
import { DefRef } from '../../../kit/DefinitionNotes'
import { formatShortDate } from '../../../kit/dates'
import { KIT_LINK_SM, KIT_SMALL } from '../../../kit/tokens'
import { StatusPill } from '../../../kit/Pills'
import { formatCount } from '../../../utils/numberFormat'
import { listedSessionName } from '../../../utils/sessionName'
import { DELTA_INK } from '../../../utils/deltaTokens'
import type { ApiRecentSignupLine, ApiRecentSignups } from '../../../types/api-types'
import { Card, CardHead } from '../../../kit/CardSurface'

function displayName(line: ApiRecentSignupLine): string {
  // An empty preferred name falls back to the first name, so `||`, not `??`
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  return `${line.preferred_name || line.first_name} ${line.last_name}`.trim()
}

export function RecentSignupsCard({
  data,
  note,
  onViewAll,
}: {
  data: ApiRecentSignups
  note: number | undefined
  onViewAll: () => void
}) {
  const { search } = useLocation()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const hasLines = data.lines.length > 0
  // An all-gender cabin may have no number: a bare "AG" names no session, so its full name stays
  const short = (name: string) => {
    const listed = listedSessionName(name, data.session_types ?? {}, data.year)
    return /^AG( \(|$)/.test(listed) ? name : listed
  }

  return (
    <Card as="section" surface="flat" className="overflow-hidden" testId="today-recent">
      <CardHead
        title={
          <>
            Newly enrolled
            {note !== undefined && <DefRef n={note} />}
          </>
        }
        meta="last 7 days"
        right={
          hasLines && <span className={`${KIT_SMALL} ml-auto whitespace-nowrap`}>Enrolled on</span>
        }
      />
      {!hasLines && (
        <p className={`${KIT_SMALL} px-3.5 pt-1 pb-1.5`}>No new enrollments in the last 7 days</p>
      )}
      {hasLines && (
        <ul className="flex flex-col px-3.5 pt-0.5 pb-1">
          {data.lines.map((line) => {
            const key = `${String(line.person_id)}-${line.day}`
            const isOpen = open.has(key)
            const sessions = line.sessions.map(short)
            const more = sessions.length - 1
            const name = (
              <Link
                to={keepSeason(`/camper/${String(line.person_id)}`, search)}
                className="text-foreground font-semibold hover:underline"
              >
                {displayName(line)}
              </Link>
            )
            return (
              <li
                key={key}
                className="border-border grid items-baseline gap-x-2 border-b border-dashed py-1 text-[13.5px] leading-[17px] last:border-b-0"
                style={{ gridTemplateColumns: '18px minmax(0,1fr) auto 44px' }}
              >
                <span className={`text-center font-bold ${DELTA_INK.good}`}>＋</span>
                {isOpen ? (
                  <span className="min-w-0">
                    {name} · {sessions.join(', ')}{' '}
                    <button
                      type="button"
                      data-app-chrome
                      className={`${KIT_LINK_SM} cursor-pointer`}
                      onClick={() => toggle(key)}
                    >
                      less
                    </button>
                  </span>
                ) : (
                  <span className="flex min-w-0 items-baseline gap-1">
                    <span className="min-w-0 truncate">
                      {name} · {sessions[0]}
                    </span>
                    {more > 0 && (
                      <button
                        type="button"
                        className={`${KIT_LINK_SM} flex-none cursor-pointer whitespace-nowrap`}
                        onClick={() => toggle(key)}
                      >
                        +{more} more
                      </button>
                    )}
                  </span>
                )}
                <span>
                  {line.is_new ? (
                    <StatusPill tone="sky">new</StatusPill>
                  ) : line.is_second ? (
                    <StatusPill tone="muted">2nd</StatusPill>
                  ) : null}
                </span>
                <span className={`${KIT_SMALL} text-right whitespace-nowrap tabular-nums`}>
                  {line.day === data.today ? 'today' : formatShortDate(line.day)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      <div
        data-app-chrome
        className="border-border flex items-baseline gap-2 border-t px-3.5 py-1.5"
      >
        {data.waitlist_joins > 0 && (
          <span className={`${KIT_SMALL} tabular-nums`}>
            +{formatCount(data.waitlist_joins)} joined{' '}
            {data.waitlist_joins === 1 ? 'a waitlist' : 'waitlists'}
          </span>
        )}
        {data.enrollments > 0 && (
          <button
            type="button"
            className={`${KIT_LINK_SM} ml-auto cursor-pointer whitespace-nowrap`}
            onClick={onViewAll}
          >
            View all {formatCount(data.enrollments)}{' '}
            {data.enrollments === 1 ? 'enrollment' : 'enrollments'} ›
          </button>
        )}
      </div>
    </Card>
  )
}
