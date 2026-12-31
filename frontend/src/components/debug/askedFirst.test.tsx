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
  'prompts/parse_requests': { ...PROMPT, content: 'You read requests.' },
  'prompts/disambiguate': { ...PROMPT, name: 'disambiguate', content: 'You tell names apart.' },
  prompts: { prompts: [PROMPT, { ...PROMPT, name: 'disambiguate' }] },
}
const writes = vi.hoisted(() => vi.fn())
const fetchWithAuth = (url: string, options?: RequestInit) => {
  if (options?.method !== undefined && options.method !== 'GET') writes(options.method, url)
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

beforeEach(() => writes.mockClear())

describe('Parse Analysis: Clear All', () => {
  it('asks about ALL results when nothing is filtered, and clears them on Clear Results', async () => {
    open(<ParseAnalysisTab />)
    fireEvent.click(await screen.findByRole('button', { name: /Clear All/ }))
    expect(screen.getByRole('dialog', { name: 'Clear ALL debug results?' })).toHaveTextContent(
      'This clears every parse analysis result.'
    )
    expect(writes).not.toHaveBeenCalled()
    press('Clear Results')
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1))
  })

  it('clears nothing on Cancel', async () => {
    open(<ParseAnalysisTab />)
    fireEvent.click(await screen.findByRole('button', { name: /Clear All/ }))
    press('Cancel')
    await act(() => Promise.resolve())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes).not.toHaveBeenCalled()
  })
})

describe('Prompt Editor: another prompt while there are edits', () => {
  async function pickAnother() {
    const { container } = open(<PromptEditorTab />)
    await screen.findByText('You read requests.')
    const editor = EditorView.findFromDOM(container)
    act(() => editor?.dispatch({ changes: { from: 0, insert: 'Edited. ' } }))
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
