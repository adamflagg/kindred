import { useCallback, useRef, useState, type ReactNode } from 'react'

import type { AidRequestSet } from '../../../../services/camperships/aidApi'
import { KIT_BTN, KIT_BTN2, KIT_FIELD, KIT_DATE, KIT_SMALL } from '../../../../kit/tokens'
import type { LoadFrom } from '../../../../hooks/camperships/useAidScenarioDraft'
import { Picker } from '../../../../kit/Picker'
import { campToday } from '../../../../kit/dates'
import { EditorActions, EditorForm } from '../../../../kit/EditorLayout'
import type { PickerOption } from '../../../../kit/pickerWords'
import { Segmented } from '../../../../kit/Segmented'
import { Toolbar, ToolbarLabel, ToolbarLead } from '../../../../kit/Toolbar'
import { ToolbarText } from '../../../../kit/ToolbarParts'
import {
  guardWords,
  POSTED_CHOICES,
  PRICE_CHOICES,
  type PostedMode,
  type StartEntry,
} from './controlsModel'
import { KeepPopover } from './KeepPopover'
import { ScenarioPopover } from './ScenarioPopover'
import { BUTTON_LOOK } from '../../../../kit/buttonLooks'

export interface KeptChip {
  readonly code: string
  readonly name: string
  readonly loaded: boolean
}

interface Guard {
  readonly from: LoadFrom
  readonly name: string
}

export function RenameBox({
  code,
  name,
  onRename,
  onDone,
  width = 210,
}: {
  code: string
  name: string
  onRename: (code: string, name: string) => void
  onDone: () => void
  width?: number
}) {
  const [value, setValue] = useState(name)
  const done = useRef(false)
  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    const trimmed = value.trim()
    if (save && trimmed !== '' && trimmed !== name) onRename(code, trimmed)
    onDone()
  }
  return (
    <input
      aria-label={`Name of ${code}`}
      className={KIT_FIELD}
      style={{ width }}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(true)
        if (event.key === 'Escape') finish(false)
      }}
    />
  )
}

/**
 * The pile, in the Season tab row's right-hand slot before Approve… (owner, 2026-10-10, toolbar fit E): "56 held ·
 * Oct 8, 4:18 am", with the full pile sentence as its title, then Update Applications (the pile changes only there,
 * owner line 683). The lead keeps the toolbar's type size, so it reads as it did on the toolbar.
 */
export function ScenarioPile(props: {
  /** The full pile sentence: the lead's title. */
  pill: string
  /** The lead's words: "56 held", and its moment (muted) when a pile is held. */
  lead: { readonly held: string; readonly when: string | null }
  onUpdate: () => void
}) {
  return (
    <>
      <ToolbarLead variant="sized" title={props.pill}>
        {props.lead.held}
        {props.lead.when !== null && (
          <ToolbarText variant="leadRest">{` · ${props.lead.when}`}</ToolbarText>
        )}
      </ToolbarLead>
      <button type="button" className={KIT_BTN2} onClick={props.onUpdate}>
        Update Applications
      </button>
    </>
  )
}

/**
 * The control line under the tab bar (scenarios-2; the mock's one toolbar), on the kit Toolbar, left to right
 * (the pile and Update Applications sit in the tab row: ScenarioPile):
 * - Sandbox | Compare;
 * - From ▾, one picker with two groups (Start from; Kept) and ✎ beside it renaming the loaded kept option;
 * - Price ▾;
 * - Posted ▾ once a round is posted (owner, 2026-10-10): Stands (regular), or No postings (as if nothing is posted);
 * - on the right the status slot (change count, "Nothing new since …", a refusal, the "isn't kept" notice), then
 *   Discard Changes, Make ‹B› the Rules Draft… and Keep… (in Compare, Columns, By tier and Print).
 * Nothing here wraps and nothing adds a row: a refusal is the status, never a banner.
 */
export function ScenarioControls(props: {
  panel: 'sandbox' | 'compare'
  compareCount: number
  onPanel: (panel: 'sandbox' | 'compare') => void
  nothingNew: string | null
  price: AidRequestSet
  onPrice: (set: AidRequestSet) => void
  start: readonly StartEntry[]
  /** The sandbox's source code (a kept code or a built-in start). */
  fromCode: string
  /** The kept option loaded, if any. */
  loadedCode: string | null
  /** "built on v4, v5 is in effect now" for a draft built on older rules (A11), else null: the picker's title. */
  builtOn: string | null
  chips: readonly KeptChip[]
  /** Unkept changes: a load asks first (§S5 C). */
  unkept: number
  onLoad: (from: LoadFrom) => void
  canEdit: boolean
  onRename: (code: string, name: string) => void
  changes: string | null
  onDiscard: () => void
  keep: {
    readonly enabled: boolean
    readonly prefill: string
    readonly nextCode: string
    readonly figure: string
  }
  onKeep: (name: string) => void
  promote: string | null
  onPromote: (code: string) => void
  compareTools: ReactNode
  /** Columns' four-option refusal (Compare only). */
  refused: string | null
  /** "D isn't kept in 2027, so it was left out of the compare." */
  notice: string | null
  error: string | null
  /** Posted ▾'s mode, or null before any round posts (the two modes then price alike, so there is no picker). */
  posted: PostedMode | null
  onPosted: (mode: PostedMode) => void
}) {
  const [guard, setGuard] = useState<Guard | null>(null)
  const [keeping, setKeeping] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const groupRef = useRef<HTMLSpanElement>(null)
  const keepRef = useRef<HTMLSpanElement>(null)
  const closeGuard = useCallback(() => setGuard(null), [])
  const closeKeep = useCallback(() => setKeeping(false), [])
  const ask = (from: LoadFrom, name: string) => {
    if (props.unkept > 0) setGuard({ from, name })
    else props.onLoad(from)
  }
  const selected = props.loadedCode ?? props.fromCode
  const fromOptions: Array<PickerOption<string>> = [
    ...props.start.map((entry) => ({
      value: entry.value,
      label: entry.label,
      disabled: entry.disabled,
      group: 'Start from',
      ...(entry.value === selected && props.builtOn !== null ? { title: props.builtOn } : {}),
    })),
    ...props.chips.map((chip) => ({
      value: chip.code,
      label: `${chip.code} · ${chip.name}`,
      group: 'Kept',
      title: `${chip.code} · ${chip.name}, kept${chip.code === selected && props.builtOn !== null ? ` · ${props.builtOn}` : ''}`,
    })),
  ]
  const loadedChip = props.chips.find((chip) => chip.loaded)
  const status =
    props.error ??
    (props.panel === 'compare' ? props.refused : null) ??
    props.notice ??
    props.nothingNew ??
    (props.panel === 'sandbox' ? props.changes : null)
  const statusWarn =
    props.error !== null ||
    (props.panel === 'compare' && props.refused !== null) ||
    props.notice !== null ||
    (props.nothingNew === null && props.panel === 'sandbox' && props.changes !== null)
  const priceValue = props.price.kind
  const keepPop = keeping ? (
    <KeepPopover
      anchor={keepRef}
      prefill={props.keep.prefill}
      nextCode={props.keep.nextCode}
      figure={props.keep.figure}
      onKeep={props.onKeep}
      onClose={closeKeep}
    />
  ) : null
  return (
    <Toolbar
      className="print:hidden"
      left={
        <>
          <Segmented
            label="Panel"
            value={props.panel}
            options={[
              { value: 'sandbox', label: 'Sandbox' },
              {
                value: 'compare',
                label: 'Compare',
                ...(props.compareCount > 0 ? { count: props.compareCount } : {}),
              },
            ]}
            onChange={props.onPanel}
          />
          <ToolbarLabel text="From" plain>
            <span ref={groupRef} className="relative inline-flex items-center gap-1">
              {renaming !== null && loadedChip !== undefined ? (
                <RenameBox
                  code={loadedChip.code}
                  name={loadedChip.name}
                  onRename={props.onRename}
                  onDone={() => setRenaming(null)}
                />
              ) : (
                <Picker
                  label="From"
                  value={selected}
                  disabled={!props.canEdit}
                  options={fromOptions}
                  onChange={(value) => {
                    const entry = props.start.find((e) => e.value === value)
                    if (entry !== undefined) ask({ start: entry.value }, 'It')
                    else ask({ option: value }, value)
                  }}
                />
              )}
              {loadedChip !== undefined && props.canEdit && renaming === null && (
                <button
                  type="button"
                  aria-label={`Rename ${loadedChip.code}`}
                  title={`Rename ${loadedChip.code}`}
                  className={BUTTON_LOOK.mutedTextXsScenarioControls}
                  onClick={() => setRenaming(loadedChip.code)}
                >
                  ✎
                </button>
              )}
              <ScenarioPopover
                open={guard !== null}
                onClose={closeGuard}
                anchor={groupRef}
                width={460}
                testId="load-guard"
                editor
              >
                {guard !== null && (
                  <EditorForm
                    actions={
                      <EditorActions>
                        <button
                          type="button"
                          className={KIT_BTN2}
                          disabled={!props.keep.enabled}
                          onClick={() => {
                            setGuard(null)
                            setKeeping(true)
                          }}
                        >
                          Keep…
                        </button>
                        <button
                          type="button"
                          className={KIT_BTN}
                          onClick={() => {
                            props.onLoad(guard.from)
                            setGuard(null)
                          }}
                        >
                          {`Drop and Load ${guard.name}`}
                        </button>
                        <button type="button" className={KIT_BTN2} onClick={closeGuard}>
                          Cancel
                        </button>
                      </EditorActions>
                    }
                  >
                    <p className={KIT_SMALL}>
                      {guardWords(props.unkept, guard.name === 'It' ? 'it' : guard.name)}
                    </p>
                  </EditorForm>
                )}
              </ScenarioPopover>
            </span>
          </ToolbarLabel>
          <ToolbarLabel text="Price">
            <Picker
              label="Price"
              value={priceValue}
              options={PRICE_CHOICES}
              onChange={(kind) => {
                props.onPrice(
                  kind === 'deadline'
                    ? { kind: 'deadline' }
                    : kind === 'date'
                      ? { kind: 'date', date: campToday() }
                      : { kind: 'all' }
                )
              }}
            />
            {props.price.kind === 'date' && (
              <input
                type="date"
                aria-label="Price through"
                className={KIT_DATE}
                value={props.price.date}
                onChange={(event) => {
                  if (event.target.value !== '')
                    props.onPrice({ kind: 'date', date: event.target.value })
                }}
              />
            )}
          </ToolbarLabel>
          {props.posted !== null && (
            <ToolbarLabel text="Posted">
              <Picker
                label="Posted"
                value={props.posted}
                options={POSTED_CHOICES}
                onChange={props.onPosted}
              />
            </ToolbarLabel>
          )}
        </>
      }
      {...(status === null ? {} : { status })}
      statusWarn={statusWarn}
      right={
        <>
          {props.panel === 'compare' ? (
            props.compareTools
          ) : (
            <>
              {props.changes !== null && (
                <button type="button" className={KIT_BTN2} onClick={props.onDiscard}>
                  Discard Changes
                </button>
              )}
              {props.promote !== null && (
                <button
                  type="button"
                  className={KIT_BTN2}
                  onClick={() => props.onPromote(props.promote ?? '')}
                >
                  {`Make ${props.promote} the Rules Draft…`}
                </button>
              )}
              <span ref={keepRef} className="relative inline-flex">
                <button
                  type="button"
                  className={KIT_BTN}
                  disabled={!props.keep.enabled}
                  onClick={() => setKeeping(true)}
                >
                  Keep…
                </button>
                {keepPop}
              </span>
            </>
          )}
          {/* The guard's Keep… opens it from Compare too, where the picker also loads. */}
          {props.panel === 'compare' && keepPop !== null && (
            <span ref={keepRef} className="relative inline-flex">
              {keepPop}
            </span>
          )}
        </>
      }
    />
  )
}
