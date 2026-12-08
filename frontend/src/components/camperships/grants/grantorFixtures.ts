/**
 * Grantor directory fixtures (slice 3), invented: "Grantor A–F": the outside funds the commitment
 * picker lists. Grantor C pays last; Grantor F is retired. Ids and keys are made up; no real
 * funder is named.
 */
import type { ApiAidGrantor, ApiAidGrantors } from '../../../types/api-types'

export function grantor(
  over: Partial<ApiAidGrantor> & Pick<ApiAidGrantor, 'key' | 'name'>
): ApiAidGrantor {
  return {
    pays_after_camp_aid: false,
    retired_at: '',
    descriptions: [],
    season: null,
    ...over,
  }
}

export const GRANTOR_A = grantor({
  key: 'grantor_a',
  name: 'Grantor A',
  descriptions: [
    {
      source_id: 'srcgrantora0003',
      description_key: 'keygrantora0003',
      description: 'Grantor A grant',
    },
  ],
})
export const GRANTOR_C = grantor({
  key: 'grantor_c',
  name: 'Grantor C',
  pays_after_camp_aid: true,
  descriptions: [
    {
      source_id: 'srcgrantorc0004',
      description_key: 'keygrantorc0004',
      description: 'Grantor C full-ride program',
    },
  ],
})
export const GRANTOR_E = grantor({ key: 'grantor_e', name: 'Grantor E' })
export const GRANTOR_F_RETIRED = grantor({
  key: 'grantor_f',
  name: 'Grantor F',
  retired_at: '2026-10-03',
})

export const GRANTORS: ApiAidGrantors = { grantors: [GRANTOR_A, GRANTOR_C, GRANTOR_E] }
export const GRANTORS_ALL: ApiAidGrantors = {
  grantors: [...GRANTORS.grantors, GRANTOR_F_RETIRED],
}
