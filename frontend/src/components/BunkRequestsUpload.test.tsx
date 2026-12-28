import type { ReactElement } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { BUTTON_LOOK } from '../kit/buttonLooks'
import { KIT_BTN2 } from '../kit/tokens'

vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))

vi.mock('../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))

vi.mock('../services/sync', () => ({
  syncService: {
    uploadBunkRequestsCSV: vi.fn(),
  },
}))

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
}

vi.mock('react-hot-toast', () => ({
  default: mockToast,
}))

const BunkRequestsUpload = (await import('./BunkRequestsUpload')).default

function renderUpload(props: { label?: string; look?: 'seasonBar' } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <BunkRequestsUpload {...props} />
    </QueryClientProvider>
  )
}

/** Drive the component from file-select through to the confirm click. */
async function uploadOnce(answer: Record<string, unknown> = { process_requests_started: true }) {
  const { syncService } = await import('../services/sync')
  vi.mocked(syncService.uploadBunkRequestsCSV).mockResolvedValueOnce({
    filename: 'test.csv',
    ...answer,
  } as never)

  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
  const file = new File(['name,target\nEmma,Liam'], 'test.csv', { type: 'text/csv' })
  fireEvent.change(fileInput, { target: { files: [file] } })

  const uploadButtons = await screen.findAllByRole('button', { name: /Upload/i })
  const confirmBtn = uploadButtons[uploadButtons.length - 1]
  expect(confirmBtn).toBeDefined()
  fireEvent.click(confirmBtn!)
}

describe('BunkRequestsUpload floatover/tooltip', () => {
  it('upload button tooltip reads "Camper report: API Bunking Info"', () => {
    renderUpload()
    // The upload button has a title attribute acting as the floatover/tooltip.
    const btn = screen.getByRole('button', { name: /Upload/i })
    expect(btn.getAttribute('title')).toBe('Camper report: API Bunking Info')
  })
})

describe('BunkRequestsUpload upload success toast', () => {
  beforeEach(() => {
    mockToast.success.mockClear()
    mockToast.error.mockClear()
  })

  it('shows the locked toast copy on successful upload', async () => {
    const { syncService } = await import('../services/sync')
    vi.mocked(syncService.uploadBunkRequestsCSV).mockResolvedValueOnce({
      filename: 'test.csv',
      process_requests_started: true,
    } as never)

    renderUpload()

    // Find the hidden file input and simulate selecting a CSV file (this opens the modal).
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).toBeTruthy()

    const file = new File(['name,target\nEmma,Liam'], 'test.csv', { type: 'text/csv' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    // The modal opens with a confirmation Upload button. Click it to fire the mutation.
    // There are now multiple "Upload" buttons (the original trigger + the confirm button in modal).
    const uploadButtons = await screen.findAllByRole('button', { name: /Upload/i })
    // The confirm button is the last one rendered (inside the modal).
    const confirmBtn = uploadButtons[uploadButtons.length - 1]
    expect(confirmBtn).toBeDefined()
    fireEvent.click(confirmBtn!)

    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith(
        expect.stringContaining('Importing CSV — this may take a few minutes'),
        expect.objectContaining({ duration: 6000 })
      )
    })
  })
})

// Another import or processing run was going, so the server put this one behind it.
describe('BunkRequestsUpload when the upload has to wait', () => {
  it('says it is queued, not that it is importing', async () => {
    mockToast.success.mockClear()
    renderUpload({ label: 'Upload Bunk Notes' })
    await uploadOnce({ sync_started: false, process_requests_started: false, queued: true })
    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith(
        "CSV saved. It will be read when the running import ends. The icon next to the Upload Bunk Notes button will update when it's done.",
        { duration: 6000 }
      )
    })
  })
})

describe('BunkRequestsUpload when the server refuses the file', () => {
  async function refuseWith(error: unknown) {
    mockToast.error.mockClear()
    const { syncService } = await import('../services/sync')
    renderUpload()
    vi.mocked(syncService.uploadBunkRequestsCSV).mockReset().mockRejectedValueOnce(error)
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'test.csv', { type: 'text/csv' })] },
    })
    fireEvent.click((await screen.findAllByRole('button', { name: /Upload/i })).at(-1)!)
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1))
    return render(mockToast.error.mock.calls[0]?.[0] as ReactElement).container
  }

  // "This sync runs only for ..." alone does not say what it is about.
  it('says the upload failed, then why', async () => {
    const said = await refuseWith({ error: 'This sync runs only for 2027 and 2026, not 2025.' })
    expect(said.textContent).toBe(
      'Failed to upload CSV: This sync runs only for 2027 and 2026, not 2025.'
    )
  })

  it.each([[{ error: '' }], [new TypeError('Failed to fetch')]])(
    'says only that it failed when there is no reason to give',
    async (error) => {
      expect((await refuseWith(error)).textContent).toBe('Failed to upload CSV')
    }
  )
})

// kindred#2478 §4 TRAP 3: the weekend surface renders this same component as
// "Upload Bunk Notes". The label appears in TWO places — the button and the
// success toast — and a toast that names a button the reader cannot see is the
// defect these tests pin.
describe('BunkRequestsUpload label parameterisation (kindred#2478 §4)', () => {
  beforeEach(() => {
    mockToast.success.mockClear()
    mockToast.error.mockClear()
  })

  it('defaults to summer\'s "Upload Requests" on the button', () => {
    renderUpload()
    expect(screen.getByText('Upload Requests')).toBeInTheDocument()
  })

  it("defaults to summer's byte-identical toast copy", async () => {
    renderUpload()
    await uploadOnce()
    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith(
        "Importing CSV — this may take a few minutes. The icon next to the Upload Requests button will update when it's done.",
        { duration: 6000 }
      )
    })
  })

  it('renders a caller-supplied label on the button', () => {
    renderUpload({ label: 'Upload Bunk Notes' })
    expect(screen.getByText('Upload Bunk Notes')).toBeInTheDocument()
    expect(screen.queryByText('Upload Requests')).not.toBeInTheDocument()
  })

  it('names the caller-supplied label in the success toast, not "Upload Requests"', async () => {
    renderUpload({ label: 'Upload Bunk Notes' })
    await uploadOnce()
    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith(
        expect.stringContaining('next to the Upload Bunk Notes button'),
        expect.objectContaining({ duration: 6000 })
      )
    })
    const copy = mockToast.success.mock.calls[0]?.[0] as string
    expect(copy).not.toContain('Upload Requests')
  })
})

// Plan Review Focus 1 (audit Fix B): after the Oct 15 rollover staff may upload the prior
// season's requests. The server files the CSV, imports it and processes it in the year sent here,
// so the upload must name the season on screen, not leave the server to assume the primary.
describe('BunkRequestsUpload season', () => {
  it('uploads into the season being viewed', async () => {
    const { syncService } = await import('../services/sync')
    renderUpload()
    await uploadOnce()
    await waitFor(() => {
      expect(syncService.uploadBunkRequestsCSV).toHaveBeenCalledWith(
        expect.any(File),
        expect.any(Function),
        2026
      )
    })
  })
})

// Owner 2026-12-23 (#3803): the season bar keeps its buttons until the board header is settled; Weekend's too (question 120).
describe('BunkRequestsUpload look', () => {
  const trigger = () => screen.getByTitle('Camper report: API Bunking Info')

  it("is the kit's white button", () => {
    renderUpload()
    expect(trigger().className).toBe(`${KIT_BTN2} nav-btn-icon-only`)
  })

  it('keeps the season bar look where it is asked for', () => {
    renderUpload({ look: 'seasonBar' })
    expect(trigger().className).toBe(BUTTON_LOOK.lodgeSecondaryNav)
  })
})
