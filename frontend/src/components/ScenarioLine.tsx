/**
 * The second line of a board's green band, Summer's and Weekend's: which scenario is open, the menu to open another,
 * and beside it Manage and (Summer) Compare as words. Someone who may only read sees where they are and no menu.
 */
import { FlaskConical, Package } from 'lucide-react'

import { BandPlace, BandWord, BandWordLink } from '../kit/BandActions'
import { Chip } from '../kit/Chip'
import {
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
} from '../kit/ListPicker'
import { FailedLine } from '../kit/QueryGuard'

interface Named {
  id: string
  name: string
}

interface ScenarioLineProps {
  /** null = CampMinder. */
  active: Named | null
  scenarios: readonly Named[]
  canManage: boolean
  disabled: boolean
  /** Optimize is at work on a scenario: a dot on the menu. */
  running?: boolean
  /** The list could not be read. */
  failed: boolean
  onRetry?: (() => void) | undefined
  /** null = CampMinder. */
  onSelect: (id: string | null) => void
  onNew: () => void
  onManage: () => void
  /** Where Compare goes; left out where there is no such page or nothing to compare. */
  compareTo?: string | undefined
  /** The menu's name for a test, where its words are not enough. */
  menuLabel?: string
}

export function ScenarioLine({
  active,
  scenarios,
  canManage,
  disabled,
  running = false,
  failed,
  onRetry,
  onSelect,
  onNew,
  onManage,
  compareTo,
  menuLabel,
}: ScenarioLineProps) {
  const place =
    active === null ? (
      <BandPlace live icon={Package} label="Viewing CampMinder data" name="CampMinder" />
    ) : (
      <BandPlace
        icon={FlaskConical}
        word="Draft"
        label={`Draft mode: ${active.name}`}
        name={active.name}
      />
    )
  if (!canManage) return place

  const change = (value: string) => {
    if (value === 'new') onNew()
    else onSelect(value === 'production' ? null : value)
  }

  return (
    <>
      <div className="relative min-w-0">
        <ListPicker
          value={active?.id ?? 'production'}
          onChange={change}
          disabled={disabled}
          wrap={false}
        >
          <ListPickerButton face="band" aria-label={menuLabel} title={active?.name ?? 'CampMinder'}>
            {place}
          </ListPickerButton>
          <ListPickerOptions className="w-auto min-w-[180px]">
            <ListPickerOption value="production">CampMinder</ListPickerOption>
            {scenarios.map((scenario) => (
              <ListPickerOption key={scenario.id} value={scenario.id}>
                {scenario.name}
              </ListPickerOption>
            ))}
            <ListPickerOption value="new" look="action">
              + New Scenario
            </ListPickerOption>
          </ListPickerOptions>
        </ListPicker>
        {running && (
          <Chip
            as="div"
            shape="dot-pulse-lg"
            tone="dot-solver"
            className="absolute -top-1 -right-1"
          />
        )}
      </div>

      {failed && (
        <FailedLine look="band" onRetry={onRetry}>
          Couldn&apos;t load the scenarios.
        </FailedLine>
      )}

      <BandWord onClick={onManage} title="Manage Scenarios" aria-label="Manage Scenarios">
        Manage
      </BandWord>
      {compareTo !== undefined && (
        <BandWordLink to={compareTo} title="Compare scenarios" aria-label="Compare scenarios">
          Compare
        </BandWordLink>
      )}
    </>
  )
}
