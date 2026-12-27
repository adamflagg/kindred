/**
 * A family's allergy and diet answers in the side panel (kindred#2578, owner's ruling of 2026-12-23):
 * a section of its own, closed to start with, there only when the family answered Yes or wrote
 * something.
 *
 * Drawn through `PartyRequestSections` with the REAL query hooks over a fake network: what is asked of
 * the server, and what stays in the cache afterwards, is half of what this section promises.
 *
 * Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { HouseholdMedical, RosterPartyRow } from '../../types/lodging'
import { queryKeys } from '../../utils/queryKeys'
import { PartyRequestSections } from './PartyRequestSections'
import { retryRead } from '../../utils/queryRetry'

let canManage = true
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ isAdmin: false, permissions: [], hasPermission: () => canManage }),
}))

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: authedFetch, isAuthenticated: true }),
}))

/** What each household answered, by CampMinder id. */
let answers: Record<number, Partial<HouseholdMedical>>
let client: QueryClient

beforeEach(() => {
  canManage = true
  answers = {}
  authedFetch.mockReset().mockImplementation(async (url: string) => {
    const id = Number(/households\/(\d+)\/medical/.exec(url)?.[1])
    return {
      ok: true,
      status: 200,
      json: async () => ({ household_cm_id: id, year: 2026, ...answers[id] }),
    } as Response
  })
  // The app's own rule (`utils/queryClient.ts`): what is read stays for the session.
  client = new QueryClient({
    // The app's own read rule (utils/queryClient.ts), with no wait before the second try.
    defaultOptions: {
      queries: { staleTime: 30 * 60_000, gcTime: 60 * 60_000, retry: retryRead, retryDelay: 0 },
    },
  })
})

const SANTANGELO = 1000001
const GYAMFI = 1000002

const family = (
  householdCmId: number,
  overrides: Partial<RosterPartyRow> = {}
): RosterPartyRow => ({
  grain: 'household',
  household_cm_id: householdCmId,
  display_name: 'Santangelo',
  share: { preference: 'yes_share' },
  flags: { needs_power: true },
  ...overrides,
})

const sections = (party: RosterPartyRow) => (
  <QueryClientProvider client={client}>
    <PartyRequestSections party={party} year={2026} householdCmId={party.household_cm_id ?? 0} />
  </QueryClientProvider>
)

const heading = () => screen.queryByRole('button', { name: /^Allergies and diet/ })
/** The medical answers have arrived: the query is settled in the cache. */
const settled = (householdCmId = SANTANGELO) =>
  waitFor(() => {
    expect(client.getQueryState(queryKeys.householdMedical(2026, householdCmId))?.status).toBe(
      'success'
    )
  })
const row = (label: string) => screen.getByText(label).closest('li') as HTMLElement

describe('Allergies and diet', () => {
  it('comes after Housing needs, closed, and opens on what the family wrote', async () => {
    answers[SANTANGELO] = {
      allergy_gate: 'yes',
      allergy_info: 'Priya: tree nuts, carries an EpiPen.',
      dietary_gate: 'yes',
      dietary_info: 'Lucinda is vegetarian.',
    }
    render(sections(family(SANTANGELO)))
    await waitFor(() => {
      expect(
        [...document.querySelectorAll('section > button')].map((button) => button.textContent)
      ).toEqual(['Share request', 'Housing needs', 'Allergies and diet'])
    })
    expect(screen.queryByText(/tree nuts/)).toBeNull()

    await userEvent.click(heading() as HTMLElement)
    expect(within(row('Allergies')).getByText('Priya: tree nuts, carries an EpiPen.')).toBeVisible()
    expect(within(row('Diet')).getByText('Lucinda is vegetarian.')).toBeVisible()
  })

  it('says on the closed heading when there is only one of the two', async () => {
    answers[SANTANGELO] = {
      allergy_gate: 'no',
      dietary_gate: 'yes',
      dietary_info: 'Dairy free: Camille.',
    }
    render(sections(family(SANTANGELO)))
    await waitFor(() => {
      expect(heading()).toHaveTextContent(/^Allergies and dietDiet only$/)
    })
    await userEvent.click(heading() as HTMLElement)
    expect(screen.queryByText('Allergies')).toBeNull()
  })

  it('says so when a family answered Yes and wrote nothing', async () => {
    answers[SANTANGELO] = { allergy_gate: 'yes', allergy_info: ' ', dietary_gate: 'unknown' }
    render(sections(family(SANTANGELO)))
    await userEvent.click(await screen.findByRole('button', { name: /^Allergies and diet/ }))
    expect(row('Allergies')).toHaveTextContent(/^AllergiesYes, but they didn't say what$/)
  })

  it('shows what a family wrote whatever they answered', async () => {
    answers[SANTANGELO] = { dietary_gate: 'no', dietary_info: 'Felix will not eat mushrooms.' }
    render(sections(family(SANTANGELO)))
    await userEvent.click(await screen.findByRole('button', { name: /^Allergies and diet/ }))
    expect(within(row('Diet')).getByText('Felix will not eat mushrooms.')).toBeVisible()
  })

  it.each([
    ['answered No to both', { allergy_gate: 'no', dietary_gate: 'no' } as const],
    ['was never asked', { allergy_gate: 'unknown', dietary_gate: 'unknown' } as const],
  ])('is not there for a family that %s', async (_who, medical) => {
    answers[SANTANGELO] = { ...medical, allergy_info: ' ', dietary_info: '' }
    render(sections(family(SANTANGELO)))
    await settled()
    expect(screen.getByRole('button', { name: 'Housing needs' })).toBeInTheDocument()
    expect(heading()).toBeNull()
  })

  it('asks for nothing and shows nothing without bunking.manage', () => {
    canManage = false
    answers[SANTANGELO] = { allergy_gate: 'yes', allergy_info: 'Priya: tree nuts.' }
    render(sections(family(SANTANGELO)))
    expect(authedFetch).not.toHaveBeenCalled()
    expect(heading()).toBeNull()
  })

  it('is not on an Adult Reg card, whose household row holds the family’s answers', () => {
    answers[SANTANGELO] = { allergy_gate: 'yes', allergy_info: 'Priya: tree nuts.' }
    render(sections(family(SANTANGELO, { adult_reg: true })))
    expect(authedFetch).not.toHaveBeenCalled()
    expect(heading()).toBeNull()
  })

  it('starts closed again for the next family', async () => {
    answers[SANTANGELO] = { allergy_gate: 'yes', allergy_info: 'Priya: tree nuts.' }
    answers[GYAMFI] = { allergy_gate: 'yes', allergy_info: 'Felix: bee stings.' }
    // In the cache already, as when a card's tooltip has just read it: nothing is unmounted between.
    client.setQueryData(queryKeys.householdMedical(2026, GYAMFI), answers[GYAMFI])
    const { rerender } = render(sections(family(SANTANGELO)))
    await userEvent.click(await screen.findByRole('button', { name: /^Allergies and diet/ }))
    expect(screen.getByText('Priya: tree nuts.')).toBeVisible()

    rerender(sections(family(GYAMFI)))
    expect(await screen.findByRole('button', { name: /^Allergies and diet/ })).toBeInTheDocument()
    expect(screen.queryByText('Felix: bee stings.')).toBeNull()
  })
})

describe('Allergies and diet — what is asked for, and what is kept', () => {
  beforeEach(() => {
    answers[SANTANGELO] = { allergy_gate: 'yes', allergy_info: 'Priya: tree nuts.' }
  })

  it('shares the one read Housing needs makes, and opening it asks for nothing more', async () => {
    render(sections(family(SANTANGELO)))
    await userEvent.click(await screen.findByRole('button', { name: /^Allergies and diet/ }))
    expect(screen.getByText('Priya: tree nuts.')).toBeVisible()
    expect(authedFetch.mock.calls.map(([url]) => url as string)).toEqual([
      '/api/lodging/households/1000001/medical?year=2026',
    ])
  })

  it('leaves nothing in the cache once the panel is closed', async () => {
    const { unmount } = render(sections(family(SANTANGELO)))
    await userEvent.click(await screen.findByRole('button', { name: /^Allergies and diet/ }))
    unmount()
    await waitFor(() => {
      expect(client.getQueryCache().getAll()).toEqual([])
    })
  })

  it('says on its own heading that the answers could not be read, even with Housing needs shut', async () => {
    const { rerender } = render(sections(family(SANTANGELO)))
    // Folds stay as staff leave them from one family to the next, so Housing needs' own line is hidden.
    await userEvent.click(await screen.findByRole('button', { name: 'Housing needs' }))
    authedFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    rerender(sections(family(GYAMFI)))

    const failed = await screen.findByRole('button', {
      name: /^Allergies and diet\s*Couldn't load$/,
    })
    expect(screen.queryByText(/Failed to load medical details/)).toBeNull()
    await userEvent.click(failed)
    expect(screen.getByText(/Failed to load medical details/)).toBeVisible()
  })
})
