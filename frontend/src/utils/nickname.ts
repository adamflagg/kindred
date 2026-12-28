import { matchesSearch } from '../kit/table'

/** `Anna Lise`, `anna lise` and `AnnaLise` are one name. */
const sameNameKey = (name: string) => name.replace(/\s/g, '').toLowerCase()

/**
 * The nickname to print beside a first name, without CampMinder's quotes round it, or '' when it is blank or only
 * the first name again in other capitals or spaces. The side panels (`PersonPanelName`) and the camper page's
 * "Goes by" line both ask here, so they can't disagree about a person.
 */
export function distinctNickname(first: string | undefined, preferred: string | undefined): string {
  const nickname = (preferred ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim()
  return sameNameKey(nickname) === sameNameKey(first ?? '') ? '' : nickname
}

interface NamedPerson {
  first_name: string
  last_name: string
  preferred_name?: string
}

/** A person by name in a list to pick from: `Theodore "Teddy" Winterbourne`, the nickname only when it adds one. */
export function nameWithNickname({ first_name, last_name, preferred_name }: NamedPerson): string {
  const nickname = distinctNickname(first_name, preferred_name)
  return nickname ? `${first_name} "${nickname}" ${last_name}` : `${first_name} ${last_name}`
}

/** Every word typed is somewhere in the person's first name, nickname or last name, as the Analytics lists search. */
export function matchesPersonName(person: NamedPerson | undefined, typed: string): boolean {
  if (!person) return false
  return matchesSearch([person.first_name, person.preferred_name ?? '', person.last_name], typed)
}
