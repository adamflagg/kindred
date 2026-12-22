/**
 * Hero header for camper detail page
 * Displays avatar, name, quick stats bar, and CampMinder link
 */
import { useLocation } from 'react-router'
import { InitialTile } from '../../kit/Avatar'
import { RecordHero, RecordHeroFact, RecordHeroLine } from '../../kit/RecordHero'
import { ExternalLink, MapPin, Calendar, Home, TreePine } from 'lucide-react'
import { CampMinderIcon } from '../icons'
import { RetiredMark } from '../../kit/RetiredMark'
import { NOT_IN_CAMPMINDER } from '../../kit/words'
import { isRetired } from '../../utils/retired'
import { StatusBadge } from '../StatusBadge'
import { getAvatarColor, getInitial } from '../../utils/avatarUtils'
import { formatAge } from '../../utils/age'
import { formatGenderFull } from '../../utils/genderUtils'
import { formatGradeName } from '../../utils/gradeUtils'
import { earliestSessionStart, getDisplayAgeForYear } from '../../utils/displayAge'
import { keepSeason } from '../../utils/programUrls'
import { sessionNameToUrl } from '../../utils/sessionUtils'
import { journeyCountLabel } from '../../utils/journeyCountLabel'
import { isQuestSessionType } from '../../utils/sessionTypePredicates'
import type { JourneyCounts } from '../../hooks/camper/types'
import type { Camper } from '../../types/app-types'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

interface HeroHeaderProps {
  camper: Camper
  enrolledCampers?: Camper[]
  currentYear: number
  location: string | null
  sessionShortName: string
  pronouns: string
  /** Additional session short names for multi-session persons */
  allSessionNames?: string[] | undefined
  /** The shared journey counts behind the count line — the same on every journey surface */
  journeyCounts: JourneyCounts
  /** True when every current-year enrollment is an adult program — adults have no grade */
  isAdultProgram?: boolean
  /**
   * The person's `retired_at` (PERSON-RETIRE, OD-08 "the mix"): set when CampMinder no longer returns them. The hero
   * then marks them under the name and drops the CampMinder link, whose page no longer exists.
   */
  retiredAt?: string | null | undefined
}

export function HeroHeader({
  camper,
  enrolledCampers,
  currentYear,
  location,
  sessionShortName,
  pronouns,
  allSessionNames,
  journeyCounts,
  isAdultProgram,
  retiredAt,
}: HeroHeaderProps) {
  const { search } = useLocation()
  const countLabel = journeyCountLabel(journeyCounts)
  // Quest option A (owner ruling 2026-09-23): only used by the
  // single-enrollment cabin/trip chip below (the multi-enrollment branch
  // computes this per enrolled camper).
  const isSingleQuest = isQuestSessionType(camper.expand?.session?.session_type)
  const gradeLabel = formatGradeName(camper.grade_name, 'long')
  return (
    <RecordHero
      back={{ to: keepSeason('/campers', search), label: 'Back to All Campers' }}
      avatar={
        <InitialTile size="hero" toneClass={getAvatarColor(camper.gender)}>
          {getInitial(camper.first_name ?? '')}
        </InitialTile>
      }
      title={
        <>
          {camper.first_name} {camper.last_name}
        </>
      }
      titleAside={<StatusBadge status={camper.attendee_status} />}
      action={
        <>
          {isRetired(retiredAt) ? (
            <span className="text-forest-200 inline-flex items-center gap-2 rounded-xl border border-dashed border-white/35 bg-white/12 px-5 py-3 text-sm font-medium">
              {NOT_IN_CAMPMINDER}
            </span>
          ) : (
            <a
              href={`https://system.campminder.com/ui/person/Record#${camper.person_cm_id}:${currentYear}`}
              target="_blank"
              rel="noopener noreferrer"
              className={BUTTON_LOOK.onHeroWhite}
            >
              <CampMinderIcon className="h-5 w-5" />
              <span className="hidden sm:inline">View in CampMinder</span>
              <span className="sm:hidden">CampMinder</span>
              <ExternalLink className="h-4 w-4 opacity-60" />
            </a>
          )}
        </>
      }
      facts={
        <>
          {location && <RecordHeroFact icon={MapPin}>{location}</RecordHeroFact>}
          {countLabel.length > 0 && <RecordHeroFact icon={TreePine}>{countLabel}</RecordHeroFact>}
          {enrolledCampers && enrolledCampers.length > 1
            ? enrolledCampers
                .filter((ec) => ec.expand?.assigned_bunk)
                .map((ec) => {
                  const isQuest = isQuestSessionType(ec.expand?.session?.session_type)
                  return (
                    // Quest option A (owner ruling 2026-09-23): CampMinder's
                    // "bunk" for a Quest enrollment is the trip name, not a
                    // cabin — no Home icon, and the text reads as the
                    // trip/group rather than housing. The board link is
                    // kept either way.
                    <RecordHeroFact
                      key={ec.id}
                      {...(isQuest ? {} : { icon: Home })}
                      to={keepSeason(
                        `/summer/session/${sessionNameToUrl(ec.expand?.session?.name ?? '')}/board`,
                        search
                      )}
                    >
                      {isQuest
                        ? `Quest · ${ec.expand?.assigned_bunk?.name}`
                        : ec.expand?.assigned_bunk?.name}
                    </RecordHeroFact>
                  )
                })
            : camper.expand?.assigned_bunk && (
                <RecordHeroFact
                  {...(isSingleQuest ? {} : { icon: Home })}
                  to={keepSeason(
                    `/summer/session/${sessionNameToUrl(camper.expand.session?.name ?? '')}/board`,
                    search
                  )}
                >
                  {isSingleQuest
                    ? `Quest · ${camper.expand.assigned_bunk.name}`
                    : camper.expand.assigned_bunk.name}
                </RecordHeroFact>
              )}
          <RecordHeroFact icon={Calendar}>
            {allSessionNames && allSessionNames.length > 1
              ? allSessionNames.join(', ')
              : sessionShortName}
          </RecordHeroFact>
        </>
      }
    >
      {camper.preferred_name &&
        camper.preferred_name.replace(/^["']|["']$/g, '') !== camper.first_name && (
          <RecordHeroLine variant="alias">
            Goes by "{camper.preferred_name.replace(/^["']|["']$/g, '')}"
          </RecordHeroLine>
        )}
      <RecordHeroLine variant="info">
        {formatGenderFull(camper.gender)} • {pronouns} •{' '}
        {formatAge(
          getDisplayAgeForYear(
            camper,
            currentYear,
            // No board session in context: a past year reads the age at
            // the earliest enrolled session start (ruling 2026-09-24).
            earliestSessionStart((enrolledCampers ?? []).map((c) => c.expand?.session))
          ) ?? 0
        )}
        {/* Adults have no grade. */}
        {isAdultProgram || !gradeLabel ? null : ` • ${gradeLabel}`}
      </RecordHeroLine>
      {isRetired(retiredAt) && (
        <div className="mt-2">
          <RetiredMark retiredAt={retiredAt} dark />
        </div>
      )}
    </RecordHero>
  )
}

export default HeroHeader
