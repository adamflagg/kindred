import type { Ref } from 'react'
import { SeasonPairStrip, type SeasonPairStripHandle } from '../../kit/SeasonPairStrip'
import { Segmented } from '../../kit/Segmented'
import { Toolbar, ToolbarLabel } from '../../kit/Toolbar'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { dueWords, yearTitle } from './bookWords'
import { dueCount } from './panelItems'

/** The one row over the book: a choice per program, what an edge has to say, and the season strip. */
export function LineageToolbar({
  data,
  tab,
  left,
  status,
  strip,
  onTab,
  onTurn,
  onEdge,
}: {
  readonly data: SessionLineageExplorerResponse
  readonly tab: string
  readonly left: number
  readonly status: string
  readonly strip: Ref<SeasonPairStripHandle>
  readonly onTab: (tab: string) => void
  readonly onTurn: (left: number) => void
  readonly onEdge: (side: 'left' | 'right') => void
}) {
  const { sessions, seasons } = data
  const right = left + 1
  return (
    <Toolbar
      left={
        <Segmented
          label="Program"
          value={tab}
          options={data.tabs.map(({ key, label }) => ({
            value: key,
            label,
            count: sessions.filter((s) => s.season === right && s.tab === key).length,
            flagged: {
              count: dueCount(sessions, right, key),
              title: dueWords(sessions, right, key),
            },
          }))}
          onChange={(next) => {
            if (next !== tab) onTab(next)
          }}
        />
      }
      status={status}
      right={
        <ToolbarLabel text="Seasons" plain>
          <SeasonPairStrip
            ref={strip}
            label="Seasons"
            left={left}
            seasons={seasons.map((year) => ({
              year,
              flagged: dueCount(sessions, year),
              title: yearTitle(seasons, left, year, dueWords(sessions, year)),
            }))}
            onTurn={onTurn}
            onEdge={onEdge}
          />
        </ToolbarLabel>
      }
    />
  )
}
