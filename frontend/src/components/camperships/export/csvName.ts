import { slugify } from '../../../utils/csvExport'

export interface AidCsvName {
  readonly surface: string
  readonly view?: string | undefined
  readonly filters?: readonly string[] | undefined
  readonly season: number
  readonly asOf?: string | null | undefined
}

export function aidCsvFilename({ surface, view, filters = [], season, asOf }: AidCsvName): string {
  const words = [surface, view, ...filters]
    .filter((word): word is string => typeof word === 'string')
    .map(slugify)
    .filter(Boolean)
  const parts = ['camperships', ...words, String(season), ...(asOf ? [`as-of-${asOf}`] : [])]
  return `${parts.join('-')}.csv`
}
