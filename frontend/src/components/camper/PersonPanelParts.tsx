/**
 * The parts of a person's side panel that read the same whoever the person is: the summer board's camper
 * (`CamperDetailsPanel`, where these came from unchanged) and an adult weekend's guest
 * (`weekend/GuestDetailsPanel`, kindred#2754).
 */
import { ExternalLink, TreePine, X } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'

import { InitialTile } from '../../kit/Avatar'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { Chip } from '../../kit/Chip'
import { DisclosureButton } from '../../kit/Disclosure'
import { DISCLOSURE_TONE } from '../../kit/kitStyles'
import { PanelHeadFrame } from '../../kit/PanelHead'
import { LoadingBlock, StateLine } from '../../kit/States'
import { TimelineGrid, type TimelineRow } from '../../kit/Timeline'
import { NOT_IN_CAMPMINDER } from '../../kit/words'
import { getAvatarColor, getInitial } from '../../utils/avatarUtils'
import { genderChipTone, getGenderCategory } from '../../utils/genderUtils'
import { isRetired } from '../../utils/retired'
import { CampMinderIcon } from '../icons'
import { journeyDisplayState } from './journeyRowModel'

/** `Samuel "Sam" Rivera`: the nickname in italics, only when it differs from the first name. */
export function PersonPanelName({
  first,
  preferred,
  last,
}: {
  first: string | undefined
  preferred: string | undefined
  last: string | undefined
}) {
  return (
    <>
      {first}
      {preferred && preferred !== first && (
        <span className="font-normal text-white/90 italic">
          {' '}
          "{preferred.replace(/^["']|["']$/g, '')}"{' '}
        </span>
      )}
      {(!preferred || preferred === first) && ' '}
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
    <PanelHeadFrame variant="slide-in">
      <div className="flex items-start gap-4">
        <InitialTile size="panelHero" toneClass={getAvatarColor(gender)}>
          {getInitial(first)}
        </InitialTile>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight">
                <PersonPanelName first={first} preferred={preferred} last={last} />
              </h2>
              {badge}
            </div>
            <button
              onClick={onClose}
              aria-label="Close panel"
              className={`${BUTTON_LOOK.onDarkIconMd} -mr-1`}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="text-forest-100 mt-1 flex items-center gap-2 text-sm">
            {facts.map((fact, index) => (
              <Fragment key={index}>
                {index > 0 && <span>•</span>}
                <span>{fact}</span>
              </Fragment>
            ))}
          </div>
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
        </div>
      </div>
    </PanelHeadFrame>
  )
}

/**
 * The Camp Journey section, in the sidebar's compact rows. ROWS FIRST (Q8, owner 2026-09-22 late): the
 * current year can be here before the prior years are, and shows at once. The section stays through
 * loading and error, or their lines would have nowhere to go; with nothing to say it is left out.
 */
export function CampJourneySection({
  rows,
  isLoading,
  error,
  note,
  open,
  onToggle,
}: {
  /** The camper record's own rows (`journeyRowsFromHistory`), this year included. */
  rows: readonly TimelineRow[]
  isLoading: boolean
  error: Error | null
  /** The count in the header's badge; no badge without one. */
  note: number | undefined
  open: boolean
  onToggle: () => void
}) {
  const state = journeyDisplayState(rows.length, isLoading, error)
  if (state === 'empty') return null
  return (
    <section>
      <DisclosureButton
        variant="accent"
        open={open}
        onToggle={onToggle}
        title="Camp Journey"
        icon={TreePine}
        note={note}
        toneClass={DISCLOSURE_TONE.forest}
      />
      {open &&
        (state === 'rows' ? (
          <div className="mt-2">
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
  return (
    <div
      className={
        embedded ? 'space-y-2 px-4 pt-3 pb-4' : 'border-border bg-card space-y-2 border-t p-4'
      }
    >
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
      {!embedded && (
        <button onClick={onClose} className={`${BUTTON_LOOK.lodgeGhostPy2Sm} w-full`}>
          Close
        </button>
      )}
    </div>
  )
}
