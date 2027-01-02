import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, CircleMinus, Heart, Search } from 'lucide-react'

import type { Updates } from '../../hooks/requests/useRequestSteps'
import { Chip } from '../../kit/Chip'
import { Keycap } from '../../kit/Keycap'
import { Segmented } from '../../kit/Segmented'
import { StateLine } from '../../kit/States'
import { KIT_BTN, KIT_BTN2, KIT_FIELD_GLYPH, KIT_FIELD_SEARCH, KIT_SUBHEAD } from '../../kit/tokens'
import { formatSourceField } from '../../utils/formatSourceField'
import { ageWord } from '../../utils/requestTypeLabel'
import { computeApproval, computeTargetUpdate, computeTypeUpdate } from '../requestEditableHelpers'
import { RED_INK } from './ink'
import {
  choiceOf,
  isAge,
  isApart,
  isFound,
  isSetAside,
  kindredSays,
  name,
  nameOf,
  noteWord,
  opposite,
  shortDay,
  stands,
  titleOf,
  type Ask,
  type Book,
  type Choice,
  type Clue,
  type Req,
} from './model'
import { AgeSign, ApartSign, ApprovedSign, Grade, StatusSign } from './signs'
import { useKeys } from './useKeys'
import { Text, Where, Words } from './Words'

const ROW = 'border-border flex w-full items-center gap-3 border-b px-3 text-left last:border-b-0'
const PRESS = 'hover:bg-forest-50/70 dark:hover:bg-forest-900/30 cursor-pointer'
const CLUE_INK: Readonly<Record<Clue['tone'], string>> = {
  good: 'text-forest-700 dark:text-forest-300',
  plain: 'text-muted-foreground',
  bad: 'text-amber-700 dark:text-amber-300 font-medium',
}

export const Title = ({ children }: { readonly children: ReactNode }) => (
  <h2 className="font-display text-foreground mb-3 text-[20px] leading-[26px] font-semibold text-balance">
    {children}
  </h2>
)

const KeySlot = ({ children }: { readonly children?: ReactNode }) => (
  <span className="flex w-5 flex-none justify-center">{children}</span>
)

/** Who an answer names, with what speaks for and against it. */
function ChoiceName({ c }: { readonly c: Choice }) {
  return (
    <span className="min-w-0 flex-1 text-sm leading-5">
      {c.age && (
        <span className="mr-1.5 inline-flex align-[-2px]">
          <AgeSign way={c.age} />
        </span>
      )}
      <span className="text-foreground font-semibold">{c.label}</span>
      <Grade p={c.person} />
      {c.clues.length > 0 && (
        <span className="ml-2 text-xs">
          {c.clues.map((x, i) => (
            <span key={x.text} className={CLUE_INK[x.tone]}>
              {x.text}
              {i < c.clues.length - 1 ? ', ' : ''}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

/** One answer: its key, the name, and what a press does. The one that stands has a check and no button. */
function Answer({
  c,
  now = false,
  verb,
  onPick,
}: {
  readonly c: Choice
  readonly now?: boolean
  readonly verb: ReactNode
  readonly onPick: () => void
}) {
  if (now) {
    return (
      <div className={`${ROW} py-2`}>
        <KeySlot>
          <ApprovedSign />
        </KeySlot>
        <ChoiceName c={c} />
      </div>
    )
  }
  return (
    <button type="button" onClick={onPick} className={`${ROW} ${PRESS} py-2`}>
      <KeySlot>{c.key && <Keycap variant="key">{c.key}</Keycap>}</KeySlot>
      <ChoiceName c={c} />
      <span className={`${c.strong ? KIT_BTN : KIT_BTN2} pointer-events-none flex-none`}>
        {verb}
      </span>
    </button>
  )
}

/** What else can be done: the same row, the same key column, words where the names stand. */
function Act({
  k,
  red = false,
  children,
  onClick,
}: {
  readonly k: string
  readonly red?: boolean
  readonly children: ReactNode
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${ROW} ${PRESS} ${red ? RED_INK : 'text-foreground'} py-[7px] text-sm leading-5 font-medium`}
    >
      <KeySlot>
        <Keycap variant="key">
          <span className="text-foreground">{k}</span>
        </Keycap>
      </KeySlot>
      {children}
    </button>
  )
}

const TOGETHER_OR_APART = [
  {
    value: 'bunk_with',
    label: 'Together',
    icon: Heart,
    iconTone: 'text-forest-600 dark:text-forest-300',
  },
  {
    value: 'not_bunk_with',
    label: 'Apart',
    icon: CircleMinus,
    iconTone: 'text-red-600 dark:text-red-400',
  },
] as const
const AGES = [
  { age: 'older', icon: ArrowUp },
  { age: 'younger', icon: ArrowDown },
] as const

/** Another camper of the session, or no camper at all but an age. */
function SomebodyElse({
  r,
  book,
  verb,
  onPerson,
  onAge,
  onClose,
}: {
  readonly r: Req
  readonly book: Book
  readonly verb: ReactNode
  readonly onPerson: (cmId: number) => void
  readonly onAge: (age: 'older' | 'younger') => void
  readonly onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const hits = useMemo(() => {
    const asker = book.here?.get(r.requester_id) ?? book.people.get(r.requester_id)
    return [...(book.here?.values() ?? [])]
      .filter(
        (p) =>
          p.cm_id !== r.requester_id &&
          (isAge(r) || p.cm_id !== r.requestee_id) &&
          (typed.trim()
            ? isFound(typed, p)
            : p.grade === asker?.grade && (!asker?.gender || p.gender === asker.gender))
      )
      .toSorted((a, b) => name(a).localeCompare(name(b)))
      .slice(0, 4)
      .map((p, i) => choiceOf(r, p, book, i === 0 ? '⏎' : ''))
  }, [typed, r, book])
  const first = hits[0]?.person
  return (
    <div className="bg-muted/30 border-border border-b last:border-b-0">
      <div className="relative m-2">
        <Search className={KIT_FIELD_GLYPH} />
        <input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'Enter' && first) onPerson(first.cm_id)
          }}
          placeholder={`Any camper in ${book.session}`}
          className={`${KIT_FIELD_SEARCH} w-full`}
        />
      </div>
      {!isAge(r) && (
        <div className="border-border flex items-center gap-2 border-b px-3 pb-2 text-[13px]">
          <span className="text-muted-foreground mr-1">Not one camper, but</span>
          {AGES.map(({ age, icon: Icon }) => (
            <button key={age} type="button" className={KIT_BTN2} onClick={() => onAge(age)}>
              <Icon className="text-sky-700 dark:text-sky-400" />
              {ageWord(age)}
            </button>
          ))}
        </div>
      )}
      {hits.map((c) => (
        <Answer
          key={c.person?.cm_id}
          c={c}
          verb={verb}
          onPick={() => c.person && onPerson(c.person.cm_id)}
        />
      ))}
      {hits.length === 0 && (
        <p className="text-muted-foreground px-3 pb-3 text-sm">
          {typed.trim()
            ? `No camper with that name in ${book.session}.`
            : 'Type a name to look for a camper.'}
        </p>
      )}
    </div>
  )
}

const SECTION = 'border-border mt-4 border-t pt-3'
const QUIET_QUOTE = 'border-border border-l-[3px] pl-3'
const SHORT_TEXT = 190

/** The opposite request between the same two. Only to read, a click opens it: Pre-Check is where such a pair is raised. */
function BetweenTheTwo({
  rows,
  words,
  book,
  onOpen,
}: {
  readonly rows: readonly Req[]
  readonly words: boolean
  readonly book: Book
  readonly onOpen: (id: string) => void
}) {
  if (rows.length === 0) return null
  return (
    <div className={SECTION}>
      <p className={`${KIT_SUBHEAD} mb-1.5`}>Also between these two</p>
      {rows
        .toSorted((a, b) => Number(a.status === 'declined') - Number(b.status === 'declined'))
        .map((y) => {
          const off = y.status === 'declined'
          return (
            <div key={y.id} className="mb-2 last:mb-0">
              <button
                type="button"
                onClick={() => onOpen(y.id)}
                className="hover:bg-muted/40 -mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-sm leading-5"
              >
                {isApart(y) && <ApartSign off={off} note={noteWord(y) !== ''} />}
                <span
                  className={
                    off ? 'text-muted-foreground' : isApart(y) ? RED_INK : 'text-foreground'
                  }
                >
                  {nameOf(y.requester_id, book)} {isApart(y) ? 'apart from' : 'asked for'}{' '}
                  {nameOf(y.requestee_id, book)}
                </span>
                <span className="ml-auto flex flex-none items-center gap-1.5">
                  {!words && (
                    <span className="text-muted-foreground text-xs">
                      {formatSourceField(y.source_field)}, {shortDay(y.created)}
                    </span>
                  )}
                  <StatusSign r={y} both={false} />
                </span>
              </button>
              {words && (
                <div className={QUIET_QUOTE}>
                  {y.original_text && (
                    <Text text={y.original_text} r={y} book={book} small max={SHORT_TEXT} />
                  )}
                  <Where field={y.source_field} day={y.created} />
                </div>
              )}
            </div>
          )
        })}
    </div>
  )
}

/** The camper's other answers, when one says more than the names that stand on the right anyway. */
function AlsoWritten({
  r,
  book,
  shown,
}: {
  readonly r: Req
  readonly book: Book
  readonly shown: readonly Req[]
}) {
  const own = book.requests.filter((y) => y.requester_id === r.requester_id)
  const words = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? []
  const names = new Set(
    own.flatMap((y) =>
      words(`${name(book.people.get(y.requestee_id))} ${y.requested_person_name ?? ''}`)
    )
  )
  const seen = new Set([r.original_text, ...shown.map((y) => y.original_text)])
  const more = own.filter((y) => {
    const text = y.original_text
    if (!text || seen.has(text) || y.source_field === 'socialize_with') return false
    seen.add(text)
    return words(text).filter((w) => !names.has(w)).length > 3
  })
  if (more.length === 0) return null
  return (
    <div className={SECTION}>
      <p className={`${KIT_SUBHEAD} mb-1.5`}>
        Also written about {book.people.get(r.requester_id)?.first_name ?? 'this camper'}
      </p>
      {more.map((y) => (
        <div key={y.id} className={`${QUIET_QUOTE} mb-2 last:mb-0`}>
          <Text text={y.original_text} book={book} small max={SHORT_TEXT} />
          <Where field={y.source_field} day={y.created} />
        </div>
      ))}
    </div>
  )
}

/** Kindred's own words on it, when they say something. */
function Kindred({ r }: { readonly r: Req }) {
  const says = kindredSays(r)
  if (!says) return null
  return (
    <p className="text-muted-foreground mt-1.5 pl-[15px] text-[13px] leading-[18px]">
      <b className="text-foreground font-semibold">Kindred{says.sure && `, ${says.sure}`}</b>
      {says.note && `: ${says.note}`}
    </p>
  )
}

/** The answers in every state: who fits while it waits, the one who was meant once it is settled, both ages always. */
function answersOf(r: Req, asked: Ask, book: Book): readonly Choice[] {
  if (isAge(r) || r.status === 'pending' || !r.requestee_id) return asked.choices
  const person = book.people.get(r.requestee_id)
  return person ? [choiceOf(r, person, book, '1')] : []
}

/**
 * One request in the middle of the page: the question, what was written, and every answer as a row with its key.
 * `key` it by the request.
 */
export function Question({
  r,
  asked,
  book,
  queue,
  campersFailed,
  onChange,
  onOpen,
  onSplit,
}: {
  readonly r: Req
  readonly asked: Ask
  readonly book: Book
  /** On the Pending list, where the arrow goes on to the next. */
  readonly queue: boolean
  /** Says so when the campers could not be read, so nobody can be offered. */
  readonly campersFailed: ReactNode
  readonly onChange: (updates: Updates) => void
  readonly onOpen: (id: string) => void
  readonly onSplit: () => void
}) {
  const [picking, setPicking] = useState(false)
  const apart = isApart(r)
  const age = isAge(r)
  const waits = r.status === 'pending'
  const approved = r.status === 'resolved'
  const answers = answersOf(r, asked, book)
  const stand = stands(r)

  const pickPerson = (cmId: number) => {
    setPicking(false)
    if (cmId === r.requestee_id) return onChange(computeApproval())
    return onChange({
      ...(age ? { ...computeTypeUpdate('bunk_with') } : {}),
      ...computeTargetUpdate({ requestee_id: cmId }),
    })
  }
  const pickAge = (way: 'older' | 'younger') => {
    setPicking(false)
    onChange(
      age
        ? computeApproval(way)
        : { ...computeTypeUpdate('age_preference'), ...computeApproval(way), confidence_score: 1 }
    )
  }
  const pick = (c: Choice) => (c.age ? pickAge(c.age) : c.person && pickPerson(c.person.cm_id))
  const isNow = (c: Choice) =>
    approved && (c.person ? c.person.cm_id === r.requestee_id : c.age === r.age_preference_target)
  const canDecline = r.status !== 'declined' || isSetAside(r)
  const decline = () => onChange({ status: 'declined' })
  const back = () => onChange({ status: 'pending' })

  useKeys({
    ...Object.fromEntries(answers.filter((c) => !isNow(c)).map((c) => [c.key, () => pick(c)])),
    s: () => setPicking(true),
    d: canDecline ? decline : undefined,
    p: waits ? undefined : back,
  })

  const verb = approved ? (
    'Change'
  ) : apart ? (
    <>
      <ApartSign size={13} />
      Keep apart
    </>
  ) : (
    'Approve'
  )
  const others = book.requests.filter(
    (y) =>
      y.requester_id === r.requester_id &&
      y.id !== r.id &&
      y.original_text === r.original_text &&
      !isAge(y)
  )
  const between = opposite(r, book)
  return (
    <div>
      <Title>{titleOf(r, asked, book)}</Title>
      <Words r={r} others={others} book={book} onSplit={onSplit} />
      <Kindred r={r} />
      <div className="border-border bg-card mt-3 overflow-hidden rounded-xl border">
        <div className="bg-muted/40 border-border flex min-h-10 items-center justify-between gap-3 border-b px-3 py-[6px]">
          <span className="flex min-w-0 items-baseline gap-2 text-[13px] leading-5">
            <Chip shape="pill" tone={stand.tone}>
              {stand.label}
            </Chip>
            <span className="text-muted-foreground min-w-0">{stand.words}</span>
          </span>
          {!age && (
            <Segmented<'bunk_with' | 'not_bunk_with'>
              label="Together or apart"
              value={apart ? 'not_bunk_with' : 'bunk_with'}
              options={TOGETHER_OR_APART}
              onChange={(type) => type !== r.request_type && onChange(computeTypeUpdate(type))}
            />
          )}
        </div>
        {answers.map((c) => (
          <Answer key={c.key + c.label} c={c} now={isNow(c)} verb={verb} onPick={() => pick(c)} />
        ))}
        {!book.here && asked.kind === 'who' && waits && (
          <div className={`${ROW} py-2`}>
            {campersFailed ?? <StateLine loading>Looking for who fits...</StateLine>}
          </div>
        )}
        <Act k="S" onClick={() => setPicking(!picking)}>
          {age ? 'A camper instead' : answers.length > 0 ? 'Somebody else' : 'Pick a camper'}
          <ChevronRight
            className={`text-muted-foreground ml-auto h-4 w-4 flex-none ${picking ? 'rotate-90' : ''}`}
          />
        </Act>
        {picking && (
          <SomebodyElse
            r={r}
            book={book}
            verb={verb}
            onPerson={pickPerson}
            onAge={pickAge}
            onClose={() => setPicking(false)}
          />
        )}
        {canDecline && (
          <Act k="D" red onClick={decline}>
            Decline
          </Act>
        )}
        {!waits && (
          <Act k="P" onClick={back}>
            Back to pending
          </Act>
        )}
      </div>
      {queue && (
        <p className="text-muted-foreground mt-2 flex items-center justify-end gap-1.5 text-xs">
          <Keycap variant="key">↓</Keycap>next
        </p>
      )}
      <BetweenTheTwo rows={between} words={!waits} book={book} onOpen={onOpen} />
      <AlsoWritten r={r} book={book} shown={waits ? [] : between} />
    </div>
  )
}

/** A camper opened without one request: everything that was written about them. */
export function CamperWords({ cmId, book }: { readonly cmId: number; readonly book: Book }) {
  const byText = Map.groupBy(
    book.requests.filter((r) => r.requester_id === cmId && !isAge(r) && r.original_text),
    (r) => r.original_text
  )
  return (
    <div>
      <Title>{nameOf(cmId, book)}</Title>
      <div className="space-y-3">
        {[...byText.entries()].map(([text, [first, ...others]]) =>
          first ? (
            <div
              key={first.id}
              className="border-forest-400 dark:border-forest-600 border-l-[3px] pl-3"
            >
              <Text text={text} others={[first, ...others]} book={book} />
              <Where field={first.source_field} day={first.created} />
            </div>
          ) : null
        )}
        {byText.size === 0 && (
          <p className="text-muted-foreground text-sm">Nothing was written about friends.</p>
        )}
      </div>
    </div>
  )
}
