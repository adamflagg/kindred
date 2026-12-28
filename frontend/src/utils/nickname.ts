import { matchesSearch } from '../kit/table'

/** `Anna Lise`, `anna lise` and `AnnaLise` are one name. */
const sameNameKey = (name: string) => name.replace(/\s/g, '').toLowerCase()

const withoutOuterQuotes = (name: string) =>
  name
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')
    .trim()

/**
 * "Teddy Winterbourne" is "Teddy": every caller prints the last name itself. Whole words only, as the server does it.
 * A nickname that is nothing but the last name stays.
 */
function withoutLastName(nickname: string, last: string): string {
  const words = nickname.split(/\s+/)
  const lastWords = last.split(/\s+/).filter(Boolean)
  const rest = words.slice(0, -lastWords.length)
  const ends = words.slice(rest.length).join(' ').toLowerCase()
  return rest.length > 0 && ends === lastWords.join(' ').toLowerCase() ? rest.join(' ') : nickname
}

/**
 * The nickname to print beside a name, without CampMinder's quotes round it, or '' when it is blank or only the first
 * name, or the whole name, again in other capitals or spaces. A nickname that is the last name is kept: staff would not
 * know to call him Rook if the row just said Bruno Rook (owner, 2026-12-28). The side panels
 * (`PersonPanelName`), the camper page's "Goes by" line and the camper lists all ask here, so they can't disagree
 * about a camper. A weekend guest's nickname comes from the server, which still leaves out one that is the last name.
 */
export function distinctNickname(
  first: string | undefined,
  preferred: string | undefined,
  last: string | undefined
): string {
  const nickname = withoutOuterQuotes(
    withoutLastName(withoutOuterQuotes(preferred ?? ''), last ?? '')
  )
  const repeats = [first ?? '', `${first ?? ''}${last ?? ''}`]
  return repeats.some((name) => sameNameKey(name) === sameNameKey(nickname)) ? '' : nickname
}

interface NamedPerson {
  first_name?: string
  last_name?: string
  preferred_name?: string
  /** The whole name, for a record that may lack its parts. */
  name?: string
}

/** A person by name in a list: `Theodore "Teddy" Winterbourne`, the nickname only when it adds one. */
export function nameWithNickname({ first_name, last_name, preferred_name }: NamedPerson): string {
  const nickname = distinctNickname(first_name, preferred_name, last_name)
  return [first_name, nickname && `"${nickname}"`, last_name].filter(Boolean).join(' ')
}

/** What was typed, less its quotes, so a name copied from a list (`Theodore "Teddy" Winterbourne`) finds its person. */
export const withoutQuotes = (typed: string) => typed.replace(/["“”]/g, ' ')

/** Every word typed is somewhere in the person's first name, nickname or last name, as the Analytics lists search. */
export function matchesPersonName(person: NamedPerson | undefined, typed: string): boolean {
  if (!person) return false
  const { first_name = '', preferred_name = '', last_name = '', name = '' } = person
  return matchesSearch([first_name, preferred_name, last_name, name], withoutQuotes(typed))
}
