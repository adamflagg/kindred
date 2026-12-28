import { describe, expect, it } from 'vitest'
import type { ApiPermissionRegistry } from '../types/api-types'
import { nameProblem, permissionGroups, withPermissionNames } from './permissionNames'

const perm = (codename: string, area: string, short: string, label = short) => ({
  codename,
  area,
  short,
  label,
  description: '',
  screens: [],
})
const REG: ApiPermissionRegistry = {
  permissions: [
    perm('bunking.manage', 'Summer and Weekend', 'Bunking and housing'),
    perm('financial_aid.view', 'Camperships', 'Family detail', 'Camperships: family detail'),
    perm('financial_aid.casework', 'Camperships', 'Casework', 'Camperships: casework'),
    perm('sheets.export', 'Manage tools', 'Google Sheets export'),
  ],
  areas: ['Summer and Weekend', 'Camperships', 'Manage tools'],
  admin_only: ['Manage › Sync'],
  total: 4,
}
const named = (names: Record<string, string>) =>
  withPermissionNames(
    REG,
    Object.entries(names).map(([codename, name]) => ({ codename, name }))
  )
const entry = (reg: ReturnType<typeof named>, codename: string) =>
  reg.permissions.find((p) => p.codename === codename)!

describe('withPermissionNames', () => {
  it('puts the admin’s name in, keeps the code’s, and builds the longer form from it', () => {
    const reg = named({ 'financial_aid.view': 'Aid details', 'bunking.manage': 'Cabins' })
    expect(entry(reg, 'financial_aid.view')).toMatchObject({
      short: 'Aid details',
      label: 'Camperships: aid details',
      default_short: 'Family detail',
    })
    expect(entry(reg, 'bunking.manage')).toMatchObject({ short: 'Cabins', label: 'Cabins' })
  })
  it('keeps capitals that are not just the start of a sentence', () => {
    expect(entry(named({ 'financial_aid.view': 'ZIP detail' }), 'financial_aid.view').label).toBe(
      'Camperships: ZIP detail'
    )
  })
  it('a row with no name, or none at all, leaves the code’s names', () => {
    const reg = named({ 'financial_aid.view': '' })
    expect(entry(reg, 'financial_aid.view')).toMatchObject({
      short: 'Family detail',
      label: 'Camperships: family detail',
      default_short: 'Family detail',
    })
    expect(reg).toMatchObject({ areas: REG.areas, admin_only: REG.admin_only, total: 4 })
  })
})

describe('nameProblem', () => {
  const reg = named({ 'financial_aid.view': 'Aid details' })
  const problem = (text: string, codename = 'bunking.manage') =>
    nameProblem(text, codename, reg.permissions)

  it('refuses a blank', () => {
    expect(problem('   ')).toBe('A permission needs a name.')
  })
  it('refuses more than 40 letters, and says how many there are', () => {
    expect(problem('é'.repeat(40))).toBeNull()
    expect(problem('a'.repeat(43))).toBe('43 letters; 40 is the most.')
  })
  it('refuses a name another permission has, however it is typed', () => {
    expect(problem('  casework ')).toBe('Another permission is called “Casework”.')
    expect(problem('AID  details')).toBe('Another permission is called “Aid details”.')
  })
  it('refuses the default name of a renamed permission: the guide and Reset still use it', () => {
    expect(problem('Family detail')).toBe('“Family detail” is the default name of “Aid details”.')
  })
  it('lets a permission keep its own name, or take its own default back', () => {
    expect(problem('aid details', 'financial_aid.view')).toBeNull()
    expect(problem('Family detail', 'financial_aid.view')).toBeNull()
  })
})

describe('permissionGroups', () => {
  const ALL = ['bunking.manage', 'financial_aid.casework', 'financial_aid.view', 'sheets.export']
  it('lists them by area and by name, in the order of the Permissions tab', () => {
    expect(permissionGroups(ALL, named({ 'financial_aid.view': 'Aid details' }))).toEqual([
      {
        label: 'Summer and Weekend',
        permissions: [{ code: 'bunking.manage', name: 'Bunking and housing' }],
      },
      {
        label: 'Camperships',
        permissions: [
          { code: 'financial_aid.view', name: 'Aid details' },
          { code: 'financial_aid.casework', name: 'Casework' },
        ],
      },
      {
        label: 'Manage tools',
        permissions: [{ code: 'sheets.export', name: 'Google Sheets export' }],
      },
    ])
  })
  it('without the registry, lists the codes by family', () => {
    expect(permissionGroups(ALL, undefined)).toEqual([
      { label: 'bunking', permissions: [{ code: 'bunking.manage', name: 'bunking.manage' }] },
      {
        label: 'financial_aid',
        permissions: [
          { code: 'financial_aid.casework', name: 'casework' },
          { code: 'financial_aid.view', name: 'view' },
        ],
      },
      { label: 'sheets', permissions: [{ code: 'sheets.export', name: 'sheets.export' }] },
    ])
  })
})
