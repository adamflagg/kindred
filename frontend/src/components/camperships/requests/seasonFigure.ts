/**
 * Season's figure filter: `?posted=<1|2|3|all>` / `?accepted=<1|2|3|all>` on the Requests grid, so a
 * Rounds & budget Posted or Accepted figure opens exactly the requests it counts. Hidden: no chip and
 * no control; the grid says what it is on a line of its own, with Show All.
 *
 * INTERIM, per the owner 10-06 ("a but c eventually"): the server sending each figure's request ids
 * replaces it, so this module is meant to be swapped out whole. Slice 4 J built that for Reports
 * counts (`?report=`, reportFilter.ts, on #2974's routes); a Season figure needs its own ids route
 * first, so this module stays until one exists.
 * Everything it knows lives here; GridFilters, useGridParams, filterRows, AidRequestsPage and the
 * queue walk only carry it.
 *
 * Its meaning is the budget's count (bunking/financial_aid/decisions/budget.py), not the grid's
 * `round=`: a round whose NUMBER is n (any round for `all`) is posted and not clawed back, and for
 * accepted also accepted, whatever pays for it (R10, owner 10-07). A request
 * posted in Round 1 that has moved on to Round 2 is still Round 1's figure, so a link never sends
 * `round=` (the round a request is in now) beside it. Owner 12-09 (CSTATE-CSS-G9, A) confirmed it: the
 * list matches the figure and the strip count, movers included, and each mover carries a "now in
 * Round N" tag (`movedOnWords`). That ruling replaced 12-08's "that round only".
 */
import type { ApiAidGridRow } from '../../../types/api-types'
import { currentRound } from './stage'

export type FigureMeasure = 'posted' | 'accepted'
export type FigureRound = 1 | 2 | 3 | 'all'

export interface SeasonFigure {
  readonly measure: FigureMeasure
  readonly round: FigureRound
}

/** The two params, in the order read: a URL carrying both (hand-made) is read as posted. */
const MEASURES: readonly FigureMeasure[] = ['posted', 'accepted']

function parseFigureRound(raw: string | null): FigureRound | null {
  return raw === '1' ? 1 : raw === '2' ? 2 : raw === '3' ? 3 : raw === 'all' ? 'all' : null
}

export function parseSeasonFigure(params: URLSearchParams): SeasonFigure | null {
  for (const measure of MEASURES) {
    const round = parseFigureRound(params.get(measure))
    if (round !== null) return { measure, round }
  }
  return null
}

/** The param as a link carries it on (the household link, a view link). */
export function figureParam(figure: SeasonFigure): Record<string, string> {
  return { [figure.measure]: String(figure.round) }
}

/** A Rounds & budget figure's param: its round, or `all` on a pool or total line (no round). */
export function figureLink(measure: FigureMeasure, round: number | null): Record<string, string> {
  return { [measure]: round === null ? 'all' : String(round) }
}

/** The names a clearing write deletes: both, so Show All leaves no figure behind. */
export const FIGURE_PARAMS: readonly FigureMeasure[] = MEASURES

export function matchesFigure(row: ApiAidGridRow, figure: SeasonFigure | null): boolean {
  if (figure === null) return true
  return row.rounds.some(
    (r) =>
      (figure.round === 'all' || r.round === figure.round) &&
      r.status === 'posted' &&
      r.clawed_back !== true &&
      (figure.measure === 'posted' || r.accepted)
  )
}

/**
 * The tag on a row a round's figure lists although the request has since moved on (owner 12-09,
 * CSTATE-CSS-G9, A): "now in Round 2". Null when it is still in the figure's round, for any round, or
 * with no figure.
 */
export function movedOnWords(row: ApiAidGridRow, figure: SeasonFigure | null): string | null {
  if (figure === null || figure.round === 'all') return null
  // A cancelled request is in no round now: its Cancelled pill says so (review 12-09).
  if (row.stage?.code === 'cancelled') return null
  const now = currentRound(row)
  return now !== null && now > figure.round ? `now in Round ${String(now)}` : null
}

function roundWords(round: FigureRound): string {
  return round === 'all' ? 'any round' : `Round ${String(round)}`
}

/** "Posted in Round 1": a figure in full, on its chip's title. */
export function figureWords(figure: SeasonFigure): string {
  const measure = figure.measure === 'posted' ? 'Posted' : 'Accepted'
  return `${measure} in ${roundWords(figure.round)}`
}

/** The toolbar chip's words: "Posted R1"; "Posted" for any round. */
export function figureChipWords(figure: SeasonFigure): string {
  const measure = figure.measure === 'posted' ? 'Posted' : 'Accepted'
  return figure.round === 'all' ? measure : `${measure} R${String(figure.round)}`
}

/** The CSV file name's words for a figure: "posted round 1", "accepted any round". */
export function figureCsvWords(figure: SeasonFigure): string {
  return `${figure.measure} ${roundWords(figure.round).toLowerCase()}`
}
