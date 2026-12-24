/**
 * Fictional families for the Past seasons tab (#3526; tests/fixtures/fictional_people.json; every figure invented):
 * the shapes `GET household-page/{year}/{household}/past-seasons` answers.
 */
import type {
  ApiAidPastAcross,
  ApiAidPastCamper,
  ApiAidPastFigures,
  ApiAidPastSeason,
  ApiAidPastSeasons,
  ApiAidPastSession,
} from '../../../types/api-types'

type Rounds = ApiAidPastFigures['rounds']

/** A line's figures as the server works them out; the shares are given, never computed here. */
export function figures(
  price: number | null,
  asked: number | null,
  camp: number | null,
  outside: number | null,
  shares: readonly [number, number, number] | null,
  rounds: Rounds = null
): ApiAidPastFigures {
  const known = price !== null && camp !== null && outside !== null
  return {
    price,
    asked,
    rounds,
    camp,
    outside,
    family_share: known ? Math.max(0, price - camp - outside) : null,
    over_price: known ? Math.max(0, camp + outside - price) : 0,
    shares: shares === null ? null : { camp: shares[0], outside: shares[1], family: shares[2] },
  }
}

export function stay(
  name: string,
  nights: number | null,
  price: number | null,
  over: Partial<ApiAidPastSession> = {}
): ApiAidPastSession {
  return {
    session_cm_id: 700000 + name.length,
    name,
    session_type: name.startsWith('Family Camp') ? 'family' : 'main',
    nights,
    price,
    price_missing: price === null ? 'no_fee_billed' : null,
    ...over,
  }
}

export function camper(
  person: number,
  firstName: string,
  sessions: ApiAidPastSession[],
  money: ApiAidPastFigures,
  over: Partial<ApiAidPastCamper> = {}
): ApiAidPastCamper {
  return {
    person_cm_id: person,
    first_name: firstName,
    last_name: person === 0 ? '' : 'Thornquist',
    sessions,
    split_recorded: true,
    ...money,
    ...over,
  }
}

export function season(
  year: number,
  campers: ApiAidPastCamper[],
  totals: ApiAidPastFigures,
  over: Partial<ApiAidPastSeason> = {}
): ApiAidPastSeason {
  return { year, so_far: false, kind: 'here', totals, campers, ...over }
}

export const away = (year: number, over: Partial<ApiAidPastSeason> = {}): ApiAidPastSeason => ({
  year,
  so_far: false,
  kind: 'away',
  totals: null,
  campers: [],
  ...over,
})

/** A season of one camper: its total is that camper's line. */
const alone = (year: number, only: ApiAidPastCamper, over: Partial<ApiAidPastSeason> = {}) =>
  season(
    year,
    [only],
    {
      price: only.price,
      asked: only.asked,
      rounds: only.rounds,
      camp: only.camp,
      outside: only.outside,
      family_share: only.family_share,
      over_price: only.over_price ?? 0,
      shares: only.shares,
    },
    over
  )

export function pastSeasons(over: Partial<ApiAidPastSeasons> = {}): ApiAidPastSeasons {
  return {
    year: 2027,
    household_cm_id: 1000001,
    first_season: 2022,
    programs: [],
    across: [],
    undecided: [],
    ...over,
  }
}

const CLEMENTINE = 1000011
const BARNABY = 1000012

/** A camper added in 2026, a session that got shorter, a year away, and seasons whose rounds were never recorded. */
export const THORNQUIST = pastSeasons({
  programs: [
    {
      program: 'summer',
      seasons: [
        season(
          2027,
          [
            camper(
              CLEMENTINE,
              'Clementine',
              [stay('Session 2', 12, 5000, { nights_before: 19, nights_before_year: 2026 })],
              figures(5000, 2600, 2000, 0, [40, 0, 60], [2000, null, null])
            ),
            camper(
              BARNABY,
              'Barnaby',
              [stay('Session 2', 12, 5000, { nights_before: 19, nights_before_year: 2026 })],
              figures(5000, 2600, 2000, 0, [40, 0, 60], [2000, null, null])
            ),
          ],
          figures(10000, 5200, 4000, 0, [40, 0, 60], [4000, null, null]),
          { so_far: true }
        ),
        season(
          2026,
          [
            camper(
              CLEMENTINE,
              'Clementine',
              [stay('Session 2', 19, 6690)],
              figures(6690, 3500, 3200, 500, [48, 7, 45], [2400, 500, 300])
            ),
            camper(
              BARNABY,
              'Barnaby',
              [stay('Taste of Camp 1', 5, 2180)],
              figures(2180, 1100, 850, 0, [39, 0, 61], [850, null, null])
            ),
          ],
          figures(8870, 4600, 4050, 500, [46, 6, 48], [3250, 500, 300]),
          { campers_before: { year: 2025, count: 1, added: ['Barnaby'], back: [], gone: [] } }
        ),
        alone(
          2025,
          camper(
            CLEMENTINE,
            'Clementine',
            [stay('Session 3', 19, 6480)],
            figures(6480, 3500, 3200, 500, [49, 8, 43])
          )
        ),
        away(2024),
        alone(
          2023,
          camper(
            CLEMENTINE,
            'Clementine',
            [stay('Taste of Camp', 5, 1950, { nights_before: 4, nights_before_year: 2022 })],
            figures(1950, 1200, 1000, 0, [51, 0, 49])
          ),
          { aid_without_program: 1000 }
        ),
        alone(
          2022,
          camper(
            CLEMENTINE,
            'Clementine',
            [stay('Taste of Camp', 4, 1790)],
            figures(1790, 1000, 800, 0, [45, 0, 55])
          )
        ),
      ],
    },
  ],
})

const BRUNO = 1000021
const TAMSIN = 1000022
const weekend = (nights: number, price: number, people: number) => [
  stay('Family Camp 4: Labor Day Weekend', nights, price, { people }),
]
const ACROSS_2025: ApiAidPastAcross = {
  year: 2025,
  so_far: false,
  programs: ['summer', 'family_camp'],
  aid_without_program: 5750,
  totals: figures(13840, 5800, 5000, 750, [36, 5, 59]),
}

/** Two programs, one year whose aid was posted with no program, and a season with no aid asked. */
export const MARCHETTI = pastSeasons({
  household_cm_id: 1000021,
  programs: [
    {
      program: 'summer',
      seasons: [
        season(
          2027,
          [
            camper(
              BRUNO,
              'Bruno',
              [stay('Session 3', 19, 6800)],
              figures(6800, 3000, 2380, 0, [35, 0, 65], [2380, null, null])
            ),
            camper(
              TAMSIN,
              'Tamsin',
              [stay('Session 4', 16, 6100)],
              figures(6100, 2500, 2135, 0, [35, 0, 65], [2135, null, null])
            ),
          ],
          figures(12900, 5500, 4515, 0, [35, 0, 65], [4515, null, null]),
          { so_far: true }
        ),
        season(
          2026,
          [
            camper(
              BRUNO,
              'Bruno',
              [stay('Session 3', 19, 6690)],
              figures(6690, 3000, 2500, 1000, [37, 15, 48], [2100, 400, null])
            ),
            camper(
              TAMSIN,
              'Tamsin',
              [stay('Session 2a', 12, 4690)],
              figures(4690, 2000, 1500, 0, [32, 0, 68], [1500, null, null])
            ),
          ],
          figures(11380, 5000, 4000, 1000, [35, 9, 56], [3600, 400, null])
        ),
        season(
          2025,
          [
            camper(
              BRUNO,
              'Bruno',
              [stay('Session 2', 19, 6480)],
              figures(6480, 3000, null, null, null),
              { split_recorded: false }
            ),
            camper(
              TAMSIN,
              'Tamsin',
              [stay('Session 2a', 12, 4500)],
              figures(4500, 1900, null, null, null),
              { split_recorded: false }
            ),
          ],
          figures(10980, 4900, null, null, null),
          { aid_under_across: true }
        ),
        season(
          2024,
          [
            camper(
              BRUNO,
              'Bruno',
              [stay('Session 2a', 12, 4310)],
              figures(4310, 2000, null, 0, null),
              {
                split_recorded: false,
              }
            ),
            camper(
              TAMSIN,
              'Tamsin',
              [stay('Taste of Camp', 5, 2015)],
              figures(2015, 900, null, 0, null),
              { split_recorded: false }
            ),
          ],
          figures(6325, 2900, 2400, 0, [38, 0, 62]),
          {
            campers_before: { year: 2023, count: 1, added: ['Tamsin'], back: [], gone: [] },
            camp_not_split: 2400,
          }
        ),
        alone(
          2023,
          camper(
            BRUNO,
            'Bruno',
            [stay('Taste of Camp', 5, 1950)],
            figures(1950, null, 0, 0, [0, 0, 100])
          )
        ),
        away(2022),
      ],
    },
    {
      program: 'family_camp',
      seasons: [
        alone(
          2027,
          camper(
            0,
            '',
            weekend(3, 3000, 5),
            figures(3000, 1000, null, 0, null, [null, null, null])
          ),
          { so_far: true }
        ),
        alone(
          2026,
          camper(
            0,
            '',
            weekend(3, 2950, 5),
            figures(2950, 1000, 600, 0, [20, 0, 80], [600, null, null])
          )
        ),
        alone(
          2025,
          camper(0, '', weekend(3, 2860, 5), figures(2860, 900, null, null, null), {
            split_recorded: false,
          }),
          { aid_under_across: true }
        ),
        away(2024),
        away(2023),
        alone(2022, camper(0, '', weekend(3, 2200, 4), figures(2200, 700, 450, 0, [20, 0, 80]))),
      ],
    },
  ],
  across: [ACROSS_2025],
})

/** A family's first season: nothing to compare. */
export const IGWE = pastSeasons({
  household_cm_id: 1000031,
  programs: [
    {
      program: 'summer',
      seasons: [
        alone(
          2027,
          camper(
            1000032,
            'Kwame',
            [stay('Session 4', 16, 6100)],
            figures(6100, 3000, 2745, 0, [45, 0, 55], [2745, null, null])
          ),
          { so_far: true }
        ),
      ],
    },
  ],
})
