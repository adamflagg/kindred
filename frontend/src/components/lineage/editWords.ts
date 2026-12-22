/**
 * The words around one edit: the sentence of what will change, the toast, what else moves, and how hard to ask first
 * (spec 4.9, 6.5 and 10). The plan from the server is the truth: `also_moves[].words` are shown as given, never
 * shortened, and the price table is read from `price_moves`.
 */
import type { LineageMove, LineagePlanResponse } from '../../types/api-generated'
import {
  named,
  newestSeason,
  refOf,
  seasonSpan,
  sessionById,
  type EditRequest,
  type Session,
} from './lineageIndex'

export interface EditWords {
  /** What will change, in one sentence, for the confirm. */
  change: string
  toast: string
  /** The confirm's question, for the strong one. */
  title: string
  /** What the confirm's button does, in the words of the button that asked. */
  verb: string
  /** What else moves: the planner's own words first, then plain moves, then prices. */
  also: string[]
  /** "2024–2025 is an older pair, ..." when an older pair is touched, else null. */
  older: string | null
  /** The screens whose numbers may move, for an older pair. */
  screens: string[]
  confirm: 'none' | 'small' | 'strong'
  /** The edit is already true: nothing is saved, and no toast may claim a change. */
  nothing: boolean
}

const pairText = ([a, b]: readonly [number, number]) => `${a}–${b}`

function list(items: ReadonlyArray<string | number>): string {
  return items.length === 1
    ? `${items[0]}`
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** A session of the plan by its ref, with the season it counts toward; refs off the page read their year. */
function label(all: readonly Session[], id: string): string {
  const s = sessionById(all, id)
  if (s) return named(s)
  const { year } = refOf(id)
  return `another session (${year})`
}

function labels(all: readonly Session[], ids: readonly string[]): string {
  return ids.map((id) => label(all, id)).join(' and ')
}

function plainMove(all: readonly Session[], move: LineageMove): string | null {
  if (JSON.stringify(move.before) === JSON.stringify(move.after)) return null
  const who = label(all, move.id)
  if (!move.before.length) return `${who} is now linked to ${labels(all, move.after)}.`
  if (!move.after.length) return `${who} loses its link to ${labels(all, move.before)}.`
  return `${who} moves from ${labels(all, move.before)} to ${labels(all, move.after)}.`
}

function priceLines(all: readonly Session[], plan: LineagePlanResponse): string[] {
  return plan.price_moves.map((m) => {
    const s = sessionById(all, m.id)
    const year = s?.year ?? refOf(m.id).year
    return `${label(all, m.id)} ${m.listed ? 'goes on' : 'comes off'} the ${year} price table.`
  })
}

/** Linked by staff to another session, so "Not the same session", which is about a kept id, is not what was pressed. */
const byHand = (s: Session): boolean => s.link === 'hand' && !s.kept

function sentences(request: EditRequest, s: Session | undefined, all: readonly Session[]) {
  const target = request.target
    ? sessionById(all, `${request.target.year}:${request.target.cm_id}`)
    : undefined
  // A session the page does not hold (it came and went since the page loaded): say it plainly, never "undefined".
  if (!s) return { change: 'This edit will be saved.', toast: 'Saved.' }
  const mine = `${s.name} (${s.season})`
  const where = named(s)
  const prior = s.prev.map((p) => label(all, p)).join(' + ') || 'another session'
  const was =
    s.prev.map((p) => sessionById(all, p)?.name ?? 'another session').join(' + ') ||
    'another session'
  const known = s.prev.flatMap((p) => sessionById(all, p) ?? [])
  const priors = known.map((p) => `${p.name} (${p.season})`).join(' + ')
  switch (request.action) {
    case 'link': {
      if (!target) return { change: 'The link will change.', toast: 'Linked.' }
      const skip = target.season < s.season - 1 ? seasonSpan(target.season + 1, s.season - 1) : null
      return {
        change: `${where} will continue ${named(target)}${skip ? `, skipping ${skip}` : ''}.`,
        toast: skip
          ? `Linked ${mine} to ${target.name} (${target.season}) as a skip-a-season link, past ${skip}.`
          : `Linked ${mine} to ${target.name} (${target.season}).`,
      }
    }
    case 'new': {
      if (s.state === 'linked' && known.length) {
        const kept = known.some((p) => p.cm_id === s.cm_id)
          ? ', even with the same CampMinder id'
          : ''
        const parted = byHand(s) ? 'no longer continues' : 'is not the same session as'
        return {
          change: `${where} will no longer continue ${prior}${kept}. It counts as new in ${s.season}.`,
          toast: `${mine} ${parted} ${priors}. It counts as new in ${s.season}.`,
        }
      }
      return {
        change: `${where} will count as new in ${s.season}, linked to nothing in ${s.season - 1}.`,
        toast: `Marked ${s.name} as new in ${s.season}.`,
      }
    }
    case 'unlink':
      return {
        change: `${where} will no longer be linked to ${prior}.`,
        toast: `Unlinked ${mine} from ${was}.`,
      }
    case 'undo_new':
      // Without its row the kept id links it again. A season set on that row goes too, and then it may not.
      if (s.not_same && s.season === s.year) {
        const again = named({ ...s, name: s.not_same, season: s.season - 1 })
        return {
          change: `${where} will continue ${again} again.`,
          toast: `Linked ${mine} to ${again} again.`,
        }
      }
      return {
        change: `${where} will no longer be marked as new.`,
        toast: `${mine} is no longer marked as new.`,
      }
    case 'keep': {
      return {
        change: `${where} keeps its link to ${known.length ? prior : 'last season'}, and the link is saved.`,
        toast: `Kept ${mine} linked${priors ? ` to ${priors}` : ''}${s.check === 'renamed' ? ', renamed' : ''}.`,
      }
    }
    case 'mark_placeholder':
    case 'mark_duplicate': {
      const word = request.action === 'mark_placeholder' ? 'a placeholder' : 'a duplicate'
      return {
        change: `${where} becomes ${word}: greyed, asks for nothing, and is never a link target.`,
        toast: `Marked ${mine} as ${word}. It asks for nothing.`,
      }
    }
    case 'clear_marker': {
      const word = s.marker === 'duplicate' ? 'a duplicate' : 'a placeholder'
      return {
        change: `${where} stops being ${word}.`,
        toast: `${mine} is no longer ${word}.`,
      }
    }
    case 'set_season': {
      const to = request.lineage_season ?? s.year
      if (to < s.year) {
        return {
          change: `${s.name}, filed under ${s.year}, will count toward ${to} in its lineage (it moves from the ${s.season} page to the ${to} page).`,
          toast: `${s.name} (filed under ${s.year}) now counts toward ${to}.`,
        }
      }
      return {
        change: `${s.name} will count toward ${to}, where CampMinder filed it (it moves from the ${s.season} page to the ${to} page).`,
        toast: `${s.name} now counts toward ${to}, where it is filed.`,
      }
    }
  }
}

function verbOf(request: EditRequest, s: Session | undefined): string {
  switch (request.action) {
    case 'link':
      return 'Link'
    case 'new':
      return s?.state === 'linked' && !byHand(s) ? 'Not the same session' : 'New this year'
    case 'unlink':
      return 'Unlink'
    case 'undo_new':
      return s?.not_same ? 'Undo “not the same”' : 'Undo “new this year”'
    case 'keep':
      return 'Keep the link'
    case 'mark_placeholder':
      return 'Mark placeholder'
    case 'mark_duplicate':
      return 'Mark duplicate'
    case 'clear_marker':
      return 'Clear marker'
    case 'set_season':
      return `Count it toward ${request.lineage_season ?? request.year}`
  }
}

function titleOf(pairs: LineagePlanResponse['pairs']): string {
  const [only] = pairs
  if (!only) return 'Change this link?'
  return pairs.length === 1
    ? `Change how ${only[0]} and ${only[1]} link?`
    : `Change links across ${list(pairs.map(pairText))}?`
}

/** What an unlink or an undo-new deletes along with the row: a season setting, and a note. */
function lossLines(request: EditRequest, s: Session | undefined): string[] {
  if (!s || (request.action !== 'unlink' && request.action !== 'undo_new')) return []
  const lines: string[] = []
  if (s.season !== s.year) {
    lines.push(
      `${s.name} counts toward ${s.season}, though CampMinder filed it under ${s.year}. Saving this takes that away.`
    )
  }
  if (s.note.trim()) lines.push(`It has a note, which goes with it: “${s.note}”`)
  if (lines.length) lines.push(`Undo brings ${lines.length === 2 ? 'both' : 'it'} back.`)
  return lines
}

export function editWords(
  request: EditRequest,
  plan: LineagePlanResponse,
  all: readonly Session[]
): EditWords {
  const s = sessionById(all, `${request.year}:${request.cm_id}`)
  const said = sentences(request, s, all)
  const asked = { title: titleOf(plan.pairs), verb: verbOf(request, s) }
  if (!plan.rows.length) {
    return {
      ...asked,
      change: 'Nothing to change: it already is that way.',
      toast: 'Nothing to change: it already is that way.',
      also: [],
      older: null,
      screens: [],
      confirm: 'none',
      nothing: true,
    }
  }

  const given = plan.also_moves.filter((m) => m.words).map((m) => m.words)
  const plain = plan.also_moves.flatMap((m) => plainMove(all, m) ?? [])
  const reviewed = plan.also_reviewed.map(
    (id) => `${label(all, id)} is saved as it stands. Its link does not change.`
  )
  const prices = priceLines(all, plan)
  const loss = lossLines(request, s)
  const also = [...loss, ...given, ...plain, ...reviewed, ...prices]

  const newest = newestSeason(all)
  const older = plan.pairs.filter(([, newer]) => newer < newest)
  const strong = older.length > 0
  const asks =
    plan.also_moves.length > 0 ||
    plan.also_reviewed.length > 0 ||
    loss.length > 0 ||
    ((request.action === 'unlink' || request.action === 'undo_new') && prices.length > 0)

  const screens: string[] = []
  if (strong) {
    const pairs = plan.pairs.map(pairText)
    screens.push(
      `Overview, Day 1, Velocity, Today, Forecast, Cancellations, Waitlist and Retention: their ${list(pairs)} comparisons`,
      `The solver, Check Bunking and the weekend boards: what they read from the season before, for ${list(plan.pairs.map(([, b]) => b))}`
    )
    if (plan.price_moves.length) {
      const years = [
        ...new Set(plan.price_moves.map((m) => sessionById(all, m.id)?.year ?? refOf(m.id).year)),
      ].sort()
      screens.push(
        `Manage › Registration: the ${list(years)} price ${years.length > 1 ? 'tables' : 'table'}, where a marked session is left off`
      )
    }
  }
  const olds = older.map(pairText)
  const moved =
    isMarker(request) && plan.also_moves.length
      ? ` ${plan.also_moves.length} other session${plan.also_moves.length === 1 ? '' : 's'} moved with it.`
      : ''
  const confirm = strong ? 'strong' : asks ? 'small' : 'none'
  // A question lists the prices that move; without one, only the toast can say it.
  const priced = confirm === 'none' ? prices.map((line) => ` ${line}`).join('') : ''
  return {
    ...asked,
    change: said.change,
    toast: said.toast + moved + priced,
    also,
    older: strong
      ? `${list(olds)} ${olds.length === 1 ? 'is an older pair' : 'are older pairs'}, not the newest (${pairText([newest - 1, newest])}). Staff have already read numbers that compare ${olds.length === 1 ? 'those seasons' : 'them'}, and some may change.`
      : null,
    screens,
    confirm,
    nothing: false,
  }
}

const isMarker = (request: EditRequest) =>
  request.action === 'mark_placeholder' || request.action === 'mark_duplicate'
