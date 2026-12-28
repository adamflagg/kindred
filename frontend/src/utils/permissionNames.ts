/**
 * What a permission is called on screen: the name an admin gave it on the Permissions tab, else the
 * code's own (bunking/rbac/permissions.py). Every screen that names a permission reads it from here.
 */
import type { ApiPermissionRegistry } from '../types/api-types'
import { groupPermissions } from './permissionFamilies'

/** The most letters a name may have; permission_descriptions.name holds no more. */
const NAME_MAX = 40

/** A permission whose `short` and `label` carry the admin's name. `default_short` is the code's own. */
export type NamedPermission = ApiPermissionRegistry['permissions'][number] & {
  default_short: string
}
export type NamedPermissionRegistry = Omit<ApiPermissionRegistry, 'permissions'> & {
  permissions: NamedPermission[]
}

/** "Rules and budget" → "rules and budget"; "ZIP totals" stays. */
const midSentence = (name: string) =>
  /^\p{Lu}(?!\p{Lu})/u.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name

export function withPermissionNames(
  registry: ApiPermissionRegistry,
  overrides: Array<{ codename: string; name: string }>
): NamedPermissionRegistry {
  const given = new Map(overrides.map((o) => [o.codename, o.name]))
  return {
    ...registry,
    permissions: registry.permissions.map((p) => {
      const name = given.get(p.codename)
      if (!name) return { ...p, default_short: p.short }
      // Only Camperships' permissions have a longer form, led by their area.
      const label = p.label === p.short ? name : `${p.area}: ${midSentence(name)}`
      return { ...p, short: name, label, default_short: p.short }
    }),
  }
}

/** A name as it is stored: no space around it, one between words. */
export const tidyName = (text: string) => text.trim().replace(/\s+/g, ' ')

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Why a permission can't take this name, or null. Another permission's default name is refused too,
 * even while that one goes by another: the guide keeps the default names, and Reset brings it back.
 */
export function nameProblem(
  text: string,
  codename: string,
  permissions: NamedPermission[]
): string | null {
  const name = tidyName(text)
  if (!name) return 'A permission needs a name.'
  const letters = [...name].length
  if (letters > NAME_MAX) return `${letters} letters; ${NAME_MAX} is the most.`
  const others = permissions.filter((p) => p.codename !== codename)
  const holder = others.find((p) => sameName(p.short, name))
  if (holder) return `Another permission is called “${holder.short}”.`
  const former = others.find((p) => sameName(p.default_short, name))
  return former ? `“${former.default_short}” is the default name of “${former.short}”.` : null
}

export interface PermissionGroup {
  label: string
  permissions: Array<{ code: string; name: string }>
}

/** `codes` by area and by name. Without the registry, by family and by code. */
export function permissionGroups(
  codes: readonly string[],
  registry: NamedPermissionRegistry | undefined
): PermissionGroup[] {
  if (!registry) {
    return groupPermissions(codes).map(({ family, permissions }) => ({
      label: family,
      permissions: permissions.map((code) => ({
        code,
        name: permissions.length === 1 ? code : code.slice(family.length + 1),
      })),
    }))
  }
  const groups = new Map<string, PermissionGroup>()
  for (const p of registry.permissions) {
    if (!codes.includes(p.codename)) continue
    const group = groups.get(p.area) ?? { label: p.area, permissions: [] }
    group.permissions.push({ code: p.codename, name: p.short })
    groups.set(p.area, group)
  }
  return [...groups.values()]
}
