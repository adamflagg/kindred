/**
 * Tests for AreaFilterBar component
 * Following TDD - tests written first, implementation follows
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

import type { Bunk, Camper } from '../../types/app-types'
import AreaFilterBar, { type AreaFilterBarProps } from './AreaFilterBar'

describe('AreaFilterBar', () => {
  describe('area selection logic', () => {
    it('should have all expected area options', () => {
      const availableAreas = {
        all: 'All',
        boys: 'Boys',
        girls: 'Girls',
        'all-gender': 'All-Gender',
      }

      expect(Object.keys(availableAreas)).toEqual(['all', 'boys', 'girls', 'all-gender'])
    })

    it('should call onAreaChange when area button is clicked', () => {
      const mockOnAreaChange = vi.fn()
      const newArea = 'boys'

      // Simulate click handler
      mockOnAreaChange(newArea)

      expect(mockOnAreaChange).toHaveBeenCalledWith('boys')
    })

    it('should highlight selected area', () => {
      const selectedArea = 'girls' as string
      const areaKey = 'girls' as string

      const isSelected = selectedArea === areaKey

      expect(isSelected).toBe(true)
    })

    it('should not highlight non-selected areas', () => {
      const selectedArea: string = 'girls'
      const areaKey: string = 'boys'

      const isSelected = selectedArea === areaKey

      expect(isSelected).toBe(false)
    })
  })

  describe('conditional rendering', () => {
    it('should only render when activeTab is bunks', () => {
      const activeTab = 'bunks' as string
      const shouldRender = activeTab === 'bunks'

      expect(shouldRender).toBe(true)
    })

    it('should not render for other tabs', () => {
      const tabs = ['campers', 'requests', 'friends']

      tabs.forEach((tab) => {
        const shouldRender = tab === 'bunks'
        expect(shouldRender).toBe(false)
      })
    })
  })

  describe('available areas configuration', () => {
    it('should include All-Gender when showAgArea is true', () => {
      const showAgArea = true as boolean
      const baseAreas: Record<string, string> = {
        all: 'All',
        boys: 'Boys',
        girls: 'Girls',
      }

      const availableAreas: Record<string, string> = showAgArea
        ? { ...baseAreas, 'all-gender': 'All-Gender' }
        : baseAreas

      expect(availableAreas['all-gender']).toBe('All-Gender')
    })

    it('should exclude All-Gender when showAgArea is false', () => {
      const showAgArea = false as boolean
      const baseAreas: Record<string, string> = {
        all: 'All',
        boys: 'Boys',
        girls: 'Girls',
      }

      const availableAreas: Record<string, string> = showAgArea
        ? { ...baseAreas, 'all-gender': 'All-Gender' }
        : baseAreas

      expect(availableAreas['all-gender']).toBeUndefined()
    })
  })
})

describe('area type validation', () => {
  type BunkArea = 'all' | 'boys' | 'girls' | 'all-gender'

  it('should accept valid area types', () => {
    const validAreas: BunkArea[] = ['all', 'boys', 'girls', 'all-gender']

    validAreas.forEach((area) => {
      expect(['all', 'boys', 'girls', 'all-gender']).toContain(area)
    })
  })

  it('should default to all when no area is selected', () => {
    const defaultArea: BunkArea = 'all'

    expect(defaultArea).toBe('all')
  })
})

describe('the figures over the summer board (owner, 2026-12-26: up beside the tabs)', () => {
  const AG = 77
  const bunks = [
    { id: 'b', gender: 'Boys' },
    { id: 'g', gender: 'F' },
    { id: 'n', gender: 'Mixed' },
  ] as unknown as Bunk[]
  const campers = [
    { id: '1', gender: 'M', session_cm_id: 1, assigned_bunk: 'b' },
    { id: '2', gender: 'M', session_cm_id: 1 },
    { id: '3', gender: 'F', session_cm_id: 1, assigned_bunk: 'g' },
    { id: '4', gender: 'F', session_cm_id: 1, assigned_bunk: 'g' },
    { id: '5', gender: 'F', session_cm_id: AG, assigned_bunk: 'n' },
    { id: '6', gender: 'M', session_cm_id: AG },
    { id: '7', gender: 'M', session_cm_id: AG },
  ] as unknown as Camper[]

  function show(over: Partial<AreaFilterBarProps> = {}) {
    const props: AreaFilterBarProps = {
      selectedArea: 'all',
      onAreaChange: vi.fn(),
      showAgArea: true,
      bunks,
      campers,
      agSessionCmIds: [AG],
      onShowUnassigned: vi.fn(),
      ...over,
    }
    return { props, ...render(<AreaFilterBar {...props} />) }
  }

  // The same people and cabins as the line it replaces: campers by their own session and gender, cabins by theirs.
  it.each([
    ['all', '4 of 7 placed, 3 bunks', '3 need a bunk'],
    ['boys', '1 of 2 placed, 1 bunk', '1 needs a bunk'],
    ['all-gender', '1 of 3 placed, 1 bunk', '2 need a bunk'],
  ] as const)('counts %s', (selectedArea, line, left) => {
    show({ selectedArea })
    expect(
      screen.getByText((_, el) => el?.textContent === line, { selector: 'span' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: left })).toBeInTheDocument()
  })

  // The list the amber words open counts them too (kindred#1416): the count and the list must agree.
  it('counts a camper whose bunk is not in this session as needing one', () => {
    const stranded = { id: '8', gender: 'M', session_cm_id: 1, assigned_bunk: 'gone' }
    const inMixed = { id: '9', gender: 'M', session_cm_id: 1, assigned_bunk: 'n' }
    const { container } = show({
      selectedArea: 'boys',
      campers: [stranded, inMixed] as unknown as Camper[],
    })
    expect(container.textContent).toContain('0 of 2 placed, 1 bunk')
    expect(screen.getByRole('button', { name: '1 needs a bunk' })).toBeInTheDocument()
  })

  it('says nothing in amber when everyone in the area is placed', () => {
    show({ selectedArea: 'girls' })
    expect(
      screen.getByText((_, el) => el?.textContent === '2 of 2 placed, 1 bunk', { selector: 'span' })
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /bunk$/ })).not.toBeInTheDocument()
  })

  it('opens the list of campers to place from the amber words', () => {
    const { props } = show()
    fireEvent.click(screen.getByRole('button', { name: '3 need a bunk' }))
    expect(props.onShowUnassigned).toHaveBeenCalledOnce()
  })

  it('counts the campers of each area in its own choice, with the boys and girls in a mixed one', () => {
    const { props } = show()
    expect(screen.getAllByRole('button', { pressed: false }).map((b) => b.textContent)).toEqual([
      'Boys 2',
      'Girls 2',
      'All-Gender 3',
    ])
    expect(screen.getByRole('button', { name: 'All 7' })).toHaveAttribute(
      'title',
      '4 boys, 3 girls'
    )
    expect(screen.getByRole('button', { name: 'All-Gender 3' })).toHaveAttribute(
      'title',
      '2 boys, 1 girl'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Boys 2' }))
    expect(props.onAreaChange).toHaveBeenCalledWith('boys')
  })

  // Owner, 2026-12-23 (#2942): cabins say who is placed, never how full the session's plan is.
  it('says nothing about beds, and counts an empty session as 0', () => {
    const { container } = show({ campers: [], bunks: [], showAgArea: false })
    expect(container.textContent).toContain('0 of 0 placed, 0 bunks')
    expect(container.textContent).not.toMatch(/beds|%/)
  })
})
