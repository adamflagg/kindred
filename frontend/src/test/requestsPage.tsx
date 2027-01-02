/** The Requests page on its own, over the rows in `requestsDb`. A test mocks pocketbase and AuthContext itself. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import RequestReviewPanel from '../components/RequestReviewPanel'
import { ConfirmWindow } from '../kit/ConfirmWindow'
import type { PersonsResponse } from '../types/pocketbase-types'
import { Address } from './Address'
import { SESSION_ID, YEAR } from './requestsBench'

export function openPage({
  at = '/',
  sessionId = SESSION_ID,
  year = YEAR,
  seed,
}: {
  at?: string
  sessionId?: number
  year?: number
  seed?: PersonsResponse[]
} = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60 * 1000 } },
  })
  const page = (session: number, season: number) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <RequestReviewPanel
          sessionId={session}
          year={season}
          sessionName="Session 2"
          {...(seed && { seedPersons: seed })}
        />
        <ConfirmWindow />
        <Address />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(page(sessionId, year))
  return {
    client,
    unmount,
    /** The tab stays on the page while the session or season under it changes. */
    goTo: (session: number, season = year) => rerender(page(session, season)),
  }
}

export const list = () => screen.getByTestId('request-list')
export const middle = () => within(screen.getByTestId('request-question'))
export const rail = () => within(screen.getByTestId('camper-rail'))
/** The question or sentence over the open request. */
export const title = () => middle().getByRole('heading', { level: 2 }).textContent
export const row = (id: string) =>
  list().querySelector<HTMLElement>(`[data-request-row-id="${id}"]`) ?? undefined
/** The list as it reads, a line each. */
export const lines = () =>
  [...list().querySelectorAll<HTMLElement>('[data-request-row-id]')].map((r) =>
    [...r.querySelectorAll('title')]
      .reduce((text, t) => text.replace(t.textContent, `(${t.textContent}) `), r.textContent)
      .replace(/\s+/g, ' ')
      .trim()
  )
export const openRow = () =>
  list().querySelector<HTMLElement>('[data-open]')?.dataset['requestRowId']
export const press = (key: string) => fireEvent.keyDown(document.body, { key })
export const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))
export const answer = (name: string | RegExp) =>
  fireEvent.click(middle().getByRole('button', { name }))
