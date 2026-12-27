// Kit capture 02b (cards): AllCamperRequestsModal's request card (an <article> on the flat card
// surface). Mocks follow components/AllCamperRequestsModal.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { AllCamperRequestsModal } from '../../components/AllCamperRequestsModal'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const REQUESTS = [
  {
    id: 'req1',
    request_type: 'bunk_with',
    requestee_id: 1000002,
    requested_person_name: 'Liam Garcia',
    status: 'resolved',
    confidence_score: 0.98,
    source_field: 'bunk_with',
    source_fragment: 'Liam Garcia',
    parse_notes: 'Explicit name match.',
    is_reciprocal: true,
    year: 2026,
  },
]
const PERSONS = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => {
        if (name === 'persons') return Promise.resolve(PERSONS)
        if (name === 'attendees') return Promise.resolve([])
        return Promise.resolve(REQUESTS)
      },
      update: vi.fn().mockResolvedValue({}),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', cached_permissions: ['bunking.manage'] }, isLoading: false }),
}))
vi.mock('react-router', () => ({
  useLocation: () => ({ search: '' }),
  Link: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
  BrowserRouter: ({ children }: React.PropsWithChildren) => <>{children}</>,
}))

describe('card surfaces: all camper requests modal', () => {
  it('card-all-camper-requests-modal-request-card', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AllCamperRequestsModal
          isOpen
          onClose={vi.fn()}
          requesterCmId={1000001}
          requesterName="Emma Johnson"
          year={2026}
          currentRequestId={null}
        />
      </QueryClientProvider>
    )
    await screen.findAllByText('Liam Garcia', undefined, CAPTURE_WAIT)
    const card = document.querySelector('article.overflow-hidden.rounded-xl.border')
    if (!card) throw new Error('request card not found')
    expectFixture('card', 'all-camper-requests-modal-52', normalisedOuterHtml(card))
  })
})
