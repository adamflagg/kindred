/**
 * What opens over the book: a session's history, the More menu and the picker. The last two lie beside the drawer, never
 * inside it, and after it, so an Escape or a click takes the top one only. The question before an edit is not here:
 * whoever supplies `onEdit` asks it, with `EditConfirm`.
 */
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { HistoryDrawer, type HistoryDrawerProps } from './HistoryDrawer'
import { MoreMenu } from './MoreMenu'
import { SessionPicker } from './SessionPicker'
import type { Layers } from './useLayers'

export function BookLayers({
  layers: l,
  data,
  saving,
  onEdit,
  ...drawer
}: {
  readonly layers: Layers
  readonly data: SessionLineageExplorerResponse
} & Pick<HistoryDrawerProps, 'right' | 'tab' | 'saving' | 'onEdit' | 'onShow'>) {
  const shared = { data, saving }
  return (
    <>
      {l.historyId !== null && (
        <HistoryDrawer
          {...shared}
          {...drawer}
          id={l.historyId}
          onEdit={onEdit}
          onPick={l.openPicker}
          onMore={l.toggleMore}
          onOpen={l.setHistoryId}
          onClose={l.closeHistory}
        />
      )}
      {onEdit && l.more && (
        <MoreMenu
          // Another card's menu is another menu: the winter dialog of the last one must not come with it.
          key={l.more.id}
          {...shared}
          id={l.more.id}
          anchor={l.more.anchor}
          onEdit={onEdit}
          onClose={l.closeMore}
        />
      )}
      {onEdit && l.pickId !== null && (
        <SessionPicker {...shared} id={l.pickId} onEdit={onEdit} onClose={l.closePicker} />
      )}
    </>
  )
}
