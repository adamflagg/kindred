/**
 * Season's figure filter: `?posted=<1|2|3|all>` / `?accepted=<1|2|3|all>` on the Requests grid, so a
 * Rounds & budget Posted or Accepted figure opens exactly the requests it counts. Hidden: no chip and
 * no control; the grid says what it is on a line of its own, with Show All.
 *
 * The hidden params are owner 10-06's option (a) ("a but c eventually"): the server sending each
 * figure's request ids would replace them, so this module is meant to be swapped out whole. Slice 4 J
 * built that for Reports counts (`?report=`, reportFilter.ts, on #2974's routes); a Season figure
 * needs its own ids route first, so this module stays until one exists.
 * Everything it knows lives here; GridFilters, useGridParams, filterRows, AidRequestsPage and the
 * queue walk only carry it.
 *
 * Its meaning (owner 12-08, CSTATE-CSS-G9, A: "lists that round only", replacing the cumulative
 * interim per owner 10-06): a round whose NUMBER is n is posted and not clawed back, and for accepted
 * also accepted, whatever pays for it (R10, owner 10-07), on a request still in Round n (`currentRound`,
 * the grid's `round=`). A request posted in Round 1 that has moved on to Round 2 leaves Round 1's
 * list. `all` is any round, wherever the request is now. Not reconciled keeps the moved-on request
 * (`matchesFigure`'s `stillInRound`). The budget strip's count
 * (bunking/financial_aid/decisions/budget.py) still counts every request posted in the round, moved on
 * or not, so a round's count can be above its list.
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

/**
 * `stillInRound`: a round's figure lists that round only (owner 12-08), in All and every view a user switches
 * to with it. The one exception is the amber "not yet confirmed" line, which opens Not reconciled on the same
 * param: there a request keeps its Round n money however far it has moved on, since that money is what is
 * unreconciled.
 */
export function matchesFigure(
  row: ApiAidGridRow,
  figure: SeasonFigure | null,
  { stillInRound = true }: { readonly stillInRound?: boolean } = {}
): boolean {
  if (figure === null) return true
  if (stillInRound && figure.round !== 'all' && currentRound(row) !== figure.round) return false
  return row.rounds.some(
    (r) =>
      (figure.round === 'all' || r.round === figure.round) &&
      r.status === 'posted' &&
      r.clawed_back !== true &&
      (figure.measure === 'posted' || r.accepted)
  )
}

function roundWords(round: FigureRound): string {
  return round === 'all' ? 'any round' : `Round ${String(round)}`
}

/** "Posted in Round 1": the grid's line over a figure's rows. */
export function figureWords(figure: SeasonFigure): string {
  const measure = figure.measure === 'posted' ? 'Posted' : 'Accepted'
  return `${measure} in ${roundWords(figure.round)}`
}

/** The CSV file name's words for a figure: "posted round 1", "accepted any round". */
export function figureCsvWords(figure: SeasonFigure): string {
  return `${figure.measure} ${roundWords(figure.round).toLowerCase()}`
}
