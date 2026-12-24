/**
 * The parts of a person's side panel that read the same whoever the person is: the summer board's camper
 * (`CamperDetailsPanel`, where these came from unchanged), an adult weekend's guest
 * (`weekend/GuestDetailsPanel`, kindred#2754) and Family Camp's panel (`weekend/FamilyDetailsPanel`,
 * kindred#2756).
 */
import { ExternalLink, TreePine } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { Chip } from '../../kit/Chip'
import { DisclosureButton } from '../../kit/Disclosure'
import { DISCLOSURE_TONE } from '../../kit/kitStyles'
import { PanelFoot, PanelHeadSubject } from '../../kit/PanelHead'
import { LoadingBlock, StateLine } from '../../kit/States'
import { TimelineGrid, type TimelineRow } from '../../kit/Timeline'
import { NOT_IN_CAMPMINDER } from '../../kit/words'
import { getAvatarColor, getInitial } from '../../utils/avatarUtils'
import { genderChipTone, getGenderCategory } from '../../utils/genderUtils'
import { isRetired } from '../../utils/retired'
import { CampMinderIcon } from '../icons'
import { journeyDisplayState } from './journeyRowModel'

/** `Anna Lise`, `anna lise` and `AnnaLise` are one name. */
const sameNameKey = (name: string) => name.replace(/\s/g, '').toLowerCase()

/**
 * `Samuel "Sam" Rivera`: the nickname in italics, only when it differs from the first name in more than
 * capitals and spaces.
 */
export function PersonPanelName({
  first,
  preferred,
  last,
}: {
  first: string | undefined
  preferred: string | undefined
  last: string | undefined
}) {
  const nickname = (preferred ?? '').trim().replace(/^["']|["']$/g, '')
  const isShown = nickname !== '' && sameNameKey(nickname) !== sameNameKey(first ?? '')
  return (
    <>
      {first}
      {isShown ? <span className="font-normal text-white/90 italic"> "{nickname}" </span> : ' '}
      {last}
    </>
  )
}

/** The slide-in panel's forest head: tile, name, the line of facts under it, then the gender identity. */
export function PersonPanelHead({
  first,
  preferred,
  last,
  gender,
  badge,
  facts,
  genderIdentity,
  onClose,
  children,
}: {
  first: string | undefined
  preferred: string | undefined
  last: string | undefined
  /** CampMinder's sex code, for the tile's colour. */
  gender: string | undefined
  /** After the name. */
  badge?: ReactNode
  /** Printed as given, with dots between: drop a blank one before passing it. */
  facts: readonly string[]
  /** '' draws no chip. */
  genderIdentity: string
  onClose: () => void
  /** Lines between the facts and the gender identity. */
  children?: ReactNode
}) {
  return (
    <PanelHeadSubject
      letter={getInitial(first)}
      tileToneClass={getAvatarColor(gender)}
      name={<PersonPanelName first={first} preferred={preferred} last={last} />}
      badge={badge}
      facts={facts}
      onClose={onClose}
    >
      {children}
      {genderIdentity !== '' && (
        <div className="mt-2">
          <Chip
            shape="full-2x1-xs-m+f+backdrop-blur-sm+bg-opacity-20"
            tone={genderChipTone(getGenderCategory(genderIdentity))}
          >
            {genderIdentity}
          </Chip>
        </div>
      )}
    </PanelHeadSubject>
  )
}

/**
 * The journey section every side panel shares, in the sidebar's compact rows: a camper's, an adult
 * guest's, and a household's Family Camp years. ROWS FIRST (Q8, owner 2026-09-22 late): the current year
 * can be here before the prior years are, and shows at once. The section stays through loading and error,
 * or their lines would have nowhere to go; with nothing to say it is left out.
 */
export function CampJourneySection({
  title = 'Camp Journey',
  countLine = '',
  emptyText,
  testId,
  rows,
  isLoading,
  error,
  note,
  open,
  onToggle,
}: {
  title?: string
  /** "3 family weekends", over the rows: for a panel whose strip cannot hold it. '' draws none. */
  countLine?: string
  /** What to say with no rows. Without it the section is left out. */
  emptyText?: string
  testId?: string
  /** This year's included. A person's are `journeyRowsFromHistory`, the camper record's own. */
  rows: readonly TimelineRow[]
  isLoading: boolean
  error: Error | null
  /** The count in the header's badge; no badge without one. */
  note: number | undefined
  open: boolean
  onToggle: () => void
}) {
  const state = journeyDisplayState(rows.length, isLoading, error)
  if (state === 'empty' && emptyText === undefined) return null
  return (
    <section data-testid={testId}>
      <DisclosureButton
        variant="accent"
        open={open}
        onToggle={onToggle}
        title={title}
        icon={TreePine}
        note={note}
        toneClass={DISCLOSURE_TONE.forest}
      />
      {open &&
        (state === 'rows' ? (
          <div className="mt-2">
            {countLine !== '' && (
              <StateLine tone="mutedXs" className="mb-2">
                {countLine}
              </StateLine>
            )}
            <TimelineGrid rows={rows} variant="compact" />
            {/* A failed prior-year read still says so (CR #1), under the rows it could not complete. */}
            {error !== null && !isLoading && (
              <StateLine tone="red500Sm" className="mt-2 text-center">
                Couldn't load past years
              </StateLine>
            )}
          </div>
        ) : state === 'loading' ? (
          <LoadingBlock variant="panel" className="mt-2">
            Loading...
          </LoadingBlock>
        ) : state === 'empty' ? (
          <StateLine tone="mutedSm" className="mt-2">
            {emptyText}
          </StateLine>
        ) : (
          <div className="mt-2 py-4 text-center">
            <StateLine tone="red500Sm">Couldn't load past years</StateLine>
          </div>
        ))}
    </section>
  )
}

/** Full Details (the camper record, in a new tab), CampMinder, and Close. */
export function PersonPanelFooter({
  recordUrl,
  personCmId,
  year,
  retiredAt,
  embedded = false,
  onClose,
}: {
  recordUrl: string
  personCmId: number
  year: number
  retiredAt: string | undefined
  /** Set inside a page rather than slid over one: no bar, and no Close. */
  embedded?: boolean
  onClose: () => void
}) {
  const links = (
    <div className="flex gap-2">
      <Link
        to={recordUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`${BUTTON_LOOK.lodgeSecondaryCentered} flex-1`}
      >
        Full Details
        <ExternalLink className="h-3 w-3 opacity-60" />
      </Link>
      {/* A person CampMinder no longer returns has no CampMinder page: a plain label instead (OD-08 mock). */}
      {isRetired(retiredAt) ? (
        <span className="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-xl border border-dashed py-2 text-sm font-medium">
          {NOT_IN_CAMPMINDER}
        </span>
      ) : (
        <a
          href={`https://system.campminder.com/ui/person/Record#${personCmId}:${year}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`${BUTTON_LOOK.lodgePrimaryCentered} flex-1`}
        >
          <CampMinderIcon className="h-4 w-4" />
          <span>CampMinder</span>
          <ExternalLink className="h-3 w-3 opacity-60" />
        </a>
      )}
    </div>
  )
  if (embedded) return <div className="space-y-2 px-4 pt-3 pb-4">{links}</div>
  return <PanelFoot onClose={onClose}>{links}</PanelFoot>
}
