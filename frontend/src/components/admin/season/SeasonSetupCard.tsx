/**
 * Manage › Registration: a season's dates, session names, grades, goals and fees on one card with one Save
 * (MTG-1030-09).
 *
 * What staff type is held per year, over the stored values (`seasonSetupModel`), so a refetch, a Copy from last year,
 * or a look at another season never wipes it.
 *
 * A session camp cancelled is not on the card. Its cancellation mode marks one, or takes the mark off.
 */
import { useMemo, useState } from 'react'

import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { NumberBox } from '../../../kit/NumberBox'
import { FailedLine } from '../../../kit/QueryGuard'
import { ErrorPanel, LoadingBlock, StateLine } from '../../../kit/States'
import toast from '../../../kit/toast'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_CARD,
  KIT_CARD_HEADING,
  KIT_DATE,
  KIT_FGRID_LABEL,
  KIT_FLABEL,
  KIT_SMALL,
} from '../../../kit/tokens'
import { CancellationMode, CancellationStrip } from './CancellationMode'
import { NO_MARKS, type Marks } from './cancellationModel'
import { CopyPanel } from './CopyPanel'
import { SessionColumns } from './SessionColumns'
import {
  PHASE_DATES,
  applyEdit,
  changeCount,
  dropCells,
  priceWrites,
  seasonValue,
  setSeasonValue,
  shownRows,
  type SeasonEdits,
  type SeasonField,
} from './seasonSetupModel'
import { flagsMissingNames } from '../../shortNamesTypes'
import { ShortNames } from './ShortNames'
import { editNames, nameChanges, namesShown, withTypedNames } from './shortNamesModel'
import { useCopyFromLastYear, type CopyGroup, type CopyOutcome } from './useCopyFromLastYear'
import { useSeasonSetup } from './useSeasonSetup'

const NO_EDITS: SeasonEdits = {}
const AID_DEADLINE_TITLE =
  'Applications received through this day are Round 1. Also the default "received through" date for aid reports and what-ifs.'

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)

/** "Season 2027: Goals not saved: <the server's words>. Saved: fees, registration dates." */
function failureWords(
  year: number,
  done: 'saved' | 'copied',
  { saved, failed }: Pick<CopyOutcome, 'saved' | 'failed'>,
  goalsLeft = false
): string {
  if (failed === null) return ''
  // One row at a time, so a part can fail with some of its rows written
  const partly = saved.includes(failed.part)
  const rest = saved
    .filter((part) => part !== failed.part)
    .map((part) => (part === 'goals' && goalsLeft ? 'some goals' : part))
  const refused = `Season ${String(year)}: ${partly ? `Some ${failed.part}` : sentence(failed.part)} not ${done}: ${failed.message}`
  if (rest.length === 0) return refused
  return `${refused.replace(/\.$/, '')}. ${sentence(done)}: ${rest.join(', ')}.`
}

export function SeasonSetupCard() {
  const { currentYear: year, configuredYear } = useCurrentYear()
  const { loaded, error, refreshFailed, retry, save } = useSeasonSetup(year)
  const [editsByYear, setEditsByYear] = useState<Readonly<Record<number, SeasonEdits>>>({})
  const [busy, setBusy] = useState<'saving' | 'copying' | null>(null)
  const [copyYear, setCopyYear] = useState<number | null>(null)
  // The ticks of each season whose cancellation mode is open: another season shows its own page meanwhile.
  const [modes, setModes] = useState<Readonly<Record<number, Marks | undefined>>>({})
  const marking = modes[year] ?? null
  const copyOpen = copyYear === year
  const lastYear = useCopyFromLastYear(year, copyOpen)
  const edits = editsByYear[year] ?? NO_EDITS
  const setEdits = (next: (held: SeasonEdits) => SeasonEdits) => {
    setEditsByYear((all) => ({ ...all, [year]: next(all[year] ?? NO_EDITS) }))
  }
  const names = useMemo(() => namesShown(loaded?.names ?? [], edits), [loaded, edits])
  const shown = useMemo(
    () => withTypedNames(shownRows(loaded?.rows ?? [], edits), names),
    [loaded, edits, names]
  )

  if (loaded === null)
    return error === null ? (
      <LoadingBlock>Loading the season...</LoadingBlock>
    ) : (
      <ErrorPanel
        title={<>Failed to load the season: {error.message}</>}
        action={
          <button type="button" className={KIT_BTN2} onClick={retry}>
            Try again
          </button>
        }
      />
    )

  const { rows, stored, locked } = loaded
  const changes = changeCount(rows, edits, stored) + nameChanges(names)
  const canSave = changes > 0 || priceWrites(shown).length > 0
  const limitedAt = seasonValue('limited_threshold', edits, stored)
  const problemRow = [...names, ...shown].find((r) => r.problem !== null)
  const problem =
    typeof limitedAt === 'number' && limitedAt > 100
      ? 'Limited at is a percent, up to 100'
      : problemRow === undefined
        ? null
        : `${problemRow.name}: ${problemRow.problem ?? ''}`

  const handleSave = async () => {
    setBusy('saving')
    try {
      const outcome = await save(edits)
      setEdits((held) => dropCells(held, edits, outcome.cells))
      if (outcome.failed === null) toast.success(`Season ${String(year)} saved`)
      else toast.error(failureWords(year, 'saved', outcome, outcome.goalsLeft))
    } finally {
      setBusy(null)
    }
  }

  const handleCopy = async (groups: ReadonlySet<CopyGroup>) => {
    setBusy('copying')
    try {
      const outcome = await lastYear.copy(groups)
      if (outcome.failed !== null) {
        toast.error(failureWords(year, 'copied', outcome))
        return
      }
      const { values } = outcome
      toast.success(
        `Copied ${String(values)} ${values === 1 ? 'value' : 'values'} from ${String(year - 1)}`
      )
      setCopyYear(null)
    } catch (e) {
      toast.error(
        `Season ${String(year)}: Failed to copy: ${e instanceof Error ? e.message : 'Unknown error'}`
      )
    } finally {
      setBusy(null)
    }
  }

  const dateBox = (field: SeasonField, label: string, title: string, disabled = false) => (
    <label key={field} className="inline-flex items-center gap-2" title={title}>
      <span className={KIT_FGRID_LABEL}>{label}</span>
      <input
        type="date"
        className={KIT_DATE}
        disabled={disabled || marking !== null}
        value={String(seasonValue(field, edits, stored) ?? '')}
        onChange={(e) => {
          const { value } = e.target
          setEdits((held) => setSeasonValue(held, field, value, stored))
        }}
        // A date box reads '' when emptied or half typed, and there is no Clear: leaving it brings the stored date back.
        onBlur={(e) => {
          if (e.target.value === '') setEdits((held) => dropCells(held, held, [field]))
        }}
      />
    </label>
  )

  // A save ends by leaving, and can end after staff left and ticked something new: those ticks stay.
  const leaveMode = () => {
    setModes((all) => (all[year] === modes[year] ? { ...all, [year]: undefined } : all))
  }

  const page = (
    <>
      <ShortNames
        sessions={names}
        adultReg={rows.some((r) => r.hasAdultReg)}
        flagMissing={flagsMissingNames(year, configuredYear)}
        onEdit={(cells) => {
          setEdits((held) => editNames(names, held, cells))
        }}
        end={
          <button
            type="button"
            className={KIT_BTN2}
            disabled={busy !== null}
            onClick={() => {
              if (changes > 0) {
                toast.error('Save or cancel what you typed first.')
                return
              }
              setCopyYear(null)
              setModes((all) => ({ ...all, [year]: NO_MARKS }))
            }}
          >
            Cancelled sessions…
          </button>
        }
      />

      {lastYear.available && lastYear.noSessions && (
        <StateLine className="mb-1.5">
          No sessions found for {year}. Run a sync to import session data first.
        </StateLine>
      )}
      {copyOpen && lastYear.available && (
        <div className="mb-3">
          <CopyPanel
            year={year}
            source={lastYear}
            busy={busy !== null}
            onCopy={(groups) => void handleCopy(groups)}
            onCancel={() => {
              setCopyYear(null)
            }}
          />
        </div>
      )}

      {locked && (
        <p className={`${KIT_SMALL} mb-1.5`}>
          Round 1 has posted: the aid deadline and fees already set are read-only, and a session
          with no fee yet can take its first. Dates, grades and goals still edit.
        </p>
      )}

      <SessionColumns
        rows={shown}
        onChange={(rowKey, field, value) => {
          setEdits((held) => applyEdit(rows, held, rowKey, field, value))
        }}
      />

      {canSave && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={KIT_BTN}
            disabled={busy !== null || problem !== null}
            onClick={() => void handleSave()}
          >
            {busy === 'saving' ? 'Saving…' : 'Save'}
          </button>
          {changes > 0 && (
            <button
              type="button"
              className={KIT_BTN2}
              disabled={busy !== null}
              onClick={() => {
                setEdits(() => NO_EDITS)
              }}
            >
              Cancel
            </button>
          )}
          {changes > 0 && (
            <span className={KIT_AMBER_NOTE}>
              {changes} {changes === 1 ? 'change' : 'changes'} not saved
            </span>
          )}
          {problem === null ? (
            <span className={KIT_SMALL}>
              {changes > 0
                ? 'One Save for the dates, grades, goals, fees and short names.'
                : 'Some fees above do not match. Save gives the sessions that share a fee the one shown.'}
            </span>
          ) : (
            <span className="text-xs text-red-600 dark:text-red-400">{problem}</span>
          )}
        </div>
      )}
    </>
  )

  return (
    <>
      {/* The mode says it of its own list. */}
      {refreshFailed && marking === null && <FailedLine onRetry={retry} />}
      <section className={KIT_CARD}>
        {marking !== null && <CancellationStrip onLeave={leaveMode} />}
        <div className="border-border mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b pb-2">
          <h2 className={KIT_CARD_HEADING}>Season {year}</h2>
          {PHASE_DATES.map((d) => dateBox(d.field, d.label, d.description))}
          {dateBox(
            'aid_deadline',
            'Aid deadline',
            locked ? 'Locked: Round 1 has posted' : AID_DEADLINE_TITLE,
            locked
          )}
          <span
            className="inline-flex items-center gap-2"
            title="A session this full reads as limited on Analytics › Availability."
          >
            <span className={KIT_FGRID_LABEL}>Limited at</span>
            <NumberBox
              label="Limited at"
              value={typeof limitedAt === 'number' ? limitedAt : null}
              disabled={marking !== null}
              onChange={(value) => {
                setEdits((held) => setSeasonValue(held, 'limited_threshold', value, stored))
              }}
              onBlur={() => {
                if (limitedAt === null)
                  setEdits((held) => dropCells(held, held, ['limited_threshold']))
              }}
              className="w-[42px]"
            />
            <span className={KIT_FLABEL}>% full</span>
          </span>
          {lastYear.available && marking === null && (
            <button
              type="button"
              className={`${KIT_BTN2} ml-auto`}
              disabled={lastYear.noSessions || busy !== null}
              aria-expanded={copyOpen}
              onClick={() => {
                setCopyYear(copyOpen ? null : year)
              }}
            >
              Copy from {year - 1}…
            </button>
          )}
        </div>

        {marking === null ? (
          page
        ) : (
          <CancellationMode
            year={year}
            marks={marking}
            onMarks={(marks) => {
              setModes((all) => ({ ...all, [year]: marks }))
            }}
            onLeave={leaveMode}
          />
        )}
      </section>
    </>
  )
}
