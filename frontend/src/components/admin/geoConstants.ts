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
      return 'ok'
    case 'simplemaps':
      return 'sky'
    case 'suggested':
      return 'amber'
    case 'curated':
      return 'purple'
    case 'manual':
      return 'stone'
    case 'verified':
      return 'ok'
    default:
      return 'stone'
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
