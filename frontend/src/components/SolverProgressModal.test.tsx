import { fireEvent, render, screen, within } from '@testing-library/react'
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

const completedWithBrokenKeepAparts: SolverProgressState = {
  isOpen: true,
  phase: 'completed',
  elapsedSeconds: 60,
  timeLimit: 60,
  stats: {
    satisfied_request_count: 200,
    total_requests: 220,
    duration_seconds: 60,
    new_assignments: 100,
    staff_keep_aparts_broken: [
      { names: ['Pilar Birdsong', 'Odette Fairweather'], cabin: 'G-2' },
      { names: ['Tariq Castellanos', 'Bruno Rook'], cabin: 'B-5', gaveWayFor: 'Bruno' },
    ],
  },
}

describe('SolverProgressModal staff keep-aparts that were not kept', () => {
  const show = (stats: SolverProgressState['stats']) =>
    render(
      <SolverProgressModal
        state={{
          ...completedWithBrokenKeepAparts,
          stats: { ...completedWithBrokenKeepAparts.stats, ...stats },
        }}
        onClose={() => {}}
      />
    )
  const lines = () => screen.getAllByRole('listitem').map((li) => li.textContent)

  it('lists each pair and the cabin they share, in one list', () => {
    show({})
    expect(screen.getByText('2 staff keep-aparts not kept')).toBeInTheDocument()
    expect(lines()).toEqual([
      'Pilar Birdsong and Odette Fairweather G-2',
      'Tariq Castellanos and Bruno Rook B-5Together so that Bruno gets a family request.',
    ])
  })

  it('says what the cabin beside a pair is', () => {
    show({})
    expect(
      screen.getByText(
        'The solver found no plan that meets every staff and family request, so it put these pairs in one cabin.'
      )
    ).toBeInTheDocument()
  })

  it('never leaves a cabin on a line of its own under a pair with long names', () => {
    show({})
    for (const [last, cabin] of [
      ['Odette Fairweather', 'G-2'],
      ['Bruno Rook', 'B-5'],
    ] as const) {
      const together = screen.getByText(cabin).parentElement
      expect(together).toHaveClass('whitespace-nowrap')
      expect(together).toHaveTextContent(`${last} ${cabin}`)
    }
  })

  it('lines the campers up in two columns', () => {
    show({ campers_without_family_request: [{ name: 'Bruno Rook', cabin: 'B-5' }] })
    expect(screen.getAllByRole('list').at(-1)).toHaveClass('grid', 'grid-cols-2')
  })

  it('shows a cabin as a chip', () => {
    show({ campers_without_family_request: [{ name: 'Pilar Birdsong', cabin: 'G-7' }] })
    for (const cabin of ['G-2', 'B-5', 'G-7'])
      expect(screen.getByText(cabin)).toHaveClass('rounded-full')
  })

  it('says so in the header, and asks nothing before saving', () => {
    show({})
    expect(screen.getByText('Saved, but 2 staff keep-aparts were not kept.')).toBeInTheDocument()
    expect(screen.queryByText('Optimization finished!')).not.toBeInTheDocument()
    expect(screen.getByText('To fix one, move a camper on the board.')).toBeInTheDocument()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Done'])
  })

  it("does not call it staff's when a family asked for one of them", () => {
    show({
      staff_keep_aparts_broken: [
        { names: ['Pilar Birdsong', 'Odette Fairweather'], cabin: 'G-2', askedByFamily: true },
        { names: ['Tariq Castellanos', 'Bruno Rook'], cabin: 'B-5' },
      ],
    })
    expect(screen.getByText('2 keep-aparts not kept')).toBeInTheDocument()
    expect(screen.getByText('Saved, but 2 keep-aparts were not kept.')).toBeInTheDocument()
  })

  it('says one keep-apart, not one keep-aparts', () => {
    show({
      staff_keep_aparts_broken: [{ names: ['Pilar Birdsong', 'Odette Fairweather'], cabin: 'G-2' }],
    })
    expect(screen.getByText('1 staff keep-apart not kept')).toBeInTheDocument()
    expect(screen.getByText('Saved, but 1 staff keep-apart was not kept.')).toBeInTheDocument()
  })

  it('says nothing when they were all kept', () => {
    show({ staff_keep_aparts_broken: [] })
    expect(screen.queryByText(/keep-apart/)).not.toBeInTheDocument()
    expect(screen.getByText('Optimization finished!')).toBeInTheDocument()
  })

  it('names each camper who got none of their family requests, with their cabin', () => {
    show({
      campers_without_family_request: [
        { name: 'Pilar Birdsong', cabin: 'G-2' },
        { name: 'Bruno Rook', cabin: 'B-5' },
      ],
    })
    expect(screen.getByText('2 campers got none of their family requests')).toBeInTheDocument()
    expect(lines().slice(-2)).toEqual(['Pilar Birdsong G-2', 'Bruno Rook B-5'])
  })

  it('says one camper, not one campers', () => {
    show({ campers_without_family_request: [{ name: 'Bruno Rook', cabin: 'B-5' }] })
    expect(screen.getByText('1 camper got none of their family requests')).toBeInTheDocument()
  })
})

describe('SolverProgressModal figures', () => {
  const show = (stats: SolverProgressState['stats']) =>
    render(
      <SolverProgressModal state={{ ...completedWithBrokenKeepAparts, stats }} onClose={() => {}} />
    )
  const figures = () =>
    [...screen.getByTestId('solver-figures').children].map((figure) => figure.textContent)

  it('puts every figure of the run in one row', () => {
    show({
      satisfied_request_count: 200,
      total_requests: 220,
      duration_seconds: 75,
      assignments_changed: 3,
      new_assignments: 100,
    })
    expect(figures()).toEqual([
      '200/220 91%Requests satisfied',
      '3Campers moved',
      '100New assignments',
      '1m 15sDuration',
    ])
  })

  it('leaves out a figure the run did not report', () => {
    show({ satisfied_request_count: 0, total_requests: 0, duration_seconds: 5 })
    expect(figures()).toEqual(['0/0 0%Requests satisfied', '5sDuration'])
  })

  it('keeps the mark for how it went beside the title, not in a space of its own', () => {
    show({ satisfied_request_count: 1, total_requests: 1 })
    const head = screen.getByTestId('solver-head')
    expect(within(head).getByText('Complete')).toBeInTheDocument()
    expect(
      document.querySelectorAll('svg.lucide-circle-check, svg.lucide-check-circle-2')
    ).toHaveLength(1)
    expect(head.querySelector('svg.lucide-circle-check, svg.lucide-check-circle-2')).not.toBeNull()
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
  function Failed({ how, words = 'What went wrong' }: { how?: 'save'; words?: string }) {
    const { state, start, fail } = useSolverProgress()
    return (
      <>
        <button
          onClick={() => {
            start(60)
            fail(words, how)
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

  it.each(['session', 'weekend'])(
    'says only that the %s was cancelled: no search failed, and Pre-Check can not help',
    (kind) => {
      const words = `This ${kind} was cancelled, so its board can't be changed.`
      render(<Failed words={words} />)
      fireEvent.click(screen.getByText('go'))
      expect(screen.getByText('Failed')).toBeInTheDocument()
      expect(screen.getByText('Nothing was changed')).toBeInTheDocument()
      expect(screen.getByTestId('solver-failure')).toHaveTextContent(new RegExp(`^${words}$`))
      expect(screen.queryByText('Unable to find a solution')).not.toBeInTheDocument()
      expect(screen.queryByText(/Pre-Check/)).not.toBeInTheDocument()
    }
  )

  it('a failure has its mark beside the title and one red note, not a panel of its own', () => {
    render(<Failed />)
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByTestId('solver-head').querySelector('svg.lucide-circle-x')).not.toBeNull()
    const note = screen.getByTestId('solver-failure')
    expect(note).toHaveTextContent('What went wrong')
    expect(note.querySelector('svg')).toBeNull()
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

  it('says they keep the cabin they had', () => {
    show([PILAR, TARIQ])
    expect(screen.getByText('They stay where they were.')).toBeInTheDocument()
  })

  it('says it of one camper, not of several', () => {
    show([PILAR])
    expect(screen.getByText('This camper stays where they were.')).toBeInTheDocument()
  })

  it('says nothing when everyone was saved', () => {
    show([])
    expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument()
    expect(screen.queryByText(/where they were/)).not.toBeInTheDocument()
  })
})

describe("SolverProgressModal last year's cabins", () => {
  const open = (last_year_unread?: boolean) =>
    render(
      <SolverProgressModal
        state={{
          isOpen: true,
          phase: 'completed',
          elapsedSeconds: 30,
          timeLimit: 60,
          stats: { satisfied_request_count: 42, total_requests: 50, last_year_unread },
        }}
        onClose={() => {}}
      />
    )

  it('says the run went without them when they could not be read', () => {
    open(true)
    expect(screen.getByText("Couldn't load last year's cabins")).toBeInTheDocument()
  })

  it.each([false, undefined])('says nothing when they were read (%s)', (unread) => {
    open(unread)
    expect(screen.queryByText(/last year's cabins/)).toBeNull()
  })
})
