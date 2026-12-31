/** The words around the book: the season strip's titles, the edge's reason, the counts, and what is not tracked. */
import type { ExplorerRider, SessionLineageExplorerResponse } from '../../types/api-generated'
import { pairAfterClick } from '../../kit/seasonPair'
import { sessionName } from '../../utils/sessionName'
import { isUnlinked, needsCheck, type Session } from './lineageIndex'

export type Side = 'older' | 'newer'

const pair = (left: number) => `${left} | ${left + 1}`

/** Why a click or an arrow key at either end changed nothing. */
export const edgeWords = (seasons: readonly number[], side: 'left' | 'right'): string =>
  side === 'right'
    ? `${Math.max(...seasons)} is the newest season: it stays on the right.`
    : `${Math.min(...seasons)} is the first season shown: it stays on the left.`

/** A year's tooltip on the strip: what a click will do, then what the season still needs. */
export function yearTitle(
  seasons: readonly number[],
  left: number,
  year: number,
  due: string
): string {
  const move = pairAfterClick(seasons, left, year)
  let words: string
  if (move.kind === 'edge') words = edgeWords(seasons, move.side)
  else if (year === left) {
    words = `${year} is the left page. Click to move it to the right page (${pair(move.left)}).`
  } else if (year === left + 1) {
    words = `${year} is the right page. Click to move it to the left page (${pair(move.left)}).`
  } else {
    words = `Show ${pair(move.left)}: ${year} on the ${year < left ? 'left' : 'right'} page.`
  }
  return due ? `${words} ${due} in ${year}.` : words
}

/** "2 to link, 1 to check", or an empty string: a season's to-dos, or those of one tab of it. */
export function dueWords(all: readonly Session[], season: number, tab?: string): string {
  const here = all.filter((s) => s.season === season && (!tab || s.tab === tab))
  const link = here.filter(isUnlinked).length
  const check = here.filter(needsCheck).length
  return [link && `${link} to link`, check && `${check} to check`].filter(Boolean).join(', ')
}

export function captionOf(side: Side, right: number, newest: number): string {
  if (side === 'older') return 'Season before'
  return right === newest ? 'This season' : 'Viewing'
}

/** "with AG 2 (7-8), adult registration": the sessions that ride with this one and have no history of their own. */
export function riderWords(riders: readonly ExplorerRider[], season: number): string {
  const names = riders.map((r) =>
    r.session_type === 'family_adult'
      ? 'adult registration'
      : sessionName(r.name, r.session_type, 'short', season)
  )
  return `with ${names.join(', ')}`
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The types with no history, in the order they are said. An AG cabin or adult registration here has no parent. */
const TYPE_WORDS: ReadonlyArray<readonly [string, (n: number) => string]> = [
  ['other', (n) => `${n} other`],
  ['hebrew', (n) => `${n} Hebrew`],
  ['school', (n) => `${n} Family School`],
  ['ag', (n) => `${plural(n, 'AG cabin')} with no parent session`],
  ['family_adult', (n) => `${plural(n, 'adult registration')} with no parent session`],
]

/** The line under the book: what this season holds that no card shows, so nobody wonders where it went. */
export function untrackedWords(
  data: Pick<SessionLineageExplorerResponse, 'sessions' | 'untracked'>,
  season: number
): string {
  const counts = new Map(Object.entries(data.untracked[String(season)] ?? {}))
  const said: string[] = []
  for (const [type, words] of TYPE_WORDS) {
    const n = counts.get(type)
    if (n) said.push(words(n))
    counts.delete(type)
  }
  const blank = counts.get('')
  counts.delete('')
  for (const [type, n] of counts) said.push(`${n} ${type.replaceAll('_', ' ')}`)
  if (blank) said.push(`${blank} with no type`)

  const riders = data.sessions
    .filter((s) => s.season === season)
    .flatMap((s) => s.riders.map((r) => r.session_type))
  return `Not tracked here in ${season}: ${said.join(', ') || 'nothing'}.${ridersSentence(riders)}`
}

function ridersSentence(types: readonly string[]): string {
  if (!types.length) return ''
  const adults = types.filter((t) => t === 'family_adult').length
  if (types.length === 1) {
    return ` 1 ${adults ? 'adult registration' : 'AG cabin'} rides with its parent session, not as a lineage.`
  }
  const what =
    adults === 0
      ? 'AG cabins'
      : adults === types.length
        ? 'adult registrations'
        : 'AG cabins and adult registrations'
  return ` ${types.length} ${what} ride with their parent session, not as lineages.`
}
