import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * What a row's button or session chip opened, kept in view as it opens and as it grows (owner 2026-12-23). The table
 * brings a row into view when the row opens; this one grows a row that is usually open already, so it opened under the
 * edge of the list's window. The list moves no further than it must. A layout effect, so it runs before the editor's own
 * field takes the focus: the browser centres a field focused out of sight, which threw the list hundreds of pixels up.
 */
export function OpenedEditor({ children }: { children: ReactNode }) {
  const editor = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = editor.current
    if (element === null) return
    // The whole opened part (the table gives it margins that clear the held header and totals), then the editor, so a
    // row too tall for the window still shows what was just opened.
    const show = () => {
      element.closest('[data-aid-detail]')?.scrollIntoView({ block: 'nearest' })
      element.scrollIntoView({ block: 'nearest' })
    }
    show()
    if (typeof ResizeObserver === 'undefined') return
    // Correct…'s fields, a refused save, Link…'s people once read.
    let height = element.offsetHeight
    const observer = new ResizeObserver(() => {
      const grew = element.offsetHeight > height
      height = element.offsetHeight
      if (grew) show()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={editor} data-opened-editor="" className="scroll-my-8">
      {children}
    </div>
  )
}
