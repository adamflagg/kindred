/** C2, 2026-12-22: Manage › Registration draws one set of fields and buttons, the kit's, on all three cards. */
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>('../../components/admin/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const source = (file: string) => SOURCES[`../../components/admin/${file}`] ?? ''

describe('Manage › Registration', () => {
  it.each([
    'PopulateFromPreviousYear.tsx',
    'RegistrationDatesConfig.tsx',
    'SessionConfigTable.tsx',
  ])('%s draws its actions with KIT_BTN', (file) => {
    expect(source(file)).toContain('KIT_BTN')
    expect(source(file)).not.toMatch(/BUTTON_LOOK\.forestSave/)
  })

  it('the number boxes are KIT_NUM_FIELD', () => {
    expect(source('SessionConfigTable.tsx').match(/KIT_NUM_FIELD\}/g)).toHaveLength(4)
    expect(source('SessionConfigTable.tsx')).not.toContain('KIT_FIELD_LOOKS.admin')
  })
})
