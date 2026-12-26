import { useState, type ReactNode } from 'react'
import { HelpCircle } from 'lucide-react'

import { BUTTON_LOOK } from './buttonLooks'
import { KIT_BTN, KIT_GLYPH_BTN } from './tokens'
import { Modal } from './Modal'

/** One section of the Visual Guide: an icon and title head, then `content`
 *  (one or more `LegendGuideEntry` rows). */
export interface LegendGuideSection {
  readonly icon: ReactNode
  readonly title: string
  readonly content: ReactNode
}

interface LegendGuideEntryProps {
  icon: ReactNode
  title: string
  children: ReactNode
  iconClass?: string
}

/** One icon + title row inside a Visual Guide section. */
export function LegendGuideEntry({ icon, title, children, iconClass }: LegendGuideEntryProps) {
  return (
    <div className="flex items-start gap-4">
      <div className={`flex w-12 flex-shrink-0 justify-center ${iconClass ?? ''}`}>{icon}</div>
      <div>
        <p className="text-foreground font-medium">{title}</p>
        {children}
      </div>
    </div>
  )
}

interface VisualGuideModalProps {
  isOpen: boolean
  onClose: () => void
  sections: readonly LegendGuideSection[]
}

/**
 * The shared "Visual Guide" shell — header, section list and "Got it"
 * footer — behind whichever `HelpCircle` button mounts it.
 *
 * Parameterised on `sections` rather than forked (kindred#1997): summer and
 * the weekend document entirely different signals — friend groups and AG
 * grade ratios have no weekend equivalent — but the modal chrome, the
 * section shape and the `LegendGuideEntry` primitive are the one shell both use.
 * Copying this file to give the weekend its own guide would be the thing
 * CLAUDE.md §4 names by name.
 *
 * Built on `ui/Modal` (kindred#2156) rather than hand-rolled chrome, so the
 * guide inherits Modal's Escape-key listener, its `document.body` portal
 * and a named close button — none of which this component provided when it
 * painted its own `fixed inset-0` shell. Traded away deliberately: the
 * card's `animate-fade-in`/`animate-scale-in` open animation, which Modal
 * doesn't have and isn't gaining one here — adding a pass-through animation
 * prop to `Modal.tsx` would edit the same file kindred#2025 is adding a
 * focus trap to in parallel, turning two independent PRs into a merge
 * conflict for a cosmetic difference.
 */
function VisualGuideModal({ isOpen, onClose, sections }: VisualGuideModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      noPadding
      scrollable
      ariaLabelledBy="visual-guide-title"
      header={
        <div className="bg-muted/50 border-border flex items-center border-b px-6 py-4">
          <h2
            id="visual-guide-title"
            className="font-display text-foreground flex items-center gap-2 text-xl font-bold"
          >
            <HelpCircle className="text-primary h-5 w-5" />
            Visual Guide
          </h2>
        </div>
      }
      footer={
        <div className="bg-muted/50 border-border flex justify-end border-t px-6 py-4">
          <button onClick={onClose} className={KIT_BTN}>
            Got it
          </button>
        </div>
      }
    >
      <div className="space-y-8 p-6">
        {sections.map((section) => (
          <section key={section.title}>
            <h3 className="text-muted-foreground mb-4 flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
              {section.icon}
              {section.title}
            </h3>
            <div className="space-y-4">{section.content}</div>
          </section>
        ))}
      </div>
    </Modal>
  )
}

/** The open/close state and trigger every Visual Guide help button shares;
 *  only the `sections` they open differ. */
export function LegendGuideButton({
  sections,
  look,
}: {
  sections: readonly LegendGuideSection[]
  /** A board's header, Summer's or Weekend's, keeps its captured buttons until the owner picks its look (#3596). */
  look?: 'boardHeader'
}) {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className={look === 'boardHeader' ? BUTTON_LOOK.lodgeGhostIcon : KIT_GLYPH_BTN}
        title="Show visual guide"
      >
        <HelpCircle className="h-5 w-5" />
      </button>
      <VisualGuideModal isOpen={isOpen} onClose={() => setIsOpen(false)} sections={sections} />
    </>
  )
}
