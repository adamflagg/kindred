import { GitFork, GitMerge, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { Keycap } from '../../kit/Keycap'
import { PairTag } from '../../kit/PairedCards'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import type { BookLink } from './bookModel'
import { untrackedWords } from './bookWords'
import { LINE } from './lineLooks'

function Item({ sign, children }: { readonly sign: ReactNode; readonly children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {sign}
      {children !== undefined && <span>{children}</span>}
    </span>
  )
}

function Line({ kind }: { readonly kind: BookLink['kind'] }) {
  return (
    <svg viewBox="0 0 30 10" className="h-2.5 w-[30px]" fill="none">
      <path d="M1,5 L29,5" className={LINE[kind].rest} strokeDasharray={LINE[kind].dash} />
    </svg>
  )
}

/** Under the book: what each line and tag means, the keys, and what this season holds that no card shows. */
export function BookLegend({
  data,
  right,
}: {
  readonly data: SessionLineageExplorerResponse
  readonly right: number
}) {
  return (
    <div className="text-muted-foreground px-0.5 text-xs">
      <div
        data-testid="lineage-legend"
        className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pt-2.5"
      >
        <Item sign={<Line kind="rule" />}>continues by rule</Item>
        <Item sign={<Line kind="hand" />}>set by hand or saved</Item>
        <Item sign={<PairTag tone="neutral">renamed</PairTag>} />
        <Item
          sign={
            <PairTag tone="group">
              <GitFork />
              split
            </PairTag>
          }
        >
          one became parts
        </Item>
        <Item
          sign={
            <PairTag tone="group">
              <GitMerge />
              merged
            </PairTag>
          }
        >
          parts became one
        </Item>
        <Item sign={<Line kind="skip" />}>skipped a season</Item>
        <Item sign={<Line kind="likely" />}>likely match, not linked yet</Item>
        <Item
          sign={
            <span className="h-3 w-4 rounded border-[1.5px] border-amber-400 bg-amber-100 dark:border-amber-600 dark:bg-amber-900/40" />
          }
        >
          needs a link or “new this year”
        </Item>
        <span className="inline-flex items-center gap-1.5">
          <Item sign={<Keycap variant="key">←</Keycap>}>older</Item>
          <Item sign={<Keycap variant="key">→</Keycap>}>newer</Item>
        </span>
      </div>
      <div className="mt-2 flex items-start gap-1.5">
        <Info className="mt-px h-[13px] w-[13px] flex-none" />
        <span>{untrackedWords(data, right)}</span>
      </div>
    </div>
  )
}
