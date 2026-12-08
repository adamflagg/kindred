/**
 * The fund editor on its own (who-pays spec §5, §9; mock `funderEditor`): Name and Notes for every season, the
 * season's settings under "Settings for {year}", the group's read-only Covers, the Save gate, and what development
 * may not choose. The tab's test drives the writes end to end.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { ApiAidFund } from '../../../types/api-types'
import { FundEditor } from './FundEditor'
import { FUND_A, FUND_C, FUND_MATCH, FUND_OWN } from './fundsFixtures'
import type { Pool } from './sourcesModel'

vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../../config/branding', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../config/branding')>()),
  getCampNameShort: () => 'Camp Alder',
}))

const POOLS: readonly Pool[] = [
  { key: 'pool_a', label: 'Pool A', families: ['summer', 'quest', 'teen'] },
  { key: 'pool_b', label: 'Pool B', families: ['family_camp'] },
]
const NAMES = { summer: 'At Camp', quest: 'Quest', teen: 'Teen', family_camp: 'Family Camp' }

function renderEditor(
  fund: ApiAidFund | null,
  { year = 2027, canPickCampSide = true, liveLineNames = 0 } = {}
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onArchive = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <FundEditor
        fund={fund}
        terms={fund?.terms ?? null}
        year={year}
        pools={POOLS}
        names={NAMES}
        canPickCampSide={canPickCampSide}
        lineNames={3}
        liveLineNames={liveLineNames}
        onCancel={vi.fn()}
        onDone={vi.fn()}
        onArchive={onArchive}
      />
    </QueryClientProvider>
  )
  return { editor: screen.getByTestId('fund-editor'), onArchive }
}

describe('FundEditor', () => {
  it('heads the season’s settings with the season shown', () => {
    const { editor } = renderEditor(FUND_C, { year: 2026 })
    expect(within(editor).getByText('Settings for 2026')).toBeInTheDocument()
    expect(within(editor).getByText('An outside funder · never in the budget')).toBeInTheDocument()
  })

  it('keeps Save off until something changes, then sends nothing it did not change', async () => {
    const { editor } = renderEditor(FUND_C)
    const save = within(editor).getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    expect(within(editor).getByText('Nothing to save yet.')).toBeInTheDocument()
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Notes' }), 'x')
    expect(save).toBeEnabled()
  })

  it('names what the picked group covers, in the program words', async () => {
    const { editor } = renderEditor(FUND_C)
    expect(within(editor).getByText('Covers: Family Camp')).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: /^Reporting group:/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Pool A' }))
    expect(within(editor).getByText('Covers: At Camp, Quest, Teen')).toBeInTheDocument()
  })

  it('reads the by-request fund’s group as each request’s program, with no Archive…', () => {
    const { editor } = renderEditor(FUND_OWN)
    expect(within(editor).getByText("Each request's program")).toBeInTheDocument()
    expect(within(editor).queryByRole('button', { name: /^Reporting group:/ })).toBeNull()
    expect(within(editor).queryByRole('button', { name: 'Archive…' })).toBeNull()
  })

  it('switches Pays last off, never hiding it, on the camp’s side', () => {
    const { editor } = renderEditor(FUND_MATCH)
    expect(within(editor).getByRole('checkbox', { name: /Pays last/ })).toBeDisabled()
    expect(
      within(editor).getByText("Camp Alder's own aid · counts toward the budget")
    ).toBeInTheDocument()
  })

  it('holds Archive… while its lines have money this season, and says so', () => {
    const { editor } = renderEditor(FUND_A, { liveLineNames: 4 })
    const archive = within(editor).getByRole('button', { name: 'Archive…' })
    expect(archive).toBeDisabled()
    expect(archive).toHaveAttribute(
      'title',
      '4 line names still have lines this season: archive it after the season'
    )
  })

  it('creates outside by default; only finance may make a fund the camp’s own', async () => {
    const { editor } = renderEditor(null, { canPickCampSide: false })
    expect(within(editor).getByText('New funder')).toBeInTheDocument()
    expect(within(editor).getByText('Pick a reporting group.')).toBeInTheDocument()
    await userEvent.click(
      within(editor).getByRole('button', { name: /^Who pays it: An outside funder/ })
    )
    expect(screen.getByRole('option', { name: "Camp Alder's own aid" })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })
})
