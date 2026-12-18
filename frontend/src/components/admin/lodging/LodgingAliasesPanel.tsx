/**
 * Cabin-name aliases.
 *
 * TEMPORAL by design: buildings were renamed mid-history, and the same string
 * can mean different buildings on either side of a rename. A wrong year window
 * does not error — it silently files a family's history into the wrong
 * building. So the window is shown on every row, and "no end year" reads as
 * "onwards" rather than as the stored 0.
 *
 * member_units is multi-valued: one member is an atomic room, two or more
 * denote a merge.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import toast from '../../../kit/toast'

import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useLodgingAliases } from '../../../hooks/useLodgingAliases'
import { useLodgingUnits } from '../../../hooks/useLodgingUnits'
import { deleteLodgingAlias } from '../../../services/lodgingCrud'
import type { LodgingAliasRecord } from '../../../types/lodging'
import { invalidateLodgingRegistryQueries } from '../../../utils/queryKeys'
import { QueryGuard } from '../../../kit/QueryGuard'
import { ACTION_LINK, BUTTON_PRIMARY, FIELD_INLINE } from './lodgingStyles'
import { formatAliasYears } from './aliasRules'
import { LodgingAliasForm } from './LodgingAliasForm'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { askConfirm } from '../../../kit/confirm'

const LOOK = TABLE_LOOK.lodging

export function LodgingAliasesPanel() {
  const queryClient = useQueryClient()
  const { currentYear } = useCurrentYear()
  const [editing, setEditing] = useState<LodgingAliasRecord | 'new' | null>(null)
  const [filter, setFilter] = useState('')
  const formRef = useRef<HTMLDivElement>(null)

  const aliasesQuery = useLodgingAliases()
  // The member-unit picker offers THIS season's units — a staffer mapping a
  // cabin string today is mapping it to a building that exists now, not to
  // whichever season the alias was originally seeded against (see the
  // `expand: member_units` display in the table below, which is a label from
  // the seed year and deliberately left alone — Task 5 resolves through code).
  // CurrentYearContext returns the literal 0 until the backend supplies the
  // configured year. PocketBase answers `year = 0` with a successful `200
  // []` rather than an error, so without this gate the picker would render
  // as if there were genuinely no units to map an alias to.
  // ONE constant for the render guard below. useLodgingUnits gates its own
  // fetch on year-readiness; a disabled TanStack query is `isLoading ===
  // false` (pending but idle -- nothing is fetching) with `data ===
  // undefined`, which is indistinguishable from a settled empty result to
  // every consumer below, so the render guard still needs this separately.
  const yearReady = currentYear > 0

  // The aliases table's own content comes from a separate query above; the
  // unit list is only read inside the editor (the member-unit picker, and
  // the isSuccess-driven focus effect below), so it is only worth fetching
  // while that editor is open (kindred#2154). UnresolvedAliasQueue and
  // LodgingUnitsPanel read the unit list unconditionally and keep the
  // hook's always-on default.
  const unitsQuery = useLodgingUnits({ enabled: editing !== null })

  /**
   * Move attention to the editor whenever it opens — including switching
   * straight from editing one alias to another, since the form never
   * unmounts in between (see the `key` below). Without this, opening the
   * form on a 90-row table produces no visible change below the fold, and
   * the natural response — clicking Edit again, or on a different row — is
   * exactly how a stale-record write would go unnoticed.
   *
   * `unitsQuery.isSuccess` IS A DEPENDENCY, not a stray one — and it is why
   * this effect sits BELOW the query rather than up with the other state. The
   * form is gated on the units having loaded (the branch below), so opening
   * the editor during a slow fetch runs this effect against the "Loading
   * units…" placeholder, where there is nothing to scroll to or focus. Keyed
   * on `[editing]` alone it would never re-run once the real form mounts,
   * leaving focus on the button and the member-unit fieldset — this form's
   * whole payload — unreachable by keyboard. `isSuccess` is the right flag
   * rather than the raw `isLoading`: a units query disabled on an unresolved
   * year reports `isLoading === false` while still having no data, and only
   * the loaded case renders anything focusable.
   */
  useEffect(() => {
    if (editing === null) return
    formRef.current?.scrollIntoView({ block: 'nearest' })
    formRef.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
  }, [editing, unitsQuery.isSuccess])

  const refresh = () => {
    setEditing(null)
    invalidateLodgingRegistryQueries(queryClient)
  }

  /**
   * Deleting an alias un-resolves every cabin string it covered.
   *
   * `deleteLodgingAlias` reopens the work-queue items that pointed at it, so
   * the strings come back as something staff can see and fix — which is why
   * the ingest queue is invalidated here as well as the alias list.
   */
  const handleDelete = async (alias: LodgingAliasRecord) => {
    if (
      !askConfirm(
        `Delete the alias “${alias.alias_string}”? Any cabin name it resolved ` +
          `returns to the unresolved queue.`
      )
    ) {
      return
    }
    try {
      await deleteLodgingAlias(alias.id)
      toast.success('Alias deleted')
      invalidateLodgingRegistryQueries(queryClient)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete the alias')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          A wrong string, unit, or year window here silently misfiles a family&apos;s history into
          the wrong building — the work queue only catches names it does not recognise at all.
        </p>
        <button
          type="button"
          onClick={() => {
            setEditing('new')
          }}
          className={`${BUTTON_PRIMARY} flex-shrink-0`}
        >
          <Plus className="h-4 w-4" />
          New alias
        </button>
      </div>

      {editing !== null && (
        <Card ref={formRef} pad="4">
          {/* The member checkboxes ARE this form's payload, so opening it
              against an unloaded units list is not a degraded editor but a
              destructive one: saving would strip the alias of its members.
              Hence a state check rather than the usual `?? []`. The alias
              list gets the same treatment: the duplicate check reads it, and
              an unloaded list would report no clash and leave Save enabled. */}
          {unitsQuery.isError ? (
            <p className="text-sm text-red-600 dark:text-red-400">
              The units could not be loaded, so an alias cannot be edited right now.
            </p>
          ) : aliasesQuery.isError ? (
            <p className="text-sm text-red-600 dark:text-red-400">
              The cabin-name aliases could not be loaded, so an alias cannot be edited right now.
            </p>
          ) : unitsQuery.isLoading || aliasesQuery.isLoading || !yearReady ? (
            <p className="text-muted-foreground text-sm">Loading units…</p>
          ) : (
            /* Keyed on the record so React remounts rather than reusing the
               same instance — otherwise the form's useState initialisers
               never re-run when `alias` changes, and a submit after switching
               records writes the PREVIOUS alias's fields to the new one. */
            <LodgingAliasForm
              key={editing === 'new' ? 'new' : editing.id}
              units={unitsQuery.items}
              aliases={aliasesQuery.data ?? []}
              alias={editing === 'new' ? undefined : editing}
              onEditAlias={setEditing}
              onSaved={refresh}
              onCancel={() => {
                setEditing(null)
              }}
            />
          )}
        </Card>
      )}

      <QueryGuard
        isLoading={aliasesQuery.isLoading}
        error={aliasesQuery.error}
        data={aliasesQuery.data}
        label="cabin name aliases"
        emptyMessage="No aliases yet."
      >
        {(aliases) =>
          aliases.length === 0 ? (
            // See UnresolvedAliasQueue: QueryGuard's emptyMessage never fires for
            // an empty array, only for absent data.
            <p className="text-muted-foreground py-12 text-center text-sm">No aliases yet.</p>
          ) : (
            <Card pad="4" className="overflow-x-auto">
              <div className="mb-3 flex items-center gap-3">
                <div className="relative w-full max-w-xs">
                  <Search className="text-muted-foreground absolute top-2 left-2.5 h-4 w-4" />
                  <input
                    type="search"
                    aria-label="Filter aliases"
                    value={filter}
                    placeholder="Filter by cabin string or unit…"
                    onChange={(e) => {
                      setFilter(e.target.value)
                    }}
                    className={`${FIELD_INLINE} w-full pl-8`}
                  />
                </div>
                <span className="text-muted-foreground text-xs">
                  {String(visibleAliases(aliases, filter).length)} of {String(aliases.length)}
                </span>
              </div>
              <table className={LOOK.table}>
                <thead>
                  <tr className={LOOK.headRow}>
                    <th className={LOOK.th}>Cabin string</th>
                    <th className={LOOK.th}>Resolves to</th>
                    <th className={LOOK.th}>Years</th>
                    <th className={LOOK.th}>Source field</th>
                    <th className={LOOK.th} />
                  </tr>
                </thead>
                <tbody>
                  {visibleAliases(aliases, filter).map((alias) => {
                    const members = alias.expand?.member_units ?? []
                    return (
                      <tr key={alias.id} className={LOOK.row}>
                        <td className={LOOK.tdMono}>{alias.alias_string}</td>
                        <td className={LOOK.td}>
                          <p>{members.map((unit) => unit.name).join(', ')}</p>
                          <p className="text-muted-foreground text-xs">
                            {members.length > 1
                              ? `Merge of ${String(members.length)} units`
                              : 'Single unit'}
                          </p>
                        </td>
                        <td className={LOOK.td}>
                          {formatAliasYears(alias.valid_from_year, alias.valid_to_year)}
                        </td>
                        <td className={LOOK.tdMuted}>{alias.source_field}</td>
                        <td className={LOOK.tdEnd}>
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(alias)
                            }}
                            aria-label={`Edit ${alias.alias_string}`}
                            className={`text-primary mr-3 ${ACTION_LINK}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(alias)}
                            aria-label={`Delete ${alias.alias_string}`}
                            className={`text-muted-foreground hover:text-foreground ${ACTION_LINK}`}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </Card>
          )
        }
      </QueryGuard>
    </div>
  )
}

/** Matches the cabin string or any member unit's name: the two often differ. */
function visibleAliases(aliases: LodgingAliasRecord[], filter: string): LodgingAliasRecord[] {
  const needle = filter.trim().toLowerCase()
  if (needle === '') return aliases
  return aliases.filter(
    (alias) =>
      alias.alias_string.toLowerCase().includes(needle) ||
      (alias.expand?.member_units ?? []).some((unit) => unit.name.toLowerCase().includes(needle))
  )
}
