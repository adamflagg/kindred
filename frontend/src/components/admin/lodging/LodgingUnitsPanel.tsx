/**
 * The unit list.
 *
 * Area is the outer ordering and each group collapses, because staff reason
 * about the site by zone and a flat 93-row table loses that. The chosen column
 * sorts within a zone (see ./unitSort).
 *
 * CONFIRMATION IS THE POINT OF THIS SCREEN, and since kindred#2500 and
 * kindred#2526 it is the ONLY thing `is_confirmed` is for.
 *
 * Every unit is seeded unconfirmed the first time it is created, and
 * `is_confirmed` does NOT carry forward on a season roll (kindred#2500, see
 * SeasonRollForwardPanel) — it means "someone walked this cabin THIS season".
 * Every unit a roll CREATES lands unconfirmed again, in either direction; a
 * code already present in the target year is skipped untouched, so a re-run
 * does not un-confirm anything.
 *
 * ⚠️ IT NO LONGER GATES ANY VERDICT (kindred#2526). The roster grades every
 * placed cabin at FACE VALUE — an unset `has_power: false` now means "there is
 * no power", not "nobody has said", because the registry is taken at its word
 * and the flag carries no epistemic weight. `is_confirmed` is the staff
 * WORK-DOWN LIST — "which cabins still need walking this season" — and this
 * screen plus the board's `Reconfirm space` mark are the whole of its job.
 * Confirming is available inline per row and in bulk over a selection; it is
 * never buried behind opening the form.
 *
 * Deactivate, never delete (spec §3.8). The Go guard in pocketbase/lodging
 * blocks deleting a referenced unit anyway, but the UI should not offer it.
 */
import { KIT_BTN, KIT_BTN2 } from '../../../kit/tokens'
import { useQueryClient } from '@tanstack/react-query'
import { Home, Map, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import toast from '../../../kit/toast'
import { Link, useLocation } from 'react-router'

import { WEEKEND_SETUP_PATH } from '../../../config/weekendSetup'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useLodgingAreas } from '../../../hooks/useLodgingAreas'
import { useLodgingUnits } from '../../../hooks/useLodgingUnits'
import { useRetainedDialog } from '../../../hooks/useRetainedDialog'
import { confirmLodgingUnits, deactivateLodgingUnit } from '../../../services/lodgingCrud'
import type { LodgingUnitRecord } from '../../../types/lodging'
import { keepSeason } from '../../../utils/programUrls'
import { invalidateLodgingRegistryQueries } from '../../../utils/queryKeys'
import { QueryGuard } from '../../../kit/QueryGuard'
import { Modal } from '../../../kit/Modal'
import { EmptyPanel, ErrorPanel, LoadingBlock } from '../../../kit/States'
import { UnitHead } from '../../../kit/PanelHead'
import { LodgingAreasDrawer } from './LodgingAreasDrawer'
import { LodgingUnitForm } from './LodgingUnitForm'
import { UnitAreaGroup } from './UnitAreaGroup'
import { UnitBulkBar } from './UnitBulkBar'
import { UnitsTableHeader } from './UnitsTableHeader'
import { groupUnitsByArea, type UnitSort } from './unitSort'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { ToolbarRow, ToolbarText } from '../../../kit/ToolbarParts'

const LOOK = TABLE_LOOK.figures

function SeasonLink() {
  const { search } = useLocation()
  return (
    <Link
      to={keepSeason(`${WEEKEND_SETUP_PATH}/season`, search)}
      className="text-primary hover:underline"
    >
      Season
    </Link>
  )
}

const NO_CABINS: string[] = []

export interface LodgingUnitsPanelProps {
  /** The codes of the cabins a weekend's "not measured" note opened this list for. */
  cabinsToMeasure?: string[]
}

export function LodgingUnitsPanel({ cabinsToMeasure = NO_CABINS }: LodgingUnitsPanelProps) {
  const queryClient = useQueryClient()
  const { currentYear } = useCurrentYear()
  // The retained-snapshot pattern, one hook (kindred#2541), and this is the
  // site that needs all three of its parts: `editor.data` keeps the
  // last-edited record so the dialog's header stays renderable through
  // Modal's 150ms leave transition, `editor.isOpen` drives the fade, and
  // `editor.nonce` keys the FORM (see the render below) so every open
  // remounts it fresh. No `resetWhen` — the units list going briefly empty
  // must not close an editor mid-edit.
  const editor = useRetainedDialog<LodgingUnitRecord | 'new'>()
  const editing = editor.data
  const [areasOpen, setAreasOpen] = useState(false)
  const [sort, setSort] = useState<UnitSort>({ field: 'name', desc: false })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Once a row was ticked the page keeps its room for the bulk bar: taking it back would move the list under the mouse.
  const [barRoom, setBarRoom] = useState(false)
  if (selected.size > 0 && !barRoom) setBarRoom(true)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  // A ticked cabin belongs to its season: the next one lists cabins of its own.
  const [season, setSeason] = useState(currentYear)
  if (season !== currentYear) {
    setSeason(currentYear)
    setSelected(new Set())
    setBarRoom(false)
  }
  const formRef = useRef<HTMLDivElement>(null)

  // RENDER guard only, not a fetch gate. useLodgingUnits / useLodgingAreas
  // each gate their own fetch on year-readiness internally — currentYear > 0
  // is not passed to either call below — so this constant does not control
  // when they fetch, only when they render. It is still needed for that: a
  // disabled TanStack query is `isLoading === false` (pending but idle --
  // nothing is fetching) with `data === undefined`, which is indistinguishable
  // from a settled empty result to every consumer below. CurrentYearContext
  // returns the literal 0 until the backend supplies the configured year, and
  // PocketBase answers `year = 0` with a successful `200 []` rather than an
  // error — this guard is what keeps that from rendering as genuinely empty.
  const yearReady = currentYear > 0

  const unitsQuery = useLodgingUnits()
  const areasQuery = useLodgingAreas()
  // Not `isSuccess`: that turns false when a later read fails, and would take the open form, with what is typed in it, away.
  const areasLoaded = areasQuery.data !== undefined

  /**
   * Move FOCUS into the editor form in the cases Modal cannot cover. Modal's
   * own `beforeEnter` handles the plain open (it fires on every false→true
   * flip of `editor.isOpen`, `appear` included), so this effect exists for
   * the two paths that flip no open state:
   *
   * 1. The areas loading AFTER the dialog opened — until the
   *    areas resolve, the dialog holds the "Loading areas…" paragraph and
   *    there is nothing to focus; when the real form mounts, this pulls
   *    focus off the trigger behind the backdrop.
   * 2. A record switch while the dialog is already open — `editor.open`
   *    bumps `editor.nonce`, the form remounts under its nonce key, and this
   *    refocuses it (the just-clicked Edit row button holds focus otherwise).
   *
   * This used to scroll as well, because the editor mounted above a 93-row
   * table; the dialog made the scroll half obsolete and the shared Modal now
   * owns open-focus, so what remains is exactly the two cases above.
   */
  useEffect(() => {
    if (!editor.isOpen) return
    formRef.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
  }, [editor.isOpen, editor.nonce, areasLoaded])

  // Opened for a cabin: bring the first one into view, once per address, so a later read of the list never pulls the
  // page back. After the areas, which decide where each row stands.
  const tableRef = useRef<HTMLTableElement>(null)
  const asked = cabinsToMeasure.join('\n')
  const listed = unitsQuery.isSuccess && !areasQuery.isLoading
  const shown = useRef('')
  useEffect(() => {
    // `listed` goes false and true again when a later read fails and the next one works.
    if (!listed || asked === shown.current) return
    shown.current = asked
    tableRef.current?.querySelector('tr[data-to-measure]')?.scrollIntoView({ block: 'center' })
  }, [asked, listed])

  // Unticks what was ticked when the save began: by its end another season may be open, with ticks of its own.
  const refresh = () => {
    setSelected((now) => new Set([...now].filter((id) => !selected.has(id))))
    invalidateLodgingRegistryQueries(queryClient)
  }

  const toggleSort = (field: UnitSort['field']) => {
    setSort((current) =>
      current.field === field ? { field, desc: !current.desc } : { field, desc: false }
    )
  }

  const toggleIn = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  /**
   * Collapsing a group drops its units from the selection.
   *
   * The bulk bar's only subject is what staff can see. Left selected, a
   * collapsed group would keep feeding "Confirm N selected" with rows that are
   * no longer on screen — a bulk write whose targets nobody can check. The
   * selection does not come back on expand: re-selecting rows staff last saw
   * minutes ago would be the same surprise in the other direction.
   */
  const toggleGroup = (areaId: string, unitIds: string[]) => {
    const collapsing = !collapsed.has(areaId)
    setCollapsed((c) => toggleIn(c, areaId))
    if (!collapsing) return
    setSelected((current) => {
      if (!unitIds.some((id) => current.has(id))) return current
      const next = new Set(current)
      for (const id of unitIds) next.delete(id)
      return next
    })
  }

  const handleConfirm = async (ids: string[]) => {
    try {
      const count = await confirmLodgingUnits(ids)
      if (count < ids.length) {
        toast.error(`Confirmed ${String(count)} of ${String(ids.length)} — the rest failed.`)
      } else {
        toast.success(count === 1 ? 'Unit confirmed' : `${String(count)} units confirmed`)
      }
      refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to confirm')
    }
  }

  const handleDeactivate = async (unit: LodgingUnitRecord) => {
    try {
      await deactivateLodgingUnit(unit.id)
      toast.success(`${unit.name} deactivated`)
      refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to deactivate the unit')
    }
  }

  return (
    // The floating bulk bar sits over the table, so a selection buys the last
    // rows enough clearance to still reach their own actions.
    <div className={`flex flex-col gap-4 ${barRoom ? 'pb-20' : ''}`}>
      <ToolbarRow variant="introActions">
        <ToolbarText variant="intro">
          Amenity values seeded from historical occupancy stay marked unconfirmed until staff verify
          them. The roster grades what is recorded either way, so confirming does not change a
          verdict — it clears the cabin from this list.
        </ToolbarText>
        <div className="flex flex-shrink-0 gap-2">
          <button
            type="button"
            onClick={() => {
              setAreasOpen(true)
            }}
            className={KIT_BTN2}
          >
            <Map className="h-4 w-4" />
            Areas
          </button>
          <button
            type="button"
            onClick={() => {
              editor.open('new')
            }}
            className={KIT_BTN}
          >
            <Plus className="h-4 w-4" />
            New unit
          </button>
        </div>
      </ToolbarRow>

      {/* Collapsing an area drops its units from the selection, so the count
          here only ever covers rows still visible. */}
      {selected.size > 0 && (
        <UnitBulkBar
          count={selected.size}
          onConfirm={() => void handleConfirm([...selected])}
          onClear={() => {
            setSelected(new Set())
          }}
        />
      )}

      {/* groupUnitsByArea buckets an unknown area under "No area" by design,
          so a unit whose area was deleted stays visible. That is precisely
          what makes a FAILED areas fetch dangerous: every unit collapses into
          one unnamed group, which reads as data loss rather than as a fetch
          that failed. The rows stay — only the grouping is untrustworthy. */}
      {areasQuery.isError && !areasLoaded && (
        <p className="text-sm text-red-600 dark:text-red-400">
          The areas could not be loaded, so these units are not grouped by zone and no unit can be
          edited.
        </p>
      )}

      {/* A DIALOG, not a panel above the table. The editor used to mount at the
          top of a 93-row list and scroll the staffer to it, which lost their
          place in the list every time they corrected one row. Header, borders
          and shell follow ScenarioManagementModal so the admin surface reads as
          one product; `xl` rather than its `lg` only because this form is a
          two-column grid that `lg` would collapse. */}
      {editing !== null && (
        <Modal
          isOpen={editor.isOpen}
          onClose={editor.close}
          // Drop the retained snapshot once the fade has actually finished —
          // the gate goes false, the whole subtree unmounts, and the panel
          // stops re-evaluating the header JSX on every subsequent render.
          // An interrupted leave never fires this, which is correct: the
          // dialog is open again and still needs its data.
          afterLeave={editor.afterLeave}
          header={
            /* The forest band from the sessions landing header, same tokens and
               same shape: dark gradient, amber glyph in a translucent chip,
               white display title over a forest-200 subtitle. A staffer opening
               this from the units table should recognise it as the same product
               they run a summer session from (kit `UnitHead`).

               Named, and the id is threaded to Modal's ariaLabelledBy:
               Modal only falls back to its own `modal-title` in SIMPLE
               TITLE mode, so a custom header without this leaves the
               dialog with no accessible name at all.

               The subtitle is the area, because the row it came from is now
               behind a backdrop and "which of the four rooms in that building
               is this one" is the first question. Several buildings number
               their rooms identically, so the name alone does not say.

               The original wording named a real unit, which put a camp
               name in a public repo and made
               verify-no-hardcoded-lodging.sh red on main -- its filter
               exempts test files but not JSX comments in application
               source. Fixed at the source rather than by narrowing the
               guard, following the precedent set in kindred#1909. */
            <UnitHead
              icon={Home}
              titleId="lodging-unit-dialog-title"
              title={editing === 'new' ? 'Add a unit' : editing.name}
              subtitle={
                editing === 'new'
                  ? 'A cabin, tent, yurt or room'
                  : (areasQuery.items.find((a) => a.id === editing.area)?.name ?? 'No area')
              }
            />
          }
          size="xl"
          noPadding
          scrollable
          headerOnDark
          ariaLabelledBy="lodging-unit-dialog-title"
        >
          <div ref={formRef} className="p-6">
            {/* Area is a required relation with no blank option, so a form
                opened against an empty area list can only end in a server
                rejection the staffer reads as their own mistake. */}
            {areasLoaded ? (
              /* Keyed on the per-open nonce so React remounts rather than
                 reusing the same instance. The nonce covers BOTH hazards: a
                 record switch while open (the useState initialisers never
                 re-run when `unit` changes, so a submit after switching would
                 write the previous unit's fields), and a reopen that
                 interrupts the exit fade (the leave never unmounted the form,
                 so the abandoned draft survived — #2539 scan finding 1). */
              <LodgingUnitForm
                key={editor.nonce}
                areas={areasQuery.items}
                units={unitsQuery.items}
                unit={editing === 'new' ? undefined : editing}
                year={currentYear}
                onSaved={() => {
                  editor.close()
                  refresh()
                }}
                // NOT `refresh` (kindred#2013): the map pin saves on
                // pointer-up while the staffer is still editing, so the
                // cached registry has to hear about it but the editor must
                // stay open.
                onPositionSaved={() => {
                  invalidateLodgingRegistryQueries(queryClient)
                }}
                onCancel={editor.close}
              />
            ) : areasQuery.isError ? (
              <ErrorPanel
                frame={false}
                title="The areas could not be loaded, so a unit cannot be edited right now."
              />
            ) : (
              <LoadingBlock>Loading areas…</LoadingBlock>
            )}
          </div>
        </Modal>
      )}

      <LodgingAreasDrawer
        open={areasOpen}
        onClose={() => {
          setAreasOpen(false)
        }}
      />

      <QueryGuard
        isLoading={unitsQuery.isLoading || !yearReady}
        // The areas count once they have loaded: until then the line above names them.
        error={unitsQuery.error ?? (areasLoaded ? areasQuery.error : null)}
        // Deliberately `.data`, not `.items` — QueryGuard's empty-vs-loading
        // branch below keys on `!data`. `.items` coerces to `[]` while
        // pending, which reads to QueryGuard as a settled empty result and
        // would swap "still loading" for "No lodging units yet." See the
        // warning on `UseLodgingUnitsResult.data` in useLodgingUnits.ts.
        data={unitsQuery.data}
        label="lodging units"
        onRetry={() => {
          if (unitsQuery.isError) unitsQuery.refetch()
          if (areasQuery.isError) areasQuery.refetch()
        }}
        emptyMessage="No lodging units yet."
      >
        {(units) =>
          units.length === 0 ? (
            // QueryGuard's emptyMessage only fires on `!data`; an empty array is
            // truthy and would otherwise render a headers-only table. An
            // un-rolled year seeds no rows at all, so the fix belongs one
            // click away rather than left for staff to discover.
            <EmptyPanel
              title="No lodging units for this season yet."
              detail={
                <>
                  Carry them forward from last year under <SeasonLink />.
                </>
              }
            />
          ) : (
            <Card className="overflow-x-auto">
              <table ref={tableRef} className={LOOK.table}>
                <UnitsTableHeader sort={sort} onToggleSort={toggleSort} />
                {groupUnitsByArea(units, areasQuery.items).map((group) => (
                  <UnitAreaGroup
                    key={group.areaId}
                    group={group}
                    sort={sort}
                    isCollapsed={collapsed.has(group.areaId)}
                    selected={selected}
                    cabinsToMeasure={cabinsToMeasure}
                    onToggleCollapse={toggleGroup}
                    onToggleSelect={(unitId) => {
                      setSelected((s) => toggleIn(s, unitId))
                    }}
                    onEdit={editor.open}
                    onConfirm={(unit) => void handleConfirm([unit.id])}
                    onDeactivate={(unit) => void handleDeactivate(unit)}
                  />
                ))}
              </table>
            </Card>
          )
        }
      </QueryGuard>
    </div>
  )
}
