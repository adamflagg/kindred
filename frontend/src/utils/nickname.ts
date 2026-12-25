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
