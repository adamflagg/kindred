/**
 * `kit/charts/SeasonCharts` in a page's test: what a chart was given, on its node, and a button for each thing the
 * pointer does. `SeasonCharts.test.tsx` draws the real ones.
 */
import type { ChartRange, SeasonLine } from '../kit/charts/seasonChartTypes'

const keys = (lines: readonly SeasonLine[] = []) => lines.map((line) => line.key).join(' ')
interface StubProps {
  lines?: readonly SeasonLine[]
  now?: readonly SeasonLine[]
  priors?: readonly SeasonLine[]
  nowCancelled?: readonly SeasonLine[]
  priorsCancelled?: readonly SeasonLine[]
  marks: ReadonlyArray<{ text: string; at: number }>
  rings?: ReadonlyArray<{ text: string }>
  range: ChartRange
  fit?: boolean
  endRoom?: number
  onRange: (range: ChartRange) => void
}
const Stub = ({
  kind,
  onAt,
  ...p
}: StubProps & { kind: string; onAt: (at: number | null) => void }) => (
  <div
    data-testid="season-chart"
    data-kind={kind}
    data-lines={keys(p.lines ?? [...(p.now ?? []), ...(p.priors ?? [])])}
    data-cancelled={keys([...(p.nowCancelled ?? []), ...(p.priorsCancelled ?? [])])}
    data-marks={p.marks.map((m) => `${m.text} ${String(m.at)}`).join(', ')}
    data-rings={(p.rings ?? []).map((r) => r.text).join(', ')}
    data-range={p.range.join(' ')}
    data-fit={String(p.fit ?? false)}
    data-end-room={String(p.endRoom)}
  >
    <button onClick={() => onAt(0)}>point at 0</button>
    <button onClick={() => onAt(null)}>point away</button>
    <button onClick={() => p.onRange([1, 5])}>drag 1 to 5</button>
  </div>
)
export const SeasonTotalChart = (
  p: StubProps & { gap?: { upIsBad?: boolean }; onDay: (at: number | null) => void }
) => (
  <Stub kind={p.gap ? (p.gap.upIsBad ? 'gap, up is bad' : 'gap') : 'total'} onAt={p.onDay} {...p} />
)

export const SeasonWeekChart = (p: StubProps & { onWeek: (at: number | null) => void }) => (
  <Stub kind="weekly" onAt={p.onWeek} {...p} />
)
