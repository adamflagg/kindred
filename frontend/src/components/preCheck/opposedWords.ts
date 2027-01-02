import type { OpposedAges, OpposedCamper, OpposedPair, OpposedSide } from '../../services/solver'
import { formatSourceField } from '../../utils/formatSourceField'
import { formatLongDate, formatShortDate } from '../../kit/dates'

// Every sentence about what Optimize will do with a pair stands in this file and nowhere else: the solver's weights may
// change, and then only these change. Each was checked against the solver rule its code stands for
// (api/services/opposed_requests.py).

/** What staff decide for a pair: the kind of request that stays. */
export type PairAnswer = 'bunk_with' | 'not_bunk_with'

const IF_LEFT: Record<OpposedPair['code'], string> = {
  hard_apart: 'If you leave it: apart, unless a family would then get nothing it asked for.',
  neither: '', // names the camper, below
  one_of_two: 'If you leave it: Optimize can keep only one of the two.',
  likely_together: 'If you leave it: most likely together, because a note is only advice.',
  likely_apart: 'If you leave it: most likely apart, because a note is only advice.',
  locked: 'Optimize uses neither answer while one of them is in a locked cabin.',
}

/** Keep friend groups together is ticked unless staff untick it in Optimize's menu. */
const GROUP_WORDS = 'Optimize keeps them together unless you let it split groups.'

/** Staff's own field on a camper, by the words of its question. */
const STAFF_FIELD = "Staff's “not bunk with”"
const STAFF_STANDS =
  "While staff's “not bunk with” stands, Optimize may loosen its rules for everybody."

export const firstName = (name: string) => name.split(' ')[0] ?? name

/** A camper of the pair by first name, or by the whole name when both have the same first name. */
function shortNameOf(cmId: number, campers: OpposedCamper[]): string {
  const name = campers.find((camper) => camper.cm_id === cmId)?.name ?? `#${String(cmId)}`
  const same = campers.filter((camper) => firstName(camper.name) === firstName(name))
  return same.length > 1 ? name : firstName(name)
}

export function optimizeSentence(pair: OpposedPair): string {
  if (pair.code === 'locked') return IF_LEFT.locked
  if (pair.friend_group !== null)
    return pair.code === 'hard_apart'
      ? "Staff's answer says apart, the friend group says together: Optimize can't do both."
      : `They are in one friend group. ${GROUP_WORDS}`
  const unused = pair.sides.find((side) => side.unused)
  if (pair.code === 'neither' && unused)
    return `If you leave it: neither of ${shortNameOf(unused.requester_cm_id, pair.campers)}'s two answers counts.`
  return IF_LEFT[pair.code]
}

/** Staff's own field says apart, and nobody answered Together: it still gets in the way of a run. */
export const staffStands = (pair: OpposedPair, answer?: PairAnswer) =>
  pair.code === 'hard_apart' && answer !== 'bunk_with'

/** What still gets in the way of a run, before an answer or after one; null when nothing does. */
export function warningSentence(pair: OpposedPair, answer?: PairAnswer): string | null {
  if (staffStands(pair, answer)) return STAFF_STANDS
  return answer === 'not_bunk_with' && pair.friend_group !== null
    ? `They are still in one friend group. ${GROUP_WORDS}`
    : null
}

/** One line for all pairs staff's field keeps apart. With more pairs in the list (`of`) it says which. */
export function staffLine(pairs: OpposedPair[], of: number): string | null {
  if (pairs.length === 0) return null
  if (of === 1) return STAFF_STANDS
  const who = pairs.map(({ campers }) =>
    campers.map((camper) => shortNameOf(camper.cm_id, campers)).join(' and ')
  )
  return `${who.join(', ')}: ${STAFF_STANDS.charAt(0).toLowerCase()}${STAFF_STANDS.slice(1)}`
}

export function agesSentence({ sides, code, friend_first }: OpposedAges): string {
  if (code === 'one_of_two') return 'Optimize can keep only one of the two.'
  if (code === 'none_counts')
    return `Optimize uses neither.${friend_first ? ' Their friend requests come first.' : ''}`
  const others = sides
    .filter((side) => side.source_field !== 'bunk_request_form')
    .map((side) => ageSource(side).toLowerCase())
  return `The form counts, not the ${[...new Set(others)].join(' or ')}.`
}

const isNote = (source: string) => source === 'bunking_notes' || source === 'internal_notes'

/** Where a request for older or younger kids stands. */
export function ageSource({ source_field }: OpposedSide): string {
  if (source_field === 'bunk_request_form') return 'Form'
  if (source_field === 'socialize_with') return 'Age dropdown'
  return isNote(source_field) ? 'Note' : 'Request typed by staff'
}

export function onlyNotes(side: OpposedSide): boolean {
  return side.source_fields.every(isNote)
}

/** Whose answer it is and where it stands: "Tobias's form", "Note on Walter". */
function whoseAnswer(side: OpposedSide, source: string, campers: OpposedCamper[]): string {
  const who = shortNameOf(side.requester_cm_id, campers)
  if (source === 'bunk_request_form') return `${who}'s form`
  if (source === 'staff_not_bunk_with') return `${STAFF_FIELD} on ${who}`
  return isNote(source) ? `Note on ${who}` : `${formatSourceField(source)} on ${who}`
}

/** The same with its day: "Staff's “not bunk with” on Tobias, Apr 24". */
export function answerLabel(
  side: OpposedSide,
  answer: OpposedSide['answers'][number],
  campers: OpposedCamper[],
  year: number
): string {
  const where = whoseAnswer(side, answer.source_field, campers)
  if (answer.day === null) return `${where}, no date`
  const thisSeason = answer.day.startsWith(String(year))
  return `${where}, ${thisSeason ? formatShortDate(answer.day) : formatLongDate(answer.day)}`
}

/** An answer on one line: where the form had a new line stands a slash. */
export const flat = (text: string) => text.trim().replace(/\s*\n\s*/g, ' / ')

/** The room a closed line has before the words it is about, in letters. */
const BEFORE = 26

/** The answer from a little before its `fragment` on, so that those words are in view when the line is cut. */
function near(text: string, fragment: string | null): string {
  const line = flat(text)
  const at = fragment ? line.toLowerCase().indexOf(flat(fragment).toLowerCase()) : -1
  if (at <= BEFORE + 7) return line
  const word = line.indexOf(' ', at - BEFORE) + 1
  return `… ${line.slice(word > 0 && word <= at ? word : at)}`
}

/**
 * What a closed pair says for together or for apart, in one line: the first who says it, with the words, and who else
 * does or how many more lines the note has.
 */
export function closedLine(pair: OpposedPair, kind: PairAnswer) {
  const sides = pair.sides.filter((side) => side.request_type === kind)
  const { answers = [], fragment = null } = sides[0] ?? {}
  const about = fragment && answers.find(({ text }) => flat(text).includes(flat(fragment)))
  const said = about || answers[0]
  // A merged request has the answer of each of its fields: first the one whose words are shown.
  const whose = [
    ...new Set(
      sides.flatMap((side, i) =>
        (i === 0 && said ? [said, ...side.answers] : side.answers).map((answer) =>
          whoseAnswer(side, answer.source_field, pair.campers)
        )
      )
    ),
  ]
  const others = whose.slice(1).map((words) => words.replace(/^Note/, 'a note'))
  const more = answers.length > 1 ? `and ${String(answers.length - 1)} more` : ''
  return {
    soft: sides.every(onlyNotes),
    whose: whose[0] ?? '',
    text: near(said?.text ?? '', fragment),
    more: others.length > 0 ? `also ${others.join(', ')}` : more,
  }
}

/** The requests an answer declines: every one that asks for the opposite. */
export function declinedSides(pair: OpposedPair, answer: PairAnswer): OpposedSide[] {
  return pair.sides.filter((side) => side.request_type !== answer)
}

/** What an answer did, after the names. */
export function settledWords(pair: OpposedPair, answer: PairAnswer): string {
  const gone = declinedSides(pair, answer).map((side) => {
    if (onlyNotes(side)) return 'the note'
    if (!side.source_fields.includes('bunk_request_form')) return "staff's answer"
    const who = shortNameOf(side.requester_cm_id, pair.campers)
    return `${who}'s ${side.request_type === 'bunk_with' ? 'request' : '“not with”'}`
  })
  const all = [...new Set(gone)].join(' and ')
  return `${all.charAt(0).toUpperCase()}${all.slice(1)} declined, just now by you.`
}
