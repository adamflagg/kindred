import { useCallback } from 'react'
import { useSearchParams } from 'react-router'
import { formatSort, nextSort, parseSort } from '../../../kit/table'
import {
  DEFAULT_SORT,
  SORT_KEYS,
  type Bucket,
  type SortKey,
  type UsersSort,
} from './usersPageModel'

export type UsersTab = 'users' | 'roles' | 'permissions'
const TABS: readonly UsersTab[] = ['users', 'roles', 'permissions']
/** The Permissions tab's filter: open to everybody, given by a permission, or for admins only. */
export type AccessKind = 'everybody' | 'permission' | 'admins'
const KINDS: readonly AccessKind[] = ['everybody', 'permission', 'admins']
const BUCKETS: readonly Bucket[] = ['admin', 'exec', 'other', 'none']

/**
 * The Users page's state in the URL (spec P2): a tab, filter, sort or page
 * is linkable and survives reload. Updates replace, so Back leaves the page —
 * the useTableUrl convention. Search stays in component state.
 */
export function useUsersPageUrl() {
  const [params, setParams] = useSearchParams()
  const rawTab = params.get('tab') as UsersTab | null
  const tab: UsersTab = rawTab && TABS.includes(rawTab) ? rawTab : 'users'
  const rawBucket = params.get('bucket') as Bucket | null
  const bucket = rawBucket && BUCKETS.includes(rawBucket) ? rawBucket : null
  const rawShow = params.get('show') as AccessKind | null
  const show = rawShow && KINDS.includes(rawShow) ? rawShow : null
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)

  // parseSort only returns a key from SORT_KEYS.
  const sort = (parseSort(params.get('sort'), SORT_KEYS) as UsersSort | null) ?? DEFAULT_SORT

  const write = useCallback(
    (changes: Record<string, string | null>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(changes)) {
            if (v === null) next.delete(k)
            else next.set(k, v)
          }
          return next
        },
        { replace: true }
      ),
    [setParams]
  )

  return {
    tab,
    bucket,
    roleId: params.get('role'),
    page,
    sort,
    focus: params.get('focus'),
    show,
    setTab: (t: UsersTab, focus?: string) =>
      write({
        tab: t === 'users' ? null : t,
        focus: focus ?? null,
        show: null,
        bucket: null,
        role: null,
        sort: null,
        page: null,
      }),
    // Buckets live on the Users tab; landing there lets the Roles tab's Admin count use it.
    setBucket: (b: Bucket | null) =>
      write({ tab: null, bucket: b, role: null, page: null, focus: null, show: null }),
    setRole: (id: string | null) =>
      write({ tab: null, role: id, bucket: null, page: null, focus: null, show: null }),
    // `shown` is the order on screen, which the table may have swapped in for the URL's.
    toggleSort: (key: SortKey, shown: UsersSort = sort) =>
      write({ sort: formatSort(nextSort(shown, key)), page: null }),
    setShow: (kind: AccessKind | null) => write({ show: kind, focus: null }),
    setPage: (p: number) => write({ page: p > 1 ? String(p) : null }),
  }
}
