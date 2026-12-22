/** What staff read when a lineage edit or its Undo did not go through. */
import type { Refusal } from './lineageCalls'

const NO_PERMISSION = 'You do not have permission to link sessions'
const BY_HAND = 'Check the session and change it back by hand if you still want to.'

export const LEFT = 'You left before answering, so nothing was saved.'
export const BROKE =
  'Something went wrong here. Reload the page and check the session before you try again.'
export const SAVE_UNCLEAR =
  'No clear answer came back, so this may or may not have been saved. Check the session before you try again.'
export const UNDO_UNCLEAR = `No clear answer came back, so this may or may not have been undone. ${BY_HAND}`
export const UNDO_BUSY = `This wasn't undone, because another change is still open. ${BY_HAND}`
export const STALE_PAGE =
  'This page could not be refreshed: reload it to see the links as they are.'
export const STALE_NUMBERS = 'Other pages may show the old numbers for up to two hours.'

/** `words` as a sentence of their own. */
const ended = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`)

export function planWords({ status, words }: Refusal): string {
  if (status === 0)
    return 'The server did not answer, so nothing was saved. Check your connection and try again.'
  if (status === 401) return 'You are signed out, so nothing was saved. Sign in and try again.'
  if (status === 403) return `${NO_PERMISSION}, so nothing was saved.`
  if (status === 422 && words) return words
  return 'The server could not check this change, so nothing was saved. Try again in a minute.'
}

/** A 409 is not here: its words say whether the page was refreshed. */
export function saveWords({ status, words }: Refusal): string {
  if (status === 401) return 'You are signed out, so nothing was saved. Sign in and try again.'
  if (status === 403) return `${NO_PERMISSION}, so nothing was saved.`
  if (status >= 500)
    return 'The server could not save this change, so nothing was saved. Try again in a minute.'
  if (words) return `This was not saved: ${ended(words)}`
  return 'The server refused this change, so nothing was saved.'
}

export function undoWords({ status, words }: Refusal): string {
  if (status === 401) return "You are signed out, so this wasn't undone."
  if (status === 403) return `${NO_PERMISSION}, so this wasn't undone.`
  if (status >= 500) return `The server could not undo this. ${BY_HAND}`
  if (status === 409 && words) return words
  if (status === 400 && words.includes('not a live session'))
    return "That session is gone from CampMinder, so this can't be undone."
  if (words) return `This wasn't undone: ${ended(words)}`
  return `The server refused to undo this. ${BY_HAND}`
}
