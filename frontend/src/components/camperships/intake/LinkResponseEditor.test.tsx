/**
 * Link… (adult aid form mock v2, steps 7–10 and 19; K3 a): the typed line (the respondent email shows only here), the
 * candidates first with their evidence, a search for someone else, what linking does, and Link Response.
 * Fictional data (adultFormFixtures).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { KIT_FIELD_LABEL } from '../../../kit/tokens'
import type { LinkCandidatesOut } from './intakeTypes'
import {
  ADULT_SESSIONS,
  CASEY,
  DANA,
  DANA_LINK,
  FC4A,
  LIN,
  response,
  RILEY,
  WW,
} from './adultFormFixtures'
import { sessionIndex } from './intakeModel'
import { LinkResponseEditor } from './LinkResponseEditor'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const names = sessionIndex(ADULT_SESSIONS, 2027)
const NOBODY: LinkCandidatesOut = {
  id: CASEY.id,
  response_id: CASEY.response_id,
  name_typed: 'Casey Sam',
  birthdate_typed: '1977-12-02',
  respondent_email: 'csam@example.com',
  program_choice: "Women's Weekend (Oct 14-17)",
  candidates: [],
}

function renderEditor(extra: Partial<Parameters<typeof LinkResponseEditor>[0]> = {}): {
  onLink: ReturnType<typeof vi.fn>
  onCancel: ReturnType<typeof vi.fn>
  search: ReturnType<typeof vi.fn>
} {
  const onLink = vi.fn(() => Promise.resolve())
  const onCancel = vi.fn()
  const search = vi.fn(() =>
    Promise.resolve([
      {
        person_cm_id: 1000201,
        household_cm_id: 1000020,
        camper_name: 'Dana Ochoa',
        household_label: 'Dana & Luis Ochoa',
        signals: [],
        session_cm_ids: [FC4A],
        registration_status: 'enrolled' as const,
        birthdate: '1988-02-10',
        email: 'dochoa@example.com',
      },
    ])
  )
  render(
    <MemoryRouter>
      <LinkResponseEditor
        response={DANA}
        link={DANA_LINK}
        year={2027}
        names={names}
        onLink={onLink}
        onCancel={onCancel}
        search={search}
        {...extra}
      />
    </MemoryRouter>
  )
  return { onLink, onCancel, search }
}
const rowOf = (key: number) =>
  document.querySelector(`tr[data-row-key="${String(key)}"]`) as HTMLElement

describe('Link…', () => {
  it('is titled with the typed name, and shows what the response says, the respondent email only here', () => {
    renderEditor()
    expect(screen.getByText('Link a Response · “Dana Okafor”')).toBeInTheDocument()
    const typed = screen.getByTestId('link-typed')
    expect(typed).toHaveTextContent(
      'Typed: “Dana Okafor” · born 1986-03-12 · sam.lee@example.com · chose Family Camp 4: Labor Day (Sep 3-6)'
    )
  })

  it("names the page's season for a response sent in September or later, never the next one", () => {
    // The 2027 form offers weekends through October.
    renderEditor({
      response: { ...CASEY, submitted_at: '2027-09-15T18:00:00Z' },
      link: NOBODY,
      year: 2027,
    })
    expect(
      screen.getByText(
        'No 2027 registration matches “Casey Sam” by name, birthdate or email. Checked every hour.'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByPlaceholderText('Search 2027 registrations: a name, birthdate or CampMinder id')
    ).toBeInTheDocument()
  })

  it('K3 a: shows the candidates first, with their registration and each clue checked or not', () => {
    renderEditor()
    expect(
      screen.getByText('The suggestions, registered for the weekend chosen')
    ).toBeInTheDocument()
    const first = rowOf(1000121)
    expect(within(first).getByText('Dana Okafor')).toBeInTheDocument()
    expect(within(first).getByText('⌂ Dana Okafor & Sam Lee')).toBeInTheDocument()
    expect(within(first).getByText('FC4 Adults · enrolled')).toBeInTheDocument()
    expect(first).toHaveTextContent('✓ name')
    expect(first).toHaveTextContent('✗ 1985-09-30')
    // Q1 = strict (owner, 2026-10-29): no household-email tie-break, so no Also column to say one.
    expect(screen.queryByText('Also')).not.toBeInTheDocument()
    expect(first).not.toHaveTextContent('tie-break')
    expect(rowOf(1000131)).toHaveTextContent('FC4 Adults · applied')
  })

  it('on a tie (owner, 12-06): picks no one, says to pick one, and links the one staff pick', async () => {
    // DANA_LINK: both people match on name only.
    const { onLink } = renderEditor()
    expect(within(rowOf(1000121)).getByRole('radio')).not.toBeChecked()
    expect(within(rowOf(1000131)).getByRole('radio')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
    expect(
      screen.getByText('Pick one: they match equally, so no one is picked for you')
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing to link yet: leave it')).toBeNull()
    await userEvent.click(within(rowOf(1000121)).getByRole('radio'))
    expect(screen.getByText('Links the response to Dana Okafor')).toBeInTheDocument()
    await userEvent.click(within(rowOf(1000131)).getByRole('radio'))
    expect(screen.getByText('Links the response to Dana Okafor-Reyes')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
    expect(onLink).toHaveBeenCalledWith(1000131, [])
  })

  it('a tie on how many clues, even on different clues, picks no one', () => {
    const [a, b] = DANA_LINK.candidates ?? []
    renderEditor({
      link: {
        ...DANA_LINK,
        candidates: [
          { ...a!, signals: ['name', 'email'] },
          { ...b!, signals: ['name', 'birthdate'] },
        ],
      },
    })
    expect(within(rowOf(1000121)).getByRole('radio')).not.toBeChecked()
    expect(within(rowOf(1000131)).getByRole('radio')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
  })

  it('one clear best (more clues than anyone else) is still picked for you', () => {
    const [a, b] = DANA_LINK.candidates ?? []
    renderEditor({
      link: { ...DANA_LINK, candidates: [{ ...a!, signals: ['name', 'birthdate'] }, b!] },
    })
    expect(within(rowOf(1000121)).getByRole('radio')).toBeChecked()
    expect(within(rowOf(1000131)).getByRole('radio')).not.toBeChecked()
    expect(screen.getByText('Links the response to Dana Okafor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeEnabled()
  })

  it('a refreshed list that now ties drops the automatic pick, but keeps a pick staff made', async () => {
    const [a, b] = DANA_LINK.candidates ?? []
    const clear = { ...DANA_LINK, candidates: [{ ...a!, signals: ['name', 'birthdate'] }, b!] }
    const tied = {
      ...DANA_LINK,
      candidates: [
        { ...a!, signals: ['name', 'birthdate'] },
        { ...b!, signals: ['name', 'email'] },
      ],
    } satisfies LinkCandidatesOut
    const props = {
      response: DANA,
      year: 2027,
      names,
      onLink: vi.fn(() => Promise.resolve()),
      onCancel: vi.fn(),
      search: vi.fn(() => Promise.resolve([])),
    }
    const { rerender } = render(
      <MemoryRouter>
        <LinkResponseEditor {...props} link={clear} />
      </MemoryRouter>
    )
    expect(within(rowOf(1000121)).getByRole('radio')).toBeChecked()
    rerender(
      <MemoryRouter>
        <LinkResponseEditor {...props} link={tied} />
      </MemoryRouter>
    )
    expect(within(rowOf(1000121)).getByRole('radio')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
    await userEvent.click(within(rowOf(1000131)).getByRole('radio'))
    rerender(
      <MemoryRouter>
        <LinkResponseEditor {...props} link={{ ...tied }} />
      </MemoryRouter>
    )
    expect(within(rowOf(1000131)).getByRole('radio')).toBeChecked()
  })

  it('finds someone else: Enter in the search adds them under the candidates', async () => {
    const { search, onLink } = renderEditor()
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    expect(search).toHaveBeenCalledWith('Ochoa')
    expect(onLink).not.toHaveBeenCalled()
    expect(await screen.findByText('Dana Ochoa')).toBeInTheDocument()
    expect(rowOf(1000201)).toHaveTextContent('✗ name')
  })

  describe('searching as you type', () => {
    const DANA_OCHOA = {
      person_cm_id: 1000201,
      household_cm_id: 1000020,
      camper_name: 'Dana Ochoa',
      signals: [],
    }
    const type = (value: string) =>
      fireEvent.change(screen.getByLabelText('Someone else'), { target: { value } })
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('searches once, for the last words, when typing stops', async () => {
      const search = vi.fn(() => Promise.resolve([DANA_OCHOA]))
      renderEditor({ search })
      type('Oc')
      await pass(300)
      type('Ochoa ')
      expect(screen.getByText('Searching…')).toBeInTheDocument()
      await pass(300)
      expect(search).not.toHaveBeenCalled()
      await pass(100)
      expect(search.mock.calls).toEqual([['Ochoa']])
      expect(screen.getByText('Dana Ochoa')).toBeInTheDocument()
      expect(screen.queryByText('Searching…')).toBeNull()
    })

    it('waits for a second character', async () => {
      const { search } = renderEditor()
      type('O')
      await pass(1000)
      expect(search).not.toHaveBeenCalled()
      expect(screen.queryByText('Searching…')).toBeNull()
    })

    it('Enter searches at once and only once, and never links', async () => {
      const { search, onLink } = renderEditor()
      type('Ochoa')
      const box = screen.getByLabelText('Someone else')
      expect(screen.getByText('Someone else')).toHaveClass(...KIT_FIELD_LABEL.split(' '))
      // The browser submits a form on Enter unless the key is stopped.
      expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false)
      expect(search).toHaveBeenCalledTimes(1)
      await pass(1000)
      expect(search).toHaveBeenCalledTimes(1)
      type('')
      expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false)
      expect(onLink).not.toHaveBeenCalled()
    })

    it('says no one was found only once the current words are answered, and drops older answers', async () => {
      const land: Array<(people: Array<typeof DANA_OCHOA>) => void> = []
      const search = vi.fn(
        () => new Promise<Array<typeof DANA_OCHOA>>((resolve) => land.push(resolve))
      )
      renderEditor({ search })
      type('Ochoa')
      await pass(400)
      type('Ochoazz')
      await pass(400)
      expect(search).toHaveBeenCalledTimes(2)
      land[0]!([DANA_OCHOA])
      await pass(0)
      expect(screen.queryByText('Dana Ochoa')).toBeNull()
      expect(screen.getByText('Searching…')).toBeInTheDocument()
      expect(screen.queryByText(/No one with a 2027 registration/)).toBeNull()
      land[1]!([])
      await pass(0)
      expect(
        screen.getByText('No one with a 2027 registration matches “Ochoazz”')
      ).toBeInTheDocument()
      expect(screen.queryByText('Searching…')).toBeNull()
    })

    it('clearing the box clears what it found, and what was still being looked for', async () => {
      const search = vi.fn(() => Promise.resolve([DANA_OCHOA]))
      renderEditor({ search })
      type('Ochoa')
      await pass(400)
      expect(screen.getByText('Dana Ochoa')).toBeInTheDocument()
      type('')
      expect(screen.queryByText('Dana Ochoa')).toBeNull()
      type('Och')
      type('')
      await pass(1000)
      expect(search).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Searching…')).toBeNull()
    })

    it('keeps the person staff ticked when the words change or are cleared', async () => {
      const search = vi.fn((q: string) => Promise.resolve(q === 'Ochoa' ? [DANA_OCHOA] : []))
      const { onLink } = renderEditor({ search })
      type('Ochoa')
      await pass(400)
      fireEvent.click(screen.getByLabelText('Link to Dana Ochoa'))
      type('Lin')
      await pass(400)
      expect(screen.getByLabelText('Link to Dana Ochoa')).toBeChecked()
      type('')
      expect(screen.getByLabelText('Link to Dana Ochoa')).toBeChecked()
      expect(screen.getByRole('button', { name: 'Link Response' })).toBeEnabled()
      expect(onLink).not.toHaveBeenCalled()
    })

    it("a failed search's words go when the search words change", async () => {
      const search = vi.fn(() => Promise.reject(new Error("Couldn't search the registrations")))
      renderEditor({ search })
      type('Ochoa')
      await pass(400)
      expect(screen.getByText("Couldn't search the registrations")).toBeInTheDocument()
      type('')
      expect(screen.queryByText("Couldn't search the registrations")).toBeNull()
    })

    it('stops when the editor closes', async () => {
      const { search } = renderEditor()
      type('Ochoa')
      cleanup()
      await pass(1000)
      expect(search).not.toHaveBeenCalled()
    })
  })

  it('ticks what a found person matches, and shows no birthdate or email of theirs', async () => {
    const search = vi.fn(() =>
      Promise.resolve([
        {
          person_cm_id: 1000201,
          household_cm_id: 1000020,
          camper_name: 'Dana Ochoa',
          signals: ['birthdate', 'email'],
          birthdate: '',
          email: '',
        },
      ])
    )
    renderEditor({ search })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    await screen.findByText('Dana Ochoa')
    expect(rowOf(1000201)).toHaveTextContent('✗ name')
    expect(rowOf(1000201)).toHaveTextContent('✓ birthdate')
    expect(rowOf(1000201)).toHaveTextContent('✓ email')
  })

  it('a search that finds no one says so, until the next search', async () => {
    const search = vi.fn(() => Promise.resolve([]))
    renderEditor({ search })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    expect(
      await screen.findByText('No one with a 2027 registration matches “Ochoa”')
    ).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Someone else'), 's')
    expect(screen.queryByText(/No one with a 2027 registration/)).toBeNull()
  })

  it('a search still running when the words change never says no one matches', async () => {
    let land: (people: []) => void = () => undefined
    const search = vi.fn(() => new Promise<[]>((resolve) => (land = resolve)))
    renderEditor({ search })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    await userEvent.type(screen.getByLabelText('Someone else'), '-Lin')
    await act(async () => {
      land([])
      await Promise.resolve()
    })
    expect(screen.queryByText(/No one with a 2027 registration/)).toBeNull()
  })

  it('a form that names no program can never be linked: it says so and Link Response stays off', async () => {
    const { onLink } = renderEditor({
      response: { ...RILEY, program_key: '', program_choice: '' },
      link: { ...NOBODY, name_typed: 'Riley Sam', program_choice: '' },
    })
    expect(screen.queryByText(/Search for them/)).toBeNull()
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    await userEvent.click(await screen.findByRole('radio', { name: 'Link to Dana Ochoa' }))
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
    expect(screen.getByText(/so it can't be linked/)).toBeInTheDocument()
    expect(onLink).not.toHaveBeenCalled()
  })

  it('people found with no one suggested are not called suggestions', async () => {
    renderEditor({ response: CASEY, link: NOBODY })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    await screen.findByText('Dana Ochoa')
    expect(screen.getByText('Found in 2027 registrations')).toBeInTheDocument()
    expect(screen.queryByText(/The suggestions/)).toBeNull()
  })

  it.each([
    ['', 'The form names no weekend, so no one was suggested.'],
    ['Fall Retreat', "Couldn't read the weekend: “Fall Retreat”, so no one was suggested."],
  ])(
    'a form that can never be linked says of its weekend what its row says: “%s”',
    (choice, words) => {
      renderEditor({
        response: { ...RILEY, program_key: '', program_choice: choice },
        link: { ...NOBODY, name_typed: 'Riley Sam', program_choice: choice },
      })
      expect(screen.getByText(words)).toBeInTheDocument()
      expect(screen.queryAllByText(/names no/).length > 0).toBe(choice === '')
    }
  )

  it('a form whose weekend could not be read never says no registration matches', () => {
    renderEditor({
      response: RILEY,
      link: { ...NOBODY, name_typed: 'Riley Sam', program_choice: 'Fall Family Weekend' },
    })
    expect(
      screen.getByText(
        "The form's weekend couldn't be read, so no one was suggested. Search for them under Someone else."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/No 2027 registration matches/)).toBeNull()
  })

  it('a search that failed says so until the next search, which clears it', async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(new Error("Couldn't search the registrations"))
      .mockResolvedValueOnce([])
    renderEditor({ search })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Ochoa{Enter}')
    expect(await screen.findByText("Couldn't search the registrations")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Someone else'), '{Enter}')
    expect(search).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByText("Couldn't search the registrations")).toBeNull())
  })

  it('with no one to offer: says so, and Link Response stays off', () => {
    renderEditor({ response: CASEY, link: NOBODY })
    expect(
      screen.getByText(
        'No 2027 registration matches “Casey Sam” by name, birthdate or email. Checked every hour.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
    expect(screen.getByText('Nothing to link yet: leave it')).toBeInTheDocument()
  })

  it('on an ignored response: says it undoes the ignore, and who it matches', () => {
    renderEditor({
      response: LIN,
      link: {
        ...DANA_LINK,
        id: LIN.id,
        name_typed: 'Lin Chen',
        candidates: [DANA_LINK.candidates![0]!],
      },
    })
    expect(screen.getByText('Link a Response · “Lin Chen” · undoes the ignore')).toBeInTheDocument()
    expect(
      screen.getByText('Who it matches, registered for the weekend chosen')
    ).toBeInTheDocument()
    expect(screen.getByText('Undoes the ignore')).toBeInTheDocument()
  })

  it('shows a refusal beside the buttons, and Esc cancels', async () => {
    const { onCancel } = renderEditor({
      onLink: vi.fn(() => Promise.reject(new Error('Already linked'))),
    })
    // A tie: staff pick first.
    await userEvent.click(within(rowOf(1000121)).getByRole('radio'))
    await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
    expect(await screen.findByText('Already linked')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Someone else'), '{Escape}')
    expect(onCancel).toHaveBeenCalled()
  })
})

describe('Link to Someone Else… (a form already linked, owner 2026-12-23)', () => {
  const held = { name: 'Dana Okafor', names }
  const DANA_ROW = DANA_LINK.candidates![0]!
  /** Staff linked it to the first Dana; the second is who it may really be from. */
  const LINKED = response({
    ...DANA,
    match_status: 'staff',
    to_link: false,
    person_cm_id: DANA_ROW.person_cm_id,
    request: { request_id: 'reqdana00000001', session_cm_id: WW, if_unlinked: 'kept' },
  })

  it('names the day it was sent, and leaves out the person it is on now', () => {
    renderEditor({ response: LINKED, held })
    expect(screen.getByText('Link to Someone Else · “Dana Okafor”, sent Nov 8')).toBeInTheDocument()
    expect(rowOf(1000121)).toBeNull()
    expect(rowOf(1000131)).not.toBeNull()
    expect(
      screen.getByText('Who else it matches, registered for the weekend chosen')
    ).toBeInTheDocument()
  })

  it('picks no one for staff: whoever else it matches, it matched worse than the person it is on', async () => {
    renderEditor({ response: LINKED, held })
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
    expect(
      screen.getByText("Pick who it belongs to: until then it stays Dana Okafor's")
    ).toBeInTheDocument()
    await userEvent.click(within(rowOf(1000131)).getByRole('radio'))
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeEnabled()
  })

  it('says what becomes of the request it made', async () => {
    renderEditor({ response: LINKED, held })
    await userEvent.click(within(rowOf(1000131)).getByRole('radio'))
    expect(screen.getByText("Keeps Dana Okafor's WW request as decided")).toBeInTheDocument()
  })

  // The hourly match keeps only the person it chose, so the page can't say that nobody else would match.
  it('no one else to offer: says no one is suggested, and to search', () => {
    renderEditor({ response: LINKED, held, link: { ...DANA_LINK, candidates: [DANA_ROW] } })
    expect(
      screen.getByText('No one else is suggested. Search for them under Someone else.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Checked every hour/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Link Response' })).toBeDisabled()
  })

  it('a search that finds only the person it is on now finds no one else', async () => {
    renderEditor({
      response: LINKED,
      held,
      link: { ...DANA_LINK, candidates: [] },
      search: vi.fn(() => Promise.resolve([DANA_ROW])),
    })
    await userEvent.type(screen.getByLabelText('Someone else'), 'Dana{Enter}')
    expect(
      await screen.findByText('No one else with a 2027 registration matches “Dana”')
    ).toBeInTheDocument()
    expect(rowOf(1000121)).toBeNull()
  })
})
