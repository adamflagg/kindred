/** Manage › Registration is one card in the kit's 26px controls (MTG-1030-09). */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>('../../components/admin/season/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const source = (file: string) => SOURCES[`../../components/admin/season/${file}`] ?? ''

describe('Manage › Registration', () => {
  it.each(['SeasonSetupCard.tsx', 'CopyPanel.tsx'])(
    '%s draws its actions with KIT_BTN and KIT_BTN2',
    (file) => {
      expect(source(file)).toContain('KIT_BTN}')
      expect(source(file)).toContain('KIT_BTN2')
    }
  )

  it('every number is a NumberBox and every grade a Picker', () => {
    expect(source('SessionColumns.tsx')).toContain('<NumberBox')
    expect(source('SessionColumns.tsx')).toContain('<Picker')
    for (const file of ['SeasonSetupCard.tsx', 'SessionColumns.tsx'])
      expect(source(file)).not.toMatch(/type="number"|KIT_FIELD\b|NativeSelect/)
  })
})
