import { Building2, School, Landmark } from 'lucide-react'
import type { ChipTone } from '../../kit/chipLooks'

export type GeoCategory = 'city' | 'school' | 'congregation'

export const GEO_CATEGORIES: GeoCategory[] = ['city', 'school', 'congregation']

/** Map source key to display label. */
export function sourceLabel(source: string): string {
  switch (source) {
    case 'nces':
      return 'NCES'
    case 'pss':
      return 'PSS'
    case 'simplemaps':
      return 'SimpleMaps'
    case 'curated':
      return 'Curated'
    case 'suggested':
      return 'Suggested'
    case 'manual':
      return 'Manual'
    case 'verified':
      return 'Verified'
    default:
      return source
  }
}

/** Map source key to the chip tone its badge wears (earthy palette). */
export function geoSourceTone(source: string): ChipTone {
  switch (source) {
    case 'nces':
    case 'pss':
      return 'forest-100.forest-700.d-forest-800.forest-300'
    case 'simplemaps':
      return 'blue-100.blue-700.d-blue-900.blue-300'
    case 'suggested':
      return 'amber-100.amber-700.d-amber-900.amber-300'
    case 'curated':
      return 'purple-100.purple-700.d-purple-900.purple-300'
    case 'manual':
      return 'stone-100.stone-700.d-stone-800.stone-300'
    case 'verified':
      return 'green-100.green-700.d-green-900.green-300'
    default:
      return 'gray-100.gray-700.d-gray-800.gray-300'
  }
}

/** Sub-tab slugs — paths are relative, resolved at render time via geoBasePath(). */
export const SUB_TABS = [
  { id: 'cities', label: 'Cities', slug: 'cities', icon: Building2 },
  { id: 'schools', label: 'Schools', slug: 'schools', icon: School },
  { id: 'congregations', label: 'Congregations', slug: 'congregations', icon: Landmark },
] as const

/** Detect base path from current URL (works under /admin/geo or /manage/geo). */
export function geoBasePath(pathname: string): string {
  const match = pathname.match(/^(\/(?:admin|manage)\/geo)/)
  return match?.[1] ?? '/manage/geo'
}

/** Map sub-tab id to API category value */
export const SUB_TAB_TO_CATEGORY: Record<string, GeoCategory> = {
  cities: 'city',
  schools: 'school',
  congregations: 'congregation',
}

/** Format location display: "City, ST" for US, "City, Country" for non-US. */
export function formatLocation(
  city?: string,
  state?: string,
  country?: string,
  fallbackName?: string
): string {
  if (country && !['US', 'USA', ''].includes(country)) {
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentional || to fall through on empty string
    return `${city || fallbackName || ''}, ${country}`.replace(/^, /, '')
  }
  return [city, state].filter(Boolean).join(', ')
}

export function getActiveSubTab(pathname: string): string {
  const base = geoBasePath(pathname)
  for (const tab of SUB_TABS) {
    if (pathname.startsWith(`${base}/${tab.slug}`)) return tab.id
  }
  return 'cities'
}
