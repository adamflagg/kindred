/**
 * The merges, mappings, renames, approvals and rejections staff saved for one category, with Undo on each. A name leaves
 * the lists above once it is decided, so this is where a wrong choice is found again. Nothing saved: nothing shown.
 */
import { useState } from 'react'
import { History } from 'lucide-react'
import { ListFold } from '../../../kit/CardSurface'
import { RowAction } from '../../../kit/RowAction'
import { FailedLine } from '../../../kit/QueryGuard'
import { ErrorPanel, StateLine } from '../../../kit/States'
import { KIT_BTN, KIT_SMALL } from '../../../kit/tokens'
import { ToolbarRow } from '../../../kit/ToolbarParts'
import { ToolbarSearch } from '../../../kit/ToolbarSearch'
import { useSavedNames } from '../../../hooks/useGeoSavedNames'
import type { SavedNameItem } from '../../../types/api-generated'
import type { GeoCategory } from '../geoConstants'
import { savedLine } from './savedNameWords'
import { UndoSavedNameDialog } from './UndoSavedNameDialog'

/** Beyond this many rows, looking beats scrolling. */
const SEARCH_FROM = 9

interface SavedNamesPanelProps {
  category: GeoCategory
  year: number
  isOpen: boolean
  onToggle: () => void
}

export function SavedNamesPanel({ category, year, isOpen, onToggle }: SavedNamesPanelProps) {
  const { data: saved, isError, refetch } = useSavedNames(category, year)
  const [search, setSearch] = useState('')
  const [asked, setAsked] = useState<SavedNameItem | null>(null)

  if (!saved) {
    return isError ? (
      <ErrorPanel
        title="Saved name changes didn’t load"
        action={
          <button type="button" className={KIT_BTN} onClick={() => void refetch()}>
            Try again
          </button>
        }
      />
    ) : null
  }
  if (saved.length === 0) return null

  const searchable = saved.length >= SEARCH_FROM
  const looked = searchable ? search.trim().toLowerCase() : ''
  const shown = saved.filter((item) =>
    `${item.name}\n${item.becomes}`.toLowerCase().includes(looked)
  )

  return (
    <>
      {isError && <FailedLine className="" onRetry={() => void refetch()} />}
      <ListFold
        icon={History}
        title="Saved Name Changes"
        count={saved.length}
        open={isOpen}
        onToggle={onToggle}
        testId="section-saved-names"
      >
        {searchable && (
          <div className="px-3 py-1">
            <ToolbarRow
              variant="list"
              right={
                <ToolbarSearch
                  type="search"
                  placeholder="Search either name..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              }
            />
          </div>
        )}
        {shown.map((item) => (
          <div key={item.id} data-testid="saved-name" className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-foreground text-sm [overflow-wrap:anywhere]">
                {item.name !== item.becomes && `${item.name} → `}
                <span className="font-medium">{item.becomes}</span>
              </div>
              <div className={KIT_SMALL}>
                {savedLine(item)}
                {item.replaced && '. A later choice counts instead.'}
              </div>
            </div>
            <RowAction label="Undo…" onClick={() => setAsked(item)} />
          </div>
        ))}
        {shown.length === 0 && (
          <StateLine className="px-3 py-2">No saved change has that name.</StateLine>
        )}
      </ListFold>
      {asked && <UndoSavedNameDialog item={asked} onClose={() => setAsked(null)} />}
    </>
  )
}
