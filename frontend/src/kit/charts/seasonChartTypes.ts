/** What the season charts (`SeasonCharts.tsx`) draw, as the pages hand it over. */

/** A line of the running-total chart, or a set of columns or ticks of the week-by-week one. */
export interface SeasonLine {
  /** The figure's key in the chart rows. */
  key: string
  year: number
  /** At the line's end: "2027", "Boys 2027". */
  label: string
  color: string
  /** The season on screen: the thick line, the columns. */
  now: boolean
  /** The compared season: a little thicker than the others. */
  lead?: boolean
  dash?: string
}

/** A flag over the chart: a registration opening, or today. */
export interface ChartMark {
  at: number
  text: string
  color: string
  today?: boolean
}

/** A ring on a line. Words are for one of them: the page says once what a ring means. */
export interface ChartRing {
  at: number
  y: number
  color: string
  text?: string
}

export type SeasonChartRow = Record<string, string | number | boolean | null>
/** The first and the last day (or week) shown. */
export type ChartRange = readonly [number, number]
