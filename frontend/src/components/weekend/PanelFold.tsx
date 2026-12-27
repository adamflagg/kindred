/**
 * A folding section of a weekend side panel (kindred#2754, kindred#2756): the summer panel's coloured
 * band, open to start with unless the caller says otherwise.
 */
import type { LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { DisclosureButton } from '../../kit/Disclosure'
import { DISCLOSURE_TONE } from '../../kit/kitStyles'

export function PanelFold({
  title,
  icon,
  tone,
  note,
  startsOpen = true,
  children,
}: {
  title: string
  icon: LucideIcon
  tone: keyof typeof DISCLOSURE_TONE
  /** The band's badge, a count or a word or two; no badge without one. */
  note?: number | string | undefined
  startsOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(startsOpen)
  return (
    <section>
      <DisclosureButton
        variant="accent"
        open={open}
        onToggle={() => {
          setOpen((value) => !value)
        }}
        title={title}
        icon={icon}
        note={note}
        toneClass={DISCLOSURE_TONE[tone]}
      />
      {open && <div className="mt-2 px-1">{children}</div>}
    </section>
  )
}
