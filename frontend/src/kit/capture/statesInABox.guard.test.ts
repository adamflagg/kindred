import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

// Never a box in a box (#3801): a dialog, a card or a table fold already draws the edge, so an empty or failed panel
// inside one passes `frame={false}`. Read from the captured markup, which each site's own capture test keeps current.
const INSIDE_A_BOX = [
  'all-camper-requests-modal-empty',
  'all-camper-requests-modal-failed',
  'cabin-weekend-modal-nothing-waiting',
  'create-request-modal-campers-failed',
  'lodging-units-panel-areas-failed',
  'login-page-failed',
  'post-validation-results-modal-all-clear',
  'pre-validation-results-modal-all-clear',
  'push-write-ins-modal-no-op',
  'push-write-ins-modal-nothing-to-push',
  'scenario-management-modal-empty',
  'session-breakdown-table-none',
  'weekly-delta-table-none',
]

function panelOf(name: string): Element | null {
  const file = path.join(import.meta.dirname, '__fixtures__', 'state', `${name}.html`)
  const doc = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/html')
  return doc.querySelector('[data-kit-state="empty"], [data-kit-state="error"]')
}

describe('a panel inside a dialog or a card', () => {
  it.each(INSIDE_A_BOX)('%s has no border of its own', (name) => {
    const classes = [...(panelOf(name)?.classList ?? [])]
    expect(classes).toContain('text-center') // the panel was found
    expect(classes).not.toContain('border')
  })
})
