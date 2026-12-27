/**
 * Congregation coordinates for geographic map visualization.
 *
 * Bay Area Jewish congregations with coordinates.
 * Coverage: 57 congregations, the same list and points as
 * scripts/data/seed_congregation_coords.py (a Python test compares them).
 */

import type { LatLng } from './californiaGeo'

/**
 * Congregation coordinates mapping.
 * Key is canonical congregation name, value is [lat, lng].
 */
export const CONGREGATION_COORDS: Record<string, LatLng> = {
  'Beth Jacob Oakland': [37.8042, -122.2303],
  'Chabad of the East Bay': [37.8716, -122.2727],
  'Chochmat HaLev': [37.8537, -122.2635],
  'Congregation Am Tikvah': [37.7131, -122.4745],
  "Congregation B'nai Israel": [37.9101, -122.0652],
  "Congregation B'nai Israel Sacramento": [38.5465, -121.5086],
  "Congregation B'nai Shalom": [37.9101, -122.0652],
  "Congregation B'nai Tikvah": [37.9101, -122.0652],
  'Congregation Beth Am': [37.3927, -122.1454],
  'Congregation Beth Am Los Angeles': [34.0581, -118.3765],
  'Congregation Beth Ami': [38.4435, -122.6659],
  'Congregation Beth David': [37.2924, -122.018],
  'Congregation Beth El': [37.884, -122.2667],
  'Congregation Beth Israel': [37.8661, -122.2779],
  'Congregation Beth Jacob': [37.4572, -122.2411],
  'Congregation Beth Shalom Sacramento': [38.61, -121.3452],
  'Congregation Beth Sholom': [37.783, -122.4681],
  'Congregation Emanu-El': [37.7874, -122.4597],
  'Congregation Emeth': [37.134, -121.6582],
  'Congregation Etz Chayim': [37.4112, -122.112],
  'Congregation Kol Emeth': [37.3965, -122.1328],
  'Congregation Kol Shofar': [37.9249, -122.5339],
  'Congregation Ner Shalom': [38.3278, -122.7064],
  'Congregation Ner Tamid': [37.7488, -122.479],
  'Congregation Netivot Shalom': [37.8716, -122.2727],
  'Congregation Rodef Sholom': [37.9735, -122.5311],
  "Congregation Sha'ar Zahav": [37.7606, -122.4269],
  'Congregation Sherith Israel': [37.7885, -122.4285],
  'Congregation Shir Hadash': [37.2358, -121.9624],
  'Congregation Shomrei Torah': [38.4327, -122.6908],
  'Congregation Sinai': [37.2973, -121.9106],
  IKAR: [34.0522, -118.2437],
  'Keddem Congregation': [37.455, -122.173],
  'Kehilla Community Synagogue': [37.8202, -122.2438],
  'Kehillat Israel': [34.0489, -118.5345],
  'Marin Jewish Community Center': [37.94, -122.52],
  'Or Chadash': [37.6624, -121.8747],
  'Or Shalom Jewish Community': [37.747, -122.453],
  'Peninsula Sinai Congregation': [37.5408, -122.2722],
  'Peninsula Temple Beth El': [37.5467, -122.3226],
  'Peninsula Temple Sholom': [37.5841, -122.3661],
  'Stephen Wise Temple': [34.0903, -118.4643],
  'Temple Beth Abraham': [37.8044, -122.2712],
  'Temple Beth Am': [34.0581, -118.3765],
  'Temple Beth El Aptos': [36.9909, -121.9298],
  'Temple Beth Hillel': [37.9769, -122.3146],
  'Temple Beth Sholom': [37.2938, -121.8747],
  'Temple Emanu-El San Jose': [37.3403, -121.9205],
  'Temple Isaiah': [37.8888, -122.1364],
  'Temple Isaiah Los Angeles': [34.0479, -118.415],
  'Temple Israel': [37.7378, -122.2421],
  'Temple Israel of Hollywood': [34.1013, -118.3492],
  'Temple Sinai': [37.8167, -122.2643],
  'Temple of the Arts': [34.0522, -118.2437],
  'The Kitchen': [37.7749, -122.4194],
  'Tri-Valley Cultural Jews': [37.6624, -121.8747],
  'Wilshire Boulevard Temple': [34.0579, -118.311],
}

/** Case-insensitive lookup cache (built once on first use). */
let _lowerCache: Map<string, LatLng> | null = null

function getLowerCache(): Map<string, LatLng> {
  _lowerCache ??= new Map(Object.entries(CONGREGATION_COORDS).map(([k, v]) => [k.toLowerCase(), v]))
  return _lowerCache
}

/**
 * Get coordinates for a congregation by name (case-insensitive).
 *
 * @param name - Congregation name to look up
 * @returns [lat, lng] pair or undefined if not found
 */
export function getCongregationCoords(name: string): LatLng | undefined {
  const direct = CONGREGATION_COORDS[name]
  if (direct) return direct

  return getLowerCache().get(name.toLowerCase())
}
