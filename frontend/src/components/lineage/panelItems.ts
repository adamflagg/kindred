/** The to-link panel and its rail (spec 4.6): what is on the list, in what order, and what each item says. */
import type { ExplorerTab } from '../../types/api-generated'
import { actionsFor, type Action } from './cardFacts'
import {
  byOrder,
  isDue,
  named,
  needsCheck,
  nightsText,
  priorsOf,
  tabLabel,
  type Session,
} from './lineageIndex'
import { bestMatch, type Match } from './suggest'

export interface PanelItem {
  session: Session
  kind: 'to_link' | 'check'
  /** From an earlier season than the page: greyed, never counted. */
  old: boolean
  suggestion: Match | null
  /** Above a to-check item's name: why it is on the list. Empty for one with no link. */
  kick: string
  /** The suggestion in words ("Likely X (2026), same name"), or why there is none. */
  sentence: string
  /** "At Camp, 2027, 3 nights" */
  meta: string
  actions: Action[]
  draggable: boolean
  /** Why it cannot be dragged, or an empty string. */
  hint: string
}

function itemOf(
  s: Session,
  all: readonly Session[],
  right: number,
  tab: string,
  tabs: readonly ExplorerTab[]
): PanelItem {
  const old = s.season < right
  const check = needsCheck(s)
  const suggestion = check ? null : bestMatch(s, all)
  const prior = priorsOf(s, all)[0]
  const sentence = check
    ? s.link === 'hand'
      ? `Keeps the link${prior ? ` to ${named(prior)}` : ''}. Renamed since it was saved.`
      : s.check === 'renamed' && prior
        ? `Keeps the link to ${named(prior)}, renamed. Same CampMinder id.`
        : `Keeps the link${prior ? ` to ${named(prior)}` : ''}. It takes on that session's season setting.`
    : suggestion
      ? `Likely ${named(suggestion.target)}, ${suggestion.reason}`
      : `No close match among ${s.season - 1}'s unlinked sessions.`
  // Only a to-link item of the tab on show can be dragged onto a card of the season before, which must be visible.
  const draggable = !check && !old && s.tab === tab && s.season === right
  const hint =
    draggable || check
      ? ''
      : s.tab !== tab
        ? `In ${tabLabel(tabs, s.tab)}. Open that tab to drag it.`
        : old
          ? `Turn back to ${s.season} to drag it.`
          : ''
  return {
    session: s,
    kind: check ? 'check' : 'to_link',
    old,
    suggestion,
    kick: !check ? '' : s.check === 'renamed' ? 'Renamed, still linked' : 'Linked, to check',
    sentence,
    meta: `${tabLabel(tabs, s.tab)}, ${s.season}${s.nights === null ? '' : `, ${nightsText(s.nights)}`}`,
    actions: actionsFor(s, all),
    draggable,
    hint,
  }
}

/**
 * `right` is the season on show (the right page). `due` is every to-link and to-check session of it, all types, in
 * tab order (`order` already runs by tab); `leftOver` is the same for earlier seasons, newest first, and is never
 * counted.
 */
export function panelItems(
  all: readonly Session[],
  right: number,
  tab: string,
  tabs: readonly ExplorerTab[] = []
): { due: PanelItem[]; leftOver: PanelItem[] } {
  const make = (s: Session) => itemOf(s, all, right, tab, tabs)
  return {
    due: all
      .filter((s) => s.season === right && isDue(s))
      .sort(byOrder)
      .map(make),
    leftOver: all
      .filter((s) => s.season < right && isDue(s))
      .sort((a, b) => b.season - a.season || byOrder(a, b))
      .map(make),
  }
}

/** The sentence under the panel's head: what to do with what it lists. Empty when nothing is due. */
export function panelLede(due: readonly PanelItem[], right: number): string {
  const link = due.some((i) => i.kind === 'to_link')
  const check = due.some((i) => i.kind === 'check')
  if (!link && check) {
    return 'Linked to an earlier season, but something changed and nobody has looked: keep the link, or change it.'
  }
  return [
    link &&
      `No link to ${right - 1} yet. ${
        due.some((i) => i.draggable)
          ? `Drag one left onto the ${right - 1} card it continues, or use its buttons.`
          : 'Use the buttons on each one.'
      }`,
    check && 'The others are linked but need a look: keep the link, or change it.',
  ]
    .filter(Boolean)
    .join(' ')
}

/** An item's button, in the panel's narrow column: short where the item's own words already say the rest. */
export function panelLabel(action: Action, item: Pick<PanelItem, 'suggestion'>): string {
  const short =
    action.kind === 'link' ||
    action.kind === 'not_same' ||
    (action.kind === 'pick' && item.suggestion !== null)
  return short ? action.short : action.label
}

/** The count in the panel head and on the strip: to link and to check, of one season, or of one tab of it. */
export function dueCount(all: readonly Session[], season: number, tab?: string): number {
  return all.filter((s) => s.season === season && (!tab || s.tab === tab) && isDue(s)).length
}

/** Open when the season on show has anything to link, otherwise a rail. Left-overs never open it. */
export const panelStartsOpen = (all: readonly Session[], right: number): boolean =>
  dueCount(all, right) > 0

const SKIP = /^(of|the|a|an|and|to|w)$/i

/** Two characters for a rail chip: the first initial and a short number ("F2"), else two initials. */
export function railInitials(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !SKIP.test(w))
  if (!words.length) return '?'
  // The initial comes from the first word that starts with a letter, so a leading "2" is the number, not the initial.
  const named = words.filter((w) => /^[A-Za-z]/.test(w))
  const [one = '', two = ''] = named.length ? named : words
  const num = words.find((w) => /^\d{1,2}$/.test(w))
  if (num) return ((one[0] ?? '') + (one === num ? '' : num)).toUpperCase()
  return (two ? (one[0] ?? '') + (two[0] ?? '') : one.slice(0, 2)).toUpperCase()
}
