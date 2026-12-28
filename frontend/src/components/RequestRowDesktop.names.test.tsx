/** A long name goes onto a second line: never cut, and never under the next column's words. */
import { expect, it, vi } from 'vitest'
import { render, screen } from '../test/testUtils'

import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'
import RequestRowDesktop from './RequestRowDesktop'

vi.mock('../hooks/useNightlyDeclines', () => ({ useNightlyDeclines: () => () => undefined }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: async () => [] }) },
}))

const person = (cm_id: number, first_name: string) =>
  ({
    cm_id,
    first_name,
    last_name: 'Featherstonehaugh-Wickersham',
    grade: 8,
  }) as unknown as PersonsResponse
const requester = person(1, 'Maximiliana')
const requestee = person(2, 'Quentin')

it('wraps both names, each with its grade in the same run of text', () => {
  render(
    <RequestRowDesktop
      request={
        {
          id: 'r1',
          requester_id: 1,
          requestee_id: 2,
          request_type: 'bunk_with',
          status: 'pending',
          confidence_score: 0.5,
        } as BunkRequestsResponse
      }
      requester={requester}
      requestee={requestee}
      isSelected={false}
      isExpanded={false}
      sessionId={1001}
      year={2026}
      personMap={new Map([requester, requestee].map((p) => [p.cm_id, p]))}
      hasMultipleSources={false}
      onToggleSelection={vi.fn()}
      onSelectCamper={vi.fn()}
      onValidatedUpdate={vi.fn()}
      onSplit={vi.fn()}
      onConfirmAction={vi.fn()}
      onExpandRow={vi.fn()}
    />
  )
  for (const name of [
    'Maximiliana Featherstonehaugh-Wickersham',
    'Quentin Featherstonehaugh-Wickersham',
  ]) {
    const button = screen.getByRole('button', { name: `${name} (8th)` })
    for (const el of [button, ...button.querySelectorAll('span')]) {
      expect(el.className).not.toMatch(/truncate|max-w-\[/)
    }
  }
})
