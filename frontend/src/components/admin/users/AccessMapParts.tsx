import type { ReactNode, Ref } from 'react'
import type { AccessRow } from '../../../config/accessMap'
import { Card } from '../../../kit/CardSurface'
import { Chip } from '../../../kit/Chip'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { ScreenLink } from './CanDo'
import { peopleLabel } from './usersPageModel'

const GRID = 'grid grid-cols-[200px_minmax(0,1fr)_260px] gap-3.5'
const LOOK = TABLE_LOOK.permissionsGrid

/** The Permissions tab's column names. */
export function MapHead() {
  return (
    <div className={`${GRID} ${LOOK.head}`}>
      <span>Area or permission</span>
      <span>What it lets someone do</span>
      <span>Who has it · people</span>
    </div>
  )
}

/** One area: its name, which stays in view while its rows scroll by, and a card of rows. */
export function MapCard({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <div data-testid={`perm-area-${id}`}>
      <h3 className="bg-background text-muted-foreground sticky top-0 z-[2] py-1 text-[11px] font-bold tracking-wider uppercase">
        {title}
      </h3>
      <Card surface="flat-bare" className="divide-border divide-y">
        {children}
      </Card>
    </div>
  )
}

export function MapRow({
  testId,
  name,
  does,
  who,
  focused = false,
  ref,
}: {
  testId: string
  name: ReactNode
  does: ReactNode
  who: ReactNode
  /** A link led to this row. */
  focused?: boolean
  ref?: Ref<HTMLDivElement> | undefined
}) {
  return (
    <div
      ref={ref}
      data-testid={testId}
      className={`${GRID} ${LOOK.row} ${focused ? 'bg-primary/8 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''}`}
    >
      <div className="min-w-0">{name}</div>
      <div className="min-w-0">{does}</div>
      <div className="flex flex-wrap content-start items-start gap-1">{who}</div>
    </div>
  )
}

export function FindItIn({ screens }: { screens: AccessRow['screens'] }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-dashed pt-1.5">
      <span className="text-muted-foreground text-[10.5px] font-bold tracking-wider uppercase">
        Find it in
      </span>
      {screens.length === 0 ? (
        <span className="text-muted-foreground text-[12.5px] italic">No screen yet</span>
      ) : (
        screens.map((s) => (
          <span key={s.path} className="text-[12.5px]">
            <ScreenLink screen={s} />
          </span>
        ))
      )}
    </div>
  )
}

/** The areas no permission gives: open to everybody who signs in, or for admins only. */
export function AccessRowsCard({
  id,
  title,
  rows,
  people,
}: {
  id: 'everybody' | 'admins'
  title: string
  rows: readonly AccessRow[]
  people: number
}) {
  const who = (
    <>
      <Chip shape="role" tone={id === 'everybody' ? 'stone' : 'purple'}>
        {id === 'everybody' ? 'Everybody' : 'Admins only'}
      </Chip>
      <span className="text-muted-foreground ml-0.5 text-[12.5px] leading-[20px] font-semibold tabular-nums">
        {peopleLabel(people)}
      </span>
    </>
  )
  return (
    <MapCard id={id} title={title}>
      {rows.map((row) => (
        <MapRow
          key={row.key}
          testId={`access-${row.key}`}
          name={
            <>
              <span className="block text-sm font-semibold">{row.name}</span>
              {row.note && (
                <span className="text-muted-foreground block text-[12px]">{row.note}</span>
              )}
            </>
          }
          does={
            <>
              <div className="text-sm">{row.does}</div>
              {row.screens.length > 0 && <FindItIn screens={row.screens} />}
            </>
          }
          who={who}
        />
      ))}
    </MapCard>
  )
}
