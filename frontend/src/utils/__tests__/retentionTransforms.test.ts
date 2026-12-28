import { describe, it, expect } from 'vitest'
import {
  getGenderDisplayName,
  gradeToBarData,
  sessionToBarData,
  cityToBarData,
  schoolToBarData,
  synagogueToBarData,
  yearsAtCampToBarData,
  summerYearsToBarData,
  firstSummerYearToBarData,
  sessionBunkToBarData,
  priorSessionToBarData,
  sortRetentionBarData,
  sessionFlowToSankeyData,
} from '../retentionTransforms'
import type {
  RetentionRateBarItem,
  RetentionByGrade,
  RetentionBySession,
  RetentionByCity,
  RetentionBySchool,
  RetentionBySynagogue,
  RetentionByYearsAtCamp,
  RetentionBySummerYears,
  RetentionByFirstSummerYear,
  RetentionBySessionBunk,
  RetentionByPriorSession,
  SessionFlowItem,
} from '../../types/metrics'

// #2898: Retention's gender rows are gender identity labels; the two lower-case ones display capitalised.
describe('getGenderDisplayName', () => {
  it('capitalises self-described and not given', () => {
    expect(getGenderDisplayName('self-described')).toBe('Self-described')
    expect(getGenderDisplayName('not given')).toBe('Not given')
  })

  it('passes identity labels through unchanged', () => {
    expect(getGenderDisplayName('Girl/woman')).toBe('Girl/woman')
    expect(getGenderDisplayName('Non-binary')).toBe('Non-binary')
  })

  it('handles empty string', () => {
    expect(getGenderDisplayName('')).toBe('')
  })
})

describe('gradeToBarData', () => {
  it('maps grade breakdown to bar data with "Grade X" labels', () => {
    const input: RetentionByGrade[] = [
      { grade: 3, base_count: 50, returned_count: 35, retention_rate: 0.7 },
      { grade: null, base_count: 10, returned_count: 5, retention_rate: 0.5 },
    ]
    const result = gradeToBarData(input)
    expect(result[0]!.name).toBe('3')
    expect(result[1]!.name).toBe('Unknown')
  })

  it('returns empty array for undefined', () => {
    expect(gradeToBarData(undefined)).toEqual([])
  })
})

describe('sessionToBarData', () => {
  it('maps session breakdown to bar data', () => {
    const input: RetentionBySession[] = [
      {
        session_cm_id: 1001,
        session_name: 'Session 1',
        session_type: 'main',
        base_count: 80,
        returned_count: 60,
        retention_rate: 0.75,
      },
    ]
    const result = sessionToBarData(input)
    expect(result[0]).toEqual({
      name: 'Session 1',
      sessionType: 'main',
      retentionRate: 0.75,
      baseCount: 80,
      returnedCount: 60,
      id: 1001,
    })
  })

  it('returns empty array for undefined', () => {
    expect(sessionToBarData(undefined)).toEqual([])
  })
})

describe('cityToBarData', () => {
  it('maps city breakdown to bar data', () => {
    const input: RetentionByCity[] = [
      { city: 'Riverside', base_count: 40, returned_count: 30, retention_rate: 0.75 },
    ]
    const result = cityToBarData(input)
    expect(result[0]!.name).toBe('Riverside')
    expect(result[0]!.retentionRate).toBe(0.75)
  })

  it('returns empty array for undefined', () => {
    expect(cityToBarData(undefined)).toEqual([])
  })
})

describe('schoolToBarData', () => {
  it('maps school breakdown to bar data', () => {
    const input: RetentionBySchool[] = [
      { school: 'Riverside Elementary', base_count: 30, returned_count: 20, retention_rate: 0.667 },
    ]
    const result = schoolToBarData(input)
    expect(result[0]!.name).toBe('Riverside Elementary')
  })

  it('returns empty array for undefined', () => {
    expect(schoolToBarData(undefined)).toEqual([])
  })
})

describe('synagogueToBarData', () => {
  it('maps synagogue breakdown to bar data', () => {
    const input: RetentionBySynagogue[] = [
      { synagogue: 'Temple Oak', base_count: 20, returned_count: 15, retention_rate: 0.75 },
    ]
    const result = synagogueToBarData(input)
    expect(result[0]!.name).toBe('Temple Oak')
  })

  it('returns empty array for undefined', () => {
    expect(synagogueToBarData(undefined)).toEqual([])
  })
})

describe('yearsAtCampToBarData', () => {
  it('maps years at camp breakdown with "X years" labels', () => {
    const input: RetentionByYearsAtCamp[] = [
      { years: 1, base_count: 100, returned_count: 60, retention_rate: 0.6 },
      { years: 3, base_count: 50, returned_count: 40, retention_rate: 0.8 },
    ]
    const result = yearsAtCampToBarData(input)
    expect(result[0]!.name).toBe('1 year')
    expect(result[1]!.name).toBe('3 years')
  })

  it('returns empty array for undefined', () => {
    expect(yearsAtCampToBarData(undefined)).toEqual([])
  })
})

describe('summerYearsToBarData', () => {
  it('maps summer years breakdown with numeric labels', () => {
    const input: RetentionBySummerYears[] = [
      { summer_years: 1, base_count: 80, returned_count: 50, retention_rate: 0.625 },
      { summer_years: 4, base_count: 30, returned_count: 25, retention_rate: 0.833 },
    ]
    const result = summerYearsToBarData(input)
    expect(result[0]!.name).toBe('1')
    expect(result[1]!.name).toBe('4')
  })

  it('returns empty array for undefined', () => {
    expect(summerYearsToBarData(undefined)).toEqual([])
  })
})

describe('firstSummerYearToBarData', () => {
  it('maps first summer year to bar data with year as name', () => {
    const input: RetentionByFirstSummerYear[] = [
      { first_summer_year: 2020, base_count: 40, returned_count: 30, retention_rate: 0.75 },
    ]
    const result = firstSummerYearToBarData(input)
    expect(result[0]!.name).toBe('2020')
    expect(result[0]!.retentionRate).toBe(0.75)
  })

  it('labels the 2017 bucket "2017 or earlier" and keeps the year as the drill-down id (#3207 36b)', () => {
    const result = firstSummerYearToBarData([
      { first_summer_year: 2017, base_count: 20, returned_count: 15, retention_rate: 0.75 },
    ])
    expect(result[0]!.name).toBe('2017 or earlier')
    expect(result[0]!.id).toBe(2017)
  })

  it('returns empty array for undefined', () => {
    expect(firstSummerYearToBarData(undefined)).toEqual([])
  })
})

describe('sessionBunkToBarData', () => {
  it('maps session+bunk breakdown to bar data', () => {
    const input: RetentionBySessionBunk[] = [
      {
        session: 'Session 1',
        bunk: 'B-1',
        base_count: 12,
        returned_count: 9,
        retention_rate: 0.75,
      },
    ]
    const result = sessionBunkToBarData(input)
    expect(result[0]!.name).toBe('Session 1 / B-1')
  })

  it('returns empty array for undefined', () => {
    expect(sessionBunkToBarData(undefined)).toEqual([])
  })
})

describe('priorSessionToBarData', () => {
  it('maps prior session breakdown to bar data', () => {
    const input: RetentionByPriorSession[] = [
      {
        prior_session: 'Session 2',
        session_type: 'main',
        base_count: 60,
        returned_count: 45,
        retention_rate: 0.75,
      },
    ]
    const result = priorSessionToBarData(input)
    expect(result[0]!.name).toBe('Session 2')
  })

  it('returns empty array for undefined', () => {
    expect(priorSessionToBarData(undefined)).toEqual([])
  })
})

describe('sortRetentionBarData', () => {
  const unsortedData: RetentionRateBarItem[] = [
    { name: '3 years', retentionRate: 0.9, baseCount: 30, returnedCount: 27 },
    { name: '1 year', retentionRate: 0.5, baseCount: 100, returnedCount: 50 },
    { name: '10 years', retentionRate: 0.8, baseCount: 10, returnedCount: 8 },
    { name: '2 years', retentionRate: 0.7, baseCount: 60, returnedCount: 42 },
  ]

  it('sorts by name using natural/numeric order', () => {
    const result = sortRetentionBarData(unsortedData, 'name')
    expect(result.map((d) => d.name)).toEqual(['1 year', '2 years', '3 years', '10 years'])
  })

  it('sorts by retention rate descending', () => {
    const result = sortRetentionBarData(unsortedData, 'rate')
    expect(result.map((d) => d.name)).toEqual(['3 years', '10 years', '2 years', '1 year'])
  })

  it('sorts by base count descending', () => {
    const result = sortRetentionBarData(unsortedData, 'count')
    expect(result.map((d) => d.name)).toEqual(['1 year', '2 years', '3 years', '10 years'])
  })

  it('defaults to rate sort', () => {
    const result = sortRetentionBarData(unsortedData)
    expect(result.map((d) => d.name)).toEqual(['3 years', '10 years', '2 years', '1 year'])
  })

  it('applies topN after sorting', () => {
    const result = sortRetentionBarData(unsortedData, 'name', 2)
    expect(result).toHaveLength(2)
    expect(result.map((d) => d.name)).toEqual(['1 year', '2 years'])
  })

  it('handles grade labels naturally', () => {
    const gradeData: RetentionRateBarItem[] = [
      { name: '9', retentionRate: 0.6, baseCount: 40, returnedCount: 24 },
      { name: '3', retentionRate: 0.8, baseCount: 50, returnedCount: 40 },
      { name: '12', retentionRate: 0.5, baseCount: 30, returnedCount: 15 },
      { name: 'Unknown', retentionRate: 0.3, baseCount: 10, returnedCount: 3 },
    ]
    const result = sortRetentionBarData(gradeData, 'name')
    expect(result.map((d) => d.name)).toEqual(['3', '9', '12', 'Unknown'])
  })

  it('handles year labels naturally', () => {
    const yearData: RetentionRateBarItem[] = [
      { name: '2023', retentionRate: 0.7, baseCount: 50, returnedCount: 35 },
      { name: '2019', retentionRate: 0.6, baseCount: 40, returnedCount: 24 },
      { name: '2021', retentionRate: 0.8, baseCount: 60, returnedCount: 48 },
    ]
    const result = sortRetentionBarData(yearData, 'name')
    expect(result.map((d) => d.name)).toEqual(['2019', '2021', '2023'])
  })

  it('returns empty array for empty input', () => {
    expect(sortRetentionBarData([], 'name')).toEqual([])
  })

  it('does not mutate the original array', () => {
    const original = [...unsortedData]
    sortRetentionBarData(unsortedData, 'name')
    expect(unsortedData).toEqual(original)
  })

  it('preserves input order when sortBy is "none"', () => {
    const result = sortRetentionBarData(unsortedData, 'none')
    expect(result.map((d) => d.name)).toEqual(['3 years', '1 year', '10 years', '2 years'])
  })

  it('applies topN without sorting when sortBy is "none"', () => {
    const result = sortRetentionBarData(unsortedData, 'none', 2)
    expect(result).toHaveLength(2)
    expect(result.map((d) => d.name)).toEqual(['3 years', '1 year'])
  })
})

describe('sessionFlowToSankeyData', () => {
  it('returns null for undefined input', () => {
    expect(sessionFlowToSankeyData(undefined)).toBeNull()
  })

  it('returns null for empty array', () => {
    expect(sessionFlowToSankeyData([])).toBeNull()
  })

  it('converts flow items to Sankey nodes and links', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 50,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
      {
        source: 'Session 1',
        target: 'Session 2',
        value: 20,
        source_cm_id: 1000,
        target_cm_id: 1001,
      },
      {
        source: 'Session 2',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1001,
        target_cm_id: 1000,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // 2 source nodes (Session 1, Session 2) + 2 target nodes (Session 1, Session 2)
    expect(result!.nodes).toHaveLength(4)
    expect(result!.links).toHaveLength(3)

    // Verify node names include year-side disambiguation
    const nodeNames = result!.nodes.map((n) => n.name)
    expect(nodeNames).toContain('Session 1 (from)')
    expect(nodeNames).toContain('Session 2 (from)')
    expect(nodeNames).toContain('Session 1 (to)')
    expect(nodeNames).toContain('Session 2 (to)')

    // Verify link values
    const linkValues = result!.links.map((l) => l.value)
    expect(linkValues).toContain(50)
    expect(linkValues).toContain(20)
    expect(linkValues).toContain(30)
  })

  it('propagates cmId from flow items to nodes', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 50,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
      {
        source: 'Session 1',
        target: 'Session 2',
        value: 20,
        source_cm_id: 1000,
        target_cm_id: 1001,
      },
      {
        source: 'Session 2',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1001,
        target_cm_id: 1000,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // Source nodes should have cmId from source_cm_id
    const s1From = result!.nodes.find((n) => n.name === 'Session 1 (from)')
    expect(s1From!.cmId).toBe(1000)
    const s2From = result!.nodes.find((n) => n.name === 'Session 2 (from)')
    expect(s2From!.cmId).toBe(1001)

    // Target nodes should have cmId from target_cm_id
    const s1To = result!.nodes.find((n) => n.name === 'Session 1 (to)')
    expect(s1To!.cmId).toBe(1000)
    const s2To = result!.nodes.find((n) => n.name === 'Session 2 (to)')
    expect(s2To!.cmId).toBe(1001)
  })

  it('matching cm_ids across source and target produce same cmId on nodes', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 50,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    const sourceNode = result!.nodes.find((n) => n.name === 'Session 1 (from)')
    const targetNode = result!.nodes.find((n) => n.name === 'Session 1 (to)')
    expect(sourceNode!.cmId).toBe(targetNode!.cmId)
  })

  it('source nodes come before target nodes', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 2',
        value: 10,
        source_cm_id: 1000,
        target_cm_id: 1001,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // Source node should be index 0, target node should be index 1
    expect(result!.nodes[0]!.name).toBe('Session 1 (from)')
    expect(result!.nodes[1]!.name).toBe('Session 2 (to)')

    // Link should reference these indices
    expect(result!.links[0]).toEqual({ source: 0, target: 1, value: 10 })
  })

  it('Did Not Return node has cmId null', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Did Not Return',
        value: 40,
        source_cm_id: 1000,
        target_cm_id: null,
      },
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 60,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // "Did Not Return" should appear as a target node (no disambiguation suffix)
    const nodeNames = result!.nodes.map((n) => n.name)
    expect(nodeNames).toContain('Did Not Return')

    // "Did Not Return" node should have cmId null
    const dnrNode = result!.nodes.find((n) => n.name === 'Did Not Return')
    expect(dnrNode!.cmId).toBeNull()

    // It should be after source nodes
    const dnrIndex = result!.nodes.findIndex((n) => n.name === 'Did Not Return')
    const sourceCount = input.reduce((acc, f) => {
      acc.add(f.source)
      return acc
    }, new Set<string>()).size
    expect(dnrIndex).toBeGreaterThanOrEqual(sourceCount)
  })

  it('sorts source and target sides with separate comparators', () => {
    // Source comparator: Quest before Camp
    // Target comparator: alphabetical
    const questFirst = (a: string, b: string) => {
      const isQuestA = a.startsWith('Quest')
      const isQuestB = b.startsWith('Quest')
      if (isQuestA && !isQuestB) return -1
      if (!isQuestA && isQuestB) return 1
      return a.localeCompare(b)
    }
    const alphabetical = (a: string, b: string) => a.localeCompare(b)

    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
      {
        source: 'Quest 1',
        target: 'Quest 1',
        value: 10,
        source_cm_id: 1002,
        target_cm_id: 1002,
      },
    ]
    const result = sessionFlowToSankeyData(input, {
      source: questFirst,
      target: alphabetical,
    })
    expect(result).not.toBeNull()

    // Source: Quest first (questFirst comparator)
    expect(result!.nodes[0]!.name).toBe('Quest 1 (from)')
    expect(result!.nodes[1]!.name).toBe('Session 1 (from)')
    // Target: alphabetical (Quest 1 < Session 1)
    expect(result!.nodes[2]!.name).toBe('Quest 1 (to)')
    expect(result!.nodes[3]!.name).toBe('Session 1 (to)')
  })

  it('falls back to name-based sorting without comparators', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 3',
        target: 'Session 3',
        value: 15,
        source_cm_id: 1002,
        target_cm_id: 1002,
      },
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
      {
        source: 'Session 2',
        target: 'Session 2',
        value: 20,
        source_cm_id: 1001,
        target_cm_id: 1001,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // Default: sorted by session name (1, 2, 3) on both sides
    expect(result!.nodes[0]!.name).toBe('Session 1 (from)')
    expect(result!.nodes[1]!.name).toBe('Session 2 (from)')
    expect(result!.nodes[2]!.name).toBe('Session 3 (from)')
    expect(result!.nodes[3]!.name).toBe('Session 1 (to)')
    expect(result!.nodes[4]!.name).toBe('Session 2 (to)')
    expect(result!.nodes[5]!.name).toBe('Session 3 (to)')
  })

  it('default sorting handles Starter Camp before numbered sessions', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1001,
        target_cm_id: 1001,
      },
      {
        source: 'Starter Camp',
        target: 'Starter Camp 1',
        value: 10,
        source_cm_id: 1000,
        target_cm_id: 1100,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // Both "Starter Camp" and "Starter Camp 1" parse to [0, ...] → sort first
    expect(result!.nodes[0]!.name).toBe('Starter Camp (from)')
    expect(result!.nodes[1]!.name).toBe('Session 1 (from)')
    expect(result!.nodes[2]!.name).toBe('Starter Camp 1 (to)')
    expect(result!.nodes[3]!.name).toBe('Session 1 (to)')
  })

  it('pins Did Not Return as last target regardless of comparator', () => {
    const alphabetical = (a: string, b: string) => a.localeCompare(b)

    const input: SessionFlowItem[] = [
      {
        source: 'Session 2',
        target: 'Did Not Return',
        value: 5,
        source_cm_id: 1001,
        target_cm_id: null,
      },
      {
        source: 'Session 1',
        target: 'Session 1',
        value: 30,
        source_cm_id: 1000,
        target_cm_id: 1000,
      },
      {
        source: 'Session 2',
        target: 'Session 2',
        value: 20,
        source_cm_id: 1001,
        target_cm_id: 1001,
      },
    ]
    const result = sessionFlowToSankeyData(input, { target: alphabetical })
    expect(result).not.toBeNull()

    // Did Not Return pinned last even though "D" < "S" alphabetically
    expect(result!.nodes[2]!.name).toBe('Session 1 (to)')
    expect(result!.nodes[3]!.name).toBe('Session 2 (to)')
    expect(result!.nodes[4]!.name).toBe('Did Not Return')
  })

  it('each side can use different year lookups for correct ordering', () => {
    // Simulates real scenario: source year has "Starter Camp", target year has "Starter Camp 1"
    // Each side's comparator uses its own year's date data
    const sourceByDate = (a: string, b: string) => {
      const dates: Record<string, string> = {
        'Starter Camp': '2025-06-08',
        'Session 2': '2025-06-15',
        'Session 4': '2025-07-27',
      }
      return (dates[a] ?? '').localeCompare(dates[b] ?? '')
    }
    const targetByDate = (a: string, b: string) => {
      const dates: Record<string, string> = {
        'Starter Camp 1': '2026-06-07',
        'Session 2': '2026-06-14',
        'Session 4': '2026-07-26',
      }
      return (dates[a] ?? '').localeCompare(dates[b] ?? '')
    }

    const input: SessionFlowItem[] = [
      {
        source: 'Session 4',
        target: 'Session 4',
        value: 20,
        source_cm_id: 1002,
        target_cm_id: 1002,
      },
      {
        source: 'Starter Camp',
        target: 'Starter Camp 1',
        value: 10,
        source_cm_id: 1000,
        target_cm_id: 1100,
      },
      {
        source: 'Session 2',
        target: 'Session 2',
        value: 30,
        source_cm_id: 1001,
        target_cm_id: 1001,
      },
    ]
    const result = sessionFlowToSankeyData(input, {
      source: sourceByDate,
      target: targetByDate,
    })
    expect(result).not.toBeNull()

    // Source sorted by 2025 dates: Starter Camp (Jun 8), Session 2 (Jun 15), Session 4 (Jul 27)
    expect(result!.nodes[0]!.name).toBe('Starter Camp (from)')
    expect(result!.nodes[1]!.name).toBe('Session 2 (from)')
    expect(result!.nodes[2]!.name).toBe('Session 4 (from)')
    // Target sorted by 2026 dates: Starter Camp 1 (Jun 7), Session 2 (Jun 14), Session 4 (Jul 26)
    expect(result!.nodes[3]!.name).toBe('Starter Camp 1 (to)')
    expect(result!.nodes[4]!.name).toBe('Session 2 (to)')
    expect(result!.nodes[5]!.name).toBe('Session 4 (to)')
  })

  it('links resolve correctly with separate comparators', () => {
    const input: SessionFlowItem[] = [
      {
        source: 'Session 3',
        target: 'Session 1',
        value: 10,
        source_cm_id: 1002,
        target_cm_id: 1000,
      },
      {
        source: 'Session 1',
        target: 'Session 3',
        value: 5,
        source_cm_id: 1000,
        target_cm_id: 1002,
      },
    ]
    const result = sessionFlowToSankeyData(input)
    expect(result).not.toBeNull()

    // Default name sort: sources=[Session 1(0), Session 3(1)], targets=[Session 1(2), Session 3(3)]
    expect(result!.nodes[0]!.name).toBe('Session 1 (from)')
    expect(result!.nodes[1]!.name).toBe('Session 3 (from)')
    expect(result!.nodes[2]!.name).toBe('Session 1 (to)')
    expect(result!.nodes[3]!.name).toBe('Session 3 (to)')

    const link1 = result!.links.find((l) => l.value === 10)
    expect(link1).toEqual({ source: 1, target: 2, value: 10 })

    const link2 = result!.links.find((l) => l.value === 5)
    expect(link2).toEqual({ source: 0, target: 3, value: 5 })
  })
})
