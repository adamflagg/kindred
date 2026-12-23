/** A 2027-style season for the Programs and costs card: long CampMinder names, Adult Reg sessions, one unfiled session. */
import type { CatalogSession } from '../../../../hooks/camperships/useAidSessionCatalog'
import type { ApiAidGroup } from '../../../../types/api-types'
import type { ProgramsCostsDoc, SeasonPrice } from './programsCostsModel'

const s = (
  cmId: number,
  name: string,
  startDate: string,
  endDate: string,
  type: string,
  parentId = 0
): CatalogSession => ({ cmId, name, startDate, endDate, sortOrder: 0, type, parentId })

export const SEASON: readonly CatalogSession[] = [
  s(1002101, 'Session 2', '2027-06-20', '2027-07-04', 'main'),
  s(1002102, 'Quest H20', '2027-07-05', '2027-07-25', 'quest'),
  s(1002103, 'Counselor In-Training', '2027-06-20', '2027-07-18', 'scit'),
  s(1002104, 'Specialist In-Training', '2027-06-20', '2027-07-18', 'scit'),
  s(1002501, "Camp's B*Mitzvah Program Year 1 - East Bay", '2027-01-10', '2027-05-10', 'bmitzvah'),
  s(1002201, 'Family Camp 1: Memorial Day Weekend', '2027-05-28', '2027-05-31', 'family'),
  s(1002202, 'Family Camp 2: Keshet LGBTQ+ Family Camp', '2027-08-19', '2027-08-22', 'family'),
  s(1002203, 'Family Camp 3', '2027-08-26', '2027-08-29', 'family'),
  s(1002204, 'Prospective Families Weekend', '2027-09-30', '2027-10-02', 'family'),
  s(1002301, 'Adult Reg: Family Camp 1 (Memorial Day Weekend)', '2027-05-28', '2027-05-31', 'family_adult', 1002201), // prettier-ignore
  s(1002302, 'Adult Reg: Family Camp 2 (Keshet LGBTQ Weekend)', '2027-08-19', '2027-08-22', 'family_adult', 1002202), // prettier-ignore
  s(1002303, 'Adult Reg: Family Camp 3', '2027-08-26', '2027-08-29', 'family_adult', 1002203),
  s(1002309, 'Adult Reg: Lakeside Weekend', '2027-10-08', '2027-10-10', 'family_adult'),
  s(1002401, "Women's Weekend", '2027-10-14', '2027-10-17', 'adult'),
  s(1002402, 'Winter Service Weekend', '2027-12-17', '2027-12-19', 'adult'),
  s(1002901, 'Hebrew 1 - Wednesdays at 4pm', '2027-01-06', '2027-05-26', 'hebrew'),
  s(1002902, 'Hebrew 1 - Wednesdays at 5:00pm', '2027-01-06', '2027-05-26', 'hebrew'),
  s(1002903, 'Staff Kids at Camp', '2027-06-20', '2027-08-15', 'other'),
]

export const SEASON_GROUPS: readonly ApiAidGroup[] = [
  { pool: 'camp_pool', label: 'Camp & Quest', equity_class: 'summer' },
  { pool: 'school_pool', label: 'School', equity_class: 'school' },
  { pool: 'weekend_pool', label: 'Weekend Programs', equity_class: 'family' },
]

/** Winter Service Weekend is in no program; Adult Reg: Family Camp 3 is listed nowhere, so it follows its weekend. */
export function seasonDoc(): ProgramsCostsDoc {
  const open = { cost_source: 'catalog' as const, table_from_equity_class: true }
  return {
    pools: {
      camp_pool: { label: 'Camp & Quest' },
      school_pool: { label: 'School' },
      weekend_pool: { label: 'Weekend Programs' },
    },
    programs: {
      summer: {
        ...open,
        label: 'Summer',
        session_cm_ids: [1002101, 1002102, 1002103, 1002104],
        budget_pool: 'camp_pool',
        equity_class: 'summer',
      },
      school: {
        ...open,
        label: 'School',
        session_cm_ids: [1002501],
        budget_pool: 'school_pool',
        equity_class: 'school',
      },
      family_camp: {
        ...open,
        label: 'Family Camp',
        session_cm_ids: [1002201, 1002202, 1002203, 1002204],
        budget_pool: 'weekend_pool',
        cost_source: 'per_person',
        equity_class: 'family',
      },
      womens_weekend: {
        ...open,
        label: "Women's Weekend",
        session_cm_ids: [1002401, 1002301, 1002302, 1002309],
        budget_pool: 'weekend_pool',
        equity_class: 'family',
      },
      not_aided: {
        label: 'Not open to aid',
        session_cm_ids: [1002901, 1002902, 1002903],
        budget_pool: null,
        cost_source: 'catalog',
        open_to_aid: false,
        equity_class: null,
      },
    },
    cost: {
      tuition: { '1002101': '4000.0', '1002301': '500' },
      family_rates: [{ session_cm_id: 1002201, standard: '500', infant: '75' }],
      not_running_session_cm_ids: [1002203, 1002303],
      infant_age_cutoff_months: null,
    },
  }
}

const catalog = (cm_id: number, price: number): SeasonPrice => ({
  cm_id,
  price,
  family_rate_standard: null,
  family_rate_infant: null,
})
const perPerson = (cm_id: number, standard: number, infant: number): SeasonPrice => ({
  cm_id,
  price: null,
  family_rate_standard: standard,
  family_rate_infant: infant,
})

/** An Adult Reg's price is its weekend's fee, as the server answers it; Adult Reg: Lakeside Weekend has no weekend. */
export const SEASON_PRICES: readonly SeasonPrice[] = [
  catalog(1002101, 4000),
  catalog(1002102, 6000),
  catalog(1002103, 6500),
  catalog(1002104, 6500),
  catalog(1002501, 2400),
  perPerson(1002201, 500, 75),
  perPerson(1002202, 500, 75),
  perPerson(1002203, 500, 75),
  perPerson(1002204, 500, 75),
  catalog(1002301, 500),
  catalog(1002302, 500),
  catalog(1002303, 500),
  catalog(1002309, 480),
  catalog(1002401, 550),
]
