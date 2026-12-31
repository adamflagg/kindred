import { useState, useEffect } from 'react'
import { Chip } from '../../kit/Chip'
import { PullTabDrawer } from '../../kit/PullTabDrawer'

// Mini visual bar showing scale gradient
function MiniScaleBar({ colors }: { colors: string[] }) {
  return (
    <div className="mt-2 flex h-2 overflow-hidden rounded-full">
      {colors.map((color, i) => (
        <div key={i} className={`flex-1 ${color}`} />
      ))}
    </div>
  )
}

// Individual scale card
function ScaleCard({
  title,
  range,
  color,
  items,
  barColors,
}: {
  title: string
  range: string
  color: string
  items: Array<{ label: string; desc: string }>
  barColors?: string[]
}) {
  return (
    <div className="rounded-lg border border-stone-200/50 bg-white/50 p-4 dark:border-stone-700/50 dark:bg-stone-800/50">
      <div className="mb-2 flex items-center gap-2">
        <div className={`h-2.5 w-2.5 rounded-full ${color}`} />
        <span className="text-foreground text-base font-semibold">{title}</span>
        <span className="text-muted-foreground ml-auto text-sm font-medium">{range}</span>
      </div>
      {barColors && <MiniScaleBar colors={barColors} />}
      <div className="mt-3 space-y-2">
        {items.map((item, i) => (
          <div key={i} className="flex justify-between text-sm">
            <span className="text-muted-foreground font-medium">{item.label}</span>
            <span className="text-foreground/80">{item.desc}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// What the solver does with the numbers: bunking/solver/direct_solver.py, add_objective.
const SCALES = [
  {
    title: 'The word beside a setting',
    range: '',
    color: 'bg-stone-400',
    barColors: ['bg-sky-400', 'bg-stone-300', 'bg-amber-400'],
    items: [
      { label: 'Below standard', desc: 'Turned down' },
      { label: 'Standard', desc: 'As Kindred comes' },
      { label: 'Above standard', desc: 'Turned up' },
    ],
  },
  {
    title: 'A request at 1x',
    range: 'points',
    color: 'bg-forest-500',
    items: [
      { label: 'First wish', desc: '400' },
      { label: 'Second wish', desc: '200' },
      { label: 'Each later one', desc: '40' },
    ],
  },
  {
    title: 'Importance and boost',
    range: 'multiply',
    color: 'bg-sky-500',
    barColors: ['bg-slate-300', 'bg-sky-400', 'bg-forest-400'],
    items: [
      { label: '0.5x', desc: 'Half the points' },
      { label: '1x', desc: 'Changes nothing' },
      { label: '2x', desc: 'Twice the points' },
    ],
  },
  {
    title: 'Penalties and bonus',
    range: 'points',
    color: 'bg-amber-500',
    barColors: ['bg-sky-400', 'bg-amber-400', 'bg-orange-400', 'bg-red-400'],
    items: [
      { label: '0', desc: 'Changes nothing' },
      { label: '400', desc: 'As much as one first wish' },
      { label: '2,000', desc: 'As much as five' },
    ],
  },
]

export function ScaleGuideSidebar() {
  const [isOpen, setIsOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('scaleGuideOpen') === 'true'
    }
    return false
  })

  useEffect(() => {
    localStorage.setItem('scaleGuideOpen', String(isOpen))
  }, [isOpen])

  return (
    <PullTabDrawer
      isOpen={isOpen}
      onToggle={() => setIsOpen(!isOpen)}
      onClose={() => setIsOpen(false)}
      toggleAriaLabel="Toggle scale guide"
      tabLabel="Scales"
      title="Scale Reference"
      subtitle="Bunk Optimizer Settings"
      footer={
        <>
          Hover{' '}
          <Chip shape="count" tone="stone" className="mx-0.5">
            ?
          </Chip>{' '}
          icons for details
        </>
      }
    >
      {SCALES.map((scale, i) => (
        <ScaleCard key={i} {...scale} />
      ))}
    </PullTabDrawer>
  )
}
