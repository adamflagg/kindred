// Capture proof for family `state` (07b, commit A): modal, menu and tree lines.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { fireEvent, render, screen } from '@testing-library/react'
import { createElement, useState } from 'react'
import { beforeEach, describe, it, vi } from 'vitest'

import { AuthContext } from '../../contexts/AuthContext'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { makeClient, renderCapture } from '../../test/captureStateHarness'

const roles = vi.hoisted(
  (): { query: { data: unknown; isLoading: boolean; error: Error | null } } => ({
    query: { data: undefined, isLoading: true, error: null },
  })
)
vi.mock('../../hooks/useRoles', () => ({ useRoles: () => roles.query }))

const upload = vi.hoisted((): { mode: 'empty' | 'error' } => ({ mode: 'empty' }))
vi.mock('../../services/sessionUploadChanges', () => ({
  fetchSessionUploadChanges: vi.fn(() =>
    upload.mode === 'error' ? Promise.reject(new Error('Boom')) : Promise.resolve([])
  ),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthLoading: false }),
}))

import { CohortDrillDownModal } from '../../components/CohortDrillDownModal'
import GraphFilterTree from '../../components/graph/filter/GraphFilterTree'
import SessionUploadChangesModal from '../../components/session/SessionUploadChangesModal'
import { ViewAsSwitcher } from '../../components/ViewAsSwitcher'
import { useCanViewAs } from '../../hooks/useCanViewAs'
import { CAPTURE_WAIT } from './wait'

beforeEach(() => {
  roles.query = { data: undefined, isLoading: true, error: null }
  upload.mode = 'empty'
})

function Harness() {
  const [open, setOpen] = useState(false)
  const canViewAs = useCanViewAs()
  return createElement(
    'div',
    null,
    canViewAs && createElement('button', { onClick: () => setOpen(true) }, 'Open View as'),
    createElement(ViewAsSwitcher, { open, onOpenChange: setOpen })
  )
}

function openViewAs() {
  const ctx = createMockAuthContext({ user: createMockUser({ is_admin: true }) })
  render(createElement(AuthContext.Provider, { value: ctx }, createElement(Harness)))
  fireEvent.click(screen.getByRole('button', { name: 'Open View as' }))
}

describe('state capture: modal and menu lines', () => {
  it('ViewAsSwitcher roles loading', () => {
    openViewAs()
    expectFixture(
      'state',
      'view-as-switcher-roles-loading',
      normalisedOuterHtml(screen.getByText('Loading roles…'))
    )
  })
  it('ViewAsSwitcher roles failed', () => {
    roles.query = { data: undefined, isLoading: false, error: new Error('Boom') }
    openViewAs()
    expectFixture(
      'state',
      'view-as-switcher-roles-failed',
      normalisedOuterHtml(screen.getByText(/Couldn.t load roles/))
    )
  })
  it('GraphFilterTree no match', () => {
    render(
      <GraphFilterTree
        selectedUnits={[]}
        selectedBunks={[]}
        allBunks={[]}
        onAddUnit={vi.fn()}
        onRemoveUnit={vi.fn()}
        onAddBunk={vi.fn()}
        onRemoveBunk={vi.fn()}
        onClear={vi.fn()}
      />
    )
    expectFixture(
      'state',
      'graph-filter-tree-no-match',
      normalisedOuterHtml(screen.getByText('No matching units or bunks.'))
    )
  })
  it('CohortDrillDownModal none', () => {
    renderCapture(
      <CohortDrillDownModal
        selfDisplayName="Emma"
        open
        kind="school"
        label="Riverside Elementary"
        attendees={[]}
        onClose={() => {}}
      />
    )
    expectFixture(
      'state',
      'cohort-drill-down-modal-none',
      normalisedOuterHtml(screen.getByText('No other campers in this session match.'))
    )
  })
  it('SessionUploadChangesModal failed', async () => {
    upload.mode = 'error'
    renderCapture(
      <SessionUploadChangesModal
        isOpen
        runId="run-1"
        sessionCmIds={[1000001]}
        sessionName="Session 2"
        onClose={() => {}}
      />,
      { client: makeClient() }
    )
    const el = await screen.findByText(/Couldn.t load upload changes/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'session-upload-changes-modal-failed', normalisedOuterHtml(el))
  })
  it('SessionUploadChangesModal empty', async () => {
    renderCapture(
      <SessionUploadChangesModal
        isOpen
        runId="run-1"
        sessionCmIds={[1000001]}
        sessionName="Session 2"
        onClose={() => {}}
      />,
      { client: makeClient() }
    )
    const el = await screen.findByText('No new requests for this session.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'session-upload-changes-modal-empty', normalisedOuterHtml(el))
  })
})
