/** Two paths of the session lineage explorer that each have one home. Read from the source, so a frontend-only PR sees it. */
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import helpKeys from '../help/helpKeys.json'
import { LINEAGE_ROUTE } from './lineageRoute'
import { MANAGE_TABS } from './manageTabs'

const SRC = resolve(__dirname, '..')

/** Every source file under src that is no test and no generated type, by its path. */
function naming(words: string): string[] {
  return (readdirSync(SRC, { recursive: true }) as string[])
    .filter((path) => /\.(ts|tsx|json|css)$/.test(path) && !/\.test\.tsx?$/.test(path))
    .filter((path) => !path.includes('api-generated'))
    .filter((path) => readFileSync(join(SRC, path), 'utf-8').includes(words))
    .sort()
}

describe('the session lineage paths', () => {
  it('writes the route in one place, besides the help list', () => {
    expect(naming(LINEAGE_ROUTE)).toEqual(['config/lineageRoute.ts', 'help/helpKeys.json'])
  })

  it('is the path of the tab, of its help key and of the permission screen', () => {
    expect(MANAGE_TABS.find((tab) => tab.id === 'lineage')?.path).toBe(LINEAGE_ROUTE)
    expect(helpKeys.find((entry) => entry.key === 'manage.lineage')?.path).toBe(LINEAGE_ROUTE)
    const permissions = readFileSync(resolve(SRC, '../../bunking/rbac/permissions.py'), 'utf-8')
    expect(permissions).toContain(`Screen("Manage › Session Lineage", "${LINEAGE_ROUTE}")`)
  })

  it('lets only hooks/lineage/ call the save, which is safe only on a server that keeps edits', () => {
    const callers = naming('lineage/rows')
    expect(callers).toEqual(['hooks/lineage/lineageCalls.ts'])
  })
})
