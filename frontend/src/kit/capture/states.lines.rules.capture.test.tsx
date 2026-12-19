// Capture proof for family `state` (07b, commit A): the rules section editor's loading lines.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
/**
 * Editing the rules (spec §7.5; D39) and the answer when someone else changed the
 * section (Decisions 16–17), on screen. The reads are mocked with rulesFixtures' invented 2027 rules.
 * `server` is the queue of drafts the fresh reads return (open, the check before sending, the re-read
 * after a 409), the last one repeating; an Error in it is a failed read. Each test sets how the next
 * write answers.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useSearchParams } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { AidWriteError } from '../../services/camperships/aidApi'
import type { ApiAidRulesDraft } from '../../types/api-types'
import { isRulesSection } from '../../components/camperships/season/rules/rulesModel'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import {
  ApproveButton,
  SeasonChromeProvider,
} from '../../components/camperships/season/SeasonChrome'
import { RulesTab } from '../../components/camperships/season/rules/RulesTab'
import { CAPTURE_WAIT } from './wait'

interface Read<T> {
  data: T | undefined
  isLoading: boolean
  error: Error | null
}
let draft: Read<ApiAidRulesDraft>
vi.mock('../../hooks/camperships/useAidRules', () => ({
  useAidApprovedRules: () => ({ data: undefined, isLoading: true, error: null }),
  useAidRulesDraft: () => draft,
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}))
let year = 2027
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => year }))
// The Programs and costs card reads the season record's prices (read-only); these tests don't exercise them.
vi.mock('../../hooks/useSeasonFacts', () => ({
  useSeasonFacts: () => ({ data: undefined, error: null }),
}))
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionNames: () => undefined,
}))
// The Programs and costs card's reads: the season's sessions (none here) and no lodging-board cancellations.
vi.mock('../../hooks/camperships/useAidSessionCatalog', () => ({
  useAidSessionCatalog: () => [],
  useAidSessionCatalogError: () => null,
}))
vi.mock('../../hooks/camperships/useLodgingCancelledSessions', () => ({
  useLodgingCancelledSessions: () => new Set<number>(),
}))

type Outcome = { kind: 'ok'; value: unknown } | { kind: 'refused'; status: number; message: string }
let outcome: Outcome
const calls: Array<{ hook: string; vars: unknown }> = []
interface Handlers {
  onSuccess?: (value: unknown) => void
  onError?: (error: Error) => void
}
/** Set true to render the writes as in flight (the busy holds). */
let pending = false
function fakeWrite(hook: string) {
  return {
    isPending: pending,
    mutate: (vars: unknown, handlers?: Handlers) => {
      calls.push({ hook, vars })
      if (outcome.kind === 'ok') handlers?.onSuccess?.(outcome.value)
      else handlers?.onError?.(new AidWriteError(outcome.message, outcome.status))
    },
  }
}
/** The same write through mutateAsync (Discard draft settles on its promise, not mutate()'s callbacks). */
function fakeAsyncWrite(hook: string) {
  return {
    isPending: pending,
    mutateAsync: (vars: unknown) => {
      calls.push({ hook, vars })
      return outcome.kind === 'ok'
        ? Promise.resolve(outcome.value)
        : Promise.reject(new AidWriteError(outcome.message, outcome.status))
    },
  }
}
let server: Array<ApiAidRulesDraft | Error | Promise<ApiAidRulesDraft>>
function freshRead(): Promise<ApiAidRulesDraft> {
  const next = server.length > 1 ? server.shift() : server[0]
  if (next === undefined) return Promise.resolve(rulesDraft())
  if (next instanceof Error) return Promise.reject(next)
  return next instanceof Promise ? next : Promise.resolve(next)
}
vi.mock('../../hooks/camperships/useAidRulesWrites', () => ({
  useAidSaveRulesSection: () => fakeWrite('save'),
  useAidSaveRulesSections: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useAidApproveRules: () => fakeWrite('approve'),
  useAidStartRulesFromLastYear: () => fakeWrite('start'),
  useAidDiscardRulesDraft: () => fakeAsyncWrite('discard'),
  useFreshAidRulesDraft: () => freshRead,
}))

/** Opens a card's editor from its own Edit… (the page is chapters of cards, so there are many). */
const editCard = (section: string) =>
  userEvent.click(
    within(screen.getByTestId(`card-head-${section}`)).getByRole('button', { name: 'Edit…' })
  )

/** The page's chrome around the tab, as AidSeasonPage mounts it: Approve… lives there, not in the tab (spec §4). */
function Page() {
  const [params] = useSearchParams()
  const section = params.get('section')
  return (
    <SeasonChromeProvider section={isRulesSection(section) ? section : 'budget'} tab="rules">
      <ApproveButton />
      <RulesTab />
    </SeasonChromeProvider>
  )
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Page />
    </MemoryRouter>
  )
}

beforeEach(() => {
  draft = { data: rulesDraft(), isLoading: false, error: null }
  outcome = { kind: 'ok', value: rulesDraft() }
  server = [rulesDraft()]
  calls.length = 0
  pending = false
  year = 2027
})

describe('state capture: rules section editor', () => {
  it('RulesSectionEditor opening', async () => {
    server = [new Promise<ApiAidRulesDraft>(() => {})]
    renderAt('/aid/season/rules?section=awards')
    await editCard('awards')
    const el = await screen.findByText(
      'Loading the rules draft as it is now…',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'rules-section-editor-opening', normalisedOuterHtml(el))
  })
  it('RulesSectionEditor loading what changed', async () => {
    outcome = { kind: 'refused', status: 409, message: 'Someone else changed this; reload' }
    server = [rulesDraft(), rulesDraft(), new Promise<ApiAidRulesDraft>(() => {})]
    renderAt('/aid/season/rules?section=awards')
    await editCard('awards')
    const box = await screen.findByRole('textbox', { name: 'Minimum award' }, CAPTURE_WAIT)
    await userEvent.clear(box)
    await userEvent.type(box, '150')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const el = await screen.findByText('Loading what changed…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'rules-section-editor-loading-changes', normalisedOuterHtml(el))
    void within
  })
})
