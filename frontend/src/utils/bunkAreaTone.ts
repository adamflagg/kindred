import type { ChipTone } from '../kit/chipLooks'

/** A cabin chip's colour, by the part of camp in its name: boys, girls, all-gender, anything else. */
export function bunkAreaTone(bunkName: string | undefined): ChipTone | undefined {
  if (!bunkName) return undefined
  if (bunkName.startsWith('B-')) return 'sky'
  if (bunkName.startsWith('G-')) return 'pink'
  if (bunkName.startsWith('AG-')) return 'purple'
  return 'stone'
}
