import { useState } from 'react'

import { getCampNameShort } from '../../../config/branding'
import {
  useAidArchiveFund,
  useAidCreateFund,
  useAidRestoreFund,
  useAidSaveFund,
  useAidSaveFundTerms,
} from '../../../hooks/camperships/useAidFundWrites'
import type { ApiAidFund, ApiAidFundTerms } from '../../../types/api-types'
import { Picker } from '../../../kit/Picker'
import { Segmented } from '../../../kit/Segmented'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_CUT,
  KIT_FIELD,
  KIT_PHEAD,
  KIT_PMETA,
  KIT_POPEN_TEXT,
} from '../../../kit/tokens'
import {
  EditorActions,
  EditorCheck,
  EditorField,
  EditorForm,
  EditorGrid,
} from '../../../kit/EditorLayout'
import { coversWords, termsPatch } from './fundersModel'
import { refusalWords } from './refusal'
import type { Pool } from './sourcesModel'

/**
 * The words when the season's settings saved and the name and notes save then failed. A 4xx is the
 * server's refusal, so they weren't saved; a 5xx or a dropped connection may have reached the
 * server, so the words say they may not have saved rather than claim either.
 */
function nameSaveWords(year: number, caught: unknown): string {
  const detail = caught instanceof Error ? caught.message : "couldn't save"
  const status =
    typeof caught === 'object' && caught !== null && 'status' in caught ? caught.status : null
  const refused = typeof status === 'number' && status >= 400 && status < 500
  return refused
    ? `Settings for ${String(year)} saved; the name and notes weren't: ${detail}`
    : `Settings for ${String(year)} saved; the name and notes may not have saved: ${detail}`
}

const NAME_MAX = 200
const NOTES_MAX = 2000
const LABEL_ASIDE = "For Development's report only; changes no money."

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`

type Side = 'camp' | 'outside'

/** Where the program groups' read stands: the picker and the Save reason say so until they are ready. */
export type PoolsState = 'loading' | 'error' | 'ready'
const POOLS_FACE: Readonly<Record<'loading' | 'error', string>> = {
  loading: 'groups loading…',
  error: "⚠ groups couldn't load",
}
const POOLS_REASON: Readonly<Record<'loading' | 'error', string>> = {
  loading: 'Groups loading…',
  error: "⚠ Groups couldn't load.",
}

/** A fund read with no terms for the season: what an omitted term keeps (nothing set). */
function noTerms(key: string, year: number): ApiAidFundTerms {
  return {
    fund_key: key,
    year,
    from_year: year,
    side: 'outside',
    by_request: false,
    program_families: [],
    reporting_group: null,
    reporting_group_label: '',
    needs_group: false,
    incentive: false,
    pays_last: false,
    aid_form_question: '',
    changed_at: '',
  }
}

/**
 * A fund's editor (who-pays spec §5, §9; mock `funderEditor`), or New funder when `fund` is null. Name and Notes
 * hold for every season; the program group, label and pays-last are the season's ("Settings for 2027"), and
 * a save sends only what changed (`termsPatch`), so a fund whose families span several groups keeps them unless a
 * group is picked. One program group per fund; its read-only "Covers" names the programs it reaches. The side
 * ("Who pays it") is picked once, on create, and only by finance (`canPickCampSide`, default an outside funder); it is
 * not shown on an edit or to anyone else, since the table's bands already say it (owner ruling 2026-12-08). The Label is
 * an either/or Need-based | Incentive; Pays last is for outside funders only, so it is hidden on the camp's side.
 */
export function FundEditor({
  fund,
  terms,
  year,
  pools,
  poolsState,
  names,
  canPickCampSide,
  lineNames,
  liveLineNames,
  onCancel,
  onDone,
  onArchive,
}: {
  fund: ApiAidFund | null
  terms: ApiAidFundTerms | null
  year: number
  pools: readonly Pool[]
  poolsState: PoolsState
  names: Readonly<Record<string, string>>
  canPickCampSide: boolean
  /** How many line names it pays, and how many of them have money in the current season (Archive… waits for none). */
  lineNames: number
  liveLineNames: number
  onCancel: () => void
  /** Saved: the status words and the fund's key. */
  onDone: (words: string, key: string) => void
  /** Archive… was asked for (an existing fund only). */
  onArchive?: () => void
}) {
  const camp = getCampNameShort()
  const isNew = fund === null
  const before = terms ?? noTerms(fund?.key ?? '', year)
  const [name, setName] = useState(fund?.name ?? '')
  const [notes, setNotes] = useState(fund?.notes ?? '')
  const [side, setSide] = useState<Side>(isNew ? 'outside' : before.side)
  const [group, setGroup] = useState<string | null>(before.reporting_group)
  const [incentive, setIncentive] = useState(before.incentive)
  const [paysLast, setPaysLast] = useState(before.pays_last)
  const [error, setError] = useState<string | null>(null)
  const create = useAidCreateFund()
  const saveFund = useAidSaveFund()
  const saveTerms = useAidSaveFundTerms()
  const busy = create.isPending || saveFund.isPending || saveTerms.isPending

  const byRequest = !isNew && before.by_request
  // "several groups" is the server's word (`reporting_group_label` with no single group), kept until a group is
  // picked. Families that map to no pool are not several groups: that fund still needs one.
  const severalGroups =
    !isNew && before.reporting_group === null && before.reporting_group_label !== ''
  // Program names that failed to load leave Covers out rather than spell the keys.
  const namesReady = Object.keys(names).length > 0
  const pool = pools.find((p) => p.key === group)
  const covers =
    byRequest || !namesReady
      ? ''
      : pool !== undefined
        ? // The stored group's own families while it stays picked (they can be narrower than the pool's).
          pool.key === before.reporting_group
          ? coversWords(before.program_families, names)
          : coversWords(pool.families, names)
        : group === null && severalGroups
          ? coversWords(before.program_families, names)
          : ''
  const draftPaysLast = side === 'camp' ? before.pays_last && !isNew : paysLast
  const patch = isNew
    ? {}
    : termsPatch(before, { reportingGroup: group, incentive, paysLast: draftPaysLast, note: '' })
  const fundChanged = !isNew && (name.trim() !== fund.name || notes.trim() !== fund.notes.trim())
  const changed = isNew || fundChanged || Object.keys(patch).length > 0
  // Only a terms save needs a group: a name or notes change saves without one.
  const termsSave = isNew || Object.keys(patch).length > 0
  const groupOk = byRequest || side === 'camp' || group !== null || severalGroups || !termsSave
  const reason = !groupOk
    ? poolsState === 'ready'
      ? 'Pick a program group.'
      : POOLS_REASON[poolsState]
    : name.trim() === ''
      ? 'A name is required.'
      : changed
        ? undefined
        : 'Nothing to save yet.'
  const ok = reason === undefined

  const save = async () => {
    if (!ok || busy) return
    setError(null)
    let termsSaved = false
    try {
      if (fund === null) {
        const made = await create.mutateAsync({
          body: {
            name: name.trim(),
            side,
            notes: notes.trim(),
            year,
            terms: {
              reporting_group: group,
              incentive,
              pays_last: side === 'outside' && paysLast,
            },
          },
        })
        onDone(`${made.name}: new funder saved.`, made.key)
        return
      }
      // The season's terms first: the write a camp-side refusal (403) stops, before the name moves.
      if (Object.keys(patch).length > 0) {
        await saveTerms.mutateAsync({ key: fund.key, year, body: patch })
        termsSaved = true
      }
      if (fundChanged) {
        await saveFund.mutateAsync({
          key: fund.key,
          body: { name: name.trim(), notes: notes.trim() },
        })
      }
      onDone(`${name.trim()}: saved. Its ${plural(lineNames, 'line name')} follow it.`, fund.key)
    } catch (caught) {
      setError(termsSaved ? nameSaveWords(year, caught) : refusalWords(caught))
    }
  }

  const groupOptions = pools.map((p) => ({ value: p.key, label: p.label }))
  const archiveBlocked =
    liveLineNames > 0
      ? `${plural(liveLineNames, 'line name')} still ${liveLineNames === 1 ? 'has' : 'have'} lines this season: archive it after the season`
      : ''

  return (
    <form
      data-testid="fund-editor"
      data-aid-editor=""
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!busy) onCancel()
        }
      }}
    >
      <EditorForm
        title={isNew ? 'New funder' : `Editing · ${fund.name}`}
        heading="phead"
        actions={
          <>
            <EditorActions reason={reason}>
              <button type="submit" className={KIT_BTN} disabled={!ok || busy}>
                {busy ? 'Saving…' : isNew ? 'Save Funder' : 'Save'}
              </button>
              <button type="button" className={KIT_BTN2} disabled={busy} onClick={onCancel}>
                Back
              </button>
              {!isNew && !byRequest && onArchive !== undefined && (
                <button
                  type="button"
                  className={KIT_BTN2}
                  disabled={busy || archiveBlocked !== ''}
                  title={archiveBlocked || 'Hidden from the pickers; history keeps it'}
                  onClick={onArchive}
                >
                  Archive…
                </button>
              )}
              {error !== null && <span className={KIT_AMBER_NOTE}>{error}</span>}
            </EditorActions>
            <p className={`${KIT_PMETA} mt-1.5`}>
              {isNew
                ? 'Then say who pays on each of its CampMinder lines: they sit in Needs a decision when they arrive.'
                : `Its ${plural(lineNames, 'line name')} follow the group, label and pays-last. Every save is logged with your name.`}
            </p>
          </>
        }
      >
        {/* For every season: the fund's name and its notes. */}
        <EditorGrid>
          <EditorField label="Name" htmlFor="fund-name">
            <input
              id="fund-name"
              type="text"
              className={`${KIT_FIELD} w-full`}
              placeholder="the grant program"
              maxLength={NAME_MAX}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </EditorField>
          <EditorField label="Notes" htmlFor="fund-notes">
            <input
              id="fund-notes"
              type="text"
              className={`${KIT_FIELD} w-full`}
              placeholder="optional: who qualifies, anything staff should know"
              maxLength={NOTES_MAX}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </EditorField>
        </EditorGrid>
        {/* The season's: what the fund is in the season shown (§5: an edit changes only this season). */}
        <p className={`${KIT_PHEAD} mt-2.5 mb-1`}>{`Settings for ${String(year)}`}</p>
        <EditorGrid>
          {isNew && canPickCampSide && (
            // A row of its own: Program group and Label stay in the left column below it (owner 2026-12-08).
            <EditorField label="Who pays it" wide>
              <Picker
                label="Who pays it"
                size="field"
                value={side}
                options={[
                  { value: 'outside', label: 'An outside funder' },
                  { value: 'camp', label: `${camp}'s own aid` },
                ]}
                onChange={(value) => setSide(value)}
              />
            </EditorField>
          )}
          {/* Outside: Program group | Pays last on one row, Label under Program group. The camp's side has no Pays
              last, so Program group takes the row and Label still sits under it (owner 2026-12-08). A by-request group
              takes the row too: its one-line value must never run into Pays last. */}
          <EditorField label="Program group" wide={byRequest || side === 'camp'}>
            {byRequest ? (
              <span className="flex min-w-0 items-center gap-2">
                <span className={`${KIT_POPEN_TEXT} flex-none whitespace-nowrap`}>
                  Each request&apos;s program
                </span>
                <span
                  className={`${KIT_PMETA} ${KIT_CUT}`}
                  title={`${fund.name} is reported under the program of the request it pays.`}
                >
                  {`${fund.name} is reported under the program of the request it pays.`}
                </span>
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                {/* The mock's 210px box: the face never jumps as a group is picked. */}
                <span className="w-[210px] flex-none">
                  <Picker
                    label="Program group"
                    size="field"
                    fill
                    value={group ?? ''}
                    options={groupOptions}
                    disabled={poolsState !== 'ready'}
                    {...(poolsState !== 'ready' ? { faceText: POOLS_FACE[poolsState] } : {})}
                    placeholder={severalGroups ? before.reporting_group_label : '— pick —'}
                    onChange={(value) => setGroup(value)}
                  />
                </span>
                <span
                  className={`${KIT_PMETA} ${KIT_CUT}`}
                  title={covers === '' ? 'One group per funder. Its lines follow it.' : covers}
                >
                  {covers === '' ? 'One group per funder. Its lines follow it.' : covers}
                </span>
              </span>
            )}
          </EditorField>
          {side === 'outside' && (
            <EditorCheck
              id="fund-pays-last"
              label="Pays last"
              checked={draftPaysLast}
              onChange={setPaysLast}
              wide={false}
              aside={`${camp} awards first; this funder covers the rest.`}
            >
              Doesn&apos;t lower our award
            </EditorCheck>
          )}
          <EditorField label="Label">
            <span className="flex min-w-0 items-center gap-2">
              <Segmented
                label="Label"
                value={incentive ? 'incentive' : 'need'}
                options={[
                  { value: 'need', label: 'Need-based' },
                  { value: 'incentive', label: 'Incentive' },
                ]}
                onChange={(value) => setIncentive(value === 'incentive')}
              />
              <span className={`${KIT_PMETA} ${KIT_CUT}`} title={LABEL_ASIDE}>
                {LABEL_ASIDE}
              </span>
            </span>
          </EditorField>
        </EditorGrid>
      </EditorForm>
    </form>
  )
}

/**
 * Archive or Restore a fund (mock `restore:`): archived, it leaves the pickers and stays for history. The server
 * refuses an archive while its lines have money this season, and says how many.
 */
export function FundStateEditor({
  fund,
  action,
  onCancel,
  onDone,
}: {
  fund: ApiAidFund
  action: 'archive' | 'restore'
  onCancel: () => void
  onDone: (words: string) => void
}) {
  const archive = useAidArchiveFund()
  const restore = useAidRestoreFund()
  const busy = archive.isPending || restore.isPending
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    setError(null)
    try {
      if (action === 'archive') {
        await archive.mutateAsync({ key: fund.key, body: {} })
        onDone(`${fund.name}: archived. Hidden from the pickers; Show archived brings it back.`)
      } else {
        await restore.mutateAsync({ key: fund.key, body: {} })
        onDone(`${fund.name}: restored.`)
      }
    } catch (caught) {
      setError(refusalWords(caught))
    }
  }
  const verb = action === 'archive' ? 'Archive' : 'Restore'
  return (
    <div
      data-testid="fund-state"
      data-aid-editor=""
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (!busy) onCancel()
        }
      }}
    >
      <EditorForm
        title={`${verb} ${fund.name}`}
        heading="phead"
        actions={
          <EditorActions>
            <button type="button" className={KIT_BTN} disabled={busy} onClick={() => void go()}>
              {verb}
            </button>
            <button type="button" className={KIT_BTN2} disabled={busy} onClick={onCancel}>
              Back
            </button>
            {error !== null && <span className={KIT_AMBER_NOTE}>{error}</span>}
          </EditorActions>
        }
      >
        <p className={KIT_PMETA}>
          {action === 'archive'
            ? 'Hidden from the pickers; history keeps it. Show archived brings it back.'
            : 'It comes back into the pickers.'}
        </p>
      </EditorForm>
    </div>
  )
}
