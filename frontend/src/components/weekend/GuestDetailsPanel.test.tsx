/**
 * The adult weekend guest's side panel (kindred#2754, owner's ruling of 2026-12-23): the summer
 * camper panel's frame, around what staff ask about a guest. Fictional data throughout.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { HistoricalRecord } from '../../hooks/camper/types'
import { acquireOverlayToken, releaseOverlayToken } from '../../kit/modalStack'
import type { GuestIdentityRow, LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { GuestDetailsPanel, type GuestDetailsPanelProps } from './GuestDetailsPanel'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
}))

interface Journey {
  history: HistoricalRecord[]
  counts: { summers: number; familyWeekends: number; adultWeekends: number }
  isLoading: boolean
  error: Error | null
  refreshFailed?: boolean
  retry?: () => void
}
const LOADED: Journey = {
  history: [
    { year: 2027, sessionName: "Women's Weekend", sessionType: 'adult', bunkName: 'Cabin 1' },
    { year: 2026, sessionName: "Women's Weekend", sessionType: 'adult', bunkName: 'River F' },
  ],
  counts: { summers: 0, familyWeekends: 0, adultWeekends: 3 },
  isLoading: false,
  error: null,
}
const NOTHING_YET: Journey = {
  history: [],
  counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
  isLoading: true,
  error: null,
}
let journey = LOADED
const journeyCalls: Array<[number | null, number]> = []
vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: (personCmId: number | null, year: number) => {
    journeyCalls.push([personCmId, year])
    return journey
  },
}))

beforeEach(() => {
  journey = LOADED
  journeyCalls.length = 0
})

const identity = (overrides: Partial<GuestIdentityRow> = {}): GuestIdentityRow => ({
  first_name: 'Priya',
  last_name: 'Greenhalgh',
  preferred_name: '',
  gender: 'F',
  pronouns: '',
  gender_identity: '',
  home_city: 'Ambervale, CA',
  retired_at: '',
  ...overrides,
})

function guest(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000001,
    display_name: 'Priya Greenhalgh',
    adults: [{ adult_number: 1, display_name: 'Priya Greenhalgh', age: 41.03 }],
    party_size: 1,
    unit_code: 'cabin-1',
    unit_name: 'Cabin 1',
    unit_codes: ['cabin-1'],
    is_merged_slot: false,
    is_returning: true,
    flags: {},
    bunking_request: { state: 'none' },
    guest: identity(),
    ...overrides,
  }
}

const named = (cmId: number, name: string, age: number | null = 50, unitCode = 'cabin-1') =>
  guest({
    person_cm_id: cmId,
    display_name: name,
    adults: [{ adult_number: 1, display_name: name, age }],
    unit_code: unitCode,
    unit_name: unitCode === 'cabin-1' ? 'Cabin 1' : unitCode,
    unit_codes: unitCode === '' ? [] : [unitCode],
  })

const CABIN = {
  unit_id: 'u1',
  code: 'cabin-1',
  name: 'Cabin 1',
  bathroom: 'none',
  power_coverage: 'none',
  is_active: true,
  is_container: false,
  inventory_class: 'family_pool',
} as LodgingUnitRow

function element(props: Partial<GuestDetailsPanelProps> = {}) {
  const party = props.party ?? guest()
  return (
    <MemoryRouter>
      <GuestDetailsPanel
        party={party}
        parties={[party]}
        unit={CABIN}
        units={[CABIN]}
        year={2027}
        sessionType="adult"
        onClose={vi.fn()}
        onOpenParty={vi.fn()}
        {...props}
      />
    </MemoryRouter>
  )
}
const show = (props: Partial<GuestDetailsPanelProps> = {}) => render(element(props))

const panel = () => screen.getByTestId('guest-details-panel')
const strip = () => screen.getByTestId('guest-strip')
/** The folding sections' headers, top to bottom. */
const folds = () => [...panel().querySelectorAll('section > button')].map((b) => b.textContent)

// jsdom has no AnimationEvent, so React listens for the prefixed name; fire both (see FamilyDetailsPanel.test).
function fireAnimationEnd(el: Element) {
  fireEvent(el, new Event('animationend', { bubbles: true, cancelable: true }))
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
}

describe('GuestDetailsPanel — header', () => {
  it('leads with the initial, the name, then gender and age', () => {
    show()
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading).toHaveTextContent(/^Priya Greenhalgh$/)
    expect(screen.getByText('P')).toBeInTheDocument()
    expect(screen.getByText('Female').parentElement).toHaveTextContent(/^Female•41$/)
  })

  it('says nothing about what the guest did not give, "No Preference" least of all', () => {
    show()
    expect(panel()).not.toHaveTextContent(/no preference|not specified/i)
    expect(screen.getByRole('heading', { level: 2 })).not.toHaveTextContent('"')
  })

  it('shows a nickname, pronouns and gender identity when they were given', () => {
    show({
      party: guest({
        display_name: 'Pri Greenhalgh',
        guest: identity({
          preferred_name: 'Pri',
          pronouns: 'They/them',
          gender_identity: 'Non-binary',
        }),
      }),
    })
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Priya "Pri" Greenhalgh')
    expect(screen.getByText('Female').parentElement).toHaveTextContent(/^Female•They\/them•41$/)
    expect(screen.getByText('Non-binary')).toBeInTheDocument()
  })

  it('leaves out a blank gender and a missing age rather than guess them', () => {
    show({
      party: guest({
        adults: [{ adult_number: 1, display_name: 'Priya Greenhalgh', age: null }],
        guest: identity({ gender: '' }),
      }),
    })
    expect(panel()).not.toHaveTextContent('Non-Binary')
    expect(panel()).not.toHaveTextContent('•')
  })

  // The sync stores CampMinder's "Undefined" as Other: no answer, not a gender identity.
  it('does not call a guest CampMinder has no gender for Non-Binary', () => {
    show({ party: guest({ guest: identity({ gender: 'Other', pronouns: 'She/Her' }) }) })
    expect(panel()).not.toHaveTextContent('Non-Binary')
    expect(screen.getByText('She/Her').parentElement).toHaveTextContent(/^She\/Her•41$/)
  })

  it('prints the name once for a guest with no legal first name on file', () => {
    show({
      party: guest({
        display_name: 'Pri Greenhalgh',
        guest: identity({ first_name: '', preferred_name: 'Pri' }),
      }),
    })
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Pri Greenhalgh$/)
  })

  it('has no Party or Placement section', () => {
    show()
    expect(screen.queryByText('Placement')).toBeNull()
    expect(screen.queryByText('Party')).toBeNull()
    expect(screen.queryByText('1 person')).toBeNull()
  })
})

describe('GuestDetailsPanel — the strip', () => {
  it('holds the home city, cabin, Returning and the number of adult weekends', () => {
    show()
    expect([...strip().querySelectorAll('span')].map((s) => s.textContent)).toEqual([
      'Ambervale, CA',
      'Cabin 1',
      'Returning',
      '3 adult weekends',
    ])
    // Solid, where summer's half-transparent green greys out in light mode.
    expect(strip()).toHaveClass('bg-forest-900')
  })

  it('leaves the city out when there is none', () => {
    show({ party: guest({ guest: identity({ home_city: '' }) }) })
    expect(strip()).toHaveTextContent(/^Cabin 1Returning3 adult weekends$/)
  })

  describe('a room in a shared building', () => {
    const maple = {
      ...CABIN,
      unit_id: 'u_maple',
      code: 'maple',
      name: 'Maple House',
      area_name: 'Fern Hollow',
      is_container: true,
      is_combined: true,
    } as LodgingUnitRow
    const room = (code: string, name: string): LodgingUnitRow => ({
      ...CABIN,
      unit_id: `u_${code}`,
      code,
      name,
      parent_code: 'maple',
      area_name: 'Fern Hollow',
    })
    const units = [maple, room('maple-front', 'Maple Front'), room('maple-back', 'Maple Back')]
    const inRoom = (code: string, name: string) =>
      guest({ unit_code: code, unit_name: name, unit_codes: [code] })

    it('names the room and the part of camp, as the family panel does', () => {
      const party = inRoom('maple-front', 'Maple Front')
      const mate = named(1000002, 'Quiana Voss', 58, 'maple-back')
      show({ party, parties: [party, mate], unit: maple, units })
      expect(within(strip()).getByText('Maple Front · Fern Hollow')).toBeInTheDocument()
      // The people listed are still everyone on the building's one card.
      expect(folds()[0]).toBe('Sharing Maple House1')
    })

    it('follows the plan being viewed, not the cabin CampMinder has this year', () => {
      // The journey's 2027 row is CampMinder's: Cabin 1. The plan has the guest in Maple House.
      const inPlan = inRoom('maple-front', 'Maple Front')
      const { rerender } = show({ party: inPlan, unit: maple, units })
      expect(strip()).toHaveTextContent('Maple Front · Fern Hollow')
      expect(strip()).not.toHaveTextContent('Cabin 1')
      rerender(element({ party: inRoom('maple-back', 'Maple Back'), unit: maple, units }))
      expect(strip()).toHaveTextContent('Maple Back · Fern Hollow')
      expect(strip()).not.toHaveTextContent('Maple Front')
    })
  })

  it('says a first-timer is one, with no count', () => {
    show({ party: guest({ is_returning: false }) })
    expect(strip()).toHaveTextContent(/^Ambervale, CACabin 1First-time$/)
  })

  it('says when there is no cabin yet, and then lists nobody as sharing', () => {
    const party = guest({ unit_code: '', unit_name: '', unit_codes: [] })
    show({ party, parties: [party, named(1000002, 'Quiana Voss', 50, '')], unit: undefined })
    expect(within(strip()).getByText('No cabin yet')).toBeInTheDocument()
    expect(folds().join()).not.toMatch(/Sharing|In /)
  })

  it('holds the count’s place while the journey loads, so the strip does not jump', () => {
    journey = NOTHING_YET
    show()
    const items = strip().firstElementChild!.children
    expect(items).toHaveLength(4)
    expect(items[3]).toHaveClass('invisible')
    expect(strip()).not.toHaveTextContent('0 adult weekends')
  })

  it('waits for the whole count, not the current year’s rows that arrive first', () => {
    journey = { ...LOADED, counts: { ...LOADED.counts, adultWeekends: 1 }, isLoading: true }
    show()
    expect(strip().firstElementChild!.lastElementChild).toHaveClass('invisible')
  })
})

describe('GuestDetailsPanel — the cabin that does not fit', () => {
  it('says so in an alert row, with the reason', () => {
    show({ party: guest({ flags: { needs_private_bathroom: true } }) })
    expect(
      within(screen.getByRole('region', { name: 'Alerts' })).getByText(
        "Cabin doesn't fit the request: no bathroom in unit"
      )
    ).toBeInTheDocument()
  })

  it('keeps today’s rule: nothing for a cabin that fits, no cabin, or a fit nobody can check', () => {
    const { rerender } = show()
    expect(screen.queryByRole('region', { name: 'Alerts' })).toBeNull()
    rerender(element({ party: guest({ flags: { needs_accommodation: true } }) }))
    expect(screen.queryByRole('region', { name: 'Alerts' })).toBeNull()
    rerender(
      element({
        party: guest({
          unit_code: '',
          unit_name: '',
          unit_codes: [],
          flags: { needs_power: true },
        }),
        unit: undefined,
      })
    )
    expect(screen.queryByRole('region', { name: 'Alerts' })).toBeNull()
  })
})

describe('GuestDetailsPanel — who is in the cabin', () => {
  const quiana = named(1000002, 'Quiana Voss', 58)
  const bianca = named(1000003, 'Bianca Quesada', null)
  const elsewhere = named(1000004, 'Katya Popescu', 33, 'cabin-2')

  it('lists everyone else by name and age, with a count that matches', () => {
    show({ parties: [quiana, guest(), bianca, elsewhere] })
    expect(folds()[0]).toBe('Sharing Cabin 12')
    const list = screen.getByTestId('cabin-mates')
    expect(list).toHaveClass('grid-cols-2')
    expect([...list.children].map((c) => c.textContent)).toEqual([
      'Bianca Quesada',
      'Quiana Voss· 58',
    ])
  })

  it('shows a cut name whole when it is pointed at, a write-in’s too', () => {
    const cabin = {
      ...CABIN,
      write_ins: [{ unit_id: 'u1', occupant_name: 'Rosamund Thistlewood-Igwe' }],
    } as LodgingUnitRow
    const mate = named(1000005, 'Maximiliana Featherstonehaugh-Wickersham')
    show({ parties: [guest(), mate], units: [cabin] })
    for (const name of ['Maximiliana Featherstonehaugh-Wickersham', 'Rosamund Thistlewood-Igwe']) {
      expect(screen.getByText(name)).toHaveAttribute('title', name)
    }
  })

  it('switches to a cabin-mate on a click of their name', async () => {
    const onOpenParty = vi.fn()
    show({ parties: [guest(), quiana], onOpenParty })
    await userEvent.click(screen.getByRole('button', { name: 'Quiana Voss' }))
    expect(onOpenParty).toHaveBeenCalledExactlyOnceWith(quiana)
  })

  it('counts a write-in among them, by name only', () => {
    const cabin = {
      ...CABIN,
      write_ins: [{ unit_id: 'u1', occupant_name: 'Vera Penhallow', note: 'Leaves on Sunday' }],
    } as LodgingUnitRow
    show({ parties: [guest(), quiana], units: [cabin] })
    expect(folds()[0]).toBe('Sharing Cabin 12')
    expect(screen.getByText('Vera Penhallow')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Vera Penhallow' })).toBeNull()
    expect(panel()).not.toHaveTextContent('Leaves on Sunday')
  })

  it('counts a write-in for several people as the board does, with its size where an age would be', () => {
    const cabin = {
      ...CABIN,
      write_ins: [
        { unit_id: 'u1', occupant_name: 'Kitchen crew', note: 'Leaves on Sunday', party_size: 3 },
        { unit_id: 'u2', occupant_name: 'Vera Penhallow', party_size: 1 },
      ],
    } as LodgingUnitRow
    show({ parties: [guest(), quiana], units: [cabin] })
    expect(folds()[0]).toBe('Sharing Cabin 15')
    expect([...screen.getByTestId('cabin-mates').children].map((c) => c.textContent)).toEqual([
      'Quiana Voss· 58',
      'Kitchen crew· 3 people',
      'Vera Penhallow',
    ])
    expect(panel()).not.toHaveTextContent('Leaves on Sunday')
  })

  it('says so when the guest has the room to themselves', () => {
    show({ parties: [guest(), elsewhere] })
    expect(folds()[0]).toBe('In Cabin 1')
    expect(screen.getByText('No one else is in Cabin 1.')).toBeInTheDocument()
  })
})

describe('GuestDetailsPanel — the sections', () => {
  const full = guest({
    flags: { needs_power: true },
    bunking_request: { state: 'request', current_text: 'Quiana Voss' },
  })

  it('come in the ruled order, the board note first', () => {
    show({ party: full, notesSlot: <p>Lower bunk, please</p> })
    expect(folds()).toEqual([
      'In Cabin 1',
      'Bunking request (Jotform)',
      'Housing needs',
      'Camp Journey2',
    ])
    const alerts = screen.getByRole('region', { name: 'Alerts' })
    const body = alerts.parentElement!
    expect(body.children[0]).toHaveTextContent('Lower bunk, please')
    expect(body.children[1]).toBe(alerts)
  })

  it('fold and unfold', async () => {
    show({ party: full })
    await userEvent.click(screen.getByRole('button', { name: /^Bunking request \(Jotform\)/ }))
    expect(screen.queryByText('Quiana Voss')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Bunking request \(Jotform\)/ }))
    expect(screen.getByText('Quiana Voss')).toBeInTheDocument()
  })

  it('are left out when they have nothing: no Jotform for a viewer who may not see it, no needs', () => {
    show({ party: guest({ bunking_request: null }) })
    expect(folds()).toEqual(['In Cabin 1', 'Camp Journey2'])
  })

  it('read the one journey the strip’s count comes from', () => {
    show()
    expect(new Set(journeyCalls.map(String))).toEqual(new Set(['1000001,2027']))
    expect(within(screen.getByTestId('journey-rows')).getByText('River F')).toBeInTheDocument()
  })

  it('shows the journey loading and failing, never as a first year', () => {
    journey = NOTHING_YET
    const { unmount } = show()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(folds()).toContain('Camp Journey')
    unmount()
    journey = { ...NOTHING_YET, isLoading: false, error: new Error('boom') }
    show()
    expect(screen.getByText("Couldn't load past years")).toBeInTheDocument()
  })

  it('keeps the journey under one line when only a later refresh fails', () => {
    const retry = vi.fn()
    journey = { ...LOADED, refreshFailed: true, retry }
    show()
    const rows = within(screen.getByTestId('journey-rows'))
    expect(rows.getByText('River F')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('GuestDetailsPanel — footer', () => {
  it('opens the camper record for the board’s year in a new tab', () => {
    show()
    const link = screen.getByRole('link', { name: 'Full Details' })
    expect(link).toHaveAttribute('href', '/camper/1000001?year=2027')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('links to CampMinder, or says the person is gone from it', () => {
    const { rerender } = show()
    expect(screen.getByRole('link', { name: /CampMinder/ })).toHaveAttribute(
      'href',
      'https://system.campminder.com/ui/person/Record#1000001:2027'
    )
    rerender(
      element({ party: guest({ guest: identity({ retired_at: '2026-11-03 08:00:00.000Z' }) }) })
    )
    expect(screen.queryByRole('link', { name: /CampMinder/ })).toBeNull()
    expect(screen.getByText('Not in CampMinder')).toBeInTheDocument()
  })
})

describe('GuestDetailsPanel — closing and switching', () => {
  it('slides out on Close, the X and Escape, then tells the parent', async () => {
    for (const close of [
      () => userEvent.click(screen.getByRole('button', { name: 'Close' })),
      () => userEvent.click(screen.getByRole('button', { name: 'Close panel' })),
      () => userEvent.keyboard('{Escape}'),
    ]) {
      const onClose = vi.fn()
      const { unmount } = show({ onClose })
      await close()
      expect(panel()).toHaveClass('animate-slide-out-right')
      expect(onClose).not.toHaveBeenCalled()
      fireAnimationEnd(panel())
      expect(onClose).toHaveBeenCalledTimes(1)
      unmount()
    }
  })

  it('slides out when the parent asks', () => {
    show({ requestClose: true })
    expect(panel()).toHaveClass('animate-slide-out-right')
  })

  it('leaves Escape to a dialog on top of it', async () => {
    show()
    const token = acquireOverlayToken()
    await userEvent.keyboard('{Escape}')
    expect(panel()).toHaveClass('animate-slide-in-right')
    releaseOverlayToken(token)
  })

  it('lets a click through to the board, unless it was opened over a dialog', () => {
    const { rerender } = show()
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-none')
    rerender(element({ backdropInteractive: true }))
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-auto')
  })

  it('is spared by the boards’ click-outside handler', () => {
    show()
    expect(panel()).toHaveAttribute('data-panel', 'camper-details')
  })

  it('a guest picked mid-close arrives open, from the top, with the same sections folded', async () => {
    const { rerender } = show({ party: guest({ flags: { needs_power: true } }) })
    await userEvent.click(screen.getByRole('button', { name: /^Housing needs/ }))
    const scroller = screen.getByTestId('guest-details-panel-scroll')
    scroller.scrollTop = 120
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))

    rerender(element({ party: { ...named(1000002, 'Quiana Voss'), flags: { needs_power: true } } }))
    expect(panel()).toHaveClass('animate-slide-in-right')
    expect(scroller.scrollTop).toBe(0)
    expect(screen.queryByTestId('need-row-power')).toBeNull()
  })
})
