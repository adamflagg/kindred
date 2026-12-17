import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { fixLink, fixWords, grantHoldLinks, UNRELEASABLE_CODES } from './holds'
import { householdPage } from './householdFixtures'

// The shared contract: the pytest holds the server's UNRELEASABLE to it (I5).
const MIRRORS = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../../tests/fixtures/camperships_frontend_mirrors.json'),
    'utf-8'
  )
) as { unreleasable: string[] }

describe('holds (main spec §10.5; Decision 25)', () => {
  it("offers no release for a hold the server won't release (UNRELEASABLE, through the shared fixture)", () => {
    expect([...UNRELEASABLE_CODES].sort()).toEqual([...MIRRORS.unreleasable].sort())
  })

  it('points a hold that clears by fixing its cause at the fix', () => {
    expect(fixLink('household_income_conflict', 'reqliam00000002')).toEqual({
      label: 'Enter the Income ↓',
      href: '#income',
    })
    // OD-30: the other answers are fixed where the income is, by choosing which form to use.
    expect(fixLink('household_answer_conflict', 'reqliam00000002')).toEqual({
      label: 'Choose Which Form ↓',
      href: '#income',
    })
    expect(fixLink('payer_shares_incomplete', 'reqliam00000002')).toEqual({
      label: 'Set the Shares ↓',
      href: '#request-reqliam00000002',
    })
    expect(fixLink('py_confirm_tier_change', 'reqliam00000002')).toBeNull()
  })

  // B26 (ruled 10-04 late): an above-cost hold names its three fixes; the amount is the card's editor.
  it('points an above-cost hold at the award on its card, and names the three fixes', () => {
    expect(fixLink('award_above_cost', 'reqliam00000002')).toEqual({
      label: 'Change the Amount ↓',
      href: '#request-reqliam00000002',
    })
    expect(fixWords('award_above_cost')).toBe('Three fixes: the cost, the grants, or the amount.')
    expect(fixWords('household_income_conflict')).toBeNull()
  })

  // CS-30 D3: the hold clears only by attaching every waiting line. The server names what waits (`causes`) and marks
  // the page's own waiting lines (`holds_offer`, the hold's own filter); the links follow them, never a guess.
  describe('grantHoldLinks', () => {
    const page = householdPage()
    const [placed] = page.grants
    const waiting = {
      ...placed!,
      person_cm_id: 0,
      camper_basis: 'none' as const,
      holds_offer: true,
    }
    // On no one, but reversed or pays-last: the hold does not wait on it.
    const notWaiting = { ...waiting, holds_offer: false }
    const family = { kind: 'to_place', householdCmId: page.household_cm_id } as const
    const everyFamily = { kind: 'to_place', householdCmId: null } as const

    it('places an outside line this page shows from its Grants tab', () => {
      expect(grantHoldLinks({ ...page, grants: [placed!, waiting] }, ['outside'])).toEqual([
        { kind: 'grants' },
      ])
    })

    it("sends a match line to the family's To place, whatever lines the page shows", () => {
      expect(grantHoldLinks({ ...page, grants: [notWaiting] }, ['match'])).toEqual([family])
      expect(grantHoldLinks({ ...page, grants: [waiting] }, ['match'])).toEqual([family])
    })

    it('offers both when both wait', () => {
      expect(grantHoldLinks({ ...page, grants: [waiting] }, ['outside', 'match'])).toEqual([
        { kind: 'grants' },
        family,
      ])
    })

    it("sends an outside line this page can't show to every family's To place, whose needs-a-camper lines list it", () => {
      // A reversed or pays-last line on no one is not the cause: Place on a Camper would not clear the hold.
      expect(grantHoldLinks({ ...page, grants: [placed!, notWaiting] }, ['outside'])).toEqual([
        everyFamily,
      ])
      // The family filter lists only this household's needs-a-camper lines; every family covers the match too.
      expect(grantHoldLinks({ ...page, grants: [] }, ['outside', 'match'])).toEqual([everyFamily])
    })
  })

  it('a grant-before-offer hold has no fix link of its own', () => {
    expect(fixLink('grant_not_attached', 'reqliam00000002')).toBeNull()
  })
})
