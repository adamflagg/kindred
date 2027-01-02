import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  CircleX,
  Info,
  OctagonAlert,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import type { PreCheckActions } from '../../hooks/usePreCheck'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { Chip } from '../../kit/Chip'
import { EmptyPanel } from '../../kit/States'
import { KIT_CARD_HEADING, KIT_SMALL, KIT_STOP_INK } from '../../kit/tokens'
import type { PreCheckResults } from '../../services/solver'
import {
  checkName,
  checkSentence,
  headingLine,
  isReason,
  PARTS,
  type CheckKey,
  type Findings,
  type Outcome,
} from './checks'
import { NothingRows, PendingRows, ReasonRows, RoomRows } from './FoundRows'
import { AgesList, PairList, type OpenRequests } from './OpposedRows'

const MARK: Record<Outcome, [LucideIcon, string]> = {
  ok: [CheckCircle2, 'text-forest-500 dark:text-forest-300'],
  stop: [OctagonAlert, 'text-red-600 dark:text-red-400'],
  short: [AlertTriangle, 'text-amber-600 dark:text-amber-400'],
  decide: [CircleHelp, 'text-amber-600 dark:text-amber-400'],
  nothing: [CircleX, 'text-red-600 dark:text-red-400'],
  cant: [CircleX, 'text-stone-500 dark:text-stone-400'],
  know: [Info, 'text-sky-600 dark:text-sky-400'],
}

function toneOf(key: CheckKey) {
  if (key === 'nothing') return 'red'
  return key === 'pairs' || key === 'pending' ? 'amber' : 'stone'
}

/** A check on the left. One that found nothing can't be picked, except the room, which shows the beds. */
function CheckButton({
  check,
  findings,
  isPicked,
  onPick,
}: {
  check: CheckKey
  findings: Findings
  isPicked: boolean
  onPick: () => void
}) {
  const has = findings.found.includes(check)
  const canPick = has || check === 'room'
  const count = check === 'room' ? 0 : findings.count(check)
  const [Icon, ink] = MARK[findings.outcome(check)]
  return (
    <button
      type="button"
      disabled={!canPick}
      onClick={onPick}
      className={`${isPicked ? BUTTON_LOOK.pickRowOn : BUTTON_LOOK.pickRow} flex w-full items-start gap-2`}
    >
      <span className="flex h-5 items-center">
        <Icon className={`${ink} h-4 w-4 flex-none`} />
      </span>
      <span
        className={`min-w-0 flex-1 ${has ? 'text-foreground font-medium' : 'text-muted-foreground'}`}
      >
        {checkName(check, findings)}
      </span>
      {count > 0 && (
        <Chip shape="pill" tone={toneOf(check)} className="flex-none">
          {count}
        </Chip>
      )}
      {!has && (
        <span className="text-muted-foreground flex-none text-xs leading-5">
          {check === 'room' ? 'enough' : 'none'}
        </span>
      )}
    </button>
  )
}

interface PreCheckBodyProps {
  findings: Findings
  statistics: PreCheckResults['statistics']
  picked: CheckKey | null
  onPick: (check: CheckKey) => void
  actions: PreCheckActions | undefined
  /** The board's own session, which tells its all-gender session apart. */
  boardCmId: number
  onOpenRequests: OpenRequests | undefined
  onSelectCamper: (cmId: string) => void
  onOpenPending: () => void
}

/**
 * Left every check with how it came out, right only the picked one. The left always has the same lines, so it sets the
 * height and nothing moves when another is picked; the right scrolls by itself.
 */
export function PreCheckBody(props: PreCheckBodyProps) {
  const { findings, picked, onPick } = props
  return (
    <div className="grid grid-cols-[272px_minmax(0,1fr)]">
      {/* 214px: the head, the numbers, the foot and a little air around the window. */}
      <nav className="border-border bg-muted/30 max-h-[calc(100vh-214px)] overflow-y-auto border-r px-2.5 py-3">
        {PARTS.map((part, i) => {
          const line = headingLine(part, findings)
          return (
            <div key={part.key} className={i > 0 ? 'mt-3' : ''}>
              <h3 className={`${KIT_CARD_HEADING} text-foreground px-2 pb-1 whitespace-nowrap`}>
                {part.name}
                {line && (
                  <span
                    className={`ml-2 text-xs ${part.key === 'stops' ? `${KIT_STOP_INK} font-semibold` : 'text-muted-foreground font-normal'}`}
                  >
                    {line}
                  </span>
                )}
              </h3>
              {part.checks.map((check) => (
                <CheckButton
                  key={check}
                  check={check}
                  findings={findings}
                  isPicked={picked === check}
                  onPick={() => onPick(check)}
                />
              ))}
            </div>
          )
        })}
      </nav>
      <div className="relative">
        <div
          key={picked ?? ''}
          data-testid="pre-check-picked"
          className="absolute inset-0 overflow-y-auto px-5 py-3.5"
        >
          {picked ? (
            <>
              <div className="mb-1.5 flex items-baseline gap-2.5">
                <h3 className={`${KIT_CARD_HEADING} text-foreground whitespace-nowrap`}>
                  {checkName(picked, findings)}
                </h3>
                {checkSentence(picked, findings) && (
                  <span className={KIT_SMALL}>{checkSentence(picked, findings)}</span>
                )}
              </div>
              <div className="divide-border border-border bg-card divide-y overflow-hidden rounded-xl border">
                <Picked {...props} check={picked} />
              </div>
            </>
          ) : (
            <EmptyPanel
              frame={false}
              icon={Sparkles}
              title="Nothing is in the way. Optimize can run."
            />
          )}
        </div>
      </div>
    </div>
  )
}

function Picked({
  check,
  findings,
  statistics,
  actions,
  boardCmId,
  onOpenRequests,
  onSelectCamper,
  onOpenPending,
}: PreCheckBodyProps & { check: CheckKey }) {
  if (isReason(check))
    return (
      <ReasonRows
        requests={findings.dead.filter(({ reasons }) => reasons.includes(check))}
        reason={check}
        boardCmId={boardCmId}
        onSelectCamper={onSelectCamper}
      />
    )
  switch (check) {
    case 'room':
      return <RoomRows findings={findings} statistics={statistics} />
    case 'pairs':
      return <PairList rows={findings.pairs} opensFirst actions={actions} onOpen={onOpenRequests} />
    case 'notes':
      return (
        <PairList
          rows={findings.notes}
          opensFirst={false}
          actions={actions}
          onOpen={onOpenRequests}
        />
      )
    case 'pending':
      return (
        <PendingRows findings={findings} onOpen={onOpenRequests} onOpenPending={onOpenPending} />
      )
    case 'nothing':
      return (
        <NothingRows
          campers={findings.nothing}
          boardCmId={boardCmId}
          onSelectCamper={onSelectCamper}
        />
      )
    case 'ages':
      return <AgesList ages={findings.ages} onOpen={onOpenRequests} />
  }
}
