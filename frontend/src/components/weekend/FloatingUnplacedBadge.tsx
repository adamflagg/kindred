/**
 * The weekend's unplaced parties, over the shared corner queue.
 *
 * It replaces the fixed rails the board and map used to carry — 240px and
 * 280px of permanent width for a list that is usually short and sometimes
 * empty. Summer has never had a rail; this is that divergence closing.
 *
 * The page owns the open state where it passes `queueOpen`, so the amber words
 * beside the tabs can open the list; the badge keeps it otherwise (`useQueueOpen`).
 */
import { useDroppable } from '@dnd-kit/core'
import { useCallback, useMemo, useState } from 'react'

import type { RosterPartyRow } from '../../types/lodging'
import type { CardNoteSlots } from '../../types/noteSlots'
import { isAdultSessionType } from '../../utils/sessionTypePredicates'
import { FloatingQueueBadge } from '../../kit/FloatingQueueBadge'
import { UNPLACED_DROPPABLE_ID } from './dragPlacement'
import { Segmented } from '../../kit/Segmented'
import { FamilyCard } from './FamilyCard'
import { partyIdentityLabel, partySearchText } from './householdIdentity'
import { partyKey } from './partyKey'
import {
  unplacedFilterGroup,
  unplacedFilterGroupsFor,
  type UnplacedFilterKey,
} from './unplacedFilters'
import { KIT_BTN2 } from '../../kit/tokens'
import { useQueueOpen, type QueueOpenProps } from '../../kit/useQueueOpen'

export interface FloatingUnplacedBadgeProps extends QueueOpenProps {
  parties: RosterPartyRow[]
  onOpenParty: (party: RosterPartyRow) => void
  /** A FamilyDetailsPanel is open, so shift out from under it and stay up. */
  isPanelOpen?: boolean
  /** Placement is live: dropping a family here UNPLACES it (a DELETE, not a tombstone). */
  canPlace?: boolean
  /** The weekend's `session_type`, forwarded to each card (kindred#2759). */
  sessionType?: string | undefined
  /** Board-note slots per queued party (board notes). */
  partyNoteSlots?: ((party: RosterPartyRow) => CardNoteSlots | undefined) | undefined
  /** The weekend's session is male-only (Men's), so "Child under 2" is dropped (kindred#2859). */
  maleOnly?: boolean
  /** The board holds an Adult Reg own card, placed or not, so the chip is offered (OD-52). */
  hasAdultReg?: boolean
}

// Module-level so their identity is stable across renders: the shell memoises
// its sort and filter on them.
//
// The tiebreaker is `partyIdentityLabel`, not `party.display_name` --
// kindred#2084: the latter is CampMinder's mailing_title salutation, which
// disagreed with the real attending-adult list on about a quarter of 2026's rostered
// households. Same construction FamilyCard uses (`householdIdentity.ts`).
const sortKey = (party: RosterPartyRow): string[] => [
  party.sort_name ?? '',
  partyIdentityLabel(party),
]

/**
 * An adult weekend sorts by AGE ONLY (kindred#2859, owner 2026-09-27: "we dont
 * need alpha, esp with typeahead search") -- the name search finds a guest, so
 * the order is free to answer the placing question. Summer's queue has no
 * sort control and a household has no single age, so this is adult-only.
 *
 * The age is the one the card prints (`adults[0].age`, kindred#2767), under the
 * card's own `> 0` test: the server sends None for CampMinder's stored 0, and a
 * 0 that slipped through is no more an age here than it is on the card.
 *
 * An unknown age sorts LAST in both directions -- the leading bucket token does
 * that, so negating the age for Oldest cannot drag the unknowns to the top.
 * Ties fall back to the name order above.
 */
type AgeOrder = 'youngest' | 'oldest'

const AGE_ORDERS: ReadonlyArray<{ key: AgeOrder; label: string }> = [
  { key: 'youngest', label: 'Youngest' },
  { key: 'oldest', label: 'Oldest' },
]

function guestAge(party: RosterPartyRow): number | null {
  const age = party.adults?.[0]?.age ?? null
  return age !== null && age > 0 ? age : null
}

const byAge =
  (direction: 1 | -1) =>
  (party: RosterPartyRow): Array<string | number> => {
    const age = guestAge(party)
    return [age === null ? 1 : 0, age === null ? 0 : direction * age, ...sortKey(party)]
  }

const AGE_SORT_KEYS: Record<AgeOrder, (party: RosterPartyRow) => Array<string | number>> = {
  youngest: byAge(1),
  oldest: byAge(-1),
}

const EMPTY_STATE = (
  <div className="flex h-full flex-col items-center justify-center py-8 text-center">
    <p className="text-muted-foreground text-sm italic">Everyone has a cabin.</p>
  </div>
)

export function FloatingUnplacedBadge({
  parties,
  onOpenParty,
  isPanelOpen = false,
  canPlace = false,
  sessionType,
  partyNoteSlots,
  maleOnly = false,
  hasAdultReg = false,
  ...queue
}: FloatingUnplacedBadgeProps) {
  const [isExpanded, setIsExpanded] = useQueueOpen(queue)
  const isAdultWeekend = isAdultSessionType(sessionType ?? '')
  // Oldest first by default (owner pick 2026-09-27). Local for `group`'s reason below.
  const [ageOrder, setAgeOrder] = useState<AgeOrder>('oldest')
  const filterGroups = useMemo(
    () => unplacedFilterGroupsFor(isAdultWeekend, maleOnly, hasAdultReg),
    [isAdultWeekend, maleOnly, hasAdultReg]
  )
  // Single-select by ruling (kindred#2480): `null` or exactly one group, so a
  // party in two groups never needs a tie-break. Local --
  // nothing outside this popout reads it, and the board's URL state is for
  // things worth linking to, not a scratch filter.
  const [pickedGroup, setGroup] = useState<UnplacedFilterKey | null>(null)
  // Applied only while this weekend still offers it (kindred#2859). A cached
  // weekend re-renders this badge in place rather than remounting it, so a
  // pick made on Women's or a family weekend survives the switch to one that
  // drops the chip, and would go on filtering with no chip left to clear it.
  const group =
    pickedGroup !== null && filterGroups.some((spec) => spec.key === pickedGroup)
      ? pickedGroup
      : null

  // Over ALL unplaced parties, never the name-searched subset: the number is
  // there to answer "is this group worth clicking", and one that moved while
  // you typed would stop answering it.
  const counts = useMemo(() => {
    const tally = {} as Record<UnplacedFilterKey, number>
    for (const spec of filterGroups) {
      tally[spec.key] = parties.filter((party) => spec.matches(party)).length
    }
    return tally
  }, [parties, filterGroups])

  const itemFilter = useMemo(() => {
    if (!group) return undefined
    const { matches } = unplacedFilterGroup(group)
    return (party: RosterPartyRow) => matches(party)
  }, [group])

  const clearFilter = useCallback(() => {
    setGroup(null)
  }, [])

  // "…are open to sharing" reads; "…need open to sharing" does not. The two
  // need-shaped groups and the one state-shaped group take different verbs.
  const emptyFilterSentence = group
    ? group === 'adult_reg'
      ? 'No unplaced Adult Reg cards.'
      : `No unplaced parties ${group === 'sharing' ? 'are' : 'need'} ${unplacedFilterGroup(
          group
        ).label.toLowerCase()}.`
    : ''
  // The shell has carried `listRef`/`isDropTarget` since it was extracted,
  // annotated "the weekend's at C2". This is C2.
  const { setNodeRef, isOver } = useDroppable({
    id: UNPLACED_DROPPABLE_ID,
    disabled: !canPlace,
  })

  return (
    <FloatingQueueBadge
      items={parties}
      sortKey={isAdultWeekend ? AGE_SORT_KEYS[ageOrder] : sortKey}
      getSearchText={partySearchText}
      renderList={(visible) => (
        <div className="flex flex-col gap-1.5">
          {visible.map((party) => (
            <FamilyCard
              key={partyKey(party)}
              party={party}
              inQueue={true}
              isDraggable={canPlace}
              sessionType={sessionType}
              noteSlots={partyNoteSlots?.(party)}
              onOpen={onOpenParty}
            />
          ))}
        </div>
      )}
      filterRow={
        <div data-testid="unplaced-filters" className="flex flex-wrap items-center gap-1">
          {/* A zero count is DIMMED, never hidden: a choice that vanished could not tell staff
              the group is empty, and empty groups are ordinary (2026's FC3 has no power
              parties). The picked one stays live at zero so it can be switched off. */}
          <Segmented<UnplacedFilterKey>
            label="Group"
            wrap
            value={group}
            options={filterGroups.map((spec) => ({
              value: spec.key,
              label: spec.label,
              title: spec.label,
              icon: spec.Icon,
              iconTone: spec.hueClassName,
              // Icon + count, no text label (owner pick 2026-08-24), but for the worded one.
              iconOnly: spec.worded !== true,
              count: counts[spec.key],
              disabled: counts[spec.key] === 0 && group !== spec.key,
            }))}
            onChange={(key) => {
              setGroup((current) => (current === key ? null : key))
            }}
          />
          {isAdultWeekend && (
            // Segmented, worded, right-anchored (owner picks 2026-09-27 from
            // the kindred#2859 mock). Both states stay visible because there
            // are only two -- a flip button would hide the one you are not on.
            <Segmented
              label="Age order"
              className="ml-auto"
              value={ageOrder}
              options={AGE_ORDERS.map(({ key, label }) => ({
                value: key,
                label,
                title: `${label} first`,
              }))}
              onChange={setAgeOrder}
            />
          )}
        </div>
      }
      itemFilter={itemFilter}
      filterEmptyState={
        <div className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center">
          {/* Built as ONE string, not an interleaved JSX sentence: the latter
              splits into several text nodes and stops matching as a sentence. */}
          <p className="text-muted-foreground text-sm">{emptyFilterSentence}</p>
          <button type="button" onClick={clearFilter} className={KIT_BTN2}>
            Clear filter
          </button>
        </div>
      }
      label="Unplaced"
      // "parties", not "families": an adult weekend enrols individuals, so the
      // person-grain rows in this queue are not families and the accessible
      // name would be wrong for a whole session type. "Parties" is already the
      // weekend's own word — the lander and the stats bar both count parties.
      noun="parties"
      cardSelector="[data-family-card]"
      emptyState={EMPTY_STATE}
      isExpanded={isExpanded}
      onToggle={() => {
        setIsExpanded(!isExpanded)
      }}
      onClose={() => {
        setIsExpanded(false)
      }}
      isPanelOpen={isPanelOpen}
      dropRef={setNodeRef}
      isDropTarget={isOver}
    />
  )
}
