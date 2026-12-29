import { useMemo, useRef, useState } from 'react'

import { useFreshAidGrants } from '../../../hooks/camperships/useAidGrants'
import { useAidPlaceGrants } from '../../../hooks/camperships/useAidGrantWrites'
import { useAidSessionRecords } from '../../../hooks/camperships/useAidSessionNames'
import type { ApiAidNeedsCamper } from '../../../types/api-types'
import { Picker } from '../../../kit/Picker'
import { KIT_AMBER_NOTE, KIT_BTN, KIT_BTN2, KIT_PANEL_HEAD, KIT_PMETA } from '../../../kit/tokens'
import { EditorActions, EditorField, EditorForm, EditorGrid } from '../../../kit/EditorLayout'
import type { PickerOption } from '../../../kit/pickerWords'
import { aidSessionNamer } from '../sessions/sessionShort'
import { refusalWords } from '../money/refusal'
import {
  candidateSessions,
  evidenceLines,
  needsSessionPick,
  pickedSession,
  placedGrantWords,
  sessionOptions,
  placementFor,
  stillNeedsCamper,
  SUGGESTS_CONFIRMS,
} from './placeModel'

/**
 * Place a household-level grant line on a camper (spec §8.2; D16, D126; casework; final UX §24): the
 * household's candidates in the white picker, the suggestion pre-picked, what it does beside it, the
 * buttons on one row. A grant placement overwrites rather than refuses, so it reads the line again just
 * before sending (P-9) and sends nothing if someone placed it meanwhile.
 */
export function PlaceCamperForm({
  need,
  year,
  onCancel,
  onDone,
  onRefused,
  onWhite = false,
}: {
  need: ApiAidNeedsCamper
  year: number
  onCancel: () => void
  onDone: (words: string) => void
  /** A refusal goes up too, where the page can unmount this form while its write is out. */
  onRefused?: ((words: string) => void) | undefined
  /** It opens inside a white card (the household page): the editor takes the band tint (EditorForm onWhite). */
  onWhite?: boolean | undefined
}) {
  const place = useAidPlaceGrants()
  const season = useAidSessionRecords(year)
  const nameOf = useMemo(() => aidSessionNamer([...(season?.values() ?? [])], year), [season, year])
  const fresh = useFreshAidGrants()
  const [only] = need.candidates
  const [person, setPerson] = useState(() =>
    need.suggestion !== null
      ? String(need.suggestion.person_cm_id)
      : need.candidates.length === 1 && only !== undefined
        ? String(only.person_cm_id)
        : ''
  )
  // The Session picker's value ("" = untouched: the camper's one session, else the suggestion's, else none yet).
  const [sessionPick, setSessionPick] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const refuse = (words: string) => {
    setProblem(words)
    onRefused?.(words)
  }

  const submit = async () => {
    if (inFlight.current) return
    if (person === '') {
      setProblem('Pick the camper')
      return
    }
    if (needsSessionPick(need, Number(person), sessionPick)) {
      setProblem('Pick a session')
      return
    }
    inFlight.current = true
    setBusy(true)
    setProblem(null)
    try {
      if (!stillNeedsCamper(await fresh(), need.grant.transaction_cm_id)) {
        refuse(
          'This line has its camper now: someone placed it since the page loaded. Nothing was written.'
        )
        return
      }
      const out = await place.mutateAsync({
        year,
        body: {
          placements: [
            placementFor(need, Number(person), pickedSession(need, Number(person), sessionPick)),
          ],
          note: '',
        },
      })
      onDone(placedGrantWords(out))
    } catch (caught) {
      refuse(refusalWords(caught))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const options: Array<PickerOption<string>> = [
    { value: '', label: 'Pick the camper' },
    ...need.candidates.map((c) => ({
      value: String(c.person_cm_id),
      label: need.suggestion?.person_cm_id === c.person_cm_id ? `${c.name} (suggested)` : c.name,
    })),
  ]

  const sessions = person === '' ? [] : candidateSessions(need, Number(person))
  const session = person === '' ? null : pickedSession(need, Number(person), sessionPick)
  // Owner 2026-10-10: no guessed session. Two or more and no suggestion: "Pick a session", and Place waits.
  const waiting = person !== '' && needsSessionPick(need, Number(person), sessionPick)
  const sessionChoices: Array<PickerOption<string>> = [
    ...(waiting ? [{ value: '', label: 'Pick a session' }] : []),
    ...sessionOptions(sessions, year, nameOf),
  ]
  const [onlySession] = sessions

  return (
    <div data-aid-editor="" data-testid="place-camper-form">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !inFlight.current) {
            event.preventDefault()
            onCancel()
          }
        }}
      >
        <EditorForm
          title="Put it on another camper"
          onWhite={onWhite}
          side={
            <div className="space-y-1">
              <p className={KIT_PANEL_HEAD}>What it does</p>
              <p className={KIT_PMETA}>
                It prices the camper’s unposted rounds with the grant; a posted amount stands.
              </p>
              {/* The facts behind the suggestion (the household page has no panel that says them); none with no suggestion. */}
              {evidenceLines(need).map((fact) => (
                <p key={fact} className={KIT_PMETA}>
                  {fact}
                </p>
              ))}
            </div>
          }
          actions={
            <EditorActions reason={`${SUGGESTS_CONFIRMS} One logged operation in History.`}>
              <button type="submit" className={KIT_BTN} disabled={busy || waiting}>
                {busy ? 'Placing…' : 'Put It There'}
              </button>
              <button type="button" className={KIT_BTN2} disabled={busy} onClick={onCancel}>
                Back
              </button>
              {problem !== null && <span className={KIT_AMBER_NOTE}>{problem}</span>}
            </EditorActions>
          }
        >
          <EditorGrid columns={2}>
            <EditorField label="Camper">
              <Picker
                label="Camper"
                size="field"
                value={person}
                options={options}
                onChange={(value) => {
                  setPerson(value)
                  setSessionPick('')
                }}
                className="w-full max-w-72 [&>button]:w-full"
              />
            </EditorField>
            {sessions.length > 1 && (
              <EditorField label="Session">
                <Picker
                  label="Session"
                  size="field"
                  value={String(session ?? '')}
                  options={sessionChoices}
                  onChange={setSessionPick}
                  className="w-full max-w-72 [&>button]:w-full"
                />
              </EditorField>
            )}
          </EditorGrid>
          {sessions.length === 1 && onlySession !== undefined && (
            <p className={KIT_PMETA} title={onlySession.name}>
              {nameOf(onlySession)}, the camper’s one session
            </p>
          )}
          <p className={KIT_PMETA}>
            {sessions.length > 1
              ? 'This camper has several sessions: pick the one the grant pays for · '
              : ''}
            it lowers that request’s share in the round it counts in
          </p>
        </EditorForm>
      </form>
    </div>
  )
}
