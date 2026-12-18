// Capture proof for family `state` (07b, commit A): the scenario compare table's empty state.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { RULES_DOCUMENT } from '../../components/camperships/season/rules/rulesFixtures'
import { rulesVocabulary } from '../../components/camperships/season/rules/rulesModel'
import { CompareTable } from '../../components/camperships/season/scenarios/CompareTable'
import { OPTIONS, workspace } from '../../components/camperships/season/scenarios/scenarioFixtures'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const NAMES = rulesVocabulary((s) => (RULES_DOCUMENT as Record<string, unknown>)[s])

describe('state capture: compare table', () => {
  it('CompareTable nothing held', () => {
    render(
      <CompareTable
        compare={undefined}
        loading={false}
        error={null}
        stale={false}
        workspace={workspace({ pricing_version: 4, options: [...OPTIONS] })}
        held={false}
        lastSeason
        requestSet={{ kind: 'all' }}
        byTier={false}
        locked={false}
        draftName="from B · 1 change"
        effectName="Rules v4"
        names={NAMES}
        canEdit
        printedOn="Feb 3, 2027"
        onPromote={vi.fn()}
        onRename={vi.fn()}
      />
    )
    expectFixture(
      'state',
      'compare-table-nothing-held',
      normalisedOuterHtml(screen.getByText(/No applications are held yet/))
    )
  })
})
