import type { ReactNode } from 'react'

/**
 * Keycaps. PROVISIONAL (kit capture 13): captured as-is from camperships/shell/JumpBox.tsx
 * (inField) and debug/PromptEditorTab.tsx (inline). `key` is final: one key in a legend line.
 */

const KEYCAP: Record<'inField' | 'inline' | 'key', string> = {
  inField:
    'border-border text-muted-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded border px-1 font-mono text-xs',
  inline: 'bg-bark-100 dark:bg-bark-700 rounded px-1.5 py-0.5 font-mono',
  key: 'border-border bg-card rounded-[5px] border border-b-2 px-1 font-sans text-[10.5px] leading-4',
}

export function Keycap({
  variant,
  children,
}: {
  readonly variant: 'inField' | 'inline' | 'key'
  readonly children: ReactNode
}) {
  return <kbd className={KEYCAP[variant]}>{children}</kbd>
}
