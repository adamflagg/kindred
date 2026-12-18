import type { ReactNode } from 'react'
import type { KitFamily } from './families'

export interface KitEntry {
  /** '<family>.<kebab-name>', e.g. 'tile.geo' */
  id: string
  family: KitFamily
  /** Kit export name. */
  export: string
  /** Prop value, if this entry is a variant. */
  variant?: string
  status: 'final' | 'provisional'
  /** Repo paths captured from ('frontend/src/...'); [] for seed entries. */
  origin: string[]
  /** Ids of the closest entries, any family, or []. */
  nearest: string[]
  note: string
  specimen: () => ReactNode
}

export interface RegistryFile {
  readonly entries: readonly KitEntry[]
  readonly captured: readonly KitFamily[]
}
