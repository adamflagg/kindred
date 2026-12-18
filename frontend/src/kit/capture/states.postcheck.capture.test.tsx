// Capture proof for family `state` (07a, commit A): the post-check banner's background-refresh
// cue. Mock header follows components/PostValidationResultsModal.render.test.tsx.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import PostValidationResultsModal from '../../components/PostValidationResultsModal'

// Stub out AuthContext so tests don't need a real AuthProvider
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))

// Mock react-router hooks used by PostCheckContents
const mockNavigate = vi.fn()
// Configurable pathname for useLocation — default is NOT a popout route.
// Individual tests can set mockLocationPathname to a /post-check path to
// exercise the isPopoutRoute=true branch of handleCamperClick/handlePopout.
const mockLocationPathname = '/session/1000001/bunking'
vi.mock('react-router', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: mockLocationPathname }),
  Link: ({ children, ...p }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...p}>{children}</a>
  ),
}))

// Mock the Modal component to render children directly
vi.mock('../../kit/Modal', () => ({
  Modal: ({
    isOpen,
    children,
    header,
    footer,
  }: {
    isOpen: boolean
    children: React.ReactNode
    header?: React.ReactNode
    footer?: React.ReactNode
  }) => {
    if (!isOpen) return null
    return (
      <div data-testid="modal">
        {header}
        {children}
        {footer}
      </div>
    )
  },
}))

// BunkRequestProvider runs useQuery against PocketBase; in tests we don't
// boot the real provider — wrap children in a marker div instead.
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({
    sessionCmId,
    children,
  }: {
    sessionCmId: number
    children: React.ReactNode
  }) => (
    <div data-testid="bunk-request-provider" data-session-cm-id={sessionCmId}>
      {children}
    </div>
  ),
}))

function makeStats(overrides: Record<string, unknown> = {}) {
  return {
    total_campers: 50,
    assigned_campers: 50,
    unassigned_campers: 0,
    total_requests: 20,
    satisfied_requests: 18,
    request_satisfaction_rate: 0.9,
    bunks_at_capacity: 4,
    bunks_under_capacity: 0,
    bunks_over_capacity: 0,
    material_parent_requests: 12,
    satisfied_material_parent_requests: 10,
    material_parent_request_satisfaction_rate: 0.83,
    campers_with_unsatisfied_material_parent_requests: 2,
    best_effort_parent_requests: 8,
    satisfied_best_effort_parent_requests: 5,
    best_effort_parent_request_satisfaction_rate: 0.625,
    field_stats: {},
    ...overrides,
  }
}

function makeResults(statsOverrides: Record<string, unknown> = {}) {
  return {
    statistics: makeStats(statsOverrides),
    issues: [],
    validated_at: '2025-06-01T12:00:00Z',
  }
}

describe('state capture: post-check refresh cue', () => {
  it('PostValidationResultsModal refreshing', () => {
    render(
      <PostValidationResultsModal
        sessionCmId={1000001}
        isOpen={true}
        onClose={() => {}}
        results={makeResults()}
        isRefreshing={true}
      />
    )
    expectFixture(
      'state',
      'post-validation-results-modal-refreshing',
      normalisedOuterHtml(screen.getByTestId('postcheck-refreshing'))
    )
  })
})
