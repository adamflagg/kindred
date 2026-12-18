import { Card } from '../../../../kit/CardSurface'
import { KIT_AMBER_NOTE, KIT_CARD_HEADING } from '../../../../kit/tokens'
import { TABLE_LOOK } from '../../../../kit/tableLooks'
import { equityClasses, equityRows } from '../rules/rulesCards'
import { documentGroups } from '../rules/tierGrid'
import { SandboxBox } from './SandboxBox'
import {
  cardProblems,
  classLabel,
  enabledKey,
  fixFirstWords,
  poolHeadLabel,
  weightKey,
  type SandboxBinding,
} from './sandboxModel'
import { TITLE_WORDS } from './scenarioNotes'
import { CHECK_CHANGED } from './scenarioStyles'

const GRID = TABLE_LOOK.ruled

/** The kit's check (`.cf-ck`): the forest accent, 13px; greyed only without `rules`, as the boxes are. */
const CHECK =
  'accent-primary size-[13px] cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-50'

/** Equity (§S5 F2): each criterion's Enabled and its weight per equity class, the columns named as the pools (owner
 * B34). An unchecked criterion greys its row, live, and keeps its weights. Counts when, Reads, Most tiers and Rounding
 * stay on Rules (the cut). */
export function SandboxEquityCard({ binding }: { binding: SandboxBinding }) {
  const content = binding.typed.equity as unknown as Record<string, unknown>
  const before =
    binding.source === null ? null : (binding.source.equity as unknown as Record<string, unknown>)
  const classes = equityClasses(content, documentGroups(binding.typed))
  const fixFirst = fixFirstWords(cardProblems(binding.problems, 'equity'), binding.typed)
  return (
    <Card as="section" surface="sandbox" data={{ 'data-card': 'sandbox-equity' }}>
      <h3 className={KIT_CARD_HEADING}>Equity</h3>
      {fixFirst !== null && <p className={KIT_AMBER_NOTE}>{fixFirst}</p>}
      <div className={GRID.wrapFit}>
        <table className={GRID.tableFit}>
          <thead>
            <tr>
              <th colSpan={2} className={GRID.th} />
              <th
                colSpan={classes.length}
                className={GRID.thGroupHead}
                title={TITLE_WORDS.equityClass}
              >
                Weight, by equity class
              </th>
            </tr>
            <tr>
              <th className={GRID.th}>Criterion</th>
              <th className={GRID.thMid}>Enabled</th>
              {classes.map((cls, i) => (
                <th key={cls} className={i === 0 ? GRID.thGroupNum : GRID.thNum}>
                  {poolHeadLabel(cls, binding.typed)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {equityRows(content, before).map((row) => {
              const key = enabledKey(row.index)
              return (
                <tr
                  key={row.key}
                  data-enabled={row.enabled ? '' : undefined}
                  className={row.enabled ? '' : 'opacity-55'}
                >
                  <td className={GRID.tdName}>{row.label}</td>
                  <td className={GRID.tdMid}>
                    <input
                      type="checkbox"
                      aria-label={`${row.label} enabled`}
                      className={`${CHECK} ${binding.was(key) !== null ? CHECK_CHANGED : ''}`}
                      checked={row.enabled}
                      disabled={!binding.canEdit}
                      onChange={(event) => {
                        binding.type(key, String(event.target.checked))
                        binding.release()
                      }}
                    />
                  </td>
                  {classes.map((cls, i) => (
                    <td key={cls} className={i === 0 ? GRID.tdGroupNum : GRID.tdNum}>
                      <SandboxBox
                        boxKey={weightKey(cls, row.key)}
                        label={`Weight · ${classLabel(cls, binding.typed)} · ${row.label}`}
                        width={64}
                        unit={null}
                        binding={binding}
                      />
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
