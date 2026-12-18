import {
  Component,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
} from 'react'
import { KIT_FAMILIES } from '../registry/families'
import type { KitEntry } from '../registry/types'
import { readStyle, typeRoles, type StyleReadout } from './readout'

// Inline styles only: this folder is outside Tailwind's sources, so a utility class would render nothing.

// index.css resolves each --color-* once on :root, so a nested .dark would inherit the light result.
// Re-declaring them on the cell makes them resolve against the cell's own --background and friends.
const SEMANTIC_TOKENS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
] as const

const TOKEN_STYLE = Object.fromEntries(
  SEMANTIC_TOKENS.map((t) => [`--color-${t}`, `oklch(from hsl(var(--${t})) l c h)`])
) as CSSProperties

const CELL_STYLE: CSSProperties = {
  ...TOKEN_STYLE,
  position: 'relative',
  // Keeps `position: fixed` pieces inside their cell.
  transform: 'translateZ(0)',
  padding: 12,
  background: 'var(--color-background)',
  color: 'var(--color-foreground)',
}

class SpecimenBoundary extends Component<
  { readonly children: ReactNode },
  { message: string | null }
> {
  override state: { message: string | null } = { message: null }

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The message is shown in the cell; nothing else to do.
  }

  override render(): ReactNode {
    if (this.state.message !== null) {
      return <small style={{ color: 'crimson' }}>{`specimen failed: ${this.state.message}`}</small>
    }
    return this.props.children
  }
}

/** Calls the specimen inside the boundary, so a throwing specimen is caught. */
function Specimen({ entry }: { readonly entry: KitEntry }): ReactNode {
  return entry.specimen()
}

function Cell({ entry, dark }: { readonly entry: KitEntry; readonly dark: boolean }): ReactElement {
  const holder = useRef<HTMLDivElement>(null)
  const [readout, setReadout] = useState<{ style: StyleReadout; roles: string[] } | null>(null)

  useLayoutEffect(() => {
    const first = holder.current?.firstElementChild
    if (!first) {
      setReadout(null)
      return
    }
    setReadout({ style: readStyle(first), roles: typeRoles(first) })
  }, [entry])

  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div className={dark ? 'dark' : undefined} style={CELL_STYLE}>
        <div ref={holder}>
          <SpecimenBoundary>
            <Specimen entry={entry} />
          </SpecimenBoundary>
        </div>
      </div>
      <pre data-readout="" style={{ fontSize: 11, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
        {readout === null
          ? 'no element'
          : [
              `font ${readout.style.font}  padding ${readout.style.padding}  radius ${readout.style.radius}`,
              `border ${readout.style.border}  ink ${readout.style.ink}  fill ${readout.style.fill}`,
              `type ${readout.roles.join(', ')}`,
            ].join('\n')}
      </pre>
    </div>
  )
}

function EntryBlock({ entry }: { readonly entry: KitEntry }): ReactElement {
  return (
    <article id={`entry-${entry.id}`} style={{ margin: '16px 0', fontSize: 12 }}>
      <div>
        <strong>{entry.id}</strong> <em>{entry.status}</em> export {entry.export}
        {entry.variant !== undefined ? ` variant ${entry.variant}` : ''}
      </div>
      {entry.note !== '' && <div>{entry.note}</div>}
      {entry.nearest.length > 0 && (
        <div>
          nearest:{' '}
          {entry.nearest.map((id) => (
            <a key={id} href={`#entry-${id}`} style={{ marginRight: 6 }}>
              {id}
            </a>
          ))}
        </div>
      )}
      {entry.origin.length > 0 && <div>origin: {entry.origin.join(', ')}</div>}
      <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
        <Cell entry={entry} dark={false} />
        <Cell entry={entry} dark />
      </div>
    </article>
  )
}

const byId = (a: KitEntry, b: KitEntry): number => a.id.localeCompare(b.id)

export function KitGallery({ registry }: { readonly registry: readonly KitEntry[] }): ReactElement {
  const families = KIT_FAMILIES.map((family) => ({
    family,
    entries: [
      ...registry.filter((e) => e.family === family && e.status === 'final').sort(byId),
      ...registry.filter((e) => e.family === family && e.status === 'provisional').sort(byId),
    ],
  })).filter((f) => f.entries.length > 0)

  const toggleTheme = (): void => {
    document.documentElement.classList.toggle('dark')
  }

  return (
    <main data-kit-gallery="" style={{ padding: 16, fontFamily: 'sans-serif' }}>
      <header>
        <div>Kit gallery (dev only): {registry.length} entries, each in light and dark</div>
        <button type="button" onClick={toggleTheme} style={{ margin: '6px 0' }}>
          Page theme
        </button>
        <nav style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>
          {families.map((f) => (
            <a key={f.family} href={`#family-${f.family}`}>
              {f.family}
            </a>
          ))}
        </nav>
      </header>
      {families.map((f) => (
        <section key={f.family} id={`family-${f.family}`}>
          <h2>{f.family}</h2>
          {f.entries.map((e) => (
            <EntryBlock key={e.id} entry={e} />
          ))}
        </section>
      ))}
    </main>
  )
}
