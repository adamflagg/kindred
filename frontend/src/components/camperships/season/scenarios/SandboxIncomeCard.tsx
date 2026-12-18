import type { ReactNode } from 'react'

import { Picker } from '../../../../kit/Picker'
import { Card } from '../../../../kit/CardSurface'
import { KIT_AMBER_NOTE, KIT_CARD_HEADING, KIT_SMALL } from '../../../../kit/tokens'
import { CHOICE_WORDS } from '../rules/rulesCards'
import { SandboxBox } from './SandboxBox'
import {
  DEPENDENTS,
  INCOME_MONEY,
  PRIOR_WEIGHT,
  boxLabel,
  cardProblems,
  currentYearWords,
  fixFirstWords,
  type SandboxBinding,
} from './sandboxModel'
import { KIT_CAPTION_LOOKS } from '../../../../kit/captionLooks'

const MODES = ['tier_shift', 'income_reduction', 'none'] as const

/** The key of a key–value row; the row's own face is `KIT_CAPTION_LOOKS.kv` (a `<label>`, so the key names its box). */
const KV_KEY = 'text-[13px] font-semibold whitespace-nowrap'
/** A group label (the mock's `.cf-kvg`): 12px/700 muted. */
const KV_GROUP = 'text-muted-foreground mt-2 mb-px text-xs font-bold'

function Kv({ name, children, aside }: { name: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <label className={KIT_CAPTION_LOOKS.kv}>
      <span className={KV_KEY}>{name}</span>
      <span className="whitespace-nowrap tabular-nums">{children}</span>
      {aside}
    </label>
  )
}

/** Income counting (§S5 F3): which years count, the expense and savings thresholds, and Dependents (owner 10-06:
 * "Dependents back on the Income counting card: YES"), in the Rules tab's own words, as kit key–value rows. Open after
 * a round posts too: the sandbox never locks (owner, 2026-10-10). */
export function SandboxIncomeCard({ binding }: { binding: SandboxBinding }) {
  const doc = binding.typed
  const lowers = doc.income.dependents_mode === 'income_reduction'
  const fixFirst = fixFirstWords(cardProblems(binding.problems, 'income'), doc)
  const dependentsWas = binding.was(DEPENDENTS)
  const money = (key: string, aside?: ReactNode) => (
    <Kv key={key} name={boxLabel(key, doc)} aside={aside}>
      <SandboxBox boxKey={key} label={boxLabel(key, doc)} width={84} unit="$" binding={binding} />
    </Kv>
  )
  return (
    <Card as="section" surface="sandbox" data={{ 'data-card': 'sandbox-income' }}>
      <h3 className={KIT_CARD_HEADING}>Income counting</h3>
      {fixFirst !== null && <p className={KIT_AMBER_NOTE}>{fixFirst}</p>}
      <div className={KV_GROUP}>Which years count</div>
      <Kv
        name={boxLabel(PRIOR_WEIGHT, doc)}
        aside={
          <span className={KIT_SMALL} title="100% less the prior-year weight">
            current year <b className="text-foreground">{currentYearWords(doc)}</b>
          </span>
        }
      >
        <SandboxBox
          boxKey={PRIOR_WEIGHT}
          label={boxLabel(PRIOR_WEIGHT, doc)}
          width={64}
          unit="%"
          binding={binding}
        />
      </Kv>
      <div className={KV_GROUP}>Expenses, savings and dependents</div>
      {INCOME_MONEY.slice(0, 3).map((key) => money(key))}
      <Kv name="Dependents">
        <span title={dependentsWas ?? undefined}>
          <Picker
            size="field"
            label="Dependents"
            value={binding.value(DEPENDENTS)}
            disabled={!binding.canEdit}
            options={MODES.map((mode) => ({
              value: mode,
              label: CHOICE_WORDS['dependents_mode']?.[mode] ?? mode,
            }))}
            onChange={(mode) => {
              binding.type(DEPENDENTS, mode)
              binding.release()
            }}
          />
        </span>
      </Kv>
      {money(
        'income.per_dependent_reduction',
        !lowers && <span className={KIT_SMALL}>not used now</span>
      )}
    </Card>
  )
}
