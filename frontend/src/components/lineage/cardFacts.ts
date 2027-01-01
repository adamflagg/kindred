/**
 * What a card says, and what a session's buttons are (spec 4.3 and 4.10). Every state is the server's answer on the
 * row (`state`, `link`, `via`, `check`, `kept`, `not_same`, `gap`); this only turns it into words and buttons.
 */
import {
  kidsOf,
  named,
  needsCheck,
  nightsText,
  priorsOf,
  firstSeason,
  skippedSeasons,
  refOf,
  type EditRequest,
  type Session,
} from './lineageIndex'
import { bestMatch } from './suggest'

export type ChipKind =
  | 'marker'
  | 'new'
  | 'notsame'
  | 'merge'
  | 'split'
  | 'was'
  | 'check'
  | 'gap'
  | 'len'
  | 'late'
  | 'end'

export interface Chip {
  kind: ChipKind
  text: string
}

/** Over 100 nights a session may drift by 2 before the length counts as changed (the audit's rule). */
function lengthChanged(a: number | null, b: number | null): boolean {
  if (a === null || b === null || a === b) return false
  return Math.abs(a - b) > (Math.min(a, b) > 100 ? 2 : 0)
}

/**
 * The chips under a card's name. `view.left` is the older season on the left page: a card there that nothing on the
 * right continues says so. A renamed session has no chip in either column, and a link by hand has none either.
 */
export function cardChips(s: Session, all: readonly Session[], view?: { left: number }): Chip[] {
  const chips: Chip[] = []
  const priors = priorsOf(s, all)
  if (s.marker) {
    chips.push({
      kind: 'marker',
      text: s.marker === 'placeholder' ? 'placeholder, not a link' : 'duplicate copy, not a link',
    })
  }
  if (s.state === 'new') chips.push({ kind: 'new', text: `New in ${s.season}` })
  if (s.state === 'new' && s.not_same) {
    chips.push({ kind: 'notsame', text: `not ${s.season - 1}'s ${s.not_same}` })
  }
  if (priors.length > 1) {
    chips.push({ kind: 'merge', text: `merged from ${priors.map((p) => p.name).join(' + ')}` })
  }
  const [only] = priors
  if (only && priors.length === 1) {
    const p = only
    if (kidsOf(p, all).filter((k) => k.season === s.season).length > 1) {
      chips.push({ kind: 'split', text: `split from ${p.name}` })
    } else if (p.name !== s.name && p.season < s.season - 1) {
      // The earlier name is off screen only when the link skips a season.
      chips.push({ kind: 'was', text: `${p.name} in ${p.season}` })
    }
  }
  if (needsCheck(s)) chips.push({ kind: 'check', text: 'to check' })
  // With no prior on the page the link goes back before the first season shown, and the length of the gap is unknown.
  const skipped = s.gap ? skippedSeasons(s, priors) : null
  if (skipped) chips.push({ kind: 'gap', text: `skips ${skipped}` })
  if (only && priors.length === 1 && lengthChanged(only.nights, s.nights)) {
    chips.push({ kind: 'len', text: `${only.nights}→${nightsText(s.nights as number)}` })
  }
  if (s.year !== s.season) chips.push({ kind: 'late', text: `filed under ${s.year}` })
  if (s.season === view?.left && !s.marker) {
    const right = view.left + 1
    const kids = kidsOf(s, all)
    if (!kids.some((k) => k.season === right)) {
      const later = kids.filter((k) => k.season > right).sort((a, b) => a.season - b.season)[0]
      chips.push({
        kind: 'end',
        text: later ? `skips ${right}, back ${later.season}` : `not in ${right}`,
      })
    }
  }
  return chips
}

/** The sentence the drawer's status line says (spec 4.10). */
export function statusSentence(s: Session, all: readonly Session[]): string {
  if (s.marker === 'placeholder') {
    return 'A placeholder: an empty shell created in advance. It asks for nothing and is never a link target.'
  }
  if (s.marker === 'duplicate') {
    return 'A duplicate: a second, empty copy of a session. It asks for nothing and is never a link target.'
  }
  if (s.state === 'first') {
    return `${s.season} is the first season shown here, so there is nothing earlier to link.`
  }
  if (s.state === 'to_link') {
    return `Not linked to anything in ${s.season - 1}. Year-over-year numbers skip it until it is linked or marked new.`
  }
  const priors = priorsOf(s, all)
  if (needsCheck(s)) {
    const p = priors[0]
    const nobody = 'Nobody has checked it: keep the link, or say it is not the same session.'
    if (s.check === 'renamed' && s.link === 'hand') {
      // A row names the session it was saved for: it is that name that changed, and the link may be to another id.
      return `Renamed in CampMinder since its link to ${p ? named(p) : 'another session'} was saved. Nobody has checked the new name: keep the link, or change it.`
    }
    if (s.check === 'renamed' && p) {
      return `Renamed since ${p.season} (was “${p.name}”) and still linked to it by the same CampMinder id. ${nobody}`
    }
    return `Linked${p ? ` to ${named(p)}` : ''} by the same CampMinder id, and it takes on that session's season setting. ${nobody}`
  }
  if (s.state === 'new' && s.not_same) {
    return `Not the same session as ${s.not_same} (${s.season - 1}), even with the same CampMinder id, so it counts as new in ${s.season}.`
  }
  if (s.state === 'new') return `Marked as new in ${s.season}.`
  const skipped = skippedSeasons(s, priors)
  // The server says "same id" only for the same id's own last season; read it off the session it links to.
  const sameId = priors.find((p) => p.cm_id === s.cm_id)?.season ?? s.season - 1
  const how = s.kept
    ? `Same CampMinder id as ${sameId}, and the link is saved.`
    : s.link === 'hand'
      ? 'Set by hand.'
      : s.via === 'same_id'
        ? `By rule: same CampMinder id as ${sameId}.`
        : "By rule: it kept last season's CampMinder id, and that session's lineage continues here."
  const names = priors.length
    ? priors.map(named).join(' and ')
    : `a session from before ${firstSeason(all)}`
  return `Continues ${names}${skipped ? `, skipping ${skipped}` : ''}. ${how}`
}

export type ActionKind =
  | 'link'
  | 'pick'
  | 'new'
  | 'keep'
  | 'change'
  | 'unlink'
  | 'not_same'
  | 'link_instead'
  | 'undo_new'
  | 'clear_marker'

export interface Action {
  kind: ActionKind
  /** The drawer's button. */
  label: string
  /** The narrower button on a card or in the panel. */
  short: string
  /** The edit it sends, ready for `onEdit`; null for the ones that open the picker. */
  request: EditRequest | null
  /** The session it links to, for `link`. */
  target?: Session
  primary?: boolean
}

/** The buttons for a session, by state (spec 4.10). The drawer adds "Open in the book" and "More". */
export function actionsFor(s: Session, all: readonly Session[]): Action[] {
  const me = refOf(s.id)
  const send = (action: EditRequest['action']): EditRequest => ({ action, ...me })
  const change: Action = { kind: 'change', label: 'Change link', short: 'Change', request: null }
  if (s.marker) {
    return [
      {
        kind: 'clear_marker',
        label: 'Clear marker',
        short: 'Clear marker',
        request: send('clear_marker'),
      },
    ]
  }
  if (s.state === 'first') return []
  // A kept link is its own CampMinder id's: the server never unlinks it, as the id would make the same link again.
  const canUnlink = s.link === 'hand' && !s.kept
  if (needsCheck(s)) {
    const keep: Action = {
      kind: 'keep',
      label: 'Keep the link',
      short: 'Keep the link',
      request: send('keep'),
      primary: true,
    }
    // "Not the same session" says "even with the same CampMinder id", which a link with a row need not have.
    if (canUnlink) {
      return [
        keep,
        change,
        { kind: 'unlink', label: 'Unlink', short: 'Unlink', request: send('unlink') },
      ]
    }
    return [
      keep,
      change,
      {
        kind: 'not_same',
        label: 'Not the same session',
        short: 'Not the same',
        request: send('new'),
      },
    ]
  }
  if (s.state === 'to_link') {
    const match = bestMatch(s, all)
    return [
      ...(match
        ? [
            {
              kind: 'link' as const,
              label: `Link to ${match.target.name}`,
              short: 'Link',
              request: { ...send('link'), target: refOf(match.target.id) },
              target: match.target,
              primary: true,
            },
          ]
        : []),
      { kind: 'pick', label: 'Pick a match', short: 'Pick', request: null },
      { kind: 'new', label: 'New this year', short: 'New', request: send('new') },
    ]
  }
  if (s.state === 'new') {
    return [
      {
        kind: 'link_instead',
        label: `Link to ${s.season - 1} instead`,
        short: 'Pick',
        request: null,
      },
      {
        kind: 'undo_new',
        label: s.not_same ? 'Undo “not the same”' : 'Undo “new this year”',
        short: 'Undo',
        request: send('undo_new'),
      },
    ]
  }
  if (canUnlink) {
    return [
      { ...change, primary: true },
      { kind: 'unlink', label: 'Unlink', short: 'Unlink', request: send('unlink') },
    ]
  }
  return [
    { ...change, primary: true },
    {
      kind: 'not_same',
      label: 'Not the same session',
      short: 'Not the same',
      request: send('new'),
    },
  ]
}
