import { useState, useEffect } from 'react'
import { Chip } from '../../kit/Chip'
import { PullTabDrawer } from '../../kit/PullTabDrawer'

export interface ScaleGuideSidebarProps {
  activeCategory: string
}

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
  barColors: string[]
}) {
  return (
    <div className="rounded-lg border border-stone-200/50 bg-white/50 p-4 dark:border-stone-700/50 dark:bg-stone-800/50">
      <div className="mb-2 flex items-center gap-2">
        <div className={`h-2.5 w-2.5 rounded-full ${color}`} />
        <span className="text-foreground text-base font-semibold">{title}</span>
        <span className="text-muted-foreground ml-auto text-sm font-medium">{range}</span>
      </div>
      <MiniScaleBar colors={barColors} />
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

export function ScaleGuideSidebar({ activeCategory }: ScaleGuideSidebarProps) {
  const [isOpen, setIsOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('scaleGuideOpen') === 'true'
    }
    return false
  })

  useEffect(() => {
    localStorage.setItem('scaleGuideOpen', String(isOpen))
  }, [isOpen])

  // Don't show on history tab - it doesn't have scale-based configs
  if (activeCategory === 'history') {
    return null
  }

  // Tab-specific scale definitions
  const solverScales = [
    {
      title: 'Penalties',
      range: '0-10k',
      color: 'bg-amber-500',
      barColors: ['bg-sky-400', 'bg-amber-400', 'bg-orange-400', 'bg-red-400'],
      items: [
        { label: '< 1,500', desc: '~1-2 requests' },
        { label: '1.5-4k', desc: '~3-5 requests' },
        { label: '> 4k', desc: 'Critical rule' },
      ],
    },
    {
      title: 'Multipliers',
      range: '1-10x',
      color: 'bg-sky-500',
      barColors: ['bg-slate-300', 'bg-sky-400', 'bg-forest-400'],
      items: [
        { label: '1-3x', desc: 'Standard' },
        { label: '5x', desc: 'Prioritized' },
        { label: '10x', desc: 'Top priority' },
      ],
    },
    {
      title: 'Weights',
      range: '0-100',
      color: 'bg-forest-500',
      barColors: ['bg-slate-300', 'bg-amber-300', 'bg-forest-400'],
      items: [
        { label: '< 20', desc: 'Low impact' },
        { label: '20-60', desc: 'Balanced' },
        { label: '> 60', desc: 'High priority' },
      ],
    },
  ]

  const processingScales = [
    {
      title: 'Thresholds',
      range: '0-100%',
      color: 'bg-forest-500',
      barColors: ['bg-sky-400', 'bg-amber-400', 'bg-orange-400', 'bg-red-400'],
      items: [
        { label: '< 50%', desc: 'Lenient' },
        { label: '50-85%', desc: 'Balanced' },
        { label: '> 85%', desc: 'Strict' },
      ],
    },
    {
      title: 'Weights',
      range: '0-1',
      color: 'bg-sky-500',
      barColors: ['bg-slate-300', 'bg-sky-400', 'bg-forest-400'],
      items: [
        { label: '< 0.3', desc: 'Minor factor' },
        { label: '0.3-0.7', desc: 'Contributing' },
        { label: '> 0.7', desc: 'Primary factor' },
      ],
    },
    {
      title: 'Boosts',
      range: '0-50 pts',
      color: 'bg-amber-500',
      barColors: ['bg-slate-300', 'bg-amber-300', 'bg-amber-500'],
      items: [
        { label: '< 5', desc: 'Small nudge' },
        { label: '5-20', desc: 'Notable' },
        { label: '> 20', desc: 'Strong signal' },
      ],
    },
  ]

  const scales = activeCategory === 'solver' ? solverScales : processingScales
  const tabLabel = activeCategory === 'solver' ? 'Bunk Optimizer' : 'Processing'

  return (
    <PullTabDrawer
      isOpen={isOpen}
      onToggle={() => setIsOpen(!isOpen)}
      onClose={() => setIsOpen(false)}
      toggleAriaLabel="Toggle scale guide"
      tabLabel="Scales"
      title="Scale Reference"
      subtitle={`${tabLabel} Settings`}
      footer={
        <>
          Hover{' '}
          <Chip
            shape="full-0x0-xs-b+f+h-5+justify-center+w-5"
            tone="stone-300.noink.d-stone-600.noink"
            className="mx-0.5 align-middle"
          >
            ?
          </Chip>{' '}
          icons for details
        </>
      }
    >
      {scales.map((scale, i) => (
        <ScaleCard key={i} {...scale} />
      ))}
    </PullTabDrawer>
  )
}
