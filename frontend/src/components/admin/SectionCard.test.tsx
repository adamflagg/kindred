/**
 * Tests for SectionCard render-bug guard.
 * Verifies that object-typed config values are NOT rendered as [object Object].
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CHIP_TONES } from '../../kit/chipLooks'
import { SectionCard } from './SectionCard'
import type { ConfigSection, ConfigWithMetadata } from '../../hooks/useSolverConfig'
import type { IsoAutoDateString } from '../../types/pocketbase-types'

const makeItem = (overrides: Partial<ConfigWithMetadata> = {}): ConfigWithMetadata => ({
  id: 'rec123',
  category: 'budget',
  subcategory: '2026',
  config_key: 'session_940000019',
  value: 42,
  description: 'A test config',
  created: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
  updated: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
  metadata: { section: 'session-budget', friendly_name: 'Session Budget' },
  ...overrides,
})

const makeSection = (configs: ConfigWithMetadata[]): ConfigSection => ({
  id: 'sec1',
  section_key: 'session-budget',
  title: 'Session Budget',
  description: undefined,
  display_order: 1,
  expanded_by_default: true,
  configs,
})

describe('SectionCard object-value guard', () => {
  it('does not render [object Object] for object-typed values', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const objectItem = makeItem({
      // Cast to unknown first to work around strict typing — simulates runtime drift
      value: { participant_goal: 200, session_fee: 5800 } as unknown as number,
    })
    const section = makeSection([objectItem])

    const { container } = render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )

    // Should NOT render the raw object toString representation
    expect(screen.queryByText(/\[object Object\]/i)).toBeNull()

    // All-object section returns null before any row renders — nothing in the DOM
    expect(container.firstChild).toBeNull()

    consoleSpy.mockRestore()
  })

  it('returns null when every config in the section has an object-typed value', () => {
    // Finding #2: all-objects section must not render a ghost card
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const obj1 = makeItem({
      id: 'rec1',
      config_key: 'a',
      description: 'row a',
      value: { x: 1 } as unknown as number,
    })
    const obj2 = makeItem({
      id: 'rec2',
      config_key: 'b',
      description: 'row b',
      value: { y: 2 } as unknown as number,
    })
    const section = makeSection([obj1, obj2])

    const { container } = render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )

    // Component should return null — nothing rendered
    expect(container.firstChild).toBeNull()

    consoleSpy.mockRestore()
  })

  it('renders normally for primitive (number) values', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const numericItem = makeItem({ config_key: 'penalty.soft', value: 10 })
    const section = makeSection([numericItem])

    render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )

    // No warning for valid primitive values
    expect(consoleSpy).not.toHaveBeenCalled()

    // Positive assertion: the row description is visible to users (row-specific text)
    expect(screen.getByText('A test config')).toBeVisible()
    consoleSpy.mockRestore()
  })

  it('count badge reflects only displayable (non-object) configs', () => {
    // Finding #1: badge must not overcount when object-typed configs are filtered
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const numericItem = makeItem({ id: 'rec-n', config_key: 'penalty.soft', value: 10 })
    const objectItem = makeItem({
      id: 'rec-o',
      config_key: 'budget.obj',
      value: { x: 1 } as unknown as number,
    })
    // section has 2 configs, but only 1 is displayable
    const section = makeSection([numericItem, objectItem])

    render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )

    // The badge should show "1", not "2"
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.queryByText('2')).toBeNull()

    // renderConfigRow is still called for the object item and should warn
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('budget.2026.budget.obj'))

    consoleSpy.mockRestore()
  })

  it('renders null value as empty string, not the literal text "null"', () => {
    // Finding #4: String(null) === "null"; must coalesce to empty string
    const nullItem = makeItem({
      config_key: 'optional.field',
      value: null as unknown as number,
    })
    const section = makeSection([nullItem])

    render(
      <SectionCard
        section={section}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )

    // The literal text "null" must not appear in any input
    expect(screen.queryByDisplayValue('null')).toBeNull()
  })
})

describe('SectionCard chip and "?" tip', () => {
  const setting = (
    key: readonly [string, string, string],
    value: number,
    metadata: ConfigWithMetadata['metadata']
  ): ConfigWithMetadata =>
    makeItem({
      category: key[0],
      subcategory: key[1],
      config_key: key[2],
      value,
      metadata: { friendly_name: 'The setting', component_type: 'slider', ...metadata },
    })
  const PARENT = ['objective', 'source_multipliers', 'share_bunk_with'] as const
  const parent = (value: number, standard?: number) =>
    setting(PARENT, value, {
      min_value: 0.5,
      max_value: 3,
      ...(standard === undefined ? {} : { default_value: standard }),
    })

  const renderRow = (item: ConfigWithMetadata, editedValues: Record<string, string> = {}) =>
    render(
      <SectionCard
        section={makeSection([item])}
        editedValues={editedValues}
        onValueChange={() => {}}
      />
    )

  it.each([
    [1.75, 'Standard', CHIP_TONES.stone],
    [1.25, 'Below standard (1.75)', CHIP_TONES.sky],
    [2, 'Above standard (1.75)', CHIP_TONES.amber],
  ])('a weight of %s against a standard of 1.75 reads %s', (value, chip, look) => {
    renderRow(parent(value, 1.75))
    expect(screen.getByText(chip)).toHaveClass(...look.split(' '))
  })

  it('compares the moved slider before it is saved', () => {
    renderRow(parent(1.75, 1.75), { 'objective.source_multipliers.share_bunk_with': '1.8' })
    expect(screen.getByText('Above standard (1.75)')).toBeInTheDocument()
  })

  it('names the standard in the "?" tip, and what the number does', () => {
    renderRow(parent(1.25, 1.75))
    fireEvent.mouseEnter(screen.getByText('?'))
    expect(screen.getByText('Standard: 1.75x')).toBeInTheDocument()
    expect(screen.getByText('This is the value Kindred comes with.')).toBeInTheDocument()
    expect(
      screen.getByText(
        "1.25x: a parent's bunk-with request counts 1.25 times a request with no weight of its own, so 500 points as a first wish instead of 400."
      )
    ).toBeInTheDocument()
  })

  it('has no chip, bar or tip without a stored standard', () => {
    const { container } = renderRow(parent(1.75))
    expect(screen.queryByText(/standard/i)).toBeNull()
    expect(screen.queryByText('?')).toBeNull()
    expect(container.querySelector('.bg-gradient-to-r')).toBeNull()
  })

  it('has no chip, bar or tip on a setting whose number it cannot explain', () => {
    const { container } = renderRow(
      setting(['objective', '', 'made_up_setting'], 5, {
        min_value: 0,
        max_value: 30,
        default_value: 0,
      })
    )
    expect(screen.queryByText(/standard/i)).toBeNull()
    expect(screen.queryByText('?')).toBeNull()
    expect(container.querySelector('.bg-gradient-to-r')).toBeNull()
  })
})

describe('SectionCard number box', () => {
  const box = (
    value: number | string,
    metadata: Record<string, unknown>,
    editedValues: Record<string, string> = {}
  ) =>
    render(
      <SectionCard
        section={makeSection([
          makeItem({
            category: 'objective',
            subcategory: '',
            config_key: 'made_up_setting',
            value,
            metadata: { friendly_name: 'The setting', component_type: 'number', ...metadata },
          }),
        ])}
        editedValues={editedValues}
        onValueChange={() => {}}
      />
    )
  const BOOST = { data_type: 'float', min_value: 1, max_value: 10 }
  const PENALTY = { data_type: 'integer', min_value: 0, max_value: 10000 }

  it.each([
    ['50', BOOST, 'Must be a number from 1 to 10'],
    ['0.9', BOOST, 'Must be a number from 1 to 10'],
    ['', BOOST, 'Must be a number from 1 to 10'],
    ['10001', PENALTY, 'Must be a whole number from 0 to 10,000'],
    ['.5', PENALTY, 'Must be a whole number from 0 to 10,000'],
    // Whole, but the server keeps these as text the API can't read
    ['05.0', PENALTY, 'Must be a whole number from 0 to 10,000'],
    ['.5e1', PENALTY, 'Must be a whole number from 0 to 10,000'],
  ])('says which numbers it takes when %j is typed', (typed, metadata, line) => {
    box(2, metadata, { 'objective.made_up_setting': typed })
    expect(screen.getByText(line)).toBeVisible()
  })

  it.each([
    ['1', BOOST],
    ['10', BOOST],
    ['2.5', BOOST],
    ['0', PENALTY],
    ['10000', PENALTY],
    ['900', {}],
  ])('says nothing when %j is typed', (typed, metadata) => {
    box(2, metadata, { 'objective.made_up_setting': typed })
    expect(screen.getByDisplayValue(typed)).toBeInTheDocument()
    expect(screen.queryByText(/^Must be/)).toBeNull()
  })

  it('says it too for a stored number outside the range', () => {
    box(50, BOOST)
    expect(screen.getByText('Must be a number from 1 to 10')).toBeVisible()
  })
})
