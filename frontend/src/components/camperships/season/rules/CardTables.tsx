import type { ReactNode } from 'react'
import { Link } from 'react-router'

import type { ApiAidGroup, ApiAidRulesSection } from '../../../../types/api-types'
import { DefRef } from '../../../../kit/DefinitionNotes'
import {
  KIT_LINK_SM,
  KIT_PANEL_HEAD,
  KIT_PILL,
  KIT_SMALL,
  KIT_TH_SUB,
} from '../../../../kit/tokens'
import { TABLE_LOOK } from '../../../../kit/tableLooks'
import { checkRows, equityClasses, equityRows, namedAwardRows, settingText } from './rulesCards'
import { groupWords, type RulesNames } from './rulesModel'

const GRID = TABLE_LOOK.ruled

/** In the editor: the box for one editable cell, by its path within the section. */
export type CellControl = (path: readonly string[]) => ReactNode

const WAS = 'ml-1 text-amber-700 dark:text-amber-400'

const check = (on: boolean) => (on ? '✓' : '—')

/** A read-only column's head: its words, then "read-only" under them (§6.2 E). */
function RoTh({
  children,
  className = GRID.th,
  rowSpan,
}: {
  children: ReactNode
  className?: string
  rowSpan?: number
}) {
  return (
    <th rowSpan={rowSpan} className={className}>
      {children}
      <span className={KIT_TH_SUB}>read-only</span>
    </th>
  )
}

/** A table's caption line: its sub-head and its one sentence. */
function Caption({
  title,
  note,
  children,
}: {
  title: string
  note?: number
  children?: ReactNode
}) {
  return (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
      <span className={KIT_PANEL_HEAD}>
        {title}
        {note !== undefined && <DefRef n={note} />}
      </span>
      {children !== undefined && <span className={KIT_SMALL}>{children}</span>}
    </div>
  )
}

function EquityTable({
  content,
  approved,
  names,
  details,
  dependentsMode,
  control,
  groups,
}: TablesProps) {
  const classes = equityClasses(content, groups)
  // owner B34: the weight columns carry the pool's name (as the tier grid's do); the class's own label when no pool pairs with it
  const headOf = groupWords(groups ?? [], names)
  return (
    <div className={GRID.wrapFit}>
      <table data-testid="equity-table" className={GRID.tableFit}>
        <thead>
          <tr>
            <th rowSpan={2} className={GRID.th}>
              Criterion
            </th>
            <th rowSpan={2} className={GRID.thMid}>
              Enabled
            </th>
            <th colSpan={classes.length} className={GRID.thGroupMid}>
              Weight, by equity class
              <DefRef n={6} />
            </th>
            <RoTh rowSpan={2}>Counts when</RoTh>
            {details && <RoTh rowSpan={2}>Reads</RoTh>}
          </tr>
          <tr>
            {classes.map((cls) => (
              <th key={cls} className={GRID.thNum}>
                {headOf(cls)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {equityRows(content, approved).map((row) => (
            <tr
              key={row.key}
              data-criterion={row.key}
              className={row.enabled ? undefined : 'opacity-50'}
            >
              <td className={GRID.tdName}>{row.label}</td>
              <td className={GRID.tdMid}>
                {control ? control(['criteria', String(row.index), 'enabled']) : check(row.enabled)}
                {row.was !== null && <span className={WAS}>{row.was}</span>}
              </td>
              {classes.map((cls) => (
                <td key={cls} className={GRID.tdNum}>
                  {control
                    ? control(['weights', cls, row.key])
                    : settingText(
                        row.weights[cls] ?? '0',
                        'weight',
                        ['weights', cls, row.key],
                        names
                      )}
                </td>
              ))}
              <td className={GRID.td}>
                {row.countsWhen.words}
                {row.countsWhen.chips.map((chip) => (
                  <span key={chip} className={`${KIT_PILL.muted} ml-1`}>
                    {chip}
                  </span>
                ))}
                {row.dependents && dependentsMode !== 'tier_shift' && (
                  <span className={`${KIT_SMALL} ml-1`}>not used: dependents lower the income</span>
                )}
              </td>
              {details && <td className={GRID.td}>{row.reads}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NamedAwardsTable({ content, names, control, grantsHref }: TablesProps) {
  return (
    <>
      <Caption title="Named awards" note={5}>
        Kinds of decision with their own line in the budget, in any round.
      </Caption>
      <div className={GRID.wrap}>
        <table data-testid="named-awards-table" className={GRID.table}>
          <thead>
            <tr>
              <th className={GRID.th}>Award</th>
              <RoTh>Kind</RoTh>
              <RoTh className={GRID.thNum}>Round</RoTh>
              <th className={GRID.thNum}>Amount</th>
              <th className={GRID.thNum}>Extra amount</th>
              <RoTh className={GRID.thMid}>Allows an appeal</RoTh>
              <RoTh className={GRID.thMid}>Counts toward the budget</RoTh>
            </tr>
          </thead>
          <tbody>
            {namedAwardRows(content, names).map((row) => (
              <tr key={row.key}>
                <td className={GRID.tdName}>
                  {row.label}
                  {row.note !== null && (
                    <span className={`${KIT_SMALL} block font-normal`}>{row.note}</span>
                  )}
                  {row.managedInGrants && grantsHref !== undefined && (
                    <Link to={grantsHref} className={`${KIT_LINK_SM} block font-normal`}>
                      Funder&apos;s terms in Money › Funders ›
                    </Link>
                  )}
                </td>
                <td className={GRID.td}>{row.kind}</td>
                <td className={GRID.tdNum}>{row.round}</td>
                <td className={GRID.tdNum}>
                  {row.amount === null
                    ? '—'
                    : control
                      ? control(['decision_types', row.key, 'amount'])
                      : row.amount}
                </td>
                <td className={GRID.tdNum}>
                  {row.extra === null
                    ? '—'
                    : control
                      ? control(['decision_types', row.key, 'extra_amount'])
                      : row.extra}
                </td>
                <td className={GRID.tdMid}>{check(row.allowsAppeal)}</td>
                <td className={GRID.tdMid}>{check(row.counts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function ChecksTable({ content, names, control }: TablesProps) {
  return (
    <div className={GRID.wrapFit}>
      <table data-testid="checks-table" className={GRID.tableFit}>
        <thead>
          <tr>
            <th className={GRID.th}>Check</th>
            <th className={GRID.thMid}>On</th>
            <th className={GRID.th}>Hold or warn</th>
            <th className={GRID.thNum}>Above</th>
          </tr>
        </thead>
        <tbody>
          {checkRows(content, names).map((row) => (
            <tr key={row.key}>
              <td className={GRID.tdName}>{row.label}</td>
              <td className={GRID.tdMid}>
                {control ? control(['checks', row.key, 'enabled']) : check(row.on)}
              </td>
              <td className={GRID.td}>
                {control ? control(['checks', row.key, 'severity']) : row.severity}
              </td>
              <td className={GRID.tdNum}>
                {control ? control(['checks', row.key, 'threshold']) : row.above}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface TablesProps {
  section: ApiAidRulesSection
  content: Record<string, unknown>
  approved: Record<string, unknown> | null
  names: RulesNames
  /** Equity's Show details: the read-only Reads column. */
  details: boolean
  /** income.dependents_mode, for the equity table's Dependents note; null when unknown. */
  dependentsMode: string | null
  /** In the editor: a box per editable cell (read-only columns never get one). */
  control?: CellControl | undefined
  /** Money › Funders with the view (owner 10-06 (c)): the named fund's row links there. */
  grantsHref?: string | undefined
  /** The rules' pools, in their order: the equity table's weight columns follow it. */
  groups?: readonly ApiAidGroup[] | undefined
}

/** A card's tables (spec §6.2 E), by section; the sections without a table draw nothing here. */
export function CardTables(props: TablesProps) {
  switch (props.section) {
    case 'equity':
      return <EquityTable {...props} />
    case 'awards':
      return <NamedAwardsTable {...props} />
    case 'quality_checks':
      return <ChecksTable {...props} />
    default:
      return null
  }
}
