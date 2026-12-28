import { Radio } from '../../../kit/Checkbox'
import { useEffect, useId, useMemo, useRef, useState } from 'react'

import { DataTable, type DataColumn } from '../../../kit/DataTable'
import {
  KIT_AMBER_NOTE,
  KIT_BODY,
  KIT_BTN,
  KIT_BTN2,
  KIT_FIELD,
  KIT_PHEAD,
  KIT_POPEN_META,
  KIT_SMALL,
  KIT_FGRID_LABEL,
} from '../../../kit/tokens'
import { EditorActions, EditorForm } from '../../../kit/EditorLayout'
import { Effects } from '../../../kit/Effects'
import { KIT_OK_INK } from '../../../kit/kitStyles'
import {
  cannotLink,
  linkEffects,
  preselected,
  typedLine,
  unreadWords,
  weekendUnread,
} from './adultFormModel'
import type {
  FormResponseOut,
  LinkCandidatesOut,
  LinkCandidateOut,
  LinkRequestOut,
  MatchSignal,
} from './intakeTypes'
import { tinyName, wordsOr, type SessionIndex } from './intakeModel'
import { sentWords, type Holder } from './linkedForm'

const KEYS = 'Enter saves · Esc cancels'
/** A search starts by itself this long after typing stops, from this many characters. Enter never waits. */
const SEARCH_PAUSE_MS = 400
const SEARCH_MIN = 2
const MUTED = 'text-muted-foreground'

function Clue({ hit, children }: { hit: boolean; children: string }) {
  return (
    <span>
      <span className={hit ? `${KIT_OK_INK} font-semibold` : MUTED}>{hit ? '✓' : '✗'}</span>{' '}
      {children}
    </span>
  )
}
const hit = (c: LinkCandidateOut, s: MatchSignal) => (c.signals ?? []).includes(s)

function heading(r: FormResponseOut, n: number, year: number, held: boolean): string {
  // No one suggested: everyone listed came from the search, whatever they are registered for.
  if (n === 0) return `Found in ${String(year)} registrations`
  const where =
    r.match_status === 'registered_elsewhere' || weekendUnread(r)
      ? 'another weekend'
      : 'the weekend chosen'
  const who = held
    ? 'Who else it matches'
    : r.match_status === 'ignored'
      ? 'Who it matches'
      : n === 1
        ? 'The suggestion'
        : 'The suggestions'
  return `${who}, registered for ${where}`
}

/**
 * Link… (adult aid form design §5; mock v2 steps 7–10, 19; K3 a, owner 10-29): GF-1 sends a response to staff when
 * the dashboard could not tie it to one person, so the people it may be come first, each with their evidence (or a
 * line saying no one matches), then a search for someone else (a typo, someone not yet registered). The typed line is the one place the respondent
 * email shows. On an ignored response, linking undoes the ignore. The kit's white EditorForm in the opened row.
 *
 * Link to Someone Else… (`held`, owner 2026-12-23) is the same editor on a form already linked: the person it is on now
 * is left out of the people offered and found, and it says what becomes of the request the form made for them.
 */
export function LinkResponseEditor({
  response,
  link,
  year,
  names,
  onLink,
  onCancel,
  search,
  held = null,
}: {
  response: FormResponseOut
  /** Link…'s own read: the typed answers and the candidates with their birthdate and email. */
  link: LinkCandidatesOut
  /** The page's season: the one the response is matched against and searched in, whenever it was sent. */
  year: number
  names: SessionIndex
  /** The person, where their request goes (`request_session_cm_ids`), and the one they already had, if any. */
  onLink: (
    personCmId: number,
    requestSessions: readonly number[],
    has?: LinkRequestOut
  ) => Promise<unknown>
  onCancel: () => void
  /** Someone else: a name, birthdate or CampMinder id among this season's registrations. */
  search: (query: string) => Promise<readonly LinkCandidateOut[]>
  /** On a form already linked: the person it comes off. */
  held?: Holder | null
}) {
  const [found, setFound] = useState<readonly LinkCandidateOut[]>([])
  /** The search that found no one, until the words change. */
  const [nobody, setNobody] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  /** Bumped by each search and each change of the words, so an answer to older words is dropped. */
  const latest = useRef(0)
  /** The words in the box are waiting to be searched, or being searched. */
  const [searching, setSearching] = useState(false)
  const pause = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (pause.current !== null) clearTimeout(pause.current)
    },
    []
  )
  /** The person it is on now: linking it to them again would change nothing. */
  const now = held === null ? 0 : (response.person_cm_id ?? 0)
  const offered = useMemo(
    () => (link.candidates ?? []).filter((c) => c.person_cm_id !== now),
    [link.candidates, now]
  )
  // A tie between the people offered picks no one, so staff choose (owner, 12-06); one clear best is picked. Derived
  // from the current list, so a refreshed list that now ties drops it. Staff's own pick outranks it and survives one.
  // On a form already linked, whoever else it matches it matched worse than that person, so staff always choose.
  const auto = useMemo(() => (held === null ? preselected(offered) : null), [offered, held])
  const [chosen, setChosen] = useState<LinkCandidateOut | null>(null)
  const pick = chosen?.person_cm_id ?? auto
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const searchId = useId()

  const people = useMemo(() => {
    const seen = new Set(offered.map((c) => c.person_cm_id))
    const results = found.filter((c) => !seen.has(c.person_cm_id))
    const listed = [...offered, ...results]
    // Whoever staff ticked stays listed when a later search leaves them out.
    return chosen === null || listed.some((c) => c.person_cm_id === chosen.person_cm_id)
      ? listed
      : [...offered, chosen, ...results]
  }, [offered, found, chosen])
  const picked = people.find((c) => c.person_cm_id === pick) ?? null

  const blocked = cannotLink(response)

  const save = async () => {
    if (inFlight.current || picked === null || blocked) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    try {
      await onLink(
        picked.person_cm_id,
        picked.request_session_cm_ids ?? [],
        ...(picked.request == null ? [] : [picked.request])
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't link the response")
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }
  const find = async (words: string) => {
    if (pause.current !== null) clearTimeout(pause.current)
    const q = words.trim()
    if (q === '') return
    setSearching(true)
    setError(null)
    setNobody(null)
    const mine = ++latest.current
    try {
      const people = (await search(q)).filter((c) => c.person_cm_id !== now)
      if (mine !== latest.current) return
      setFound(people)
      if (people.length === 0) setNobody(q)
    } catch (caught) {
      if (mine !== latest.current) return
      setError(caught instanceof Error ? caught.message : "Couldn't search the registrations")
    } finally {
      if (mine === latest.current) setSearching(false)
    }
  }
  const type = (words: string) => {
    setQuery(words)
    setNobody(null)
    setError(null)
    latest.current += 1
    if (pause.current !== null) clearTimeout(pause.current)
    const enough = words.trim().length >= SEARCH_MIN
    setSearching(enough)
    if (enough) pause.current = setTimeout(() => void find(words), SEARCH_PAUSE_MS)
    else setFound([])
  }

  const columns = useMemo(
    (): Array<DataColumn<LinkCandidateOut>> => [
      {
        key: 'pick',
        header: '',
        width: 30,
        sortable: false,
        inCsv: false,
        value: () => '',
        render: (c) => (
          <Radio
            aria-label={`Link to ${c.camper_name ?? ''}`}
            look="accent"
            className="m-0 align-[-1px]"
            checked={c.person_cm_id === pick}
            onChange={() => setChosen(c)}
          />
        ),
      },
      {
        key: 'person',
        header: 'Person',
        width: 250,
        value: (c) => c.camper_name ?? '',
        title: (c) => `${c.camper_name ?? ''} · ⌂ ${c.household_label ?? ''}`,
        render: (c) => (
          <span className="block truncate">
            <b className="font-semibold">{c.camper_name}</b>
            <span className={`${KIT_SMALL} ml-1`}>{`⌂ ${c.household_label ?? ''}`}</span>
          </span>
        ),
      },
      {
        key: 'registration',
        header: `${String(year)} registration`,
        width: 150,
        value: (c) => {
          const id = c.session_cm_ids?.[0] ?? 0
          return id === 0
            ? 'not registered'
            : `${tinyName(id, names)} · ${c.registration_status ?? 'enrolled'}`
        },
      },
      {
        key: 'name',
        header: 'Name',
        width: 68,
        value: (c) => (hit(c, 'name') ? 'yes' : 'no'),
        render: (c) => <Clue hit={hit(c, 'name')}>name</Clue>,
      },
      {
        key: 'birthdate',
        header: 'Birthdate',
        width: 118,
        value: (c) => c.birthdate ?? '',
        render: (c) => <Clue hit={hit(c, 'birthdate')}>{wordsOr(c.birthdate, 'birthdate')}</Clue>,
      },
      {
        key: 'email',
        header: 'Email',
        flex: true,
        value: (c) => c.email ?? '',
        render: (c) => <Clue hit={hit(c, 'email')}>{wordsOr(c.email, 'email')}</Clue>,
      },
    ],
    [pick, names, year]
  )

  const tied = offered.length > 1 && auto === null
  const effects = linkEffects(response, picked, names, tied, held).map((e) => ({
    sym: e.sym,
    text: (
      <>
        {e.lead !== '' && <b>{e.lead}</b>}
        {e.rest}
      </>
    ),
    then: e.then,
  }))

  const lead = (
    <>
      <p data-testid="link-typed" className={`${KIT_POPEN_META} mb-[5px] truncate`}>
        {typedLine(link).map((part) => (
          <span key={part.label}>
            {part.label}
            <b className="text-foreground font-semibold">{part.value}</b>
          </span>
        ))}
      </p>
      {people.length === 0 ? (
        <div
          className={`${MUTED} border-border bg-card rounded-lg border border-dashed px-2.5 py-1.5 ${KIT_BODY}`}
        >
          {blocked
            ? `${unreadWords(response)}, so no one was suggested.`
            : held !== null
              ? 'No one else is suggested. Search for them under Someone else.'
              : weekendUnread(response)
                ? "The form's weekend couldn't be read, so no one was suggested. Search for them under Someone else."
                : `No ${String(year)} registration matches “${link.name_typed ?? ''}” by name, birthdate or email. Checked every hour.`}
        </div>
      ) : (
        <>
          <span className={`${KIT_PHEAD} mt-0.5 mb-[3px] block`}>
            {heading(response, offered.length, year, held !== null)}
          </span>
          <DataTable<LinkCandidateOut>
            rows={people}
            columns={columns}
            rowKey={(c) => String(c.person_cm_id)}
            csvFilename="link-candidates.csv"
            hideToolbar
            nowrapHeaders
            sortable={false}
            highlighted={pick === null ? null : String(pick)}
            onHighlight={(key) => {
              const person = people.find((c) => String(c.person_cm_id) === key)
              if (person !== undefined) setChosen(person)
            }}
          />
        </>
      )}
    </>
  )
  const refusal = error

  return (
    <form
      data-aid-editor=""
      className="mt-2"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          if (!inFlight.current) onCancel()
        }
      }}
    >
      <EditorForm
        heading="phead"
        title={
          held === null
            ? `Link a Response · “${link.name_typed ?? ''}”${response.match_status === 'ignored' ? ' · undoes the ignore' : ''}`
            : `Link to Someone Else · “${link.name_typed ?? ''}”${sentWords(response)}`
        }
        lead={lead}
        side={<Effects items={effects} />}
        actions={
          <EditorActions>
            <button
              type="submit"
              className={KIT_BTN}
              disabled={picked === null || blocked || saving}
            >
              Link Response
            </button>
            <button type="button" className={KIT_BTN2} onClick={onCancel} disabled={saving}>
              Cancel
            </button>
            {refusal !== null ? (
              <span className={`${KIT_AMBER_NOTE} min-w-0 truncate`} title={refusal}>
                {refusal}
              </span>
            ) : (
              <span className={KIT_POPEN_META}>{KEYS}</span>
            )}
          </EditorActions>
        }
      >
        <div className="flex items-center gap-2">
          <label htmlFor={searchId} className={KIT_FGRID_LABEL}>
            Someone else
          </label>
          <input
            id={searchId}
            type="search"
            className={`${KIT_FIELD} min-w-0 flex-1`}
            placeholder={`Search ${String(year)} registrations: a name, birthdate or CampMinder id`}
            value={query}
            onChange={(event) => type(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void find(query)
              }
            }}
          />
        </div>
        {searching && <p className={`${KIT_POPEN_META} mt-1`}>Searching…</p>}
        {nobody !== null && (
          <p className={`${KIT_AMBER_NOTE} mt-1`}>
            {`No one ${held === null ? '' : 'else '}with a ${String(year)} registration matches “${nobody}”`}
          </p>
        )}
      </EditorForm>
    </form>
  )
}
