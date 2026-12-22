import { describe, it, expect } from 'vitest'
import type { SessionForecast } from '../types/forecast'
import { sectionTotals } from '../test/forecastTotals'
import { buildForecastSections } from './forecastUtils'

/** Create a minimal SessionForecast with overrides */
function session(overrides: Partial<SessionForecast> = {}): SessionForecast {
  return {
    session_cm_id: 1001,
    session_name: 'Session 1',
    session_type: 'main',
    participant_goal: null,
    price: null,
    enrolled: 0,
    waitlisted: 0,
    pct_of_goal: null,
    prior_year_count: null,
    two_year_prior_count: null,
    participants_vs_budget: null,
    participants_vs_prior_year: null,
    budget_revenue: null,
    actual_revenue: null,
    revenue_delta: null,
    revenue_pct: null,
    enrolled_boys: null,
    enrolled_girls: null,
    ...overrides,
  }
}

const camp1 = session({ session_cm_id: 1001, session_name: 'Starter Camp', enrolled: 50 })
const camp2 = session({ session_cm_id: 1002, session_name: 'Session 2', enrolled: 80 })
const cabin = session({
  session_cm_id: 1021,
  session_name: 'AG 2',
  session_type: 'ag',
  parent_cm_id: 1002,
})
const quest = session({ session_cm_id: 2001, session_name: 'Quest 1', session_type: 'quest' })
const scit = session({ session_cm_id: 0, session_name: 'SCIT', session_type: 'scit' })
const tli = session({ session_cm_id: 0, session_name: 'TLI', session_type: 'tli' })

const sectionsOf = (rows: SessionForecast[]) =>
  buildForecastSections(rows, { section_totals: sectionTotals(rows) })

describe('buildForecastSections', () => {
  it('names the sections that hold a row, camp then quests then teens', () => {
    expect(sectionsOf([scit, tli, quest, camp1]).map((s) => [s.key, s.label])).toEqual([
      ['camp', 'At Camp'],
      ['quest', 'Quests'],
      ['teen', 'Teen Programs'],
    ])
    expect(sectionsOf([quest]).map((s) => s.key)).toEqual(['quest'])
    expect(sectionsOf([])).toEqual([])
  })

  it('puts each cabin with the session that counts it, and a cabin with none after the sessions', () => {
    const alone = session({ session_cm_id: 1031, session_name: 'AG 3', session_type: 'ag' })
    const [camp] = sectionsOf([alone, camp1, camp2, cabin])
    expect(
      camp!.groups.map((g) => [g.session.session_name, g.cabins.map((c) => c.session_name)])
    ).toEqual([
      ['Starter Camp', []],
      ['Session 2', ['AG 2']],
      ['AG 3', []],
    ])
  })

  it("keeps two teen programs apart though neither has a session's id", () => {
    const [teen] = sectionsOf([scit, tli])
    expect(teen!.groups.map((g) => [g.session.session_name, g.cabins])).toEqual([
      ['SCIT', []],
      ['TLI', []],
    ])
  })

  it("takes the server's total and the rows outside the sessions", () => {
    const outside = [{ kind: 'not_offered' as const, prior_year_count: 2 }]
    const total = session({ session_type: 'total', enrolled: 130, prior_year_count: 90 })
    const [camp] = buildForecastSections([camp1, camp2], {
      section_totals: { camp: total },
      outside_rows: { camp: outside },
    })
    expect(camp!.total).toBe(total)
    expect(camp!.outside).toBe(outside)
  })
})
