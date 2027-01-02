/**
 * Forecast's Weekend and Bay Area programs (kindred#3696; owner's mock, 2026-12-22), below the summer tables and in no
 * summer number, then one row that adds every program up. The columns are the summer tables', but a weekend shows its
 * infants where a camp session shows boys and girls. "Last year" is as many days after each program's own sign-ups
 * opened (owner, 2026-12-23). `api/services/forecast_programs.py` works out every figure.
 */
import { Fragment, type ReactNode } from 'react'
import { formatLongDate } from '../../../kit/dates'
import { TABLE_LOOK, narrowSides } from '../../../kit/tableLooks'
import { useWaiting } from '../../../kit/waiting'
import type { ApiForecastPrograms, ApiProgramForecast } from '../../../types/api-types'
import { notComparedNote } from '../../../utils/notCompared'
import { formatCount } from '../../../utils/numberFormat'
import { deltaColor, fmt, fmtSigned, vsPriorLabel, type PriorBasis } from './forecastFormat'
import {
  Figure,
  ForecastFrame,
  ForecastHeading,
  ForecastNotes,
  Joined,
  Term,
} from './forecastParts'
import {
  basisOf,
  programName,
  programNamer,
  rowWords,
  sectionsOf,
  type ProgramSectionInView,
} from './forecastPrograms'
import { figureCell, outsideLabel } from './forecastRows'
import { FigureRow, Genders, OutsideRow, ROW_WORDS } from './ForecastSessionTable'

const LOOK = narrowSides(TABLE_LOOK.figures, 'px-1.5')
const NONE = <span className="text-muted-foreground">--</span>

function ProgramHead({
  section,
  basis,
  showPrior,
}: {
  section: ProgramSectionInView
  basis: PriorBasis
  showPrior: boolean
}) {
  const before = ['Goal', 'Enrolled', section.key === 'weekend' ? 'Infants' : 'B / G', 'WL']
  const prior = showPrior ? ['Prior Yr', vsPriorLabel(basis), '2yr Prior'] : []
  return (
    <thead>
      <tr>
        <th className={LOOK.th}>Program</th>
        {[...before, '% Goal', 'vs Budget', ...prior].map((h) => (
          <th key={h} className={LOOK.thNum}>
            {h}
          </th>
        ))}
        {['Budget Rev', 'Actual Rev', 'Delta $', 'Rev%'].map((h) => (
          <th key={h} className={`hidden ${LOOK.thNum} lg:table-cell`}>
            {h}
          </th>
        ))}
      </tr>
    </thead>
  )
}

function ProgramRow({
  row,
  name,
  words,
  infants = false,
  showPrior,
  kind = 'session',
}: {
  row: ApiProgramForecast
  name: string
  /** A muted second line under the name. */
  words?: string
  /** The weekends' column; the others show boys and girls. */
  infants?: boolean
  showPrior: boolean
  kind?: 'session' | 'total'
}) {
  const waiting = useWaiting()
  const change = row.participants_vs_prior_year
  return (
    <FigureRow
      row={row}
      kind={kind}
      name={
        <>
          {name}
          {words && <span className={`${ROW_WORDS} block`}>{words}</span>}
        </>
      }
      third={
        !infants ? (
          <Genders boys={row.enrolled_boys} girls={row.enrolled_girls} />
        ) : row.infants == null ? (
          NONE
        ) : (
          formatCount(row.infants)
        )
      }
      prior={
        showPrior && (
          <>
            <td className={figureCell(kind)}>{fmt(row.prior_year_count)}</td>
            <td className={`${figureCell(kind)} ${deltaColor(change, waiting)}`}>
              {fmtSigned(change)}
            </td>
            <td className={figureCell(kind)}>{fmt(row.two_year_prior_count)}</td>
          </>
        )
      }
    />
  )
}

type Note = { key: string; text: ReactNode }

/** "Family Camp 1, Family Camp 2 and Hebrew". */
const listed = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`

function peopleNotes(rows: readonly ApiProgramForecast[], year: number): Note[] {
  if (!rows.some((r) => r.program_type === 'family')) return []
  const nameOf = programNamer(rows, year)
  const unknown = rows.flatMap((r) => {
    const n = r.families_without_adults ?? 0
    return n > 0 ? [`${formatCount(n)} ${n === 1 ? 'family' : 'families'} on ${nameOf(r)}`] : []
  })
  return [
    {
      key: 'people',
      text: (
        <>
          <Term>Family Camp:</Term> people: children enrolled, the adults each family says are
          coming, and adults who signed up on their own.
          {unknown.length > 0 &&
            ` No number of adults is on file yet for ${listed(unknown)}, so only their children count.`}
        </>
      ),
    },
    {
      key: 'infants',
      text: (
        <>
          <Term>Infants:</Term> children under 2 on the weekend&apos;s first day. They are part of
          Enrolled, and Actual Rev counts them at the infant price.
        </>
      ),
    },
  ]
}

/** What Prior Yr is beside each row. `above`: the basis of the section before, whose words are not said again. */
function priorNotes(
  section: ProgramSectionInView,
  basis: PriorBasis,
  above: PriorBasis | null,
  year: number
): Note[] {
  const compared = section.rows.filter((r) => r.prior_year_count != null)
  const final = basis === 'final'
  const nameOf = programNamer(section.rows, year)
  const renamed = compared.flatMap((r) => {
    // Hebrew is one row of every class, so its classes' names are no other name for it
    const names = [...new Set((r.prior_names ?? []).map((n) => programName({ name: n }, year - 1)))]
    return r.program_type === 'hebrew' || names.includes(programName(r, year))
      ? []
      : [`${nameOf(r)} is beside ${listed(names)}.`]
  })
  const readAtFinal = (r: ApiProgramForecast) =>
    r.prior_year_count != null && r.prior_as_of_date == null
  const started = final ? [] : section.rows.filter(readAtFinal).map(nameOf)
  const said = [
    ...(above === null || (basis !== above && compared.length > 0)
      ? [
          final
            ? "last year's final."
            : 'the same program, as many days after its own sign-ups opened.',
        ]
      : []),
    ...(compared.some((r) => r.program_type === 'family')
      ? ['Family Camps match by number, whatever their theme.']
      : []),
    ...renamed,
    ...(started.length > 0
      ? [
          `${listed(started)} ${started.length === 1 ? 'has started, so it is' : 'have started, so they are'} beside last year's final.`,
        ]
      : []),
  ]
  const own = compared.filter((r) => r.own_calendar && r.opened_on && r.prior_as_of_date != null)
  const others = section.rows.filter((r) => !own.includes(r))
  return [
    ...(said.length > 0
      ? [
          {
            key: 'prior',
            text: (
              <>
                <Term>Prior Yr:</Term> {said.join(' ')}
              </>
            ),
          },
        ]
      : []),
    ...(own.length > 0
      ? [
          {
            key: 'opening',
            text: (
              <>
                <Term>Own opening day:</Term>{' '}
                <Joined
                  mark=","
                  items={own.map(
                    (r) =>
                      `${nameOf(r)} ${formatLongDate(r.opened_on ?? '')}${
                        r.prior_opened_on ? ` (last year ${formatLongDate(r.prior_opened_on)})` : ''
                      }`
                  )}
                />
                .
                {others.length > 0 &&
                  others.every((r) => !r.own_calendar && !readAtFinal(r)) &&
                  " Every other program counts from summer's opening."}
              </>
            ),
          },
        ]
      : []),
  ]
}

function notOfferedNote({ not_offered: gone }: ProgramSectionInView, year: number): Note[] {
  const seasons = [gone?.prior_parts, gone?.two_year_parts].flatMap((parts, i) => {
    if (!parts?.length) return []
    const nameOf = programNamer(parts, year - 1 - i)
    const each = parts.map((p) => `${nameOf(p)} (${formatCount(p.prior)})`)
    return [`${String(year - 1 - i)}: ${each.join(', ')}.`]
  })
  if (seasons.length === 0) return []
  return [
    {
      key: 'gone',
      text: (
        <>
          <Term>{outsideLabel('not_offered', year)}:</Term> {seasons.join(' ')}
        </>
      ),
    },
  ]
}

/** The programs a season cancelled, in summer's words. */
function notComparedNotes(
  { not_compared }: Pick<ProgramSectionInView, 'not_compared'>,
  year: number,
  key = 'not-compared'
): Note[] {
  const note = notComparedNote('forecast', not_compared, { year, otherYear: year - 1 })
  return note
    ? [
        {
          key,
          text: (
            <>
              <Term>{note.label}</Term> {note.text}
            </>
          ),
        },
      ]
    : []
}

/** What a total's Goal, % Goal, vs Budget and revenue change count, when that is not everyone (summer's rule). */
function goalNote(
  total: ApiProgramForecast,
  rows: readonly ApiProgramForecast[],
  year: number
): Note[] {
  if (total.goal_enrolled == null || total.goal_enrolled === total.enrolled) return []
  const left = rows.filter((r) => r.enrolled > 0 && !r.participant_goal)
  const nameOf = programNamer(rows, year)
  return [
    {
      key: 'goals',
      text: (
        <>
          <Term>Goals:</Term> the total&apos;s Goal, % Goal, vs Budget, Delta $ and Rev% count only
          programs whose goal is set: <Figure>{formatCount(total.goal_enrolled)}</Figure> of{' '}
          {formatCount(total.enrolled)} people.
          {left.length > 0 && (
            <>
              {' '}
              Left out:{' '}
              <Joined
                mark=";"
                items={left.map((r) => (
                  <Fragment key={r.name}>
                    {nameOf(r)} <Figure>{formatCount(r.enrolled)}</Figure>
                  </Fragment>
                ))}
              />
              .
            </>
          )}
        </>
      ),
    },
  ]
}

const noGoals = (section: ProgramSectionInView) => section.total.participant_goal == null

function moneyNotes(section: ProgramSectionInView, first: boolean, year: number): Note[] {
  const free = section.rows.filter((r) => r.enrolled > 0 && r.actual_revenue == null)
  return [
    ...(noGoals(section)
      ? first
        ? [
            {
              key: 'no-goals',
              text: (
                <>
                  <Term>Goals:</Term> none are set for these programs yet. Actual Rev is each
                  program&apos;s fee × enrolled, with infants at their own price.
                </>
              ),
            },
          ]
        : []
      : goalNote(section.total, section.rows, year)),
    ...(free.length > 0
      ? [
          {
            key: 'no-fee',
            text: (
              <>
                <Term>No fee yet:</Term> {listed(free.map(programNamer(section.rows, year)))}, so
                Actual Rev leaves {free.length === 1 ? 'it' : 'them'} out.
              </>
            ),
          },
        ]
      : []),
  ]
}

export function ForecastPrograms({
  data,
  summerBasis,
  summerLeavesOut = false,
}: {
  data: ApiForecastPrograms
  summerBasis: PriorBasis
  /** A summer session this season keeps and last year cancelled: the row of every program has its campers, not its change. */
  summerLeavesOut?: boolean
}) {
  const sections = sectionsOf(data)
  // MG-8: a season whose registration dates can't be used has no comparison, as in the summer tables
  const showPrior = data.prior_unavailable_reason == null
  const { year, all_programs: all } = data
  if (sections.length === 0) return null
  const leavesOut =
    summerLeavesOut || sections.some((s) => (s.not_compared?.this_year ?? []).length > 0)
  const allLeavesOut: Note[] =
    showPrior && leavesOut
      ? [
          {
            key: 'not-compared',
            text: (
              <>
                <Term>Not compared:</Term> what a season cancelled, named above, is not in this
                change either.
              </>
            ),
          },
        ]
      : []
  // This season cancelled every one of its programs, so it has no table to say it under
  const undrawn = (['weekend', 'bay_area'] as const).filter(
    (key) => !sections.some((s) => s.key === key)
  )
  const undrawnNotes = showPrior
    ? undrawn.flatMap((key) => notComparedNotes(data[key], year, `not-compared-${key}`))
    : []
  return (
    <>
      {sections.map((section, i) => {
        const weekend = section.key === 'weekend'
        const basis = basisOf(section, summerBasis)
        const before = sections[i - 1]
        const above = before ? basisOf(before, summerBasis) : null
        const { rows, total, not_offered: gone } = section
        const nameOf = programNamer(rows, year)
        const notes = [
          ...peopleNotes(rows, year),
          ...(rows.some((r) => r.program_type === 'hebrew')
            ? [
                {
                  key: 'hebrew',
                  text: (
                    <>
                      <Term>Hebrew:</Term> every class of the season, a child once in each.
                    </>
                  ),
                },
              ]
            : []),
          ...(showPrior
            ? [
                ...notComparedNotes(section, year),
                ...priorNotes(section, basis, above, year),
                ...notOfferedNote(section, year),
              ]
            : []),
          ...moneyNotes(section, sections.findIndex(noGoals) === i, year),
        ]
        return (
          <div key={section.key} data-testid={`forecast-${section.key}`}>
            <ForecastHeading>{total.name}</ForecastHeading>
            <ForecastFrame>
              <ProgramHead section={section} basis={basis} showPrior={showPrior} />
              <tbody>
                {rows.map((row) => (
                  <ProgramRow
                    key={row.session_cm_ids?.join('-') ?? row.name}
                    row={row}
                    name={nameOf(row)}
                    words={rowWords(row, nameOf(row))}
                    infants={weekend}
                    showPrior={showPrior}
                  />
                ))}
                {gone && showPrior && (
                  <OutsideRow
                    row={{
                      kind: 'not_offered',
                      prior_year_count: gone.prior_year_count ?? null,
                      two_year_prior_count: gone.two_year_prior_count ?? null,
                    }}
                    total={total}
                    read={{ year }}
                    withMax={false}
                  />
                )}
              </tbody>
              <tfoot>
                <ProgramRow
                  row={total}
                  name={total.name}
                  infants={weekend}
                  showPrior={showPrior}
                  kind="total"
                />
              </tfoot>
            </ForecastFrame>
            <ForecastNotes testId={`forecast-${section.key}-notes`} notes={notes} />
          </div>
        )
      })}
      <div>
        <ForecastFrame>
          <tbody>
            <ProgramRow
              row={all}
              name={all.name}
              words="summer, weekends and Bay Area"
              showPrior={showPrior}
              kind="total"
            />
          </tbody>
        </ForecastFrame>
        <ForecastNotes
          testId="forecast-all-notes"
          notes={[...undrawnNotes, ...allLeavesOut, ...goalNote(all, [], year)]}
        />
      </div>
    </>
  )
}
