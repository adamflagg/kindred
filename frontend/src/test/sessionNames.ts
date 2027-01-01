import { setSessionNames, type SessionNamesRow } from '../utils/sessionNameBook'

type Given = readonly [short: string, tiny?: string]

/** The names staff gave the made-up sessions the page tests list; one that is not here reads as CampMinder's. */
const GIVEN: Readonly<Record<string, Given>> = {
  'Session 1': ['Session 1', 'S1'],
  'Session 2': ['Session 2', 'S2'],
  'Session 3': ['Session 3', 'S3'],
  'Session 3a': ['Session 3a', 'S3a'],
  'Session 4': ['Session 4', 'S4'],
  'Starter Camp 1': ['Starter Camp 1', '1'],
  'Starter Camp 2': ['Starter Camp 2', '2'],
  'AG Session 1': ['AG 1'],
  'AG Session 2': ['AG 2'],
  'AG Session 3': ['AG 3'],
  // Two cabins share "AG 2", so neither has a tiny name
  'All-Gender Cabin-Session 2 (5th & 6th grades)': ['AG 2 (5-6)'],
  'All-Gender Cabin-Session 2 (7th & 8th grades)': ['AG 2 (7-8)'],
  'All-Gender Cabin-Session 2 (7th - 9th grades)': ['AG 2 (7-9)'],
  'All-Gender Cabin-Session 3 (9th & 10th grades)': ['AG 3 (9-10)'],
  'All-Gender Session 2 (7th & 8th grades)': ['AG 2 (7-8)'],
  'Teen Leadership Institute': ['Teen Leadership Institute', 'TLI'],
  'Teen Winter Retreat': ['Teen Winter Retreat', 'TWR'],
  'B*Mitzvah Program Year 2 - East Bay': ['B*Mitzvah Y2 East Bay', 'BM2 EB'],
  'B*Mitzvah Program Year 2 - San Francisco': ['B*Mitzvah Y2 San Francisco', 'BM2 SF'],
  'B*Mitzvah Year 1 East Bay': ['B*Mitzvah Y1 East Bay', 'BM1 EB'],
  'B*Mitzvah Year 2 East Bay': ['B*Mitzvah Y2 East Bay', 'BM2 EB'],
  "Camp's B*Mitzvah Program Year 1 - East Bay": ['B*Mitzvah Y1 East Bay', 'BM1 EB'],
  'Hebrew 1 - Wednesdays at 4pm': ['Hebrew 1 · Wed 4pm', 'Heb 1'],
  'Hebrew 1 - Wednesdays at 5:00pm': ['Hebrew 1 · Wed 5:00pm', 'Heb 1'],
  'Hebrew 2 - Wednesdays at 4pm': ['Hebrew 2 · Wed 4pm', 'Heb 2'],
  'Ready, Set, Camp': ['Ready, Set, Camp', 'RSC'],
  'Spring Family Camp': ['Family Camp 1', 'FC1'],
  'Winter Family Camp': ['Winter Family Camp', 'WFC'],
  'JFAM Winter Family Camp': ['Winter Family Camp', 'WFC'],
  'Family Camp 1': ['Family Camp 1', 'FC1'],
  'Family Camp 1: Autumn Weekend': ['Family Camp 1', 'FC1'],
  'Family Camp 1: Fall Weekend': ['Family Camp 1', 'FC1'],
  'Family Camp 1: Memorial Day Weekend': ['Family Camp 1', 'FC1'],
  'Family Camp 1: Spring Weekend': ['Family Camp 1', 'FC1'],
  'Family Camp 2': ['Family Camp 2', 'FC2'],
  'Family Camp 2: Fall Harvest Weekend': ['Family Camp 2', 'FC2'],
  'Family Camp 2: Fall Weekend': ['Family Camp 2', 'FC2'],
  'Family Camp 2: Pride': ['Family Camp 2', 'FC2'],
  'Family Camp 2: Pride LGBTQ+ Family Camp': ['Family Camp 2', 'FC2'],
  'Family Camp 2: Spring Weekend': ['Family Camp 2', 'FC2'],
  'Family Camp 3': ['Family Camp 3', 'FC3'],
  'Family Camp 3: Cabin Weekend': ['Family Camp 3', 'FC3'],
  'Family Camp 3: Young Families Weekend (w/ kids 10 and under)': ['Family Camp 3', 'FC3'],
  'Family Camp 4': ['Family Camp 4', 'FC4'],
  'Family Camp 4: Labor Day Weekend': ['Family Camp 4', 'FC4'],
  'Family Camp 4: Labor Day Weekend (w/ kids 10 and under)': ['Family Camp 4', 'FC4'],
  'Family Camp 4: Riverside Weekend': ['Family Camp 4', 'FC4'],
  'Family Camp 5': ['Family Camp 5', 'FC5'],
  'Family Camp 5: Labor Day Weekend': ['Family Camp 5', 'FC5'],
  'Family Camp 6': ['Family Camp 6', 'FC6'],
  'Family Camp 7: Autumn Weekend': ['Family Camp 7', 'FC7'],
  'Family Camp 8: JFAM Weekend w/ Cityside JCC (w/ kids 10 and under)': ['Family Camp 8', 'FC8'],
  'Family Camp 8: Sprouts Weekend w/ Cityside JCC (w/ kids 10 and under)': ['Family Camp 8', 'FC8'],
  'Family Camp 9: Harvest': ['Family Camp 9', 'FC9'],
  'Family Camp 9: Lanterns': ['Family Camp 9', 'FC9'],
  'Family Camp 9: Spring Weekend': ['Family Camp 9', 'FC9'],
  'Family Camp 9: Winter Weekend': ['Family Camp 9', 'FC9'],
  "Men's Weekend (3 nights)": ["Men's Weekend", 'MW'],
  "Men's Weekend: Lake": ["Men's Weekend", 'MW'],
  "Women's Weekend": ["Women's Weekend", 'WW'],
  "Women's Weekend (3 nights)": ["Women's Weekend", 'WW'],
  "Women's Weekend: Spring": ["Women's Weekend", 'WW'],
}

/** An Adult Reg session reads by its weekend's names, which its record points to. */
const ADULT_REGS: Readonly<Record<string, Given>> = {
  'Adult Reg: Family Camp 1': ['Family Camp 1', 'FC1'],
  'Adult Reg: Family Camp 1 (Memorial Day Weekend)': ['Family Camp 1', 'FC1'],
  'Adult Reg: Family Camp 2 (Pride LGBTQ Weekend)': ['Family Camp 2', 'FC2'],
  'Adult Reg: Family Camp 3': ['Family Camp 3', 'FC3'],
  'Adult Reg: Family Camp 4 (Labor Day Weekend)': ['Family Camp 4', 'FC4'],
  'Adult Reg: Family Camp 6': ['Family Camp 6', 'FC6'],
  'Adult Reg: Family Camp 9': ['Family Camp 9', 'FC9'],
  'Adult Reg: Family Weekend 1': ['Family Weekend 1'],
  'Adult Reg: Family Weekend 1 (new)': ['Family Weekend 1'],
  'Adult Reg: Family Weekend 9': ['Family Weekend 9'],
  'Adult Reg: Lakeside Weekend': ['Lakeside Weekend'],
}

const SEASONS = Array.from({ length: 13 }, (_, i) => 2017 + i)

/** Gives the made-up sessions their names in every season, as `SessionNamesGate` does before a page draws. `more` adds
 * a test's own, or takes one's names away (`['']`). */
export function storeSessionNames(more: Readonly<Record<string, Given>> = {}): void {
  let id = 9_300_000
  const row = (name: string, session_type: string, [short, tiny = '']: Given, parent_id = 0) => ({
    cm_id: ++id,
    name,
    session_type,
    parent_id,
    short_name: short,
    tiny_name: tiny,
  })
  const rows = [
    ...Object.entries({ ...GIVEN, ...more }).map(([name, given]) => row(name, 'other', given)),
    ...Object.entries(ADULT_REGS).flatMap(([name, given]) => {
      const weekend = row(`The weekend of ${name}`, 'family', given)
      return [weekend, row(name, 'family_adult', [''], weekend.cm_id)]
    }),
  ]
  setSessionNames(SEASONS.flatMap((year): SessionNamesRow[] => rows.map((r) => ({ ...r, year }))))
}
