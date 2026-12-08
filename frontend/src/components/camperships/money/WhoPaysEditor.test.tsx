/**
 * The Who pays editor on its own (who-pays spec §5, §9; mock `whoPaysEditor`): its picker, what a pick does, and
 * the Save gate. The tab's test drives it end to end through the server.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { ApiAidSourceRow } from '../../../types/api-types'
import { fundTermsOf } from './fundersModel'
import { FUNDS, LINE_A1, LINE_D, LINE_UNDECIDED_X } from './fundsFixtures'
import { WhoPaysEditor } from './WhoPaysEditor'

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

const TERMS = fundTermsOf(FUNDS)

function renderEditor(source: ApiAidSourceRow, canPickCampSide = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const onCancel = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <WhoPaysEditor
        source={source}
        funds={FUNDS}
        terms={TERMS}
        year={2027}
        canPickCampSide={canPickCampSide}
        onCancel={onCancel}
        onDone={vi.fn()}
      />
    </QueryClientProvider>
  )
  return { editor: screen.getByTestId('who-pays-editor'), onCancel }
}

/** The consequence sentence's whole words (its bold runs are their own elements). */
const consequence = (editor: HTMLElement) =>
  within(editor).getByTestId('who-pays-consequence').textContent

const pick = async (editor: HTMLElement, option: string | RegExp) => {
  await userEvent.click(within(editor).getByRole('button', { name: /^Who pays:/ }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

describe('WhoPaysEditor', () => {
  it('asks for a pick first, saying what an undecided line does', () => {
    const { editor } = renderEditor(LINE_UNDECIDED_X)
    expect(within(editor).getByRole('button', { name: /^Who pays: — pick —/ })).toBeInTheDocument()
    expect(consequence(editor)).toBe(
      'Pick who pays. Until then it lowers no award and counts nowhere.'
    )
    expect(within(editor).getByText('Pick who pays.')).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('says what each pick does, in the camp’s name', async () => {
    const { editor } = renderEditor(LINE_UNDECIDED_X)
    await pick(editor, 'Camp aid')
    expect(consequence(editor)).toMatch(
      /^It joins Camp aid: Camp Alder's own aid, so it counts toward the budget/
    )
    await pick(editor, 'Not aid (never counted)')
    expect(consequence(editor)).toMatch(/^Not aid: never counted/)
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('starts on who pays now, with nothing to save', () => {
    const { editor } = renderEditor(LINE_A1)
    expect(
      within(editor).getByRole('button', { name: /^Who pays: Community Fund A · pays last/ })
    ).toBeInTheDocument()
    expect(within(editor).getByText('Nothing to save yet.')).toBeInTheDocument()
  })

  it('names an archived payer, marked so, without offering it again', async () => {
    const { editor } = renderEditor(LINE_D)
    expect(
      within(editor).getByRole('button', { name: /^Who pays: Community Fund D · archived/ })
    ).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.click(within(editor).getByRole('button', { name: /^Who pays:/ }))
    expect(screen.getByRole('option', { name: /Community Fund D · archived/ })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  it('leaves the camp’s own funds out for development', async () => {
    const { editor } = renderEditor(LINE_UNDECIDED_X, false)
    await userEvent.click(within(editor).getByRole('button', { name: /^Who pays:/ }))
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual([
      'Community Fund A · pays last',
      'Community Fund B',
      'Community Fund C',
      'Not aid (never counted)',
    ])
  })

  it('bolds the mock’s words in what a pick does', async () => {
    const { editor } = renderEditor(LINE_UNDECIDED_X)
    await pick(editor, 'Community Fund B')
    const bold = Array.from(
      within(editor).getByTestId('who-pays-consequence').querySelectorAll('b')
    ).map((el) => el.textContent)
    expect(bold).toEqual(['Community Fund B', "lowers Camp Alder's award dollar for dollar"])
  })

  it('holds the picker at 300px whatever it shows, with the note on its own row', async () => {
    const { editor } = renderEditor(LINE_UNDECIDED_X)
    const box = within(editor)
      .getByRole('button', { name: /^Who pays:/ })
      .closest('.w-\\[300px\\]')
    expect(box).not.toBeNull()
    expect(box?.className).toContain('flex-none')
    expect(box?.className).not.toContain('w-full')
    const note = within(editor).getByRole('textbox', { name: 'Note' })
    const row = box?.closest('label')?.parentElement
    expect(row?.className).toContain('flex-col')
    expect(row?.contains(note)).toBe(true)
  })

  it('closes on Esc', async () => {
    const { editor, onCancel } = renderEditor(LINE_A1)
    await userEvent.type(within(editor).getByRole('textbox', { name: 'Note' }), '{Escape}')
    expect(onCancel).toHaveBeenCalled()
  })
})
