import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import type { SkippedCamper } from '../types/api-generated'
import SolverProgressModal, {
  type SolverProgressState,
  useSolverProgress,
} from './SolverProgressModal'

const completedStateWithImpossibles: SolverProgressState = {
  isOpen: true,
  phase: 'completed',
  elapsedSeconds: 60,
  timeLimit: 60,
  stats: {
    satisfied_request_count: 261,
    total_requests: 300,
    duration_seconds: 60,
    new_assignments: 151,
    request_validation: {
      impossible_requests: 18,
      affected_campers: 17,
    },
  },
}

describe('SolverProgressModal validation warning', () => {
  it('points users to Pre-Check for the breakdown instead of claiming campers are not enrolled', () => {
    render(<SolverProgressModal state={completedStateWithImpossibles} onClose={() => {}} />)

    expect(screen.getByText('18 requests skipped')).toBeInTheDocument()
    expect(screen.getByText(/breakdown by reason/i)).toBeInTheDocument()
    expect(screen.queryByText(/campers not enrolled/i)).not.toBeInTheDocument()
  })
})

describe('SolverProgressModal material-only count passthrough (Group 65 #1539)', () => {
  it('shows material-only satisfied_request_count from backend stats verbatim — no frontend re-filter', () => {
    const state: SolverProgressState = {
      isOpen: true,
      phase: 'completed',
      elapsedSeconds: 30,
      timeLimit: 60,
      stats: {
        satisfied_request_count: 42,
        total_requests: 50,
        duration_seconds: 30,
      },
    }

    render(<SolverProgressModal state={state} onClose={() => {}} />)

    // The "Requests Satisfied" StatCard renders value as "{satisfied}/{total}"
    // directly from stats fields — no list filtering. Backend Tasks 4/5 made
    // these material-only, so the count the solver emits IS the correct count.
    expect(screen.getByText('42/50')).toBeInTheDocument()
  })
})

const completedWithYields: SolverProgressState = {
  isOpen: true,
  phase: 'completed',
  elapsedSeconds: 60,
  timeLimit: 60,
  stats: {
    satisfied_request_count: 200,
    total_requests: 220,
    duration_seconds: 60,
    new_assignments: 100,
    staff_separation_yields: [
      {
        subjectName: 'Emma Johnson',
        targetName: 'Liam Garcia',
        protectedCamperName: 'Liam Garcia',
      },
    ],
  },
}

describe('SolverProgressModal staff-separation yields (#1638)', () => {
  it('renders the yield advisory when yields are present', () => {
    render(<SolverProgressModal state={completedWithYields} onClose={() => {}} />)
    expect(screen.getByText(/staff separation/i)).toBeInTheDocument()
    expect(screen.getByText(/Emma Johnson/)).toBeInTheDocument()
    expect(screen.getByText(/Liam Garcia/)).toBeInTheDocument()
  })

  it('says the pair was placed together so the camper keeps one family request', () => {
    // A yield also happens when every one of a camper's family wishes was blocked, so the row
    // must not claim the protected request was the camper's only one.
    render(<SolverProgressModal state={completedWithYields} onClose={() => {}} />)
    expect(
      screen.getByText(/placed together so Liam Garcia keeps one family request/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/only honorable parent request/)).toBeNull()
  })

  it('omits the advisory when there are no yields', () => {
    const noYields: SolverProgressState = {
      ...completedWithYields,
      stats: { ...completedWithYields.stats, staff_separation_yields: [] },
    }
    render(<SolverProgressModal state={noYields} onClose={() => {}} />)
    expect(screen.queryByText(/staff separation/i)).toBeNull()
  })
})

const completedWithParentYields: SolverProgressState = {
  isOpen: true,
  phase: 'completed',
  elapsedSeconds: 60,
  timeLimit: 60,
  stats: {
    satisfied_request_count: 200,
    total_requests: 220,
    duration_seconds: 60,
    new_assignments: 100,
    // protectedCamperName is deliberately distinct from targetName here so the
    // test verifies the protected-camper slot is wired independently. (In real
    // parent yields protected_camper_cm == target_cm, but the modal is purely
    // presentational and must render whatever it's handed into the right slot.)
    parent_separation_yields: [
      {
        subjectName: 'Liam Garcia',
        targetName: 'Emma Johnson',
        protectedCamperName: 'Olivia Chen',
      },
    ],
  },
}

describe('SolverProgressModal parent-NBW override (#1638 Stream C)', () => {
  it('renders the parent-NBW override card when parent_separation_yields present', () => {
    render(<SolverProgressModal state={completedWithParentYields} onClose={() => {}} />)
    expect(screen.getByText(/parent .*do-not-bunk.* overridden/i)).toBeInTheDocument()
    expect(screen.getByText(/Liam Garcia/)).toBeInTheDocument()
    expect(screen.getByText(/Emma Johnson/)).toBeInTheDocument()
    // The protected-camper name fills its own clause ("...to honor X's only
    // parent request"), distinct from the target name above it.
    expect(screen.getByText(/Olivia Chen.*only parent request/i)).toBeInTheDocument()
  })

  it('omits the parent-NBW card when there are no parent yields', () => {
    const noYields: SolverProgressState = {
      ...completedWithParentYields,
      stats: { ...completedWithParentYields.stats, parent_separation_yields: [] },
    }
    render(<SolverProgressModal state={noYields} onClose={() => {}} />)
    expect(screen.queryByText(/parent .*do-not-bunk.* overridden/i)).toBeNull()
  })
})

describe('SolverProgressModal failures', () => {
  function Failed({ how }: { how?: 'save' }) {
    const { state, start, fail } = useSolverProgress()
    return (
      <>
        <button
          onClick={() => {
            start(60)
            fail('What went wrong', how)
          }}
        >
          go
        </button>
        <SolverProgressModal state={state} onClose={() => {}} />
      </>
    )
  }

  it('a failed solve points at Pre-Check', () => {
    render(<Failed />)
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByText('What went wrong')).toBeInTheDocument()
    expect(screen.getByText('Unable to find a solution')).toBeInTheDocument()
    expect(screen.getByText(/Pre-Check/)).toBeInTheDocument()
  })

  it('a failed save does not say there was no solution, or send staff to Pre-Check', () => {
    render(<Failed how="save" />)
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.getByText('What went wrong')).toBeInTheDocument()
    expect(screen.getByText('Problem saving the results')).toBeInTheDocument()
    expect(screen.queryByText('Unable to find a solution')).not.toBeInTheDocument()
    expect(screen.queryByText(/Pre-Check/)).not.toBeInTheDocument()
  })
})

describe('SolverProgressModal skipped campers', () => {
  const PILAR = {
    person_cm_id: 101,
    name: 'Pilar Birdsong',
    reason: 'not enrolled in this session',
  }
  const TARIQ = { person_cm_id: 102, name: 'Tariq Castellanos', reason: 'cabin G-9 was not found' }
  const show = (skipped: SkippedCamper[]) =>
    render(
      <SolverProgressModal
        state={{ ...completedStateWithImpossibles, stats: { skipped_campers: skipped } }}
        onClose={() => {}}
      />
    )

  it('names each one, with why', () => {
    show([PILAR, TARIQ])
    expect(screen.getByText("The solver's cabin was not saved for 2 campers")).toBeInTheDocument()
    expect(screen.getByText('Pilar Birdsong: not enrolled in this session')).toBeInTheDocument()
    expect(screen.getByText('Tariq Castellanos: cabin G-9 was not found')).toBeInTheDocument()
  })

  it('says one camper, not one campers', () => {
    show([PILAR])
    expect(screen.getByText("The solver's cabin was not saved for 1 camper")).toBeInTheDocument()
  })

  it('says nothing when everyone was saved', () => {
    show([])
    expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument()
  })
})
