// Kit capture 02b (cards): Camperships' household cards and Sandbox cards. Data follows the fixtures
// the components' own tests use; fictional throughout.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SPLIT_PAGE } from '../../components/camperships/household/householdFixtures'
import { HouseholdCards } from '../../components/camperships/household/HouseholdCards'
import { SandboxEquityCard } from '../../components/camperships/season/scenarios/SandboxEquityCard'
import { SandboxIncomeCard } from '../../components/camperships/season/scenarios/SandboxIncomeCard'
import { SandboxTierCard } from '../../components/camperships/season/scenarios/SandboxTierCard'
import { SANDBOX_DOC } from '../../components/camperships/season/scenarios/sandboxFixtures'
import { bindingOf } from '../../components/camperships/season/scenarios/sandboxModel'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const binding = bindingOf({
  recorded: SANDBOX_DOC,
  source: SANDBOX_DOC,
  edits: new Map(),
  canEdit: true,
  type: vi.fn(),
  release: vi.fn(),
})

describe('card surfaces: Camperships', () => {
  it('card-household-cards', () => {
    const { container } = render(<HouseholdCards page={SPLIT_PAGE} />)
    const cards = Array.from(container.querySelectorAll('[data-household]'))
    if (cards.length === 0) throw new Error('no household cards')
    expectFixture(
      'card',
      'household-cards-35',
      cards.map((card) => normalisedOuterHtml(card)).join('\n')
    )
  })

  it('card-sandbox-income-card', () => {
    const { container } = render(<SandboxIncomeCard binding={binding} />)
    expectFixture(
      'card',
      'sandbox-income-card-53',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })

  it('card-sandbox-tier-card', () => {
    const { container } = render(
      <SandboxTierCard binding={binding} fitButton={null} fitAnswer={null} />
    )
    expectFixture(
      'card',
      'sandbox-tier-card-110',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })

  it('card-sandbox-equity-card', () => {
    const { container } = render(<SandboxEquityCard binding={binding} />)
    expectFixture(
      'card',
      'sandbox-equity-card-43',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
})
