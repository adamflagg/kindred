/**
 * Tests for GeoLayerToggles component.
 *
 * Validates checkbox rendering, callback invocations,
 * and checked state for data layers and secondary toggles.
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { GeoLayerToggles } from './GeoLayerToggles'
import type { GeoCategory } from './geoCategory'

const defaultProps = {
  activeLayers: new Set<GeoCategory>(['city', 'school', 'synagogue']),
  onToggleLayer: vi.fn(),
  showRegions: true,
  onToggleRegions: vi.fn(),
}

/** Get all checkboxes as typed inputs */
function getCheckboxes(): HTMLInputElement[] {
  return screen.getAllByRole('checkbox')
}

describe('GeoLayerToggles', () => {
  it('calls onToggleLayer with correct category when clicked', () => {
    const onToggleLayer = vi.fn()
    render(<GeoLayerToggles {...defaultProps} onToggleLayer={onToggleLayer} />)

    // Order: city, school, synagogue, region zones
    const boxes = getCheckboxes()
    fireEvent.click(boxes[1] as HTMLElement)
    expect(onToggleLayer).toHaveBeenCalledWith('school')
  })

  it('calls onToggleRegions when region zones checkbox is clicked', () => {
    const onToggleRegions = vi.fn()
    render(<GeoLayerToggles {...defaultProps} onToggleRegions={onToggleRegions} />)

    const boxes = getCheckboxes()
    fireEvent.click(boxes[3] as HTMLElement)
    expect(onToggleRegions).toHaveBeenCalledOnce()
  })

  it('reflects checked state from activeLayers prop', () => {
    const partialLayers = new Set<GeoCategory>(['city'])
    render(<GeoLayerToggles {...defaultProps} activeLayers={partialLayers} />)

    const boxes = getCheckboxes()
    expect(boxes[0]?.checked).toBe(true) // city
    expect(boxes[1]?.checked).toBe(false) // school
    expect(boxes[2]?.checked).toBe(false) // synagogue
  })

  it('reflects showRegions state', () => {
    render(<GeoLayerToggles {...defaultProps} showRegions={false} />)

    const boxes = getCheckboxes()
    expect(boxes[3]?.checked).toBe(false) // region zones
  })

  it('is the map’s own row: its three layers and the zones, with no counts', () => {
    render(<GeoLayerToggles {...defaultProps} />)
    expect(screen.getAllByRole('checkbox').map((b) => b.closest('label')?.textContent)).toEqual([
      'Cities',
      'Schools',
      'Synagogues',
      'Region zones',
    ])
  })
})
