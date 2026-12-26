/**
 * One field and one label (#3799, owner 2026-12-23): no page hands a field a face of its own. A field takes KIT_FIELD,
 * KIT_FIELD_SEARCH, KIT_FIELD_AREA or the `field` select, and the only captured looks left are the one-offs.
 */
import { describe, expect, it } from 'vitest'

import { KIT_CAPTION_LOOKS } from '../captionLooks'
import { KIT_FIELD_LOOKS } from '../fieldLooks'

const SOURCES = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!../../kit/**'],
  { query: '?raw', import: 'default', eager: true }
)

function uses(pattern: RegExp): string[] {
  return Object.entries(SOURCES)
    .flatMap(([path, source]) =>
      [...source.matchAll(pattern)].map((m) => `${String(m[1])} ${path.replace('../../', '')}`)
    )
    .sort()
}

/** Each `<textarea …>` tag's source, up to its close; `=>` is read past. */
const TEXTAREA = /<textarea\b((?:=>|[^>])*)\/?>/g

describe('one field, one label', () => {
  it('only the one-offs still use a captured field look', () => {
    expect(uses(/\bKIT_FIELD_LOOKS\.(\w+)/g)).toEqual([
      'bare components/admin/lodging/AliasUnitPicker.tsx',
      'file components/FeedbackModal.tsx',
      'notePlan components/notes/SubjectNoteEditor.tsx',
      'noteSaved components/notes/SubjectNoteEditor.tsx',
      'sandbox components/camperships/season/scenarios/SandboxBox.tsx',
      'splitUnderline components/camperships/season/EditPlan.tsx',
      'stepper components/admin/lodging/BedInventoryEditor.tsx',
    ])
    expect(Object.keys(KIT_FIELD_LOOKS)).toHaveLength(7)
  })

  it("only the Sandbox's ruled rows still use a captured caption look", () => {
    expect([...new Set(uses(/className=\{`?\$?\{?KIT_CAPTION_LOOKS\.(\w+)/g))]).toEqual([
      'kv components/camperships/season/scenarios/SandboxIncomeCard.tsx',
    ])
    expect(Object.keys(KIT_CAPTION_LOOKS)).toEqual(['kv'])
  })

  // Owner 2026-12-26: the label over or beside a box staff fill in is never the toolbar's grey one.
  it("no field's label is the toolbar's grey caption: only checkbox words, units and a filter's dates are", () => {
    expect(uses(/className=\{(?:`\$\{)?(KIT_FLABEL)\b/g)).toEqual([
      'KIT_FLABEL components/admin/season/SeasonSetupCard.tsx', // "% full", the unit after its box
      'KIT_FLABEL components/camperships/money/FundersTab.tsx', // Show archived
      'KIT_FLABEL components/camperships/season/HistoryFilters.tsx', // From and Through, inside the Dates filter
      'KIT_FLABEL components/camperships/season/HistoryFilters.tsx', // a checkbox
      'KIT_FLABEL components/camperships/season/rules/ApproveForm.tsx', // the sections' checkboxes
      'KIT_FLABEL components/pipeline-debug/PipelineBatchList.tsx', // the dash between Min and Max
    ])
  })

  it('no text area takes the 30px box, which would cut it to one line', () => {
    const cut = Object.entries(SOURCES).flatMap(([path, source]) =>
      [...source.matchAll(TEXTAREA)]
        .filter((m) => /\{FIELD\}|\$\{(?:KIT_)?FIELD\}|\{KIT_FIELD\}/.test(m[1] ?? ''))
        .map(() => path)
    )
    expect(cut).toEqual([])
  })
})
