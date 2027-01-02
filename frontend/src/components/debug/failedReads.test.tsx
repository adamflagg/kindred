/** The debug pages say a failed list failed, where the list would be: never a blank editor or "no results". */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chooseAid } from '../../test/aidPicker'
import { ParseAnalysisTab } from './ParseAnalysisTab'
import { PromptEditorTab } from './PromptEditorTab'

/** The server: a path's part to its answer, or null for a refusal. */
const server = vi.hoisted((): { answers: Record<string, unknown>; asked: string[] } => ({
  answers: {},
  asked: [],
}))
const fetchWithAuth = (url: string) => {
  server.asked.push(url)
  const key = Object.keys(server.answers).find((part) => url.includes(part))
  const body = key === undefined ? {} : server.answers[key]
  return Promise.resolve(
    body === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(body))
  )
}
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../kit/confirm', () => ({ askConfirm: () => Promise.resolve(true) }))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

let client: QueryClient
const open = (page: ReactElement) =>
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>)

const PROMPT = { name: 'parse_requests', filename: 'parse_requests.md', modified_at: '2026-01-05' }
const CAMPER = {
  requester_cm_id: 42,
  requester_name: 'Pilar Birdsong',
  fields: [
    {
      original_request_id: 'o1',
      source_field: 'share_bunk_with',
      original_text: 'Tariq please',
      has_debug_result: false,
      has_production_result: false,
    },
  ],
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  server.asked = []
  server.answers = {
    'requests-grouped': { items: [CAMPER], total: 1 },
    'parse-results-batch': [null],
    'parse-phase1-only': { original_request_ids: [] },
    'prompts/parse_requests': { ...PROMPT, content: 'You read requests.' },
    prompts: { prompts: [PROMPT] },
  }
})

describe('Prompt Editor', () => {
  const FAILED = 'Failed to load prompt data: Failed to fetch prompts list'

  it('says the list failed in place of a blank editor, and opens it once Try again works', async () => {
    server.answers['prompts'] = null
    const { container } = open(<PromptEditorTab />)

    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(container.querySelector('.cm-editor')).toBeNull()

    server.answers['prompts'] = { prompts: [PROMPT] }
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('You read requests.')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })

  it('says so when the prompt itself could not be read', async () => {
    server.answers['prompts/parse_requests'] = null
    const { container } = open(<PromptEditorTab />)

    expect(await screen.findByText(/^Failed to load prompt data/)).toBeInTheDocument()
    expect(container.querySelector('.cm-editor')).toBeNull()
  })

  it('offers no Save for a prompt that could not be read: it would write the last one over it', async () => {
    server.answers = {
      'prompts/disambiguate': null,
      ...server.answers,
      prompts: { prompts: [PROMPT, { ...PROMPT, name: 'disambiguate' }] },
    }
    const { container } = open(<PromptEditorTab />)
    await screen.findByText('You read requests.')
    const editor = EditorView.findFromDOM(container)
    act(() => editor?.dispatch({ changes: { from: 0, insert: 'Edited. ' } }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

    await chooseAid('Prompt', 'Disambiguate')
    expect(await screen.findByText(/^Failed to load prompt data/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('keeps the editor when only a later refresh fails', async () => {
    open(<PromptEditorTab />)
    await screen.findByText('You read requests.')
    server.answers['prompts'] = null
    await act(() => client.invalidateQueries())

    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('You read requests.')).toBeInTheDocument()
    expect(screen.queryByText(/failed to load/i)).not.toBeInTheDocument()
  })
})

describe('Parse Analysis', () => {
  const FAILED = 'Failed to load camper data: Failed to fetch grouped requests'

  it('says the list failed, not "No results found", and lists the campers once Try again works', async () => {
    server.answers['requests-grouped'] = null
    open(<ParseAnalysisTab />)

    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByText('No results found')).not.toBeInTheDocument()

    server.answers['requests-grouped'] = { items: [CAMPER], total: 1 }
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Pilar Birdsong')).toBeInTheDocument()
  })

  it("says a camper's analysis could not be read, not that nothing was parsed", async () => {
    server.answers['parse-results-batch'] = null
    open(<ParseAnalysisTab />)
    fireEvent.click(await screen.findByText('Pilar Birdsong'))

    expect(await screen.findByText(/^Failed to load analysis data/)).toBeInTheDocument()
  })

  it.each(['requests-grouped', 'parse-results-batch'])(
    'keeps what it shows under one line when a later refresh of %s fails',
    async (read) => {
      open(<ParseAnalysisTab />)
      fireEvent.click(await screen.findByText('Pilar Birdsong'))
      await waitFor(() => expect(client.isFetching()).toBe(0))
      server.answers[read] = null
      await act(() => client.invalidateQueries())

      expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.getAllByText('Pilar Birdsong').length).toBeGreaterThan(0)
      expect(screen.queryByText(/^Failed to load/)).not.toBeInTheDocument()
    }
  )
})
