// Commit A for plan 01, solver debug group: the impossibility bucket chips and the parse-analysis source toggle,
// pinned on the unmigrated code. Fixtures follow SolverDebugImpossibilityModal.test.tsx.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SolverDebugImpossibilityModal from '../../components/SolverDebugImpossibilityModal'
import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import type { DualSourceParseResult, FieldParseResult } from '../../components/debug/types'
import type { ImpossibilityReport } from '../../services/solver'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

function realLocalStorage() {
  const store: Record<string, string> = {}
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    removeItem: (key: string) => {
      Reflect.deleteProperty(store, key)
    },
    clear: () => undefined,
    key: () => null,
    length: 0,
  }
}

function report(): ImpossibilityReport {
  const flat: ImpossibilityReport['flat'] = [
    {
      request_id: 'r1',
      reason_code: 'cross_session',
      reason_message: '',
      request_type: 'bunk_with',
      requester: { cm_id: 1000123, name: 'Emma Johnson', grade: 8, gender: 'F' },
      requestee: { cm_id: 1000456, name: 'Liam Garcia', grade: 9, gender: 'M' },
      detail: { req_sess: 12, target_sess: 13 },
      bucket: 'material_parent',
    },
    {
      request_id: 'r4',
      reason_code: 'target_not_in_solver',
      reason_message: '',
      request_type: 'socialize_with',
      requester: { cm_id: 1000345, name: 'Olivia Chen', grade: 8, gender: 'F' },
      requestee: { cm_id: 1000891, name: 'Riley Sam', grade: 8, gender: 'F' },
      detail: { target_cm_id: 1000891, in_roster: false },
      bucket: 'immaterial_parent',
    },
  ]
  const by_reason: ImpossibilityReport['by_reason'] = {}
  for (const item of flat) (by_reason[item.reason_code] ??= []).push(item)
  return {
    total_impossible: 2,
    affected_campers: 2,
    by_reason,
    flat,
    by_bucket_count: { material_parent: 1, immaterial_parent: 1, staff: 0 },
  }
}

const intent = {
  id: null,
  parsed_intents: [],
  is_valid: true,
  error_message: null,
  token_count: null,
  processing_time_ms: null,
  prompt_version: null,
  created: null,
}
const fields: FieldParseResult[] = [
  {
    original_request_id: 'o1',
    source_field: 'bunk_request_form',
    original_text: 'Emma Johnson',
    has_debug_result: true,
    has_production_result: true,
  },
]
const dual = (over: Partial<DualSourceParseResult>): DualSourceParseResult => ({
  original_request_id: 'o1',
  requester_name: 'Liam Garcia',
  requester_cm_id: 1000456,
  source_field: 'bunk_request_form',
  original_text: 'Emma Johnson',
  has_debug: true,
  has_production: true,
  debug_result: intent,
  production_result: intent,
  ...over,
})

function renderDetail(result: DualSourceParseResult) {
  return render(
    <ParseAnalysisDetail
      camperName="Liam Garcia"
      camperCmId={1000456}
      fields={fields}
      parseResults={[result]}
    />
  )
}

describe('plan 01 capture: solver debug', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', realLocalStorage())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('switch: the impossibility bucket chips', () => {
    render(
      <SolverDebugImpossibilityModal
        isOpen
        onClose={() => {}}
        report={report()}
        sessionCmId={12}
        year={2026}
      />
    )
    const all = screen.getByRole('button', { name: /^All\s*2/ })
    expectFixture('switch', 'impossibility-buckets', normalisedOuterHtml(all.parentElement!))
  })

  it('switch: the parse source toggle with both sources, then Prod picked', () => {
    const view = renderDetail(dual({}))
    const toggle = () => screen.getByRole('button', { name: 'Debug' }).parentElement!
    expectFixture('switch', 'parse-source-both', normalisedOuterHtml(toggle()))
    fireEvent.click(screen.getByRole('button', { name: 'Prod' }))
    expectFixture('switch', 'parse-source-prod', normalisedOuterHtml(toggle()))
    view.unmount()
  })

  it('switch: the parse source toggle with no production result', () => {
    renderDetail(dual({ has_production: false, production_result: null }))
    const prod = screen.getByRole('button', { name: 'Prod' })
    expect(prod).toBeDisabled()
    expectFixture(
      'switch',
      'parse-source-no-prod',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Debug' }).parentElement!)
    )
  })
})
