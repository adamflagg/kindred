/**
 * Geo category types and words shared by the metrics geo components.
 */

export type GeoCategory = 'city' | 'school' | 'synagogue'

/** Extended category type that includes region for detail lists and layer toggles */
export type GeoCategoryExtended = GeoCategory | 'region'

/** Every category, in the order the page lists them. */
export const GEO_CATEGORIES = ['city', 'school', 'synagogue', 'region'] as const

export const CATEGORY_LABELS: Record<GeoCategoryExtended, string> = {
  city: 'City',
  school: 'School',
  synagogue: 'Synagogue',
  region: 'Region',
}

export const CATEGORY_PLURALS: Record<GeoCategoryExtended, string> = {
  city: 'Cities',
  school: 'Schools',
  synagogue: 'Synagogues',
  region: 'Regions',
}
