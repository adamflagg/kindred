import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ProcessRequestOptions from './ProcessRequestOptions'
import { aidPicker } from '../../test/aidPicker'

const mockGetList = vi.fn()

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn().mockReturnValue({
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb2',
          cm_id: 1000003,
          name: 'Session 2',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-15',
          parent_id: null,
        },
      ]),
      getList: (...args: unknown[]) => mockGetList(...args),
    }),
  },
}))

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

const props = { isOpen: true, onClose: vi.fn(), onSubmit: vi.fn(), isProcessing: false }

async function tickForce() {
  await userEvent.click(screen.getByLabelText(/force reprocess/i))
}

describe('ProcessRequestOptions force warning counts the staff corrections it undoes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('says how many corrections the run would undo, for the year', async () => {
    mockGetList.mockResolvedValue({ totalItems: 12, items: [] })
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await tickForce()
    expect(await screen.findByText(/undo 12 staff corrections in 2025/i)).toBeInTheDocument()
  })

  it('uses the singular for one', async () => {
    mockGetList.mockResolvedValue({ totalItems: 1, items: [] })
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await tickForce()
    expect(await screen.findByText(/undo 1 staff correction in 2025/i)).toBeInTheDocument()
  })

  it('says plainly when there are none', async () => {
    mockGetList.mockResolvedValue({ totalItems: 0, items: [] })
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await tickForce()
    expect(await screen.findByText(/no staff corrections in 2025 to undo/i)).toBeInTheDocument()
  })

  it('counts only the chosen session', async () => {
    mockGetList.mockImplementation((_p: number, _n: number, opts: { filter: string }) =>
      Promise.resolve({
        totalItems: opts.filter.includes('session_id = 1000003') ? 4 : 12,
        items: [],
      })
    )
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await userEvent.click(aidPicker('Session'))
    await userEvent.click(await screen.findByRole('option', { name: 'Session 2' }))
    await tickForce()
    expect(
      await screen.findByText(/undo 4 staff corrections in Session 2, 2025/i)
    ).toBeInTheDocument()
  })

  it('calls the count a ceiling when a Limit is set', async () => {
    mockGetList.mockResolvedValue({ totalItems: 12, items: [] })
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await userEvent.type(screen.getByLabelText(/limit/i), '5')
    await tickForce()
    expect(await screen.findByText(/undo up to 12 staff corrections/i)).toBeInTheDocument()
  })

  it('shows no number while the count loads', async () => {
    mockGetList.mockReturnValue(new Promise(() => {}))
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await tickForce()
    expect(screen.getByText(/will clear processed flags/i)).toBeInTheDocument()
    expect(screen.queryByText(/staff correction/i)).not.toBeInTheDocument()
  })

  it('falls back to the plain warning when the count fails', async () => {
    mockGetList.mockRejectedValue(new Error('boom'))
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await tickForce()
    await waitFor(() => expect(mockGetList).toHaveBeenCalled())
    expect(screen.getByText(/will clear processed flags/i)).toBeInTheDocument()
    expect(screen.queryByText(/staff correction/i)).not.toBeInTheDocument()
  })

  it('does not count until force is ticked', async () => {
    mockGetList.mockResolvedValue({ totalItems: 12, items: [] })
    render(<ProcessRequestOptions {...props} />, { wrapper })
    await userEvent.click(aidPicker('Session'))
    await screen.findByRole('option', { name: 'Session 2' })
    expect(mockGetList).not.toHaveBeenCalled()
  })
})
