// Kit capture 09c (editor): ProcessRequestOptions' reason field. Harness follows
// ProcessRequestOptions.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import ProcessRequestOptions from '../../components/admin/ProcessRequestOptions'
import { expectFixture } from './fixture'
import { captionSites } from './captionSites'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn().mockReturnValue({
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb1',
          cm_id: 1000001,
          name: 'Session 1',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-01',
        },
      ]),
    }),
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

describe('editor capture: admin process options', () => {
  it('ProcessRequestOptions.default', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />
      </QueryClientProvider>
    )
    expectFixture('editor', 'process-request-options-default', captionSites(document.body))
  })
})
