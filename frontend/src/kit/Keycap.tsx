import type { ReactNode } from 'react'

/**
 * Keycaps. PROVISIONAL (kit capture 13): captured as-is from camperships/shell/JumpBox.tsx
 * (inField) and debug/PromptEditorTab.tsx (inline).
 */

const KEYCAP: Record<'inField' | 'inline', string> = {
  inField:
    'border-border text-muted-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded border px-1 font-mono text-xs',
  inline: 'bg-bark-100 dark:bg-bark-700 rounded px-1.5 py-0.5 font-mono',
}

export function Keycap({
  variant,
  children,
}: {
  readonly variant: 'inField' | 'inline'
  readonly children: ReactNode
}) {
  return <kbd className={KEYCAP[variant]}>{children}</kbd>
}
