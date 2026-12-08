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
  {
    year = 2027,
    canPickCampSide = true,
    liveLineNames = 0,
    poolsState = 'ready',
    pools = POOLS,
    names = NAMES,
  }: {
    year?: number
    canPickCampSide?: boolean
    liveLineNames?: number
    poolsState?: 'loading' | 'error' | 'ready'
    pools?: readonly Pool[]
    names?: Readonly<Record<string, string>>
  } = {}
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onArchive = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <FundEditor
        fund={fund}
        terms={fund?.terms ?? null}
        year={year}
        pools={pools}
        poolsState={poolsState}
        names={names}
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

const labelGroup = (editor: HTMLElement) => within(editor).getByRole('group', { name: 'Label' })

describe('FundEditor', () => {
  it('heads the season’s settings with the season shown', () => {
    const { editor } = renderEditor(FUND_C, { year: 2026 })
    expect(within(editor).getByText('Settings for 2026')).toBeInTheDocument()
  })

  it('keeps Save off until something changes', async () => {
    // What a save sends (only what changed) is the tab's end-to-end test, "sends only the fund's own save…".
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
    await userEvent.click(within(editor).getByRole('button', { name: /^Program group:/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Pool A' }))
    expect(within(editor).getByText('Covers: At Camp, Quest, Teen')).toBeInTheDocument()
  })

  it('names the stored group’s own families while it stays picked, the picked group’s once it changes', async () => {
    const narrowed = { ...FUND_A, terms: { ...FUND_A.terms!, program_families: ['summer'] } }
    const { editor } = renderEditor(narrowed)
    expect(within(editor).getByText('Covers: At Camp')).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: /^Program group:/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Pool B' }))
    expect(within(editor).getByText('Covers: Family Camp')).toBeInTheDocument()
    await userEvent.click(within(editor).getByRole('button', { name: /^Program group:/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Pool A' }))
    expect(within(editor).getByText('Covers: At Camp')).toBeInTheDocument()
  })

  it('lets a name or notes save with no group, but not a terms change', async () => {
    const bare = {
      ...FUND_A,
      terms: {
        ...FUND_A.terms!,
        reporting_group: null,
        reporting_group_label: '',
        program_families: [],
      },
    }
    const { editor } = renderEditor(bare)
    const save = within(editor).getByRole('button', { name: 'Save' })
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Notes' }), 'x')
    expect(save).toBeEnabled()
    await userEvent.click(within(labelGroup(editor)).getByRole('button', { name: 'Incentive' }))
    expect(save).toBeDisabled()
    expect(within(editor).getByText('Pick a program group.')).toBeInTheDocument()
  })

  it('holds the Program group picker at 210px', () => {
    const { editor } = renderEditor(FUND_C)
    const box = within(editor)
      .getByRole('button', { name: /^Program group:/ })
      .closest('.w-\\[210px\\]')
    expect(box).not.toBeNull()
    expect(box?.className).toContain('flex-none')
  })

  // Owner ruling 2026-12-08: the Label is an either/or Need-based | Incentive control, Need-based by default.
  it('draws the Label as a Need-based | Incentive control, Need-based unless the fund is an incentive', async () => {
    const { editor } = renderEditor(FUND_C)
    const group = labelGroup(editor)
    expect(within(group).getByRole('button', { name: 'Need-based' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(group).getByRole('button', { name: 'Incentive' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(within(editor).queryByRole('checkbox', { name: /Incentive/ })).toBeNull()
    await userEvent.click(within(group).getByRole('button', { name: 'Incentive' }))
    expect(within(group).getByRole('button', { name: 'Incentive' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(
      within(editor).getByText("For Development's report only; changes no money.")
    ).toHaveClass('text-muted-foreground', 'text-xs')
  })

  it('reads the by-request fund’s group as each request’s program, with no Archive…', () => {
    const { editor } = renderEditor(FUND_OWN)
    expect(within(editor).getByText("Each request's program")).toBeInTheDocument()
    expect(within(editor).queryByRole('button', { name: /^Program group:/ })).toBeNull()
    expect(within(editor).queryByRole('button', { name: 'Archive…' })).toBeNull()
  })

  // Owner ruling 2026-12-08: Pays last is for outside funders only; on the camp's side it is hidden, not disabled.
  it('hides Pays last on the camp’s side, and shows no side on an edit', () => {
    const { editor } = renderEditor(FUND_MATCH)
    expect(within(editor).queryByRole('checkbox', { name: /Pays last/ })).toBeNull()
    expect(within(editor).queryByText('Pays last')).toBeNull()
    expect(within(editor).queryByText(/Who pays it/)).toBeNull()
    expect(within(editor).queryByText(/counts toward the budget/)).toBeNull()
  })

  it('shows Pays last with the camp-first explanation for an outside funder, and no side on an edit', () => {
    const { editor } = renderEditor(FUND_A)
    expect(within(editor).getByRole('checkbox', { name: /Pays last/ })).toBeEnabled()
    // Owner 2026-12-08 (layout): the box reads the consequence; the why is the muted note beside it, cut with a title
    // when the right half is narrow, so the row never wraps.
    expect(
      within(editor).getByRole('checkbox', { name: /Doesn't lower our award/ })
    ).toBeInTheDocument()
    const why = within(editor).getByText('Camp Alder awards first; this funder covers the rest.')
    expect(why).toHaveClass('truncate')
    expect(why).toHaveAttribute('title', 'Camp Alder awards first; this funder covers the rest.')
    expect(within(editor).queryByText(/Who pays it/)).toBeNull()
    expect(within(editor).queryByText(/never in the budget/)).toBeNull()
  })

  // Owner 2026-12-08 (layout): Program group and Label stay in the left column, one under the other; Pays last sits
  // on the right of Program group's row; the camp's side and the side picker take a row of their own.
  const captions = (editor: HTMLElement) =>
    Array.from(within(editor).getAllByTestId('aid-editor-grid')[1]!.children)
      .filter((el) => el.matches('span, label') && el.textContent !== '')
      .map((el) => el.textContent)

  it('lays an outside funder as Program group | Pays last, then Label under Program group', () => {
    const { editor } = renderEditor(FUND_A)
    expect(captions(editor)).toEqual(['Program group', 'Pays last', 'Label'])
    const pays = within(editor).getByRole('checkbox', { name: /Pays last/ })
    expect(pays.closest('div')).not.toHaveClass('col-[2/-1]')
  })

  it('gives the camp’s Program group its own row, so Label sits under it and each request’s program stays on one line', () => {
    const { editor } = renderEditor(FUND_OWN)
    expect(captions(editor)).toEqual(['Program group', 'Label'])
    const value = within(editor).getByText("Each request's program")
    expect(value).toHaveClass('whitespace-nowrap')
    expect(value.closest('div')).toHaveClass('col-[2/-1]')
  })

  it('gives a by-request Program group the whole row whatever the side, so it never runs into Pays last', () => {
    const { editor } = renderEditor({
      ...FUND_A,
      terms: { ...FUND_A.terms!, by_request: true },
    })
    expect(within(editor).getByText("Each request's program").closest('div')).toHaveClass(
      'col-[2/-1]'
    )
  })

  it('gives the side picker a row of its own on create, ahead of Program group | Pays last and Label', () => {
    const { editor } = renderEditor(null)
    expect(captions(editor)).toEqual(['Who pays it', 'Program group', 'Pays last', 'Label'])
    const picker = within(editor).getByRole('button', { name: /^Who pays it:/ })
    expect(picker.closest('div.col-\\[2\\/-1\\]')).not.toBeNull()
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

  it('shows a non-finance creator no side at all: they only ever create outside funders', () => {
    const { editor } = renderEditor(null, { canPickCampSide: false })
    expect(within(editor).getByText('New funder')).toBeInTheDocument()
    expect(within(editor).getByText('Pick a program group.')).toBeInTheDocument()
    expect(within(editor).queryByText(/Who pays it/)).toBeNull()
    expect(within(editor).queryByText(/never in the budget/)).toBeNull()
    expect(within(editor).queryByRole('button', { name: /^Who pays it:/ })).toBeNull()
    expect(within(editor).getByRole('checkbox', { name: /Pays last/ })).toBeEnabled()
  })

  it('lets finance pick the side on create, outside by default, and the camp’s side hides Pays last', async () => {
    const { editor } = renderEditor(null)
    expect(within(editor).getByRole('checkbox', { name: /Pays last/ })).toBeInTheDocument()
    await userEvent.click(
      within(editor).getByRole('button', { name: /^Who pays it: An outside funder/ })
    )
    await userEvent.click(screen.getByRole('option', { name: "Camp Alder's own aid" }))
    expect(within(editor).queryByRole('checkbox', { name: /Pays last/ })).toBeNull()
  })

  it('says the groups are loading, on the picker and on the Save reason', () => {
    const { editor } = renderEditor(null, { poolsState: 'loading', pools: [] })
    expect(
      within(editor).getByRole('button', { name: /^Program group: groups loading…/ })
    ).toBeInTheDocument()
    expect(within(editor).getByText('Groups loading…')).toBeInTheDocument()
    expect(within(editor).queryByText('Pick a program group.')).toBeNull()
  })

  it('says the groups could not load, on the picker and on the Save reason', () => {
    const { editor } = renderEditor(null, { poolsState: 'error', pools: [] })
    expect(
      within(editor).getByRole('button', { name: /^Program group: ⚠ groups couldn't load/ })
    ).toBeInTheDocument()
    expect(within(editor).getByText("⚠ Groups couldn't load.")).toBeInTheDocument()
  })

  it('never shows raw family keys in Covers when the program names fail', () => {
    const { editor } = renderEditor(FUND_C, { names: {} })
    expect(within(editor).queryByText(/family_camp|family camp/i)).toBeNull()
    expect(
      within(editor).getByText('One group per funder. Its lines follow it.')
    ).toBeInTheDocument()
  })

  it('reads "several groups" from the server’s label, not from the stored families', async () => {
    const noPool = {
      ...FUND_C,
      terms: {
        ...FUND_C.terms!,
        reporting_group: null,
        reporting_group_label: '',
        program_families: ['family_camp'],
      },
    }
    const { editor } = renderEditor(noPool)
    expect(
      within(editor).getByRole('button', { name: /^Program group: — pick —/ })
    ).toBeInTheDocument()
    // Name and notes may save without a group; it is a terms save that needs one.
    expect(within(editor).getByText('Nothing to save yet.')).toBeInTheDocument()
    await userEvent.click(within(labelGroup(editor)).getByRole('button', { name: 'Incentive' }))
    expect(within(editor).getByText('Pick a program group.')).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('reads the face from the label when the server says several groups', () => {
    const several = {
      ...FUND_C,
      terms: {
        ...FUND_C.terms!,
        reporting_group: null,
        reporting_group_label: 'several groups',
        program_families: ['family_camp', 'summer'],
      },
    }
    const { editor } = renderEditor(several)
    expect(
      within(editor).getByRole('button', { name: /^Program group: several groups/ })
    ).toBeInTheDocument()
  })

  it('does not count a trailing space in Notes as a change', async () => {
    const { editor } = renderEditor({ ...FUND_C, notes: 'Keep this' })
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Notes' }), ' ')
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(within(editor).getByText('Nothing to save yet.')).toBeInTheDocument()
  })
})
