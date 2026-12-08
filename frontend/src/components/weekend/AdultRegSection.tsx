/**
 * How an Adult Reg adult is on a Family Camp board (OD-52), for the family
 * details panel. Rows and copy follow the approved v3 mock.
 *
 * Pronouns are "they": CampMinder gives the board no pronoun to use, and one
 * word reads right for one adult or several.
 */
import {
  BedDouble,
  ChartColumn,
  House,
  RefreshCw,
  User,
  Users,
  type LucideIcon,
} from 'lucide-react'

import type { RosterPartyRow } from '../../types/lodging'
import { adultRegLabel } from './adultReg'
import { childSurnames, dedupeAdultNames, namedAdults, partyHeadcount } from './householdIdentity'
import { Section } from './PanelSection'
import { RowChip } from './panelRows'
import { ANCHOR_CLASS } from './shareMarks'

interface StoryRow {
  key: string
  Icon: LucideIcon
  tone: 'yes' | 'no'
  label: string
  text: string
}

function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`
}

function metricsRow(weekendName: string): StoryRow {
  return {
    key: 'metrics',
    Icon: ChartColumn,
    tone: 'no',
    label: 'Metrics',
    text: `Counted under ${adultRegLabel(weekendName)}, not under ${weekendName}. They share the lodging board but are counted separately.`,
  }
}

/** `who` names one subject ("Liam Chen", "either adult") unless `plural`. */
function changeRow(who: string, weekendName: string, plural = false): StoryRow {
  return {
    key: 'change',
    Icon: RefreshCw,
    tone: 'no',
    label: 'If the household changes',
    text: `While the season is open, the next sync follows CampMinder. If ${who} ${plural ? 'move' : 'moves'} to a household that has people at ${weekendName}, they join that family's card. Otherwise they get their own card. Placement is handled as normal. Once the season is closed it is frozen, and nothing changes after the fact.`,
  }
}

interface Story {
  title: string
  rows: StoryRow[]
  hint?: string
}

function joinedStory(party: RosterPartyRow, weekendName: string): Story | null {
  const adults = namedAdults(party)
  const joined = adults.filter((adult) => adult.adult_reg === true)
  if (joined.length === 0) return null
  const familyAdults = adults.filter((adult) => adult.adult_reg !== true)
  const names = listNames(joined.map((adult) => adult.display_name ?? ''))
  const verb = joined.length === 1 ? 'is' : 'are'
  const surnames = childSurnames(party.children)
  const household = surnames.length === 1 ? `the ${surnames[0] ?? ''} household` : 'this family'
  const atWeekend = familyAdults.length + (party.children?.length ?? 0)
  const unitName = (party.unit_name ?? '').trim()
  const headcount = String(partyHeadcount(party))
  const story: Story = {
    title: `How ${names} ${verb} on this card`,
    rows: [
      {
        key: 'joined',
        Icon: House,
        tone: 'yes',
        label: 'Joined by household',
        text: `${names} registered on the Adult Reg form for ${weekendName}. Their CampMinder household is ${household}, and ${String(atWeekend)} of its people are at ${weekendName}, so they join this card. Nobody linked them by hand.`,
      },
      {
        key: 'bed',
        Icon: BedDouble,
        tone: 'no',
        label: 'Takes a bed here',
        // The panel holds one party, not the room, so it names the room's
        // beds without the room's running total.
        text:
          unitName.length > 0
            ? `Counted in this card's ${headcount} and in ${unitName}'s beds.`
            : `Counted in this card's ${headcount}, and in its room's beds once placed.`,
      },
      metricsRow(weekendName),
      changeRow(names, weekendName, joined.length > 1),
    ],
  }
  if (familyAdults.length === 1 && joined.length === 1) {
    story.hint = `${familyAdults[0]?.display_name ?? ''} no longer shows the single-parent mark, because ${names} makes two adults on this card. The mark shows only while a parent is the only adult.`
  }
  return story
}

function ownCardStory(party: RosterPartyRow, weekendName: string): Story {
  const adults = namedAdults(party)
  const isPerson = party.grain === 'person' || adults.length <= 1
  const unitName = (party.unit_name ?? '').trim()
  const placement: StoryRow =
    unitName.length > 0
      ? {
          key: 'placement',
          Icon: BedDouble,
          tone: 'no',
          label: `Placed in ${unitName}`,
          text: 'An ordinary card, placed in a room or a merged building the same way as on the adult weekend board.',
        }
      : {
          key: 'placement',
          Icon: BedDouble,
          tone: 'no',
          label: 'Not placed yet',
          text: 'Waiting in the unplaced queue under the board. The "Adult Reg" filter shows only these cards.',
        }
  if (isPerson) {
    const name = party.display_name ?? adults[0]?.display_name ?? ''
    return {
      title: `How ${name} is on this board`,
      rows: [
        {
          key: 'own',
          Icon: User,
          tone: 'no',
          label: 'Own card: no household match',
          text: `Their CampMinder household has nobody at ${weekendName}, so they get their own card.`,
        },
        placement,
        metricsRow(weekendName),
        changeRow(name, weekendName),
      ],
    }
  }
  const { names } = dedupeAdultNames(adults)
  const together = names.length === 2 ? 'both' : 'all'
  return {
    title: 'How this household is on this board',
    rows: [
      {
        key: 'own',
        Icon: Users,
        tone: 'no',
        label: 'Adults-only household, own card',
        text: `${listNames(names)} ${together} registered on the Adult Reg form. They share a CampMinder household and nobody else in it is at ${weekendName}, so the household gets one card of its own.`,
      },
      placement,
      metricsRow(weekendName),
      changeRow(names.length > 2 ? 'any adult' : 'either adult', weekendName),
    ],
  }
}

/** Renders nothing for a party with no Adult Reg adult. */
export function AdultRegSection({
  party,
  weekendName,
}: {
  party: RosterPartyRow
  weekendName: string
}) {
  const story =
    party.adult_reg === true ? ownCardStory(party, weekendName) : joinedStory(party, weekendName)
  if (story === null) return null
  return (
    <Section title={story.title}>
      <ul className="flex flex-col gap-2.5">
        {story.rows.map((row) => (
          <li
            key={row.key}
            data-testid={`adult-reg-row-${row.key}`}
            className="flex flex-col gap-[3px]"
          >
            <div className="flex items-center gap-1.5 text-[13.5px]">
              <RowChip Icon={row.Icon} className={`rounded-full ${ANCHOR_CLASS[row.tone]}`} />
              <span className="ml-0.5 font-semibold">{row.label}</span>
            </div>
            <p className="text-foreground pl-[30px] text-[13px] opacity-[.85]">{row.text}</p>
          </li>
        ))}
      </ul>
      {story.hint !== undefined && <p className="text-muted-foreground text-xs">{story.hint}</p>}
    </Section>
  )
}
