/**
 * Sidebar panel showing enrolled siblings with links
 */
import { InitialTile } from '../../kit/Avatar'
import { Fragment } from 'react'
import { Link, useLocation } from 'react-router'
import { keepSeason } from '../../utils/programUrls'
import { Users, Home, Calendar, ChevronRight } from 'lucide-react'
import { getAvatarColor, getInitial } from '../../utils/avatarUtils'
import { formatAge } from '../../utils/age'
import { sessionName } from '../../utils/sessionName'
import { getDisplayAgeForYear } from '../../utils/displayAge'
import { formatGradeName } from '../../utils/gradeUtils'
import { StatusBadge } from '../StatusBadge'
import { useYear } from '../../hooks/useCurrentYear'
import type { SiblingWithEnrollment } from '../../hooks/camper/types'
import { LoadError } from '../../kit/QueryGuard'
import { EmptyPanel, LoadingBlock } from '../../kit/States'
import { Card, PanelBand } from '../../kit/CardSurface'

interface SiblingsPanelProps {
  siblings: SiblingWithEnrollment[]
  isLoading: boolean
  error: Error | null
  onRetry?: () => void
  title?: 'Siblings' | 'Household'
  /**
   * The year the record is showing — can be a journey link's `?year=`, not
   * the app's global year. Defaults to the global year.
   */
  viewingYear?: number | undefined
}

export function SiblingsPanel({
  siblings,
  isLoading,
  error,
  onRetry,
  title = 'Siblings',
  viewingYear: viewingYearProp,
}: SiblingsPanelProps) {
  const { search } = useLocation()
  const globalYear = useYear()
  const viewingYear = viewingYearProp ?? globalYear

  return (
    <Card surface="panel" className="overflow-hidden">
      <PanelBand tone="pink" icon={<Users className="h-5 w-5" />} title={title} />
      <div className="p-5">
        {isLoading ? (
          <LoadingBlock>Loading...</LoadingBlock>
        ) : error ? (
          <LoadError frame={false} label={title.toLowerCase()} error={error} onRetry={onRetry} />
        ) : siblings.length > 0 ? (
          <div className="space-y-3">
            {siblings.map((sibling) => (
              <Link
                key={sibling.id}
                to={keepSeason(`/camper/${sibling.cm_id}`, search)}
                className="bg-muted/30 hover:bg-muted/50 hover:border-border group flex items-center gap-3 rounded-xl border border-transparent p-3 transition-all"
              >
                {/* Sibling avatar */}
                <InitialTile size="sibling" toneClass={getAvatarColor(sibling.gender || '')}>
                  {getInitial(sibling.first_name)}
                </InitialTile>

                {/* Sibling info */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-foreground group-hover:text-forest-700 dark:group-hover:text-forest-300 truncate text-sm font-medium transition-colors">
                      {sibling.preferred_name || sibling.first_name} {sibling.last_name}
                    </span>
                    <StatusBadge status={sibling.attendeeStatus} />
                  </div>
                  <div className="text-muted-foreground mt-0.5 text-xs">
                    {(() => {
                      const age = getDisplayAgeForYear(
                        sibling,
                        viewingYear,
                        sibling.earliestSessionStart
                      )
                      // The grade in the short style ("K", "Pre-K", "5th"), bare
                      // like the age; none without a grade name -- kindred#2779.
                      const parts = [
                        age !== null ? formatAge(age) : null,
                        formatGradeName(sibling.grade_name, 'short'),
                      ].filter((part): part is string => part !== null)
                      return parts.join(' • ')
                    })()}
                  </div>
                  {/* Owner ruling 2026-09-22 ("P3"): a session and its OWN
                      cabin get no separator between them — only a
                      transition to a DIFFERENT program does, and that
                      separator is a vertical bar, never a dot. A dot for
                      both left the cabin's owning program ambiguous once
                      more than one program was on the line
                      ("Session 3 • 🏠 B-7 • Family Camp 1"). */}
                  <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1 text-xs">
                    {sibling.session && (
                      <>
                        <Calendar className="h-3 w-3" />
                        <span>
                          {sessionName(sibling.session.name, sibling.session.session_type, 'title')}
                        </span>
                      </>
                    )}
                    {sibling.bunkName && (
                      <>
                        <Home className="h-3 w-3" />
                        <span>{sibling.bunkName}</span>
                      </>
                    )}
                    {sibling.additionalSessions?.map((s, idx) => (
                      <Fragment key={`${s.name}-${String(idx)}`}>
                        <span className="text-border mx-1">|</span>
                        <span>{sessionName(s.name, s.session_type, 'title')}</span>
                      </Fragment>
                    ))}
                  </div>
                </div>

                {/* Arrow */}
                <ChevronRight className="text-muted-foreground group-hover:text-forest-600 h-4 w-4 flex-shrink-0 transition-colors" />
              </Link>
            ))}
          </div>
        ) : (
          <EmptyPanel
            frame={false}
            icon={Users}
            title={
              title === 'Household'
                ? 'No one else in this household is enrolled'
                : 'No siblings found'
            }
          />
        )}
      </div>
    </Card>
  )
}

export default SiblingsPanel
