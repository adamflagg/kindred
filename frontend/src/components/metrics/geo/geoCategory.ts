/**
 * Geo category types shared by the metrics geo components.
 */

export type GeoCategory = 'city' | 'school' | 'synagogue'

/** Extended category type that includes region for detail lists and layer toggles */
export type GeoCategoryExtended = GeoCategory | 'region'
