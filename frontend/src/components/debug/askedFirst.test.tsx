/** What the debug pages ask before they clear results or drop edits, and what happens while the question is open. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfirmWindow } from '../../kit/ConfirmWindow'
import { chooseAid } from '../../test/aidPicker'
import { ParseAnalysisTab } from './ParseAnalysisTab'
import { PromptEditorTab } from './PromptEditorTab'

const PROMPT = { name: 'parse_requests', filename: 'parse_requests.md', modified_at: '2026-01-05' }
const ANSWERS: Record<string, unknown> = {
  'requests-grouped': { items: [], total: 0 },
  'parse-phase1-only': { original_request_ids: [] },
  camp_sessions: {
    items: [
      { id: 's1', cm_id: 1000001, name: 'Session 2', session_type: 'main' },
      { id: 's2', cm_id: 1000002, name: 'AG 2', session_type: 'ag', parent_id: 1000001 },
    ],
  },
  'prompts/parse_requests': { ...PROMPT, content: 'You read requests.' },
  'prompts/disambiguate': { ...PROMPT, name: 'disambiguate', content: 'You tell names apart.' },
  prompts: { prompts: [PROMPT, { ...PROMPT, name: 'disambiguate' }] },
}
const writes = vi.hoisted(() => vi.fn())
const reads = vi.hoisted(() => vi.fn())
let clearStatus = 200
const fetchWithAuth = (url: string, options?: RequestInit) => {
  if (options?.method !== undefined && options.method !== 'GET') {
    writes(options.method, url)
    if (clearStatus !== 200) return Promise.resolve(new Response('{}', { status: clearStatus }))
  } else reads(url)
  const key = Object.keys(ANSWERS).find((part) => url.includes(part))
  const body = key === undefined ? { deleted_count: 3 } : ANSWERS[key]
  return Promise.resolve(new Response(JSON.stringify(body)))
}
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

const open = (page: ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        {page}
        <ConfirmWindow />
      </MemoryRouter>
    </QueryClientProvider>
  )
const press = (name: string) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

beforeEach(() => {
  writes.mockClear()
  reads.mockClear()
  clearStatus = 200
})

/** It is off until the server has said that it reads nothing. */
async function clickClearAll() {
  const button = screen.getByRole('button', { name: /Clear All/ })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}

describe('Parse Analysis: Clear All', () => {
  it('asks about ALL results when nothing is filtered, and clears them on Clear Results', async () => {
    open(<ParseAnalysisTab />)
    await clickClearAll()
    expect(screen.getByRole('dialog', { name: 'Clear ALL debug results?' })).toHaveTextContent(
      'This clears every parse analysis result.'
    )
    expect(writes).not.toHaveBeenCalled()
    press('Clear Results')
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
  })

  it('clears nothing on Cancel', async () => {
    open(<ParseAnalysisTab />)
    await clickClearAll()
    press('Cancel')
    await act(() => Promise.resolve())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes).not.toHaveBeenCalled()
  })
})

/** Clear what the page shows, and the address of the one request it sends. */
async function cleared() {
  await clickClearAll()
  expect(screen.getByRole('dialog', { name: 'Clear debug results?' })).toBeInTheDocument()
  press('Clear Results')
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
  return writes.mock.calls[0]
}

describe('Parse Analysis: Clear All clears no more than the page shows', () => {
  it('with a session: that session and its all-gender ones, in the season on screen', async () => {
    open(<ParseAnalysisTab />)
    await chooseAid('Session', 'Session 2')
    expect(await cleared()).toEqual([
      'DELETE',
      '/api/debug/parse-analysis?year=2026&session_cm_id=1000001&session_cm_id=1000002',
    ])
  })

  it('with a field: only in the season on screen', async () => {
    open(<ParseAnalysisTab />)
    await chooseAid('Field', 'Bunking Notes')
    expect(await cleared()).toEqual([
      'DELETE',
      '/api/debug/parse-analysis?year=2026&source_field=bunking_notes',
    ])
  })

  it('with a typed name: only the campers it leaves in the list', async () => {
    open(<ParseAnalysisTab />)
    fireEvent.change(screen.getByPlaceholderText('Search requester...'), {
      target: { value: 'Birdsong' },
    })
    expect(await cleared()).toEqual([
      'DELETE',
      '/api/debug/parse-analysis?year=2026&search=Birdsong',
    ])
  })

  it('with nothing picked: everything, with no filter', async () => {
    open(<ParseAnalysisTab />)
    await clickClearAll()
    press('Clear Results')
    await waitFor(() => expect(writes).toHaveBeenCalledWith('DELETE', '/api/debug/parse-analysis'))
  })
})

describe('Parse Analysis: a Clear that fails half way', () => {
  it('reads the list again, so it shows what is really left', async () => {
    clearStatus = 502
    open(<ParseAnalysisTab />)
    const lists = () => reads.mock.calls.filter(([url]) => String(url).includes('requests-grouped'))
    await waitFor(() => expect(lists()).toHaveLength(1))
    await clickClearAll()
    press('Clear Results')
    await waitFor(() => expect(lists()).toHaveLength(2))
  })
})

describe('Prompt Editor: another prompt while there are edits', () => {
  async function edit() {
    const { container } = open(<PromptEditorTab />)
    await screen.findByText('You read requests.')
    const editor = EditorView.findFromDOM(container)
    act(() => editor?.dispatch({ changes: { from: 0, insert: 'Edited. ' } }))
    return editor
  }
  async function pickAnother() {
    await edit()
    await chooseAid('Prompt', 'Disambiguate')
    expect(await screen.findByRole('dialog', { name: 'Switch prompts?' })).toHaveTextContent(
      'You have unsaved changes. Switching drops them.'
    )
  }

  it('keeps the prompt and the edits on Cancel', async () => {
    await pickAnother()
    press('Cancel')
    await act(() => Promise.resolve())
    expect(screen.getByText('Edited. You read requests.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('opens the other prompt on Switch Prompt, with nothing left to save', async () => {
    await pickAnother()
    press('Switch Prompt')
    expect(await screen.findByText('You tell names apart.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(writes).not.toHaveBeenCalled()
  })

  it('asks nothing when the same prompt is picked again, and keeps the edits', async () => {
    await edit()
    await chooseAid('Prompt', 'Parse Requests')
    await act(() => Promise.resolve())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Edited. You read requests.')).toBeInTheDocument()
  })

  it('still asks about what was typed while a save ran', async () => {
    const editor = await edit()
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    act(() => editor?.dispatch({ changes: { from: 0, insert: 'Twice. ' } }))
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('button', { name: 'Saved!' })).toBeEnabled()
    await chooseAid('Prompt', 'Disambiguate')
    expect(await screen.findByRole('dialog', { name: 'Switch prompts?' })).toBeInTheDocument()
    press('Cancel')
  })

  it('saves on Ctrl+S with the list of prompts open', async () => {
    await edit()
    fireEvent.click(screen.getByRole('button', { name: /^Prompt/ }))
    await screen.findByRole('listbox')
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
  })

  it('does not save on Ctrl+S while it asks', async () => {
    await pickAnother()
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await act(() => Promise.resolve())
    expect(writes).not.toHaveBeenCalled()
    press('Cancel')
    await act(() => Promise.resolve())
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
  })
})
