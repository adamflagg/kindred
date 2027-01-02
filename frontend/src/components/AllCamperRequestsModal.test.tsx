import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AllCamperRequestsModal } from './AllCamperRequestsModal'

// Fixture arrays mutated per-test
let bunkRequestsFixture: Array<Record<string, unknown>> = []
let personsFixture: Array<Record<string, unknown>> = []
const updateMock = vi.fn()
const toastSuccessMock = vi.fn()
const toastErrorMock = vi.fn()

vi.mock('react-hot-toast', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
  default: Object.assign(vi.fn(), {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  }),
}))

// Candidates offered in the target-picker dropdown (session campers for attendees query)
let attendeesFixture: Array<Record<string, unknown>> = []
let requestsFail = false
const readNames = vi.fn<() => Promise<unknown[]>>()

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => {
        if (name === 'persons') return readNames()
        if (name === 'attendees') return Promise.resolve(attendeesFixture)
        if (requestsFail) return Promise.reject(new Error('offline'))
        return Promise.resolve(bunkRequestsFixture)
      },
      update: (...args: unknown[]) => updateMock(...args),
    }),
  },
}))

// Staff who manage bunking, unless a test says otherwise.
const BUNKING_STAFF = { id: 'u1', is_admin: false, cached_permissions: ['bunking.manage'] }
let userFixture: Record<string, unknown> = BUNKING_STAFF

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: userFixture, isLoading: false, isBypassMode: false }),
}))

vi.mock('react-router', () => ({
  useLocation: () => ({ search: '' }),
  Link: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
  BrowserRouter: ({ children }: React.PropsWithChildren) => <>{children}</>,
}))

beforeEach(() => {
  userFixture = BUNKING_STAFF
  requestsFail = false
  readNames.mockReset().mockImplementation(() => Promise.resolve(personsFixture))
  bunkRequestsFixture = []
  personsFixture = []
  attendeesFixture = []
  updateMock.mockReset()
  updateMock.mockResolvedValue({})
  toastSuccessMock.mockReset()
  toastErrorMock.mockReset()
})

function renderModal(overrides: Partial<React.ComponentProps<typeof AllCamperRequestsModal>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={qc}>
      <AllCamperRequestsModal
        isOpen={true}
        onClose={vi.fn()}
        requesterCmId={1000001}
        requesterName="Emma Johnson"
        year={2026}
        currentRequestId={null}
        {...overrides}
      />
    </QueryClientProvider>
  )
  return { ...view, qc }
}

describe('AllCamperRequestsModal shell', () => {
  it('renders the camper name in the title', async () => {
    renderModal()
    expect(await screen.findByText(/Emma Johnson/)).toBeTruthy()
  })

  it('shows the empty-state when the camper has no requests', async () => {
    renderModal()
    expect(await screen.findByText(/No other requests from this camper/i)).toBeTruthy()
  })

  it('fires onClose when the close button is clicked', async () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    const close = await screen.findByLabelText(/close/i)
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('does not render when isOpen is false', () => {
    const { container } = renderModal({ isOpen: false })
    expect(container.textContent).not.toContain('Emma Johnson')
  })
})

describe('AllCamperRequestsModal, a read that fails', () => {
  const REQUEST = {
    id: 'req1',
    request_type: 'bunk_with',
    requestee_id: 1000002,
    requested_person_name: 'Liam Garcia',
    status: 'resolved',
    source_field: 'bunk_with',
    year: 2026,
  }

  const LIAM = { cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }
  const NO_NAMES = "Couldn't load the campers' names."

  it('says it failed when nothing was read yet, and shows the cards once Try again works', async () => {
    requestsFail = true
    renderModal()
    expect(await screen.findByText('Failed to load requests.')).toBeInTheDocument()
    expect(screen.queryByText(/The last refresh failed/)).toBeNull()

    requestsFail = false
    bunkRequestsFixture = [REQUEST]
    personsFixture = [LIAM]
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect((await screen.findAllByText('Liam Garcia')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Failed to load requests.')).toBeNull()
  })

  it("says the campers' names could not be read, until Try again has read them", async () => {
    bunkRequestsFixture = [REQUEST]
    readNames.mockRejectedValueOnce(new Error('offline'))
    renderModal()
    expect(await screen.findByText(NO_NAMES)).toBeInTheDocument()
    expect(screen.getByText('Resolved')).toBeInTheDocument()

    let answer = (_: unknown[]) => {}
    readNames.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(readNames).toHaveBeenCalledTimes(2))
    expect(screen.getByText(NO_NAMES)).toBeInTheDocument()

    answer([LIAM])
    await waitFor(() => expect(screen.queryByText(NO_NAMES)).toBeNull())
    expect(screen.getAllByText('Liam Garcia').length).toBeGreaterThan(0)
  })

  it("says both when the names were never read and the list's own refresh fails too", async () => {
    bunkRequestsFixture = [REQUEST]
    readNames.mockRejectedValue(new Error('offline'))
    const { qc } = renderModal()
    await screen.findByText(NO_NAMES)

    requestsFail = true
    await act(() => qc.refetchQueries())
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText(/Couldn't load the campers' names\./)).toBeInTheDocument()

    requestsFail = false
    readNames.mockResolvedValue([LIAM])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect((await screen.findAllByText('Liam Garcia')).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it('keeps the names under one line when only a later refresh of them fails', async () => {
    bunkRequestsFixture = [REQUEST]
    personsFixture = [LIAM]
    const { qc } = renderModal()
    await screen.findAllByText('Liam Garcia')
    readNames.mockRejectedValueOnce(new Error('offline'))
    await act(() => qc.refetchQueries())
    expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)
    expect(screen.getAllByText('Liam Garcia').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it('keeps the cards under one line when a later refresh fails', async () => {
    bunkRequestsFixture = [REQUEST]
    personsFixture = [LIAM]
    const { qc } = renderModal()
    await screen.findAllByText('Liam Garcia')
    requestsFail = true
    await act(() => qc.refetchQueries())
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getAllByText('Liam Garcia').length).toBeGreaterThan(0)
    expect(screen.queryByText('Failed to load requests.')).toBeNull()
  })
})

describe('AllCamperRequestsModal cards', () => {
  it('renders one card per non-merged request with Liam Garcia as target', async () => {
    bunkRequestsFixture = [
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
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    // findByText may match multiple occurrences (CamperLink + source_fragment); use getAllByText
    expect((await screen.findAllByText('Liam Garcia')).length).toBeGreaterThanOrEqual(1)
  })

  it('labels source pill using formatSourceField for socialize_with', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'socialize_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'Derived from socialize checkbox.',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    // formatSourceField('socialize_with') returns 'Social With Checkbox' (renamed in #950)
    expect(await screen.findByText('Social With Checkbox')).toBeTruthy()
  })

  it('renders processing notes from parse_notes', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'Explicit name match; mutual pair.',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    expect(await screen.findByText(/Explicit name match/)).toBeTruthy()
  })

  // The server leaves these fields out for anyone without bunking.manage
  // (pocketbase/bunk_requests/private_words.go). The page says nothing about it.
  it('shows the request without a word of its source or notes when the server left them out', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Tariq Castellanos',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'internal_notes',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Tariq', last_name: 'Castellanos', year: 2026 }]
    renderModal()
    expect(await screen.findByText('Tariq Castellanos')).toBeInTheDocument()
    expect(screen.getByText('Internal Notes')).toBeInTheDocument()
    expect(screen.getByText('98%')).toBeInTheDocument()
    expect(screen.queryByText('No source text captured.')).toBeNull()
    expect(screen.queryByText(/Processing Notes/)).toBeNull()
    expect(screen.queryByText('None.')).toBeNull()
  })

  it.each([
    ['sent', { original_text: 'Tariq please', parse_notes: '' }, true],
    ['left out', {}, false],
  ])(
    'the Staff edited chip names the source and notes only when they are %s',
    async (_, words, named) => {
      bunkRequestsFixture = [
        {
          id: 'req1',
          request_type: 'bunk_with',
          requestee_id: 1000002,
          requested_person_name: 'Tariq Castellanos',
          status: 'resolved',
          source_field: 'internal_notes',
          staff_touched: true,
          year: 2026,
          ...words,
        },
      ]
      renderModal()
      const title = (await screen.findByText('Staff edited'))
        .closest('[title]')
        ?.getAttribute('title')
      expect(title).toMatch(/^A staff user has manually edited this request/)
      expect(title?.includes('source/notes')).toBe(named)
    }
  )

  it('still says so when a request a manager reads has no source text or notes', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Tariq Castellanos',
        status: 'resolved',
        source_field: 'internal_notes',
        original_text: '',
        source_detail: '',
        source_fragment: '',
        parse_notes: '',
        year: 2026,
      },
    ]
    renderModal()
    expect(await screen.findByText('No source text captured.')).toBeInTheDocument()
    expect(screen.getByText('None.')).toBeInTheDocument()
  })

  it('never renders a "Current request" chip inside the modal', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal({ currentRequestId: 'req1' })
    // findAllByText handles multiple matches (CamperLink + source_fragment)
    expect((await screen.findAllByText('Liam Garcia')).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Current request/i)).toBeNull()
  })

  it('renders a "Viewing" chip on the card matching currentRequestId', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal({ currentRequestId: 'req1' })
    expect(await screen.findByText('Viewing')).toBeTruthy()
  })

  it('renders age_preference request below "Age preference" divider', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.98,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        year: 2026,
      },
      {
        id: 'reqAge',
        request_type: 'age_preference',
        age_preference_target: 'older',
        status: 'resolved',
        confidence_score: 0.92,
        source_field: 'bunking_notes',
        source_fragment: 'prefer older',
        parse_notes: 'Parsed as older.',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    // DOM order: bunk_with type chip ("Bunk with") → divider span ("Age preference") → age_preference card with text "older"
    // The divider span is the FIRST "Age preference" span; the type chip on the age card is the SECOND.
    const allAgePrefSpans = await screen.findAllByText('Age preference', { selector: 'span' })
    expect(allAgePrefSpans.length).toBeGreaterThanOrEqual(1)
    const divider = allAgePrefSpans[0]!
    // age_preference_target now shows in the EditableRequestTarget button as "Prefers older".
    const ageCardButton = screen.getByRole('button', { name: /Prefers older/i })
    expect(
      divider.compareDocumentPosition(ageCardButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('draws a card for each age preference when the answers disagree', async () => {
    // As the sync leaves them: the dropdown answer stands, the one from the family's words waits.
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Tariq Castellanos',
        status: 'resolved',
        source_field: 'bunk_with',
        year: 2026,
      },
      {
        id: 'reqOlder',
        request_type: 'age_preference',
        age_preference_target: 'older',
        status: 'resolved',
        source_field: 'socialize_with',
        original_text: 'Kids their own grade and one grade above',
        year: 2026,
      },
      {
        id: 'reqYounger',
        request_type: 'age_preference',
        age_preference_target: 'younger',
        status: 'pending',
        source_field: 'bunk_request_form',
        original_text: 'With the younger kids please',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Tariq', last_name: 'Castellanos', year: 2026 }]
    renderModal({ currentRequestId: 'reqYounger' })
    expect(await screen.findByText('3 requests')).toBeInTheDocument()

    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(3)
    const [, older, younger] = cards.map((card) => within(card))
    expect(older!.getByRole('button', { name: 'Prefers older' })).toBeInTheDocument()
    expect(older!.getByText('Kids their own grade and one grade above')).toBeInTheDocument()
    expect(older!.queryByText('Viewing')).toBeNull()
    expect(younger!.getByRole('button', { name: 'Prefers younger' })).toBeInTheDocument()
    expect(younger!.getByText('With the younger kids please')).toBeInTheDocument()
    expect(younger!.getByText('Viewing')).toBeInTheDocument()
    // One heading for the pair, above both.
    expect(screen.getAllByText('Age preference', { selector: 'span' })).toHaveLength(1)

    fireEvent.click(younger!.getByRole('button', { name: 'Approve' }))
    fireEvent.click(await screen.findByRole('button', { name: /confirm/i }))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith('reqYounger', {
        status: 'resolved',
        staff_touched: true,
      })
    )
  })

  it('gives the header a dark wash in dark mode, so its small words stay readable', async () => {
    renderModal()
    const header = (await screen.findByText('All requests')).parentElement!
    expect(header.style.backgroundImage).toContain('var(--header-wash)')
    expect(header).toHaveClass('[--header-wash:var(--color-forest-50)]')
    expect(header).toHaveClass('dark:[--header-wash:var(--color-forest-900)]')
  })
})

describe('AllCamperRequestsModal framing (no read-only language)', () => {
  it('does not mention "read-only" anywhere', async () => {
    bunkRequestsFixture = [
      {
        id: 'req1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'pending',
        confidence_score: 0.98,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    await screen.findByRole('button', { name: /^approve$/i })
    // Modal portals into document.body, so query the dialog itself rather than
    // the test render container (which would make these negative assertions
    // trivially pass).
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent?.toLowerCase()).not.toContain('read-only')
    expect(dialog.textContent?.toLowerCase()).not.toContain('read only')
    expect(dialog.textContent?.toLowerCase()).not.toContain('use the main table to take actions')
  })
})

describe('AllCamperRequestsModal inline actions', () => {
  const pendingBunkWith = {
    id: 'req1',
    request_type: 'bunk_with',
    requestee_id: 1000002,
    requested_person_name: 'Liam Garcia',
    status: 'pending',
    confidence_score: 0.98,
    source_field: 'bunk_with',
    source_fragment: 'Liam Garcia',
    parse_notes: 'n',
    is_reciprocal: false,
    year: 2026,
  }

  it('renders an Approve button per card', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    expect(await screen.findByRole('button', { name: /^approve$/i })).toBeTruthy()
  })

  it('renders a Decline button per card', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    expect(await screen.findByRole('button', { name: /^decline$/i })).toBeTruthy()
  })

  it('clicking Approve opens a confirmation popover', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    expect(screen.getByText(/approve this request\?/i)).toBeTruthy()
  })

  it('confirming Approve calls pb.update with status=resolved + staff_touched=true', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^confirm$/i }))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith('req1', {
        status: 'resolved',
        staff_touched: true,
      })
    )
  })

  it('confirming Decline calls pb.update with status=declined + staff_touched=true', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^decline$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^confirm$/i }))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith('req1', {
        status: 'declined',
        staff_touched: true,
      })
    )
  })

  it('shows a success toast and closes the popover after successful approve', async () => {
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^confirm$/i }))
    await waitFor(() => expect(toastSuccessMock).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText(/approve this request\?/i)).toBeNull())
  })

  it('says which request was saved, also when the window closed before the save ended', async () => {
    let saveEnds = (_: unknown) => {}
    updateMock.mockReturnValueOnce(new Promise((done) => (saveEnds = done)))
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    const onSaved = vi.fn()
    const { unmount } = renderModal({ onSaved })
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^confirm$/i }))
    await waitFor(() => expect(updateMock).toHaveBeenCalled())
    expect(onSaved).not.toHaveBeenCalled()
    unmount()
    saveEnds({})
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('req1'))
  })

  it('shows an error toast and keeps the popover open when the mutation fails', async () => {
    updateMock.mockReset()
    updateMock.mockRejectedValue(new Error('network down'))
    bunkRequestsFixture = [pendingBunkWith]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /^confirm$/i }))
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalled())
    // Popover should still be visible so the user can retry or cancel.
    expect(screen.getByText(/approve this request\?/i)).toBeTruthy()
  })
})

describe('AllCamperRequestsModal asks before a save that would not do what staff mean', () => {
  const asked = {
    id: 'req1',
    requester_id: 1000001,
    session_id: 1001,
    request_type: 'bunk_with',
    requestee_id: 1000002,
    status: 'pending',
    source_field: 'bunk_request_form',
    year: 2026,
  }

  it('asks older or younger when an age request says neither', async () => {
    bunkRequestsFixture = [{ ...asked, request_type: 'age_preference', age_preference_target: '' }]
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }))
    expect(screen.getByText('Approve as older or younger?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Younger' }))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith('req1', {
        status: 'resolved',
        age_preference_target: 'younger',
        staff_touched: true,
      })
    )
  })

  /** Staff change who one note means to a camper that the other request names already. */
  const pickVikram = async (otherSource = 'bunking_notes') => {
    const other = { ...asked, id: 'req2', status: 'resolved', source_field: otherSource }
    const edited = { ...asked, requestee_id: 1000003, source_field: 'internal_notes' }
    bunkRequestsFixture = [edited, other]
    const people = [
      { id: 'p2', cm_id: 1000002, first_name: 'Vikram', last_name: 'Igwe', year: 2026 },
      { id: 'p3', cm_id: 1000003, first_name: 'Theodore', last_name: 'Winterbourne', year: 2026 },
    ]
    personsFixture = people
    attendeesFixture = people.map((person) => ({ id: `a-${person.id}`, expand: { person } }))
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Theodore Winterbourne' }))
    // The choice in the list carries his age line; the other card's own name does not.
    fireEvent.click(await screen.findByRole('button', { name: /^Vikram Igwe ?No birthdate/ }))
  }

  it('asks when a pick repeats another of the requests, and saves nothing yet', async () => {
    await pickVikram()
    expect(await screen.findByText('Conflict Detected')).toBeInTheDocument()
    expect(updateMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Conflict Detected')).toBeNull()
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("saves it without asking when the other one is the family's", async () => {
    await pickVikram('bunk_request_form')
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Conflict Detected')).toBeNull()
  })

  it('saves it when staff say so', async () => {
    await pickVikram()
    fireEvent.click(await screen.findByRole('button', { name: 'Create Anyway' }))
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith(
        'req1',
        expect.objectContaining({ requestee_id: 1000002, staff_touched: true })
      )
    )
  })
})

describe('AllCamperRequestsModal status counts', () => {
  it('renders accurate resolved/pending/declined counts in the header', async () => {
    bunkRequestsFixture = [
      {
        id: 'r1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.9,
        year: 2026,
      },
      {
        id: 'r2',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.9,
        year: 2026,
      },
      {
        id: 'r3',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'pending',
        confidence_score: 0.9,
        year: 2026,
      },
      {
        id: 'r4',
        request_type: 'not_bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'declined',
        confidence_score: 0.9,
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    // Scope to the header counts row (identified by the "4 requests" label)
    // so we don't match status words that also appear on card pills.
    const countsRow = (await screen.findByText(/4 requests/i)).parentElement!
    expect(countsRow.textContent).toMatch(/2\s+resolved/)
    expect(countsRow.textContent).toMatch(/1\s+pending/)
    expect(countsRow.textContent).toMatch(/1\s+declined/)
  })
})

describe('AllCamperRequestsModal accessibility', () => {
  it('labels the dialog with the rendered heading via aria-labelledby', async () => {
    bunkRequestsFixture = [
      {
        id: 'r1',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'pending',
        confidence_score: 0.9,
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    const dialog = await screen.findByRole('dialog')
    const labelledBy = dialog.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    const labelEl = document.getElementById(labelledBy!)
    expect(labelEl).not.toBeNull()
    expect(labelEl!.textContent).toMatch(/Emma Johnson/)
  })
})

// ---------------------------------------------------------------------------
// Target-picker in AllCamperRequestsModal (feedback item #7)
// ---------------------------------------------------------------------------
describe('AllCamperRequestsModal — target picker', () => {
  const unresolvedRequest = {
    id: 'req-target-1',
    request_type: 'bunk_with',
    status: 'pending',
    requester_id: 100,
    requestee_id: 0,
    requested_person_name: 'Liam Garcia',
    session_id: 1000001,
    year: 2025,
    confidence_score: 0.5,
    is_reciprocal: false,
    created: '2025-01-01',
    updated: '2025-01-01',
  }

  const oliviaChenAttendee = {
    id: 'att-1',
    expand: {
      person: {
        id: 'p-olivia',
        cm_id: 200,
        first_name: 'Olivia',
        last_name: 'Chen',
        year: 2025,
        age: 12,
        grade: 7,
        gender: 'F',
        created: '2025-01-01',
        updated: '2025-01-01',
      },
    },
  }

  it('shows the EditableRequestTarget dropdown trigger for a non-age-preference request', async () => {
    // A pending request with a mis-matched name ("Liam Garcia" but no requestee_id resolved)
    bunkRequestsFixture = [unresolvedRequest]
    personsFixture = []
    // Olivia Chen is a session camper staff can pick instead
    attendeesFixture = [oliviaChenAttendee]

    renderModal({ requesterCmId: 100, year: 2025 })
    await screen.findByText(/Liam Garcia/)

    // The EditableRequestTarget renders a button to open the picker
    const pickerButton = screen.getByRole('button', { name: /Liam Garcia \(unresolved\)/i })
    expect(pickerButton).toBeInTheDocument()
  })

  it('updates requestee_id via PocketBase when staff selects a different candidate', async () => {
    bunkRequestsFixture = [{ ...unresolvedRequest, id: 'req-target-2' }]
    personsFixture = []
    attendeesFixture = [oliviaChenAttendee]

    renderModal({ requesterCmId: 100, year: 2025 })
    await screen.findByText(/Liam Garcia/)

    // Open the picker dropdown
    const pickerButton = screen.getByRole('button', { name: /Liam Garcia \(unresolved\)/i })
    fireEvent.click(pickerButton)

    // Olivia Chen should appear as a selectable option
    const oliviaOption = await screen.findByRole('button', { name: /Olivia Chen/i })
    fireEvent.click(oliviaOption)

    // Verify PocketBase update was called with the correct requestee_id
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith(
        'req-target-2',
        expect.objectContaining({ requestee_id: 200 })
      )
    )
  })

  // ---------------------------------------------------------------------------
  // Modal target/type pickers must mirror row-level behavior: visible and
  // editable for ANY status (resolved/declined/pending).
  // ---------------------------------------------------------------------------

  it('renders EditableRequestTarget (enabled) for a resolved request', async () => {
    const resolvedRequest = {
      id: 'req-resolved-1',
      request_type: 'bunk_with',
      status: 'resolved',
      requester_id: 100,
      requestee_id: 200,
      requested_person_name: 'Olivia Chen',
      session_id: 1000001,
      year: 2025,
      confidence_score: 1.0,
      is_reciprocal: false,
      created: '2025-01-01',
      updated: '2025-01-01',
    }
    bunkRequestsFixture = [resolvedRequest]
    personsFixture = [{ cm_id: 200, first_name: 'Olivia', last_name: 'Chen', year: 2025 }]
    attendeesFixture = []

    renderModal({ requesterCmId: 100, year: 2025 })

    const pickerButton = await screen.findByRole('button', { name: /^Olivia Chen$/i })
    expect(pickerButton).toBeInTheDocument()
    expect(pickerButton).not.toBeDisabled()
  })

  it('renders EditableRequestTarget (enabled) for a declined request', async () => {
    const declinedRequest = {
      id: 'req-declined-1',
      request_type: 'bunk_with',
      status: 'declined',
      requester_id: 100,
      requestee_id: 200,
      requested_person_name: 'Olivia Chen',
      session_id: 1000001,
      year: 2025,
      confidence_score: 0.6,
      is_reciprocal: false,
      created: '2025-01-01',
      updated: '2025-01-01',
    }
    bunkRequestsFixture = [declinedRequest]
    personsFixture = [{ cm_id: 200, first_name: 'Olivia', last_name: 'Chen', year: 2025 }]
    attendeesFixture = [oliviaChenAttendee]

    renderModal({ requesterCmId: 100, year: 2025 })

    const pickerButton = await screen.findByRole('button', { name: /^Olivia Chen$/i })
    expect(pickerButton).toBeInTheDocument()
    expect(pickerButton).not.toBeDisabled()
  })

  it('renders EditableRequestType picker for any non-age request', async () => {
    const resolvedRequest = {
      id: 'req-type-1',
      request_type: 'bunk_with',
      status: 'resolved',
      requester_id: 100,
      requestee_id: 200,
      requested_person_name: 'Olivia Chen',
      session_id: 1000001,
      year: 2025,
      confidence_score: 1.0,
      is_reciprocal: false,
      created: '2025-01-01',
      updated: '2025-01-01',
    }
    bunkRequestsFixture = [resolvedRequest]
    personsFixture = [{ cm_id: 200, first_name: 'Olivia', last_name: 'Chen', year: 2025 }]
    attendeesFixture = []

    renderModal({ requesterCmId: 100, year: 2025 })

    // EditableRequestType renders a button labeled "Bunk With"
    expect(await screen.findByRole('button', { name: /^Bunk With$/i })).toBeInTheDocument()
  })

  it('renders EditableRequestTarget (not CamperLink) for an unresolved non-age request when onTargetChange is provided', async () => {
    // Unresolved: requestee_id is 0, no person match
    bunkRequestsFixture = [unresolvedRequest]
    personsFixture = []
    attendeesFixture = [oliviaChenAttendee]

    renderModal({ requesterCmId: 100, year: 2025 })

    // Must find the editable picker trigger
    const pickerButton = await screen.findByRole('button', { name: /Liam Garcia \(unresolved\)/i })
    expect(pickerButton).toBeInTheDocument()

    // Must NOT find a CamperLink (no resolved target)
    expect(screen.queryByRole('link', { name: /Liam Garcia/i })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// staff_touched badge (issue #1458)
// ---------------------------------------------------------------------------
describe('AllCamperRequestsModal — staff_touched badge', () => {
  it('renders a "staff edited" badge on cards with staff_touched=true', async () => {
    bunkRequestsFixture = [
      {
        id: 'r-touched',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.9,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        staff_touched: true,
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    expect(await screen.findByText(/staff edited/i)).toBeInTheDocument()
  })

  it('does not render a "staff edited" badge when staff_touched is false/undefined', async () => {
    bunkRequestsFixture = [
      {
        id: 'r-pristine',
        request_type: 'bunk_with',
        requestee_id: 1000002,
        requested_person_name: 'Liam Garcia',
        status: 'resolved',
        confidence_score: 0.9,
        source_field: 'bunk_with',
        source_fragment: 'Liam Garcia',
        parse_notes: 'n',
        year: 2026,
      },
    ]
    personsFixture = [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia', year: 2026 }]
    renderModal()
    // Wait for card to render
    await screen.findByText('Liam Garcia')
    expect(screen.queryByText(/staff edited/i)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Without bunking.manage the server refuses every change, so none is offered
// ---------------------------------------------------------------------------
describe('AllCamperRequestsModal without bunking.manage', () => {
  const requests = [
    {
      id: 'req1',
      request_type: 'bunk_with',
      requestee_id: 1000002,
      requested_person_name: 'Tariq Castellanos',
      status: 'resolved',
      year: 2026,
    },
    {
      id: 'req2',
      request_type: 'not_bunk_with',
      requestee_id: 0,
      requested_person_name: 'Pilar Birdsong',
      status: 'pending',
      year: 2026,
    },
    {
      id: 'req3',
      request_type: 'age_preference',
      age_preference_target: 'older',
      status: 'resolved',
      year: 2026,
    },
  ]

  beforeEach(() => {
    bunkRequestsFixture = requests
    personsFixture = [{ cm_id: 1000002, first_name: 'Tariq', last_name: 'Castellanos', year: 2026 }]
  })

  it.each([
    ['no permission', { id: 'u2', is_admin: false, cached_permissions: [] }],
    ['another permission', { id: 'u2', is_admin: false, cached_permissions: ['metrics.view'] }],
  ])('offers nothing but Close to someone with %s', async (_, user) => {
    userFixture = user
    renderModal()
    await screen.findByText('Tariq Castellanos')
    const buttons = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(buttons).toEqual(['Close modal'])
  })

  it('reads the kind and the target of each request as plain text', async () => {
    userFixture = { id: 'u2', is_admin: false, cached_permissions: [] }
    renderModal()
    await screen.findByText('Tariq Castellanos')
    for (const text of [
      'Bunk With',
      'Tariq Castellanos',
      'Not Bunk With',
      'Pilar Birdsong (unresolved)',
      'Age Preference',
      'Prefers older',
    ]) {
      expect(screen.getByText(text).closest('button')).toBeNull()
    }
  })

  it.each([
    ['person', { request_type: 'bunk_with', requestee_id: 0, requested_person_name: '' }],
    ['preference', { request_type: 'age_preference', age_preference_target: '' }],
  ])('does not ask for a %s the request never had', async (_, fields) => {
    userFixture = { id: 'u2', is_admin: false, cached_permissions: [] }
    bunkRequestsFixture = [{ id: 'req1', status: 'pending', year: 2026, ...fields }]
    renderModal()
    await screen.findByText('1 request')
    expect(screen.queryByText(/^Select /)).toBeNull()
    expect(screen.queryByText('→')).toBeNull()
  })

  it('says so where nobody chose older or younger', async () => {
    userFixture = { id: 'u2', is_admin: false, cached_permissions: [] }
    bunkRequestsFixture = [
      {
        id: 'req1',
        status: 'pending',
        year: 2026,
        request_type: 'age_preference',
        age_preference_target: '',
      },
    ]
    renderModal()
    expect(await screen.findByText('Older or younger not chosen')).toBeInTheDocument()
  })

  it('reads both age preferences as plain text, with no words and no buttons', async () => {
    userFixture = { id: 'u2', is_admin: false, cached_permissions: [] }
    bunkRequestsFixture = [
      ...requests,
      {
        id: 'req4',
        request_type: 'age_preference',
        age_preference_target: 'younger',
        status: 'pending',
        year: 2026,
      },
    ]
    renderModal()
    await screen.findByText('4 requests')
    expect(screen.getAllByRole('article')).toHaveLength(4)
    for (const text of ['Prefers older', 'Prefers younger']) {
      expect(screen.getByText(text).closest('button')).toBeNull()
    }
    const buttons = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(buttons).toEqual(['Close modal'])
    expect(screen.queryByText(/Processing Notes/)).toBeNull()
    expect(screen.queryByText('No source text captured.')).toBeNull()
  })

  it('keeps every control for an admin', async () => {
    userFixture = { id: 'u3', is_admin: true, cached_permissions: [] }
    renderModal()
    await screen.findByText('Tariq Castellanos')
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Decline' })).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Bunk With' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Prefers older' })).toBeInTheDocument()
  })
})
