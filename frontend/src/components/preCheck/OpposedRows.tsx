import { useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronRight, Heart, Undo2 } from 'lucide-react'
import { Permission } from '../../constants/permissions'
import { usePermissions } from '../../hooks/usePermissions'
import {
  pairKey,
  type PreCheckActions,
  type SettledPair,
  type ShownPair,
} from '../../hooks/usePreCheck'
import type { OpposedAges, OpposedCamper, OpposedPair, OpposedSide } from '../../services/solver'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { Chip } from '../../kit/Chip'
import { KIT_BTN2, KIT_LINK_SM, KIT_WARN_INK } from '../../kit/tokens'
import { highlightSourceText } from '../../utils/highlightSourceText'
import { CamperName, LINE, ROW_LIST, TWO_LINES } from './rows'
import {
  ageSource,
  agesSentence,
  answerLabel,
  closedLine,
  flat,
  onlyNotes,
  optimizeSentence,
  settledWords,
  staffLine,
  staffStands,
  warningSentence,
  type PairAnswer,
} from './opposedWords'

/** Opens all requests of a camper, on the one named. */
export type OpenRequests = (
  camper: { cm_id: number; name: string },
  requestId: string | null
) => void

/** Apart: a no-entry sign, or only its outline where nothing but a note says so. */
function ApartMark({ soft = false }: { soft?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={14}
      height={14}
      className="flex-none text-red-600 dark:text-red-500"
    >
      {soft ? (
        <>
          <circle cx="8" cy="8" r="6.7" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <rect x="4.4" y="7.1" width="7.2" height="1.8" rx=".5" fill="currentColor" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="7.5" fill="currentColor" />
          <rect x="3.4" y="6.5" width="9.2" height="3" rx=".7" fill="#fff" />
        </>
      )}
    </svg>
  )
}

const TogetherMark = () => (
  <Heart
    width={14}
    height={14}
    className="text-forest-600 dark:text-forest-300 flex-none fill-current"
  />
)

const names = (pair: OpposedPair) => pair.campers.map((camper) => camper.name).join(' and ')

/** A camper's name opens their requests, on the one that belongs to this row. */
function RequestsOf({
  camper,
  sides,
  onOpen,
}: {
  camper: OpposedCamper
  sides: OpposedSide[]
  onOpen: OpenRequests | undefined
}) {
  const own = sides.find((side) => side.requester_cm_id === camper.cm_id)
  return (
    <CamperName
      camper={camper}
      onSelect={onOpen && (() => onOpen(camper, own?.request_id ?? null))}
    />
  )
}

function Sides({ pair, year }: { pair: OpposedPair; year: number }) {
  return (
    <div className={`mt-1 grid grid-cols-[86px_minmax(0,1fr)] gap-x-2 gap-y-[3px] ${LINE}`}>
      {pair.sides.map((side) => {
        const apart = side.request_type === 'not_bunk_with'
        const soft = onlyNotes(side)
        return (
          <div key={side.request_id} className="contents">
            <span
              className={`flex items-start gap-1.5 font-medium ${apart && !soft ? 'text-red-700 dark:text-red-400' : 'text-foreground'}`}
            >
              <span className="flex h-5 items-center">
                {apart ? <ApartMark soft={soft} /> : <TogetherMark />}
              </span>
              {apart ? 'Apart' : 'Together'}
            </span>
            <div className="text-foreground min-w-0">
              {side.answers.map((answer, i) => (
                <div key={i} className="[overflow-wrap:anywhere]">
                  <span className="text-muted-foreground">
                    {answerLabel(side, answer, pair.campers, year)}
                    {answer.text && ': '}
                  </span>
                  {highlightSourceText(flat(answer.text), flat(side.fragment ?? ''))}
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function SettleButtons({ pair, actions }: { pair: OpposedPair; actions: PreCheckActions }) {
  const { hasPermission } = usePermissions()
  if (!hasPermission(Permission.BUNKING_MANAGE)) return null
  const button = (answer: PairAnswer) => (
    <button
      type="button"
      className={KIT_BTN2}
      // One at a time: an answer moves the pairs, and the next one reads their places.
      disabled={actions.savingKey !== null}
      onClick={() => actions.settle(pair, answer)}
    >
      {answer === 'bunk_with' ? (
        <>
          <TogetherMark />
          Together
        </>
      ) : (
        <>
          <ApartMark />
          Apart
        </>
      )}
    </button>
  )
  return (
    <span className="flex flex-none gap-1.5">
      {button('bunk_with')}
      {button('not_bunk_with')}
    </span>
  )
}

interface PairProps {
  pair: OpposedPair
  actions: PreCheckActions | undefined
  onOpen: OpenRequests | undefined
}

/** The open pair: both sides with their words, and what Optimize does if nobody answers. */
function OpenPair({ pair, actions, onOpen }: PairProps) {
  const [one, other] = pair.campers
  return (
    <div role="group" aria-label={names(pair)} className="px-4 py-3">
      <div className="text-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {pair.campers.map((camper, i) => (
          <span key={camper.cm_id} className="contents">
            {i > 0 && <span className="text-muted-foreground">and</span>}
            <RequestsOf camper={camper} sides={pair.sides} onOpen={onOpen} />
          </span>
        ))}
        <span className="ml-auto flex gap-1.5">
          {pair.friend_group !== null && (
            <Chip
              shape="pill"
              tone="stone"
            >{`one friend group of ${String(pair.friend_group)}`}</Chip>
          )}
          {one?.cabin && one.cabin === other?.cabin && (
            <Chip shape="pill" tone="stone">{`both in ${one.cabin} now`}</Chip>
          )}
        </span>
      </div>
      {/* Without a season every day has its year. */}
      <Sides pair={pair} year={actions?.year ?? 0} />
      <div className="mt-2 flex items-center gap-4">
        <p className="text-muted-foreground min-w-0 flex-1 text-[13px] leading-[18px]">
          {optimizeSentence(pair)}
        </p>
        {actions && <SettleButtons pair={pair} actions={actions} />}
      </div>
    </div>
  )
}

/** A pair that waits while another one is open: the names, and a line each for who says together and who says apart. */
function ClosedPair({ pair, onOpen }: { pair: OpposedPair; onOpen: () => void }) {
  const line = (kind: PairAnswer) => {
    const { soft, whose, text, more } = closedLine(pair, kind)
    return (
      <span className="flex min-w-0 items-start gap-1.5">
        <span className="flex h-5 items-center">
          {kind === 'bunk_with' ? <TogetherMark /> : <ApartMark soft={soft} />}
        </span>
        <span className="text-foreground truncate">
          <span className="text-muted-foreground">
            {whose}
            {text && ': '}
          </span>
          {text}
        </span>
        {more && <span className="text-muted-foreground flex-none">{more}</span>}
      </span>
    )
  }
  const [one, other] = pair.campers
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`${BUTTON_LOOK.openRow} grid w-full grid-cols-[190px_minmax(0,1fr)_16px] items-start gap-x-4 px-4 py-2`}
    >
      <span className="text-foreground font-semibold">
        {`${one?.name ?? ''} and `}
        <br />
        {other?.name}
      </span>
      <span className="min-w-0">
        {line('bunk_with')}
        {line('not_bunk_with')}
      </span>
      <ChevronRight className="text-muted-foreground mt-0.5 h-4 w-4" />
    </button>
  )
}

/** What staff answered, in the place the pair had. */
function SettledPairRow({
  done,
  actions,
  onUndo,
}: {
  done: SettledPair
  actions: PreCheckActions
  onUndo: () => void
}) {
  // Staff's own field is named once, under all pairs.
  const warning = staffStands(done.pair, done.answer)
    ? null
    : warningSentence(done.pair, done.answer)
  return (
    <div className={`px-4 py-2 ${LINE}`}>
      <div className="flex items-center gap-2">
        <CheckCircle2 className="text-forest-600 dark:text-forest-300 h-4 w-4 flex-none" />
        <span className="text-foreground min-w-0">
          <span className="font-medium">
            {`${names(done.pair)}: ${done.answer === 'bunk_with' ? 'Together' : 'Apart'}.`}
          </span>{' '}
          <span className="text-muted-foreground">{settledWords(done.pair, done.answer)}</span>
        </span>
        <button
          type="button"
          className={`${KIT_LINK_SM} ml-auto inline-flex flex-none items-center gap-1`}
          disabled={actions.savingKey !== null}
          onClick={onUndo}
        >
          <Undo2 className="h-3 w-3" />
          Undo
        </button>
      </div>
      {warning && <p className={`${KIT_WARN_INK} pl-6 text-[13px]`}>{warning}</p>}
    </div>
  )
}

/**
 * The pairs of a list, one open at a time. With `opensFirst` the first that waits is open from the start, and after an
 * answer the next one; Undo opens its own pair again.
 */
export function PairList({
  rows,
  opensFirst,
  actions,
  onOpen,
}: {
  rows: ShownPair[]
  opensFirst: boolean
  actions: PreCheckActions | undefined
  onOpen: OpenRequests | undefined
}) {
  const [clicked, setClicked] = useState<string | null>(null)
  const waiting = rows.filter(({ done }) => !done).map(({ pair }) => pairKey(pair))
  const first = opensFirst ? waiting[0] : undefined
  const openKey = clicked !== null && waiting.includes(clicked) ? clicked : first
  const staffSays = staffLine(
    rows.filter(({ pair, done }) => staffStands(pair, done?.answer)).map(({ pair }) => pair),
    rows.length
  )
  return (
    <>
      {rows.map(({ pair, done }) => {
        const key = pairKey(pair)
        if (done && actions)
          return (
            <SettledPairRow
              key={key}
              done={done}
              actions={actions}
              onUndo={() => {
                setClicked(key)
                actions.undo(done)
              }}
            />
          )
        return key === openKey ? (
          <OpenPair key={key} pair={pair} actions={actions} onOpen={onOpen} />
        ) : (
          <ClosedPair key={key} pair={pair} onOpen={() => setClicked(key)} />
        )
      })}
      {staffSays && (
        <p
          className={`${KIT_WARN_INK} flex items-start gap-2 px-4 py-2 text-[13px] leading-[18px]`}
        >
          <AlertTriangle className="mt-px h-4 w-4 flex-none" />
          <span>{staffSays}</span>
        </p>
      )}
    </>
  )
}

/** Campers who asked for older and for younger kids. Nothing to do here: it says which one counts. */
export function AgesList({
  ages,
  onOpen,
}: {
  ages: OpposedAges[]
  onOpen: OpenRequests | undefined
}) {
  return (
    <div className={ROW_LIST}>
      {ages.map((one) => (
        <div key={one.camper.cm_id} className={TWO_LINES}>
          <RequestsOf camper={one.camper} sides={one.sides} onOpen={onOpen} />
          <div className="text-foreground">
            {one.sides.map((side) => (
              <div key={side.request_id}>
                <span className="text-muted-foreground">{ageSource(side)}:</span>{' '}
                {`${side.direction ?? ''} kids`}
              </div>
            ))}
          </div>
          <span className="text-muted-foreground text-right">{agesSentence(one)}</span>
        </div>
      ))}
    </div>
  )
}
