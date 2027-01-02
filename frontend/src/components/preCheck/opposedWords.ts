import type { OpposedAges, OpposedCamper, OpposedPair, OpposedSide } from '../../services/solver'
import { formatSourceField } from '../../utils/formatSourceField'
import { formatLongDate, formatShortDate } from '../../kit/dates'

// Every sentence about what Optimize will do stands in this file and nowhere else: the solver's weights may change, and
// then only these change. Each was checked against the solver rule its code stands for (api/services/opposed_requests.py).

/** What staff decide for a pair: the kind of request that stays, or that both stay. */
export type PairAnswer = 'bunk_with' | 'not_bunk_with' | 'left'

const FIRST_LINE: Record<OpposedPair['code'], string> = {
  hard_apart: 'Optimize keeps them apart, unless a family would then get none of its wishes.',
  neither: '', // names the camper, below
  one_of_two: 'Optimize can keep only one of the two.',
  likely_together: 'Optimize will most likely put them together: a note is advice.',
  likely_apart: 'Optimize will most likely keep them apart: a note is advice.',
  locked: 'Optimize uses neither answer while one of them is in a locked cabin.',
}

/** Over the folded notes, when each of them stands against a form. */
export const NOTES_FOLD = 'Optimize follows the form. Change one only if the note is right.'

/** Keep friend groups together is ticked unless staff untick it in Optimize's menu. */
const GROUP_WORDS = 'Optimize keeps them together unless you let it split groups.'

const firstName = (name: string) => name.split(' ')[0] ?? name

/** A camper of the pair by first name, or by the whole name when both have the same first name. */
function shortNameOf(cmId: number, campers: OpposedCamper[]): string {
  const name = campers.find((camper) => camper.cm_id === cmId)?.name ?? `#${String(cmId)}`
  const same = campers.filter((camper) => firstName(camper.name) === firstName(name))
  return same.length > 1 ? name : firstName(name)
}

export function optimizeSentence(pair: OpposedPair): string {
  if (pair.code === 'locked') return FIRST_LINE.locked
  if (pair.friend_group !== null)
    return pair.code === 'hard_apart'
      ? "Staff's line says apart, the friend group says together: Optimize can't do both."
      : `They are in one friend group. ${GROUP_WORDS}`
  const unused = pair.sides.find((side) => side.unused)
  if (pair.code === 'neither' && unused)
    return `Optimize uses neither of ${shortNameOf(unused.requester_cm_id, pair.campers)}'s two answers until you decline one.`
  return FIRST_LINE[pair.code]
}

/** What still gets in the way of a run, before an answer or after one; null when nothing does. */
export function warningSentence(pair: OpposedPair, answer?: PairAnswer): string | null {
  if (answer === 'bunk_with') return null
  if (pair.code === 'hard_apart')
    return "As long as staff's line stands, Optimize may have to loosen its rules for the whole board."
  return answer === 'not_bunk_with' && pair.friend_group !== null
    ? `They are still in one friend group. ${GROUP_WORDS}`
    : null
}

export function agesSentence({ sides, code, friend_first }: OpposedAges): string {
  if (code === 'one_of_two') return FIRST_LINE.one_of_two
  if (code === 'none_counts')
    return `Optimize uses neither.${friend_first ? ' Their friend requests come first.' : ''}`
  const others = sides.filter((side) => side.source_field !== 'bunk_request_form').map(ageSource)
  return `The form counts, not ${[...new Set(others)].map((source) => `the ${source}`).join(' or ')}.`
}

const isNote = (source: string) => source === 'bunking_notes' || source === 'internal_notes'

/** "form", "dropdown" or "note": where an older or younger wish stands. */
export function ageSource({ source_field }: OpposedSide): string {
  if (source_field === 'bunk_request_form') return 'form'
  if (source_field === 'socialize_with') return 'dropdown'
  return isNote(source_field) ? 'note' : "staff's own request"
}

export function onlyNotes(side: OpposedSide): boolean {
  return side.source_fields.every(isNote)
}

/** "Apr 24", with the year when it is not this season's. */
const dayWords = (day: string, year: number) =>
  day.startsWith(String(year)) ? formatShortDate(day) : formatLongDate(day)

/** Whose answer it is, where it stands and its day: "Do NOT Share Bunk With, on Tobias, Apr 24". */
export function answerLabel(
  side: OpposedSide,
  answer: OpposedSide['answers'][number],
  campers: OpposedCamper[],
  year: number
): string {
  const who = shortNameOf(side.requester_cm_id, campers)
  const where =
    answer.source_field === 'bunk_request_form'
      ? `${who}'s form`
      : `${formatSourceField(answer.source_field)}, on ${who}`
  if (answer.day === null) return `${where}, no date`
  return `${where}, ${dayWords(answer.day, year)}`
}

/** The requests an answer declines: every one that asks for the opposite, and none when both stay. */
export function declinedSides(pair: OpposedPair, answer: PairAnswer): OpposedSide[] {
  if (answer === 'left') return []
  return pair.sides.filter((side) => side.request_type !== answer)
}

/** What an answer did, after the names. */
export function settledWords(pair: OpposedPair, answer: PairAnswer): string {
  const gone = declinedSides(pair, answer).map((side) => {
    if (onlyNotes(side)) return 'the note'
    if (!side.source_fields.includes('bunk_request_form')) return "staff's line"
    const who = shortNameOf(side.requester_cm_id, pair.campers)
    return `${who}'s ${side.request_type === 'bunk_with' ? 'wish' : 'keep-apart'}`
  })
  const all = [...new Set(gone)].join(' and ')
  return `${all.charAt(0).toUpperCase()}${all.slice(1)} declined, just now by you.`
}

/** Who left a pair as it is and when, after the names. */
export function leftWords(pair: OpposedPair, isJustNow: boolean, year: number): string {
  const unused = pair.code === 'neither' ? 'Optimize uses neither' : ''
  if (isJustNow) return unused ? `${unused}, just now by you.` : 'Just now by you.'
  const { by, day } = pair.left ?? { by: '', day: null }
  const who = `By ${by}${day === null ? '' : `, ${dayWords(day, year)}`}.`
  return unused ? `${who} ${unused}.` : who
}
