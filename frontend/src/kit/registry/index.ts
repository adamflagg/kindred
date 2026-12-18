import type { KitFamily } from './families'
import type { KitEntry, RegistryFile } from './types'
import * as seed from './seed'
import * as tabs from './tabs'
import * as tiles from './tiles'
import * as chips from './chips'
import * as tables from './tables'
import * as pickers from './pickers'
import * as toolbars from './toolbars'
import * as states from './states'
import * as overlays from './overlays'
import * as forms from './forms'
import * as chrome from './chrome'
import * as charts from './charts'
import * as coveredSweep from './covered-sweep'
import * as other from './other'
import * as aidUnfold from './aid-unfold'

export const KIT_REGISTRY_FILES: Readonly<Record<string, RegistryFile>> = {
  'kit/registry/seed.tsx': seed,
  'kit/registry/tabs.tsx': tabs,
  'kit/registry/tiles.tsx': tiles,
  'kit/registry/chips.tsx': chips,
  'kit/registry/tables.tsx': tables,
  'kit/registry/pickers.tsx': pickers,
  'kit/registry/toolbars.tsx': toolbars,
  'kit/registry/states.tsx': states,
  'kit/registry/overlays.tsx': overlays,
  'kit/registry/forms.tsx': forms,
  'kit/registry/chrome.tsx': chrome,
  'kit/registry/charts.tsx': charts,
  'kit/registry/covered-sweep.tsx': coveredSweep,
  'kit/registry/other.tsx': other,
  'kit/registry/aid-unfold.tsx': aidUnfold,
}

export const KIT_REGISTRY: KitEntry[] = Object.values(KIT_REGISTRY_FILES).flatMap((f) => [
  ...f.entries,
])

export const CAPTURED_FAMILIES: readonly KitFamily[] = Object.values(KIT_REGISTRY_FILES).flatMap(
  (f) => [...f.captured]
)

/** Exports with at least one provisional entry. */
export function provisionalExports(entries: readonly KitEntry[]): ReadonlySet<string> {
  return new Set(entries.filter((e) => e.status === 'provisional').map((e) => e.export))
}

export const PROVISIONAL_EXPORTS: ReadonlySet<string> = provisionalExports(KIT_REGISTRY)

export { KIT_FAMILIES, type KitFamily } from './families'
export type { KitEntry, RegistryFile } from './types'
