import { describe, expect, it } from 'vitest'
import {
  bucketCounts,
  bucketOf,
  canOpenUserDrawer,
  draftDiff,
  effectivePermissions,
  filterUsers,
  freshness,
  grantedVia,
  mergeDescriptions,
  overrideWriteFor,
  pageOf,
  permissionHolders,
  redundantRoles,
  roleEditImpact,
  roleHolders,
  rolesByUser,
  sortUsers,
  type OverrideRow,
  type RoleLike,
  type UserLike,
} from './usersPageModel'

const exec: RoleLike = {
  id: 'r-exec',
  slug: 'exec',
  name: 'Executive',
  permissions: ['bunking.manage', 'metrics.geo', 'users.manage'],
}
const bunking: RoleLike = {
  id: 'r-bunk',
  slug: 'bunking-staff',
  name: 'Bunking Staff',
  permissions: ['bunking.manage'],
}
const finance: RoleLike = {
  id: 'r-fin',
  slug: 'finance',
  name: 'Finance',
  permissions: ['financial_aid.view', 'sheets.export'],
}
const roles = [exec, bunking, finance]

const admin: UserLike = {
  id: 'u-admin',
  is_admin: true,
  name: 'Riley Sam',
  email: 'riley@example.com',
}
const emma: UserLike = { id: 'u-emma', name: 'Emma Johnson', email: 'emma@example.com' }
const liam: UserLike = { id: 'u-liam', name: 'Liam Garcia', email: 'liam@example.com' }
const olivia: UserLike = { id: 'u-olivia', name: 'Olivia Chen', email: 'olivia@example.com' }
const users = [admin, emma, liam, olivia]
const links = [
  { id: 'l1', user: 'u-emma', role: 'r-exec' },
  { id: 'l2', user: 'u-emma', role: 'r-bunk' },
  { id: 'l3', user: 'u-liam', role: 'r-bunk' },
  { id: 'l4', user: 'u-admin', role: 'r-exec' },
  { id: 'l5', user: 'u-gone', role: 'r-exec' }, // orphan: user deleted
  { id: 'l6', user: 'u-olivia', role: 'r-deleted' }, // orphan: role deleted
]
const held = rolesByUser(users, links, roles)

describe('rolesByUser', () => {
  it('ignores links to missing users and roles', () => {
    expect(held.has('u-gone')).toBe(false)
    expect(held.get('u-olivia')).toEqual([])
    expect(held.get('u-emma')?.map((r) => r.slug)).toEqual(['exec', 'bunking-staff'])
  })
})

describe('buckets', () => {
  it('puts each person in exactly one bucket, admin first', () => {
    expect(bucketOf(admin, held.get('u-admin')!)).toBe('admin')
    expect(bucketOf(emma, held.get('u-emma')!)).toBe('exec')
    expect(bucketOf(liam, held.get('u-liam')!)).toBe('other')
    expect(bucketOf(olivia, held.get('u-olivia')!)).toBe('none')
  })
  it('counts sum to the total', () => {
    const c = bucketCounts(users, held)
    expect(c).toEqual({ all: 4, admin: 1, exec: 1, other: 1, none: 1 })
    expect(c.admin + c.exec + c.other + c.none).toBe(c.all)
  })
})

describe('filterUsers', () => {
  it('matches name or email, case-insensitively', () => {
    expect(filterUsers(users, held, { search: 'GARCIA', bucket: null, roleId: null })).toEqual([
      liam,
    ])
    expect(filterUsers(users, held, { search: 'olivia@', bucket: null, roleId: null })).toEqual([
      olivia,
    ])
  })
  it('combines bucket and specific role', () => {
    expect(filterUsers(users, held, { search: '', bucket: 'exec', roleId: null })).toEqual([emma])
    expect(filterUsers(users, held, { search: '', bucket: null, roleId: 'r-bunk' })).toEqual([
      emma,
      liam,
    ])
  })
})

describe('pageOf', () => {
  const items = Array.from({ length: 40 }, (_, i) => i)
  it('slices and reports pages', () => {
    expect(pageOf(items, 2, 15)).toMatchObject({ page: 2, pages: 3, start: 15 })
    expect(pageOf(items, 2, 15).items[0]).toBe(15)
  })
  it('clamps a page past the end (Review Focus 1)', () => {
    expect(pageOf(items.slice(0, 4), 3, 15)).toMatchObject({
      page: 1,
      pages: 1,
      start: 0,
      items: [0, 1, 2, 3],
    })
  })
  it('has one empty page for no items', () => {
    expect(pageOf([], 1, 15)).toMatchObject({ page: 1, pages: 1, start: 0, items: [] })
  })
})

describe('holders', () => {
  it('roleHolders includes admins who hold it; permissionHolders excludes admins', () => {
    expect(roleHolders('r-exec', users, held)).toEqual([admin, emma])
    expect(permissionHolders('bunking.manage', users, held)).toEqual([emma, liam])
  })
})

describe('canOpenUserDrawer', () => {
  it('opens for a manager, never for yourself or an admin', () => {
    const staff = { id: 'u-b' }
    expect(canOpenUserDrawer(staff, 'u-a', true)).toBe(true)
    expect(canOpenUserDrawer(staff, 'u-a', false)).toBe(false)
    expect(canOpenUserDrawer(staff, 'u-b', true)).toBe(false)
    expect(canOpenUserDrawer({ id: 'u-c', is_admin: true }, 'u-a', true)).toBe(false)
    expect(canOpenUserDrawer(staff, undefined, true)).toBe(true)
  })
})

describe('effective permissions and attribution', () => {
  it('unions and attributes', () => {
    expect([...effectivePermissions([exec, finance])].sort()).toEqual(
      [
        'bunking.manage',
        'financial_aid.view',
        'metrics.geo',
        'sheets.export',
        'users.manage',
      ].sort()
    )
    expect(grantedVia('bunking.manage', [exec, bunking, finance])).toEqual([exec, bunking])
  })
  it('flags a role fully covered by the others', () => {
    const r = redundantRoles([exec, bunking])
    expect(r.get('r-bunk')).toEqual([exec])
    expect(r.has('r-exec')).toBe(false)
    expect(redundantRoles([bunking, finance]).size).toBe(0)
  })
})

describe('draftDiff', () => {
  it('reports role and permission changes', () => {
    const d = draftDiff([exec, bunking], [exec, finance])
    expect(d.added).toEqual([finance])
    expect(d.removed).toEqual([bunking])
    expect([...d.gained].sort()).toEqual(['financial_aid.view', 'sheets.export'])
    expect(d.lost.size).toBe(0) // bunking.manage still comes from Executive
  })
})

describe('roleEditImpact', () => {
  it('splits holders into lose vs keep, and gain vs already-had', () => {
    const holders = roleHolders('r-exec', users, held).filter((u) => !u.is_admin)
    const lines = roleEditImpact(
      'r-exec',
      exec.permissions,
      ['metrics.geo', 'users.manage', 'sheets.export'],
      holders,
      held
    )
    const lose = lines.find((l) => l.code === 'bunking.manage')!
    expect(lose.kind).toBe('lose')
    expect(lose.affected).toEqual([]) // Emma keeps it through Bunking Staff
    expect(lose.keep).toEqual([emma])
    const gain = lines.find((l) => l.code === 'sheets.export')!
    expect(gain).toMatchObject({ kind: 'gain', affected: [emma] })
  })
})

describe('freshness', () => {
  const now = new Date('2026-10-01T12:00:00Z')
  it('bands by days', () => {
    expect(freshness('', now)).toBe('never')
    expect(freshness('2026-09-28 10:00:00.000Z', now)).toBe('fresh')
    expect(freshness('2026-09-01 10:00:00.000Z', now)).toBe('')
    expect(freshness('2026-07-01 10:00:00.000Z', now)).toBe('stale')
  })
})

describe('an admin’s own words and names for permissions', () => {
  const geo = {
    codename: 'metrics.geo',
    description: 'See and edit the geographic data behind the maps.',
    default_short: 'Geographic data',
  }
  const sheets = {
    codename: 'sheets.export',
    description: 'Run the Google Sheets exports and see how they went.',
    default_short: 'Google Sheets export',
  }
  const row = (over: Partial<OverrideRow>): OverrideRow => ({
    id: 'o1',
    codename: 'metrics.geo',
    name: '',
    base_name: '',
    description: '',
    base_description: '',
    ...over,
  })

  it('overrides win; default-changed compares the captured base; unknown codenames are ignored', () => {
    const reworded = row({ description: 'Edited.', base_description: 'An older default.' })
    const merged = mergeDescriptions(
      [geo, sheets],
      [reworded, row({ id: 'o2', codename: 'retired.permission', description: 'Gone.' })]
    )
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({
      description: 'Edited.',
      edited: true,
      defaultChanged: true,
      renamed: false,
      nameDefaultChanged: false,
      override: reworded,
    })
    expect(merged[1]).toMatchObject({ edited: false, defaultChanged: false, override: null })
  })

  it('a row that only names it leaves the default words, and the other way round', () => {
    const [named] = mergeDescriptions([geo], [row({ name: 'Maps', base_name: 'Geographic data' })])
    expect(named).toMatchObject({
      description: geo.description,
      edited: false,
      defaultChanged: false,
      renamed: true,
      nameDefaultChanged: false,
    })
    const [older] = mergeDescriptions([geo], [row({ name: 'Maps', base_name: 'Geography' })])
    expect(older).toMatchObject({ renamed: true, nameDefaultChanged: true, defaultChanged: false })
  })

  describe('one edit is one write', () => {
    const write = (
      field: 'name' | 'description',
      text: string,
      override: OverrideRow | null = null
    ) => overrideWriteFor({ entry: geo, override }, field, text)
    const reworded = row({ description: 'Mine.', base_description: 'An older default.' })
    const renamed = row({ name: 'Maps', base_name: 'Geography' })
    const both = row({ ...reworded, name: 'Maps', base_name: 'Geography' })

    it('new words, with the name the log should call it by', () => {
      expect(write('description', '  New wording. ')).toEqual({
        kind: 'create',
        codename: 'metrics.geo',
        values: {
          description: 'New wording.',
          base_description: geo.description,
          base_name: 'Geographic data',
        },
      })
      expect(write('description', 'Again.', reworded)).toEqual({
        kind: 'update',
        id: 'o1',
        values: {
          description: 'Again.',
          base_description: geo.description,
          base_name: 'Geographic data',
        },
      })
    })
    it('new words never touch a name, so its "Default changed" stays', () => {
      expect(write('description', 'Again.', both)).toEqual({
        kind: 'update',
        id: 'o1',
        values: { description: 'Again.', base_description: geo.description },
      })
    })
    it('a new name never touches the words', () => {
      const values = { name: 'Map data', base_name: 'Geographic data' }
      expect(write('name', '  Map   data ')).toEqual({
        kind: 'create',
        codename: 'metrics.geo',
        values,
      })
      expect(write('name', 'Map data', both)).toEqual({ kind: 'update', id: 'o1', values })
    })
    // Never a delete, even of the last one: another admin may have filled the other half since this list was read.
    it('blank or default words go back to the default', () => {
      const values = { description: '', base_description: '', base_name: 'Geographic data' }
      expect(write('description', '   ', reworded)).toEqual({ kind: 'update', id: 'o1', values })
      expect(write('description', geo.description, reworded)).toEqual({
        kind: 'update',
        id: 'o1',
        values,
      })
      expect(write('description', '', both)).toEqual({
        kind: 'update',
        id: 'o1',
        values: { description: '', base_description: '' },
      })
    })
    it('the default name goes back to the default', () => {
      const back = {
        kind: 'update',
        id: 'o1',
        values: { name: '', base_name: 'Geographic data' },
      }
      expect(write('name', 'Geographic data', renamed)).toEqual(back)
      expect(write('name', 'Geographic data', both)).toEqual(back)
    })
    it('the default typed over the default writes nothing', () => {
      expect(write('description', geo.description)).toEqual({ kind: 'none' })
      expect(write('description', geo.description, renamed)).toEqual({ kind: 'none' })
      expect(write('name', 'Geographic data', reworded)).toEqual({ kind: 'none' })
    })
  })
})

describe('sortUsers', () => {
  const people: UserLike[] = [
    {
      id: 'noah',
      name: 'Noah Park',
      email: 'b@example.com',
      created: '2026-05-03 10:00:00.000Z',
      last_seen: '',
    },
    {
      id: 'blank',
      name: '',
      email: 'mia@example.com',
      created: '2026-07-01 10:00:00.000Z',
      last_seen: '2026-09-01 10:00:00.000Z',
    },
    {
      id: 'emma',
      name: 'emma Johnson',
      email: 'c@example.com',
      created: '2026-06-01 10:00:00.000Z',
      last_seen: '2026-09-30 10:00:00.000Z',
    },
    {
      id: 'riley',
      name: 'Riley Sam',
      email: 'a@example.com',
      is_admin: true,
      created: '2026-04-01 10:00:00.000Z',
      last_seen: '2026-08-01 10:00:00.000Z',
    },
  ]
  const heldBy = new Map<string, RoleLike[]>([
    ['noah', [finance]],
    ['emma', [bunking]],
  ])
  const ids = (key: Parameters<typeof sortUsers>[2]['key'], dir: 'asc' | 'desc') =>
    sortUsers(people, heldBy, { key, dir }).map((u) => u.id)

  it('sorts Person by the name shown, so a nameless person files under their email name', () => {
    expect(ids('person', 'asc')).toEqual(['emma', 'blank', 'noah', 'riley'])
    expect(ids('person', 'desc')).toEqual(['riley', 'noah', 'blank', 'emma'])
  })
  it('sorts Email', () => {
    expect(ids('email', 'asc')).toEqual(['riley', 'noah', 'emma', 'blank'])
  })
  it('sorts Roles by the text shown, people with no role last either way', () => {
    expect(ids('roles', 'asc')).toEqual(['riley', 'emma', 'noah', 'blank'])
    expect(ids('roles', 'desc')).toEqual(['noah', 'emma', 'riley', 'blank'])
  })
  it('sorts people with the same roles together, whatever order the roles were given in', () => {
    const three: UserLike[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const given = new Map<string, RoleLike[]>([
      ['a', [finance, bunking]],
      ['b', [exec]],
      ['c', [bunking, finance]],
    ])
    expect(sortUsers(three, given, { key: 'roles', dir: 'asc' }).map((u) => u.id)).toEqual([
      'a',
      'c',
      'b',
    ])
  })
  it('sorts Last active by time, people never seen last either way', () => {
    expect(ids('last_active', 'asc')).toEqual(['riley', 'blank', 'emma', 'noah'])
    expect(ids('last_active', 'desc')).toEqual(['emma', 'blank', 'riley', 'noah'])
  })
  it('sorts Joined by date', () => {
    expect(ids('joined', 'desc')).toEqual(['blank', 'emma', 'noah', 'riley'])
  })
})
