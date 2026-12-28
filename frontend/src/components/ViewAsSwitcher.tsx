/**
 * Admin "View as" persona switcher.
 *
 * Available to a REAL admin outside bypass mode, and it stays available while
 * previewing: it is gated on `realIsAdmin`, never the effective `isAdmin`, so
 * the way back can never be hidden. Not previewing, the bar shows nothing: the
 * menu is opened from the user menu's "View as…" item (owner ruling
 * 2026-10-01), via the controlled `open` / `onOpenChange` props. While
 * previewing, an amber strip sits above the nav; its Switch opens the same
 * menu and its Exit leaves the preview. Every switch reloads the page so nothing
 * fetched under the previous persona survives in any cache. The persona itself
 * lives in auth/viewAs.ts; PocketBase and FastAPI enforce it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Eye, X } from 'lucide-react'
import { NavMenuCheck, PreviewStrip, PreviewStripButton } from '../kit/AppNav'
import { useOverlayEscape } from '../hooks/useOverlayEscape'
import { usePermissions } from '../hooks/usePermissions'
import { useCanViewAs } from '../hooks/useCanViewAs'
import { useRoles } from '../hooks/useRoles'
import { usePermissionNames } from '../hooks/usePermissionNames'
import { permissionGroups } from '../utils/permissionNames'
import { ALL_PERMISSIONS } from '../constants/permissions'
import { ViewAsPermissionPicker } from './ViewAsPermissionPicker'
import {
  clearViewAs,
  readViewAs,
  viewAsLabel,
  writeViewAs,
  type ViewAsPersona,
} from '../auth/viewAs'
import { recordViewAsSwitch } from '../auth/viewAsAudit'
import { Chip } from '../kit/Chip'
import { StateLine } from '../kit/States'
import { MenuPanel } from '../kit/MenuPanel'
import { menuDividerClass, menuItemClass } from '../kit/menuStyles'
import { KIT_BTN } from '../kit/tokens'

function switchTo(persona: ViewAsPersona | null) {
  // Every start, persona change and exit goes through here: tell the admin
  // audit log first, while storage still holds the persona being left.
  recordViewAsSwitch(readViewAs(), persona)
  if (persona === null) clearViewAs()
  else writeViewAs(persona)
  window.location.reload()
}

const byName = (a: string, b: string) => a.localeCompare(b)

interface ViewAsSwitcherProps {
  /** Controlled open state; the menu is uncontrolled when omitted. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function ViewAsSwitcher({ open, onOpenChange }: ViewAsSwitcherProps) {
  const { viewAs } = usePermissions()
  const canSwitch = useCanViewAs()
  const {
    data: roles = [],
    isLoading: rolesLoading,
    error: rolesError,
  } = useRoles({ enabled: canSwitch })
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isOpen = open ?? uncontrolledOpen
  const names = usePermissionNames({ enabled: canSwitch && isOpen })
  const nameOf = (code: string) =>
    names.data?.permissions.find((p) => p.codename === code)?.short ?? code
  const [isCustomOpen, setIsCustomOpen] = useState(viewAs?.source === 'custom')
  const [customPerms, setCustomPerms] = useState<string[]>(
    viewAs?.source === 'custom' ? viewAs.permissions : []
  )
  // Closing discards a Custom selection that was never applied, so the next
  // open, from the pill or from outside, starts from the real persona.
  const setIsOpen = useCallback(
    (next: boolean) => {
      if (!next) {
        setIsCustomOpen(viewAs?.source === 'custom')
        setCustomPerms(viewAs?.source === 'custom' ? viewAs.permissions : [])
      }
      setUncontrolledOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange, viewAs]
  )
  const menuRef = useRef<HTMLDivElement>(null)

  const toggleMenu = () => setIsOpen(!isOpen)

  useOverlayEscape(isOpen, () => setIsOpen(false))
  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setIsOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen, setIsOpen])

  if (!canSwitch) return null

  const label = viewAs === null ? null : viewAsLabel(viewAs)

  return (
    <div ref={menuRef}>
      {label !== null && (
        // Owner ruling 2026-10-01: while previewing, an amber strip above the nav
        // carries the state (replacing the pill that used to sit in the bar).
        <PreviewStrip
          variant="shell"
          testId="view-as-strip"
          icon={Eye}
          message={
            <>
              Viewing as <strong className="font-extrabold">{label}</strong>: you see what they see
            </>
          }
          actions={
            <>
              <PreviewStripButton onClick={toggleMenu}>
                Switch
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                />
              </PreviewStripButton>
              <PreviewStripButton onClick={() => switchTo(null)}>
                Exit preview
                <X className="h-3.5 w-3.5" />
              </PreviewStripButton>
            </>
          }
        />
      )}

      {/* Zero-height anchor on the content's right edge: under the strip while
          previewing, otherwise pushed down past the nav (h-16 + border). */}
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="relative h-0">
          {isOpen && (
            // Capped at the viewport below the sticky header. Only the role list
            // scrolls: Admin stays pinned on top, and No role / Custom (with its
            // picker and Apply) plus the footer never shrink, so they are always
            // reachable however many roles exist or however short the window is.
            <MenuPanel
              data-testid="view-as-menu"
              variant={label === null ? 'view-as-low' : 'view-as'}
            >
              <p className={menuItemClass('view-as-heading')}>View as</p>
              <button
                onClick={() => switchTo(null)}
                className={menuItemClass('view-as')}
                title={
                  viewAs === null ? 'Your real access' : 'Exit preview — back to your real access'
                }
              >
                <NavMenuCheck on={viewAs === null} />
                <span className="font-semibold">Admin</span>
                <Chip shape="mark" tone="ok">
                  you
                </Chip>
                {viewAs !== null && (
                  <span className="text-muted-foreground ml-auto text-xs">exit preview</span>
                )}
              </button>

              <div className={menuDividerClass('view-as-fixed')} />
              <p className={menuItemClass('view-as-heading')}>Roles</p>
              <div data-testid="view-as-roles" className="min-h-10 flex-1 overflow-y-auto">
                {/* No role and Custom below stay usable whether or not roles loaded. */}
                {rolesLoading && (
                  <StateLine small loading className="px-3 py-1.5">
                    Loading roles…
                  </StateLine>
                )}
                {rolesError && (
                  <StateLine small className="px-3 py-1.5">
                    Couldn&apos;t load roles
                  </StateLine>
                )}
                {roles.map((role) => (
                  <button
                    key={role.id}
                    onClick={() =>
                      switchTo({
                        label: role.name,
                        source: 'role',
                        roleId: role.id,
                        permissions: [...role.permissions].sort(byName),
                      })
                    }
                    className={menuItemClass('view-as')}
                    title={
                      role.permissions.length === 0
                        ? 'No permissions'
                        : names.isLoading
                          ? undefined
                          : role.permissions.map(nameOf).join(' · ')
                    }
                  >
                    <NavMenuCheck on={viewAs?.source === 'role' && viewAs.roleId === role.id} />
                    <span className="truncate font-semibold">{role.name}</span>
                  </button>
                ))}
              </div>

              <div className="flex-shrink-0">
                <div className={menuDividerClass('view-as')} />
                <button
                  onClick={() => switchTo({ label: 'No role', source: 'none', permissions: [] })}
                  className={menuItemClass('view-as')}
                  title="What a new staff member sees before anyone grants them access"
                >
                  <NavMenuCheck on={viewAs?.source === 'none'} />
                  <span className="font-semibold">No role</span>
                </button>
                <button
                  onClick={() => setIsCustomOpen(!isCustomOpen)}
                  className={menuItemClass('view-as')}
                  title="Any combination of permissions"
                >
                  <NavMenuCheck on={viewAs?.source === 'custom'} />
                  <span className="font-semibold">Custom…</span>
                </button>
                {isCustomOpen && (
                  <div className="px-3 pb-2 pl-9">
                    {names.isLoading ? (
                      <StateLine small loading>
                        Loading permissions…
                      </StateLine>
                    ) : (
                      <ViewAsPermissionPicker
                        groups={permissionGroups(ALL_PERMISSIONS, names.data)}
                        selected={customPerms}
                        onChange={setCustomPerms}
                      />
                    )}
                    <button
                      onClick={() =>
                        switchTo({ label: 'Custom', source: 'custom', permissions: customPerms })
                      }
                      className={`${KIT_BTN} mt-2`}
                    >
                      Apply
                    </button>
                  </div>
                )}
                <p className="text-muted-foreground px-3 pt-1.5 pb-1 text-xs">
                  Reloads the page · this tab only · changes you make are real
                </p>
              </div>
            </MenuPanel>
          )}
        </div>
      </div>
    </div>
  )
}
