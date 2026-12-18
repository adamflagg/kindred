// Kit capture 11 (charts, legends): the Visual Guide (summer board and the weekend's two views) and the
// scenarios Spend table's Used meter. Fixtures generated on the unmigrated code (commit A).
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it } from 'vitest'

import { BunkingLegendButton, WeekendLegendButton } from '../../components/BunkingLegend'
import { results } from '../../components/camperships/season/scenarios/scenarioFixtures'
import { SpendTable } from '../../components/camperships/season/scenarios/SpendTable'
import { normalisedHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

function openGuide(): Element {
  fireEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
  return document.body
}

describe('legend capture: Visual Guide', () => {
  it('bunking-guide-open', () => {
    render(<BunkingLegendButton />)
    expectFixture('legend', 'bunking-guide-open', normalisedHtml(openGuide()))
  })

  it('weekend-guide-housing-open', () => {
    render(<WeekendLegendButton view="housing" />)
    expectFixture('legend', 'weekend-guide-housing-open', normalisedHtml(openGuide()))
  })

  it('weekend-guide-default-open', () => {
    render(<WeekendLegendButton />)
    expectFixture('legend', 'weekend-guide-default-open', normalisedHtml(openGuide()))
  })
})

describe('chart capture: scenarios spend meter', () => {
  it('spend-table-used-meter', () => {
    const draft = results(900000, { allocated: 1000000 })
    const over = {
      ...draft,
      remaining: -50,
      pools: [{ ...draft.pools[0]!, remaining: -1017 }, draft.pools[1]!],
    }
    const { container } = render(
      <MemoryRouter>
        <SpendTable
          draft={over}
          from={results(735552, { allocated: 1000000 })}
          stale={false}
          error={null}
          fromName="Rules v4"
          locked={false}
          postedStands={false}
          pricedOn="420 applications held"
          held
        />
      </MemoryRouter>
    )
    expectFixture('chart', 'spend-table-used-meter', normalisedHtml(container))
  })
})
