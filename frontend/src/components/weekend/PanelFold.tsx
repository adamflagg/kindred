/**
 * A folding section of the adult guest panel (kindred#2754): the summer panel's coloured band, open to
 * start with. `PanelSection`'s `Section` is the Family Camp panel's plain heading.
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
  children,
}: {
  title: string
  icon: LucideIcon
  tone: keyof typeof DISCLOSURE_TONE
  /** The count in the band's badge; no badge without one. */
  note?: number | undefined
  children: ReactNode
}) {
  const [open, setOpen] = useState(true)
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
