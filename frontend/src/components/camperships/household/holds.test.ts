import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { fixLink, fixWords, grantHoldFix, UNRELEASABLE_CODES } from './holds'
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

  // CS-30 D3: the hold clears only by attaching the grant. An outside line on no one is placed from the Grants tab's
  // own Place on a Camper…; the camp's match no request takes is placed in Money › To place.
  it('points a grant-before-offer hold at the grants when a line needs a camper, else at To place', () => {
    const page = householdPage()
    const [placed] = page.grants
    const onNoOne = {
      ...placed!,
      person_cm_id: 0,
      camper_basis: 'none' as const,
      counts: false,
      requests: [],
    }
    expect(grantHoldFix({ ...page, grants: [placed!, onNoOne] })).toEqual({
      label: 'Place on a Camper ↓',
      href: '#grants',
    })
    expect(grantHoldFix({ ...page, grants: [placed!] })).toBe('to_place')
    // A Family Camp line sits on the household: it needs no camper.
    const onFamily = { ...onNoOne, camper_basis: 'household' as const }
    expect(grantHoldFix({ ...page, grants: [onFamily] })).toBe('to_place')
    expect(fixLink('grant_not_attached', 'reqliam00000002')).toBeNull()
  })
})
