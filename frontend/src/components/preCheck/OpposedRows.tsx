import { useState } from 'react'
import { CheckCircle2, ChevronRight, Heart, Undo2 } from 'lucide-react'
import { Permission } from '../../constants/permissions'
import { usePermissions } from '../../hooks/usePermissions'
import { pairKey, type PreCheckActions, type SettledPair } from '../../hooks/usePreCheck'
import type { OpposedAges, OpposedCamper, OpposedPair, OpposedSide } from '../../services/solver'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { Chip } from '../../kit/Chip'
import { KIT_BTN2, KIT_LINK_SM, KIT_WARN_INK } from '../../kit/tokens'
import { CamperNameButton } from '../impossibility/CamperNameButton'
import { formatGradeOrdinal } from '../../utils/gradeUtils'
import { highlightSourceText } from '../../utils/highlightSourceText'
import {
  ageSource,
  agesSentence,
  answerLabel,
  leftWords,
  onlyNotes,
  optimizeSentence,
  settledWords,
  warningSentence,
  type PairAnswer,
} from './opposedWords'

/** Opens all requests of a camper, on the one named. */
export type OpenCamper = (camper: OpposedCamper, requestId: string | null) => void

const LINE = 'text-[13.5px] leading-5'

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

const ANSWERED: Record<PairAnswer, string> = {
  bunk_with: 'Together',
  not_bunk_with: 'Apart',
  left: 'Left both',
}

const names = (pair: OpposedPair) => pair.campers.map((camper) => camper.name).join(' and ')

/** Each camper's name opens their requests, on the one that belongs to this pair. */
function CamperName({
  camper,
  sides,
  onOpen,
}: {
  camper: OpposedCamper
  sides: OpposedSide[]
  onOpen: OpenCamper | undefined
}) {
  const own = sides.find((side) => side.requester_cm_id === camper.cm_id)
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold">
        {onOpen ? (
          <CamperNameButton
            cmId={camper.cm_id}
            name={camper.name}
            onSelect={() => onOpen(camper, own?.request_id ?? null)}
          />
        ) : (
          camper.name
        )}
      </span>
      <span className="text-muted-foreground text-xs"> {formatGradeOrdinal(camper.grade)}</span>
    </span>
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
                <div key={i} className="[overflow-wrap:anywhere] whitespace-pre-line">
                  <span className="text-muted-foreground">
                    {answerLabel(side, answer, pair.campers, year)}
                    {answer.text && ': '}
                  </span>
                  {highlightSourceText(answer.text, side.fragment)}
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
      {answer === 'bunk_with' && <TogetherMark />}
      {answer === 'not_bunk_with' && <ApartMark />}
      {answer === 'left' ? 'Leave both' : ANSWERED[answer]}
    </button>
  )
  return (
    <span className="flex flex-none gap-1.5">
      {button('bunk_with')}
      {button('not_bunk_with')}
      {button('left')}
    </span>
  )
}

interface RowProps {
  pair: OpposedPair
  year: number
  actions: PreCheckActions | undefined
  onOpen: OpenCamper | undefined
}

/** A pair that waits for an answer: both sides with their words, and what Optimize does as they stand. */
export function PairRow({ pair, year, actions, onOpen }: RowProps) {
  const [one, other] = pair.campers
  const warning = warningSentence(pair)
  return (
    <div role="group" aria-label={names(pair)} className="px-4 py-3">
      <div className="text-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {pair.campers.map((camper, i) => (
          <span key={camper.cm_id} className="contents">
            {i > 0 && <span className="text-muted-foreground">and</span>}
            <CamperName camper={camper} sides={pair.sides} onOpen={onOpen} />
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
      <Sides pair={pair} year={year} />
      <div className="mt-2 flex items-end gap-4">
        <p className="text-muted-foreground min-w-0 flex-1 text-[13px] leading-[18px]">
          {optimizeSentence(pair)}
          {warning && <span className={`${KIT_WARN_INK} block`}>{warning}</span>}
        </p>
        {actions && <SettleButtons pair={pair} actions={actions} />}
      </div>
    </div>
  )
}

/** A pair only a note keeps apart: one line, and the whole row once it is opened. */
export function NoteRow(props: RowProps) {
  const [isOpen, setIsOpen] = useState(false)
  const { pair, year } = props
  if (isOpen) return <PairRow {...props} />
  const [newest, ...older] = pair.sides
    .filter((side) => side.request_type === 'not_bunk_with')
    .flatMap((side) => side.answers.map((answer) => ({ side, answer })))
    .sort((a, b) => (b.answer.day ?? '').localeCompare(a.answer.day ?? ''))
  return (
    <div className={`px-3 py-1 ${LINE}`}>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`${BUTTON_LOOK.foldRowIconXs} w-full`}
      >
        <span className="text-foreground w-[290px] flex-none font-semibold">{names(pair)}</span>
        {newest && (
          <span className="text-foreground flex min-w-0 flex-1 items-start gap-1.5">
            <span className="flex h-5 items-center">
              <ApartMark soft />
            </span>
            <span>
              <span className="text-muted-foreground">
                {answerLabel(newest.side, newest.answer, pair.campers, year)}
                {': '}
              </span>
              {highlightSourceText(newest.answer.text, newest.side.fragment)}
              {older.length > 0 && (
                <span className="text-muted-foreground">
                  {` (and ${String(older.length)} more ${older.length === 1 ? 'line' : 'lines'})`}
                </span>
              )}
            </span>
          </span>
        )}
        <ChevronRight className="text-muted-foreground h-4 w-4 flex-none" />
      </button>
    </div>
  )
}

/** What staff answered, in the place the pair had. One left as it is stands here in every later check too. */
export function SettledRow({
  done,
  year,
  actions,
}: {
  done: SettledPair
  year: number
  actions: PreCheckActions | undefined
}) {
  const { hasPermission } = usePermissions()
  const isJustNow = actions?.leftHere.includes(pairKey(done.pair)) ?? false
  const warning = warningSentence(done.pair, done.answer)
  return (
    <div className={`px-4 py-2 ${LINE}`}>
      <div className="flex items-center gap-2">
        <CheckCircle2 className="text-forest-600 dark:text-forest-300 h-4 w-4 flex-none" />
        <span className="text-foreground min-w-0">
          <span className="font-medium">{`${names(done.pair)}: ${ANSWERED[done.answer]}.`}</span>{' '}
          <span className="text-muted-foreground">
            {done.answer === 'left'
              ? leftWords(done.pair, isJustNow, year)
              : settledWords(done.pair, done.answer)}
          </span>
        </span>
        {actions && hasPermission(Permission.BUNKING_MANAGE) && (
          <button
            type="button"
            className={`${KIT_LINK_SM} ml-auto inline-flex flex-none items-center gap-1`}
            disabled={actions.savingKey !== null}
            onClick={() => actions.undo(done)}
          >
            <Undo2 className="h-3 w-3" />
            Undo
          </button>
        )}
      </div>
      {warning && <p className={`${KIT_WARN_INK} pl-6 text-[13px]`}>{warning}</p>}
    </div>
  )
}

/** One camper asked older and younger. Nothing to do here: it says which one counts. */
export function AgesRow({ ages, onOpen }: { ages: OpposedAges; onOpen: OpenCamper | undefined }) {
  return (
    <div
      className={`grid grid-cols-[200px_minmax(0,1fr)_minmax(0,1.2fr)] items-baseline gap-x-3 px-4 py-1.5 ${LINE}`}
    >
      <CamperName camper={ages.camper} sides={ages.sides} onOpen={onOpen} />
      <span className="flex flex-wrap gap-x-4">
        {ages.sides.map((side) => (
          <span key={side.request_id}>{`${ageSource(side)}: ${side.direction ?? ''}`}</span>
        ))}
      </span>
      <span className="text-muted-foreground">{agesSentence(ages)}</span>
    </div>
  )
}
